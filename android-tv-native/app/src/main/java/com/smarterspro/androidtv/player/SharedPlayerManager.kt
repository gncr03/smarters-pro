package com.smarterspro.androidtv.player

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLivePlaybackSpeedControl
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.DefaultHlsExtractorFactory
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.upstream.DefaultAllocator
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import androidx.media3.ui.PlayerView
import okhttp3.OkHttpClient
import kotlin.math.abs

/**
 * Reusable Singleton Media3 ExoPlayer engine tuned for butter-smooth Android TV Live Sports,
 * RAW, 4K UHD, HEVC, Movies, Series, Catch-up Timeshift, Local DVR, and Zero-Intervention Auto-Resume:
 * - Hardware MediaCodec decoding + asynchronous buffer queueing + FFmpeg audio fallback (AC3/EAC3/MP2/DTS).
 * - Locked 1.0x live playback speed + disabled AudioTrackPlaybackParams (zero sports judder/titreme).
 * - Generous 12s-60s / 96MB buffer cushion with fast 1.5s initial start so Live TV, Movies & Series flow
 *   without stuttering or micro-freezes.
 * - Two-stage VOD Resume (open byte-0 header cleanly -> seek on STATE_READY -> fallback to 00:00 if server
 *   rejects Range requests) so resuming half-watched Movies/Series NEVER loops on "Yayın dondu".
 * - Automatic 1-connection IPTV slot-release grace delay, silent Xtream session refresh hook on HTTP 403/503,
 *   and MediaCodec surface flush recovery so channels keep opening reliably after watching movies/live TV.
 */
@OptIn(UnstableApi::class)
class SharedPlayerManager(
    context: Context,
    private val playerOkHttpClient: OkHttpClient
) {
    interface Callback {
        fun onBufferingChanged(isBuffering: Boolean)
        fun onPlaybackError(message: String)
        fun onPlayingStarted()
        fun onVideoFormatChanged(width: Int, height: Int, frameRate: Float, codecLabel: String) = Unit
        fun onLowBandwidthStepDown(message: String) = Unit
        fun onAutoRecovering(attempt: Int, message: String) = Unit
        fun onPlaybackEnded() = Unit
    }

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingRetryRunnable: Runnable? = null

    // Keep-alive HTTP headers prevent repeated TLS handshakes on HLS segments and VOD byte-range seeks
    private val httpDataSourceFactory = OkHttpDataSource.Factory(playerOkHttpClient)
        .setUserAgent("IPTVSmartersPro/4.0 (Android TV)")
        .setDefaultRequestProperties(
            mapOf(
                "Connection" to "keep-alive",
                "Accept" to "*/*"
            )
        )

    // DefaultDataSource wraps OkHttp for HTTP/HTTPS AND supports local file:// DVR recordings natively
    private val dataSourceFactory = DefaultDataSource.Factory(
        appContext,
        httpDataSourceFactory
    )

    // RAW / UHD / 4K HEVC & 50i/50p DVB-TS flags (omit FLAG_DETECT_ACCESS_UNITS to keep 1080i50 sports smooth)
    private val tsPayloadFlags =
        DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES or
            DefaultTsPayloadReaderFactory.FLAG_ENABLE_HDMV_DTS_AUDIO_STREAMS

    private val extractorsFactory = DefaultExtractorsFactory()
        .setConstantBitrateSeekingEnabled(true)
        .setTsExtractorFlags(tsPayloadFlags)
        .setTsExtractorTimestampSearchBytes(8 * 1024 * 1024)

    private val hlsExtractorFactory = DefaultHlsExtractorFactory(
        tsPayloadFlags,
        true
    )

    private val hlsFactory = HlsMediaSource.Factory(dataSourceFactory)
        .setExtractorFactory(hlsExtractorFactory)
        .setAllowChunklessPreparation(false)

    private val progressiveFactory = ProgressiveMediaSource.Factory(
        dataSourceFactory,
        extractorsFactory
    )

    private val defaultFactory = DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory)

    private val trackSelector: DefaultTrackSelector
    val player: ExoPlayer

    private var currentUrl: String = ""
    private var currentIsLive: Boolean = true
    private var isLowBandwidthMode: Boolean = false
    private var lowBandwidthUltraStepDown: Boolean = false
    private var hasPlayedSinceLoad: Boolean = false
    private val recentRebufferTimestamps = ArrayDeque<Long>()

    // Freeze / Stall Auto-Resume & Smart VOD Seek State
    private var isForeground: Boolean = true
    private var isUserPaused: Boolean = false
    private var isRecovering: Boolean = false
    private var lastKnownVodPositionMs: Long = 0L
    private var pendingVodSeekMs: Long = 0L
    private var vodSeekAttemptedCount: Int = 0
    private var postSeekGraceTicks: Int = 0
    private var lastWatchdogPositionMs: Long = -1L
    private var lastWatchdogBufferedPosMs: Long = -1L
    private var frozenTickCount: Int = 0
    private var bufferingTickCount: Int = 0
    private var autoReconnectAttempt: Int = 0
    private var isWatchdogRunning: Boolean = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    // Optional silent session refresh hook (wired by MainActivity to ping player_api.php on 403/repeated drops)
    private var sessionRefreshHook: (() -> Unit)? = null
    private var lastSessionRefreshMs: Long = 0L

    private val fallbackUrls = ArrayDeque<String>()
    private var streamToken: Long = 0L
    private var lastLoadStartMs: Long = 0L
    private var lastReportedFormatKey: String = ""
    private var attachedView: PlayerView? = null
    private var callback: Callback? = null

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            if (!isWatchdogRunning) return
            runPlaybackHealthCheck()
            if (isWatchdogRunning) {
                mainHandler.postDelayed(this, WATCHDOG_INTERVAL_MS)
            }
        }
    }

    init {
        val renderersFactory = DefaultRenderersFactory(appContext)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true)
            .setEnableAudioTrackPlaybackParams(false)
            .forceEnableMediaCodecAsynchronousQueueing()
            .setAllowedVideoJoiningTimeMs(5000L)

        // Lock live playback speed strictly to 1.0x to prevent sports micro-judder ("titreme")
        val liveSpeedControl = DefaultLivePlaybackSpeedControl.Builder()
            .setFallbackMinPlaybackSpeed(1.0f)
            .setFallbackMaxPlaybackSpeed(1.0f)
            .setMaxLiveOffsetErrorMsForUnitSpeed(60_000L)
            .build()

        // Fast 1.5s start + generous 12s-60s cushion + 96MB headroom for fluid 4K/HEVC Live & VOD playback
        val allocator = DefaultAllocator(true, 64 * 1024)
        val loadControl = DefaultLoadControl.Builder()
            .setAllocator(allocator)
            .setBufferDurationsMs(
                12_000, // minBufferMs (absorbs Wi-Fi/ISP jitter cleanly)
                60_000, // maxBufferMs (deep smooth lookahead for movies, series & HLS)
                1_500,  // bufferForPlaybackMs (fast initial zap)
                3_500   // bufferForPlaybackAfterRebufferMs (solid cushion after any hiccup)
            )
            .setTargetBufferBytes(96 * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBackBuffer(10_000, true)
            .build()

        trackSelector = DefaultTrackSelector(appContext)
        applyTrackSelectorParameters()

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        player = ExoPlayer.Builder(appContext, renderersFactory)
            .setLoadControl(loadControl)
            .setTrackSelector(trackSelector)
            .setLivePlaybackSpeedControl(liveSpeedControl)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setVideoScalingMode(C.VIDEO_SCALING_MODE_SCALE_TO_FIT)
            .setVideoChangeFrameRateStrategy(C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_ONLY_IF_SEAMLESS)
            .build()

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> {
                        callback?.onBufferingChanged(true)
                        if (hasPlayedSinceLoad && isLowBandwidthMode && currentIsLive) {
                            recordLowBandwidthRebuffer()
                        }
                    }
                    Player.STATE_READY -> {
                        // Two-stage VOD Resume: once container header & seek table are ready, jump smoothly to saved time
                        if (!currentIsLive && pendingVodSeekMs > 0L) {
                            val target = pendingVodSeekMs
                            pendingVodSeekMs = 0L
                            vodSeekAttemptedCount++
                            val dur = player.duration
                            val safeTarget = if (dur > 10_000L) {
                                target.coerceIn(0L, (dur - 4_000L).coerceAtLeast(0L))
                            } else {
                                target
                            }
                            if (safeTarget > 2_000L && abs(player.currentPosition - safeTarget) > 2_500L) {
                                lastKnownVodPositionMs = safeTarget
                                lastWatchdogPositionMs = safeTarget
                                postSeekGraceTicks = POST_SEEK_GRACE_SECONDS
                                bufferingTickCount = 0
                                frozenTickCount = 0
                                player.seekTo(safeTarget)
                                player.playWhenReady = true
                                return
                            }
                        }

                        hasPlayedSinceLoad = true
                        autoReconnectAttempt = 0
                        isRecovering = false
                        bufferingTickCount = 0
                        frozenTickCount = 0
                        lastWatchdogPositionMs = player.currentPosition.coerceAtLeast(0L)
                        lastWatchdogBufferedPosMs = player.bufferedPosition.coerceAtLeast(0L)
                        callback?.onBufferingChanged(false)
                        notifyVideoFormatIfAvailable()
                        if (player.playWhenReady) {
                            callback?.onPlayingStarted()
                        } else if (isForeground && !isUserPaused && currentUrl.isNotBlank()) {
                            // Unexpected pause (e.g. transient system audio glitch): resume automatically
                            player.playWhenReady = true
                            player.play()
                        }
                    }
                    Player.STATE_ENDED -> {
                        val activeTag = player.currentMediaItem?.localConfiguration?.tag as? Long
                        if (activeTag != null && activeTag != streamToken) return
                        if (currentUrl.isBlank()) return

                        if (currentIsLive) {
                            triggerAutoRecovery("Yayın kesildi, otomatik devam ediliyor...")
                        } else {
                            val dur = player.duration
                            val pos = maxOf(player.currentPosition.coerceAtLeast(0L), lastKnownVodPositionMs)
                            val isLocalFile = currentUrl.startsWith("file://", ignoreCase = true)
                            val endedPrematurely = !isLocalFile && dur > 30_000L && pos > 0L && pos < dur - 15_000L
                            if (endedPrematurely && isForeground && !isUserPaused) {
                                lastKnownVodPositionMs = pos
                                triggerAutoRecovery("Yayın kesildi, kaldığı yerden devam ediliyor...")
                            } else {
                                stopWatchdog()
                                callback?.onBufferingChanged(false)
                                callback?.onPlaybackEnded()
                            }
                        }
                    }
                    Player.STATE_IDLE -> {
                        if (!isRecovering && pendingRetryRunnable == null) {
                            callback?.onBufferingChanged(false)
                        }
                    }
                }
            }

            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                if (!playWhenReady &&
                    isForeground &&
                    !isUserPaused &&
                    currentUrl.isNotBlank() &&
                    reason != Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST
                ) {
                    // System/audio-focus transient interruption while app is open: auto-resume shortly
                    mainHandler.postDelayed({
                        if (isForeground &&
                            !isUserPaused &&
                            currentUrl.isNotBlank() &&
                            !player.playWhenReady &&
                            player.playbackState == Player.STATE_READY
                        ) {
                            player.playWhenReady = true
                            player.play()
                        }
                    }, 900L)
                }
            }

            override fun onVideoSizeChanged(videoSize: VideoSize) {
                notifyVideoFormatIfAvailable()
            }

            override fun onTracksChanged(tracks: Tracks) {
                notifyVideoFormatIfAvailable()
            }

            override fun onPlayerError(error: PlaybackException) {
                val activeTag = player.currentMediaItem?.localConfiguration?.tag as? Long
                if (activeTag != null && activeTag != streamToken) return
                val causeMsg = error.cause?.message.orEmpty()
                if (causeMsg.contains("Canceled", ignoreCase = true) &&
                    (SystemClock.elapsedRealtime() - lastLoadStartMs) < 350L
                ) {
                    return
                }
                if (currentUrl.isBlank()) return

                if (!currentIsLive && player.currentPosition > 1000L) {
                    lastKnownVodPositionMs = player.currentPosition
                }

                // Local file corruption cannot be fixed by network reconnect
                if (currentUrl.startsWith("file://", ignoreCase = true)) {
                    stopWatchdog()
                    callback?.onBufferingChanged(false)
                    callback?.onPlaybackError("Kayıt dosyası oynatılamadı (${error.errorCodeName}).")
                    return
                }

                if (!isForeground || isUserPaused) return

                // If a remote VOD server rejects HTTP Range seeking after ready-then-seek, fall back cleanly to 00:00
                if (!currentIsLive && !hasPlayedSinceLoad && (pendingVodSeekMs > 0L || vodSeekAttemptedCount > 0)) {
                    pendingVodSeekMs = 0L
                    lastKnownVodPositionMs = 0L
                    vodSeekAttemptedCount = 0
                    triggerAutoRecovery(
                        reason = "Kaldığı saniyeye atlanamadı, baştan başlatılıyor...",
                        keepPrimaryUrlFirst = true,
                        forceEvictPool = true
                    )
                    return
                }

                val httpCode = extractHttpStatusCode(error)
                val isSlotOrAuthError = httpCode in listOf(401, 403, 429, 458, 502, 503, 504)
                val isDecoderError =
                    error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_DECODING_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED

                if (isSlotOrAuthError) {
                    // 1-connection IPTV slot busy or session needs refresh: ping Xtream auth & retry primary URL after grace delay
                    triggerSilentSessionRefresh()
                    triggerAutoRecovery(
                        reason = "Sunucu bağlantısı yenileniyor...",
                        keepPrimaryUrlFirst = autoReconnectAttempt == 0,
                        minDelayMs = 700L,
                        forceEvictPool = true
                    )
                } else if (isDecoderError) {
                    flushVideoSurfaceForCleanDecode()
                    triggerAutoRecovery(
                        reason = "Görüntü çözücü yenileniyor...",
                        keepPrimaryUrlFirst = true,
                        minDelayMs = 450L,
                        forceEvictPool = false
                    )
                } else {
                    triggerAutoRecovery(
                        reason = "Yayın kesildi, otomatik bağlanıyor...",
                        forceEvictPool = true
                    )
                }
            }
        })

        registerNetworkRecoveryCallback()
    }

    fun setSessionRefreshHook(hook: (() -> Unit)?) {
        sessionRefreshHook = hook
    }

    private fun triggerSilentSessionRefresh() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastSessionRefreshMs < SESSION_REFRESH_MIN_INTERVAL_MS) return
        lastSessionRefreshMs = now
        sessionRefreshHook?.invoke()
    }

    private fun extractHttpStatusCode(error: PlaybackException): Int? {
        var cur: Throwable? = error.cause
        var depth = 0
        while (cur != null && depth < 5) {
            if (cur is HttpDataSource.InvalidResponseCodeException) {
                return cur.responseCode
            }
            cur = cur.cause
            depth++
        }
        return null
    }

    private fun flushVideoSurfaceForCleanDecode() {
        val view = attachedView
        if (view != null) {
            PlayerView.switchTargetView(player, view, null)
            PlayerView.switchTargetView(player, null, view)
        }
    }

    private fun registerNetworkRecoveryCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
        try {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    mainHandler.post {
                        if (!isForeground || isUserPaused || currentUrl.isBlank()) return@post
                        val needsKick = isRecovering ||
                            pendingRetryRunnable != null ||
                            player.playerError != null ||
                            player.playbackState != Player.STATE_READY ||
                            !player.isPlaying
                        if (needsKick) {
                            autoReconnectAttempt = 0
                            reconnectImmediately("İnternet geldi, yayın devam ediyor...", forceEvictPool = true)
                        }
                    }
                }
            }
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (_: Throwable) {
            // Safely ignore on restricted TV firmware
        }
    }

    private fun startWatchdog() {
        if (isWatchdogRunning) return
        isWatchdogRunning = true
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.postDelayed(watchdogRunnable, WATCHDOG_INTERVAL_MS)
    }

    private fun stopWatchdog() {
        isWatchdogRunning = false
        mainHandler.removeCallbacks(watchdogRunnable)
        bufferingTickCount = 0
        frozenTickCount = 0
        postSeekGraceTicks = 0
        lastWatchdogPositionMs = -1L
        lastWatchdogBufferedPosMs = -1L
    }

    /**
     * 1-second playback health monitor: recovers true freezes & dropped connections while NEVER
     * killing a Movie/Series that is actively downloading or seeking to a resumed timestamp.
     */
    private fun runPlaybackHealthCheck() {
        if (!isForeground || isUserPaused || currentUrl.isBlank()) return
        if (pendingRetryRunnable != null) return

        val state = player.playbackState
        val pos = player.currentPosition.coerceAtLeast(0L)
        val bufPos = player.bufferedPosition.coerceAtLeast(0L)
        val totalBuf = player.totalBufferedDuration.coerceAtLeast(0L)

        if (!currentIsLive && pos > 1000L && pendingVodSeekMs == 0L) {
            lastKnownVodPositionMs = pos
        }

        if (postSeekGraceTicks > 0) {
            postSeekGraceTicks--
            if (state == Player.STATE_READY && pos > 0L) {
                lastWatchdogPositionMs = pos
            }
            lastWatchdogBufferedPosMs = bufPos
            return
        }

        when (state) {
            Player.STATE_BUFFERING -> {
                frozenTickCount = 0
                // If buffer is actively growing, data IS flowing — do not falsely kill the stream!
                val bufferIsAdvancing = lastWatchdogBufferedPosMs >= 0L &&
                    bufPos > lastWatchdogBufferedPosMs + 250L
                lastWatchdogBufferedPosMs = bufPos

                if (bufferIsAdvancing && totalBuf > 0L) {
                    bufferingTickCount = (bufferingTickCount - 1).coerceAtLeast(0)
                    return
                }

                bufferingTickCount++
                val threshold = when {
                    !currentIsLive && !hasPlayedSinceLoad -> VOD_INITIAL_BUFFER_STALL_SECONDS
                    !currentIsLive -> VOD_BUFFER_STALL_SECONDS
                    !hasPlayedSinceLoad -> LIVE_INITIAL_BUFFER_STALL_SECONDS
                    else -> LIVE_BUFFER_STALL_SECONDS
                }
                if (bufferingTickCount >= threshold) {
                    if (!currentIsLive && !hasPlayedSinceLoad && (pendingVodSeekMs > 0L || vodSeekAttemptedCount > 0)) {
                        // Resuming at a deep timestamp timed out: try starting cleanly from 00:00
                        pendingVodSeekMs = 0L
                        lastKnownVodPositionMs = 0L
                        vodSeekAttemptedCount = 0
                        triggerAutoRecovery(
                            reason = "Film baştan başlatılıyor...",
                            keepPrimaryUrlFirst = true,
                            forceEvictPool = true
                        )
                    } else {
                        triggerAutoRecovery(
                            reason = "Yayın dondu, otomatik yeniden bağlanıyor...",
                            forceEvictPool = true
                        )
                    }
                }
            }

            Player.STATE_READY -> {
                bufferingTickCount = 0
                lastWatchdogBufferedPosMs = bufPos
                if (!player.playWhenReady) {
                    // User did NOT pause — resume automatically
                    player.playWhenReady = true
                    player.play()
                    return
                }
                if (lastWatchdogPositionMs >= 0L && abs(pos - lastWatchdogPositionMs) < 50L) {
                    frozenTickCount++
                    if (frozenTickCount >= READY_FREEZE_SECONDS) {
                        triggerAutoRecovery(
                            reason = "Görüntü dondu, otomatik devam ediliyor...",
                            forceEvictPool = true
                        )
                    }
                } else {
                    frozenTickCount = 0
                    lastWatchdogPositionMs = pos
                    if (isRecovering) {
                        isRecovering = false
                        autoReconnectAttempt = 0
                    }
                }
            }

            Player.STATE_IDLE -> {
                triggerAutoRecovery(
                    reason = "Bağlantı koptu, otomatik bağlanıyor...",
                    forceEvictPool = true
                )
            }

            Player.STATE_ENDED -> {
                if (currentIsLive) {
                    triggerAutoRecovery(
                        reason = "Canlı yayın koptu, otomatik bağlanıyor...",
                        forceEvictPool = true
                    )
                }
            }
        }
    }

    /**
     * Called when MainActivity returns to foreground. Immediately resumes whatever was playing on screen.
     */
    fun onAppForeground() {
        isForeground = true
        if (currentUrl.isBlank() || isUserPaused) return
        startWatchdog()
        if (currentIsLive) {
            // Re-sync live stream immediately so screen never stays frozen on stale buffered frame
            autoReconnectAttempt = 0
            reconnectImmediately("Canlı yayın devam ediyor...", forceEvictPool = true)
        } else {
            if (player.playbackState == Player.STATE_READY && player.playerError == null) {
                player.playWhenReady = true
                player.play()
            } else {
                autoReconnectAttempt = 0
                reconnectImmediately("Yayın kaldığı yerden devam ediyor...", forceEvictPool = false)
            }
        }
    }

    /**
     * Called when MainActivity goes to background. Saves VOD position & pauses cleanly without losing currentUrl.
     */
    fun onAppBackground() {
        isForeground = false
        stopWatchdog()
        cancelPendingRetry()
        if (!currentIsLive && player.currentPosition > 1000L && pendingVodSeekMs == 0L) {
            lastKnownVodPositionMs = player.currentPosition
        }
        player.pause()
    }

    fun isLowBandwidthEnabled(): Boolean = isLowBandwidthMode

    /**
     * Toggles Low-Bandwidth / Data Saver mode instantaneously without recreating ExoPlayer.
     * Drops adaptive video streams to smooth 720p/SD low-bitrate variants to eliminate buffering stalls.
     */
    fun setLowBandwidthMode(enabled: Boolean) {
        if (isLowBandwidthMode == enabled) return
        isLowBandwidthMode = enabled
        lowBandwidthUltraStepDown = false
        recentRebufferTimestamps.clear()
        applyTrackSelectorParameters()
    }

    private fun applyTrackSelectorParameters() {
        val builder = trackSelector.buildUponParameters()
            .setTunnelingEnabled(false)
            .setExceedVideoConstraintsIfNecessary(true)
            .setExceedRendererCapabilitiesIfNecessary(true)
            .setExceedAudioConstraintsIfNecessary(true)
            .setAllowVideoMixedMimeTypeAdaptiveness(true)
            .setAllowVideoMixedDecoderSupportAdaptiveness(true)
            .setAllowVideoNonSeamlessAdaptiveness(true)
            .setAllowAudioMixedMimeTypeAdaptiveness(true)
            .setAllowAudioMixedSampleRateAdaptiveness(true)
            .setAllowAudioMixedChannelCountAdaptiveness(true)
            .setAllowAudioMixedDecoderSupportAdaptiveness(true)

        if (isLowBandwidthMode) {
            if (lowBandwidthUltraStepDown) {
                builder
                    .setForceLowestBitrate(true)
                    .setMaxVideoSize(854, 480)
                    .setMaxVideoBitrate(950_000)
                    .setMaxVideoFrameRate(30)
            } else {
                builder
                    .setForceLowestBitrate(true)
                    .setMaxVideoSize(1280, 720)
                    .setMaxVideoBitrate(1_800_000)
                    .setMaxVideoFrameRate(30)
            }
        } else {
            builder
                .setForceLowestBitrate(false)
                .setMaxVideoSize(Int.MAX_VALUE, Int.MAX_VALUE)
                .setMaxVideoBitrate(Int.MAX_VALUE)
                .setMaxVideoFrameRate(Int.MAX_VALUE)
        }
        trackSelector.setParameters(builder.build())
    }

    private fun recordLowBandwidthRebuffer() {
        val now = SystemClock.elapsedRealtime()
        recentRebufferTimestamps.addLast(now)
        while (recentRebufferTimestamps.isNotEmpty() && now - recentRebufferTimestamps.first() > 25_000L) {
            recentRebufferTimestamps.removeFirst()
        }
        if (recentRebufferTimestamps.size >= 2 && !lowBandwidthUltraStepDown) {
            lowBandwidthUltraStepDown = true
            applyTrackSelectorParameters()
            callback?.onLowBandwidthStepDown("Düşük internet modu: Kalite otomatik düşürüldü (SD).")
            val clean = currentUrl.substringBefore('?')
            if (clean.endsWith(".ts", ignoreCase = true) && fallbackUrls.any { it.contains(".m3u8", true) }) {
                val hlsUrl = fallbackUrls.first { it.contains(".m3u8", true) }
                fallbackUrls.remove(hlsUrl)
                scheduleRetry(streamToken, 250L, hlsUrl, 0L, forceEvictPool = false)
            }
        }
    }

    fun setCallback(cb: Callback?) {
        callback = cb
        if (cb != null) {
            lastReportedFormatKey = ""
            notifyVideoFormatIfAvailable()
        }
    }

    fun attachToView(newView: PlayerView?) {
        if (attachedView === newView) return
        PlayerView.switchTargetView(player, attachedView, newView)
        attachedView = newView
    }

    fun playStream(
        url: String,
        isLive: Boolean,
        forceRestart: Boolean = false,
        startPositionMs: Long = 0L
    ) {
        if (url.isBlank()) return
        isUserPaused = false
        val isHealthySameStream = !forceRestart &&
            startPositionMs <= 0L &&
            url == currentUrl &&
            !isRecovering &&
            bufferingTickCount < 2 &&
            frozenTickCount < 2 &&
            player.playbackState != Player.STATE_IDLE &&
            player.playbackState != Player.STATE_ENDED &&
            player.playerError == null

        if (isHealthySameStream) {
            player.playWhenReady = true
            player.play()
            startWatchdog()
            lastReportedFormatKey = ""
            notifyVideoFormatIfAvailable()
            return
        }

        val switchingModeOrHost = currentUrl.isNotBlank() && (currentIsLive != isLive)
        cancelPendingRetry()
        streamToken++
        currentUrl = url
        currentIsLive = isLive
        hasPlayedSinceLoad = false
        isRecovering = false
        lowBandwidthUltraStepDown = false
        recentRebufferTimestamps.clear()
        applyTrackSelectorParameters()
        lastReportedFormatKey = ""
        autoReconnectAttempt = 0
        bufferingTickCount = 0
        frozenTickCount = 0
        postSeekGraceTicks = 0
        vodSeekAttemptedCount = 0
        lastWatchdogPositionMs = -1L
        lastWatchdogBufferedPosMs = -1L
        lastKnownVodPositionMs = if (isLive) 0L else startPositionMs.coerceAtLeast(0L)
        pendingVodSeekMs = 0L

        // When Low-Bandwidth Mode is ON and we have a live .ts URL, try adaptive .m3u8 first with .ts fallback
        val effectiveUrl = if (isLowBandwidthMode && isLive && url.substringBefore('?').endsWith(".ts", true)) {
            val clean = url.substringBefore('?')
            val query = if (url.contains('?')) "?" + url.substringAfter('?') else ""
            val hlsPreferred = clean.dropLast(3) + ".m3u8$query"
            fallbackUrls.clear()
            fallbackUrls.addLast(url)
            hlsPreferred
        } else {
            rebuildFallbackQueue(url, isLive)
            url
        }

        // Switching between Movies/Series and Live TV: flush video surface & allow 220ms IPTV slot release
        abortPreviousStreamSockets(evictPool = switchingModeOrHost)
        if (switchingModeOrHost) {
            flushVideoSurfaceForCleanDecode()
            scheduleRetry(streamToken, 220L, effectiveUrl, lastKnownVodPositionMs, forceEvictPool = false)
        } else {
            loadIntoReusedPlayer(effectiveUrl, lastKnownVodPositionMs)
            if (isForeground) {
                startWatchdog()
            }
        }
    }

    fun retryCurrent() {
        if (currentUrl.isNotBlank()) {
            isUserPaused = false
            autoReconnectAttempt = 0
            triggerSilentSessionRefresh()
            reconnectImmediately("Yeniden bağlanıyor...", forceEvictPool = true)
        }
    }

    fun togglePlayPause(): Boolean {
        return if (player.isPlaying) {
            isUserPaused = true
            cancelPendingRetry()
            player.pause()
            false
        } else {
            isUserPaused = false
            if (currentUrl.isNotBlank() &&
                (player.playbackState == Player.STATE_IDLE || player.playerError != null)
            ) {
                reconnectImmediately("Yayın devam ediyor...", forceEvictPool = true)
            } else {
                player.playWhenReady = true
                player.play()
                if (isForeground && currentUrl.isNotBlank()) startWatchdog()
            }
            true
        }
    }

    fun seekByMs(deltaMs: Long): Long {
        if (currentIsLive) return 0L
        val target = (player.currentPosition + deltaMs).coerceAtLeast(0L)
        val dur = player.duration
        val clamped = if (dur > 0) target.coerceAtMost(dur) else target
        pendingVodSeekMs = 0L
        lastKnownVodPositionMs = clamped
        lastWatchdogPositionMs = clamped
        postSeekGraceTicks = POST_SEEK_GRACE_SECONDS
        bufferingTickCount = 0
        frozenTickCount = 0
        player.seekTo(clamped)
        return clamped
    }

    fun seekToMs(positionMs: Long) {
        if (currentIsLive) return
        val dur = player.duration
        val clamped = if (dur > 0) positionMs.coerceIn(0L, dur) else positionMs.coerceAtLeast(0L)
        pendingVodSeekMs = 0L
        lastKnownVodPositionMs = clamped
        lastWatchdogPositionMs = clamped
        postSeekGraceTicks = POST_SEEK_GRACE_SECONDS
        bufferingTickCount = 0
        frozenTickCount = 0
        player.seekTo(clamped)
    }

    fun currentPositionMs(): Long {
        if (!currentIsLive && pendingVodSeekMs > 0L) return pendingVodSeekMs
        return player.currentPosition.coerceAtLeast(0L)
    }

    fun durationMs(): Long = player.duration.coerceAtLeast(0L)

    fun stopPlayback() {
        stopWatchdog()
        cancelPendingRetry()
        streamToken++
        currentUrl = ""
        isUserPaused = false
        isRecovering = false
        hasPlayedSinceLoad = false
        lastKnownVodPositionMs = 0L
        pendingVodSeekMs = 0L
        vodSeekAttemptedCount = 0
        lastReportedFormatKey = ""
        fallbackUrls.clear()
        autoReconnectAttempt = 0
        abortPreviousStreamSockets(evictPool = false)
    }

    fun release() {
        stopWatchdog()
        cancelPendingRetry()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                val cb = networkCallback
                if (cb != null) {
                    val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                    cm?.unregisterNetworkCallback(cb)
                }
            } catch (_: Throwable) {
                // Ignore
            }
            networkCallback = null
        }
        abortPreviousStreamSockets(evictPool = true)
        attachedView?.player = null
        attachedView = null
        player.release()
    }

    private fun notifyVideoFormatIfAvailable() {
        val vf = player.videoFormat ?: return
        val w = if (vf.width > 0) vf.width else player.videoSize.width
        val h = if (vf.height > 0) vf.height else player.videoSize.height
        if (w <= 0 || h <= 0) return
        val fps = vf.frameRate
        val mime = vf.sampleMimeType.orEmpty()
        val codecs = vf.codecs.orEmpty()
        val codecLabel = when {
            mime == MimeTypes.VIDEO_H265 ||
                codecs.startsWith("hev", ignoreCase = true) ||
                codecs.startsWith("hvc", ignoreCase = true) -> "HEVC"
            mime == MimeTypes.VIDEO_AV1 -> "AV1"
            mime == MimeTypes.VIDEO_VP9 -> "VP9"
            mime == MimeTypes.VIDEO_H264 -> "H.264"
            mime == MimeTypes.VIDEO_MPEG2 -> "MPEG2"
            else -> ""
        }
        val key = "${w}x${h}@${fps}_$codecLabel"
        if (key == lastReportedFormatKey) return
        lastReportedFormatKey = key
        callback?.onVideoFormatChanged(w, h, fps, codecLabel)
    }

    private fun rebuildFallbackQueue(url: String, isLive: Boolean) {
        fallbackUrls.clear()
        val clean = url.substringBefore('?')
        if (clean.startsWith("file://", ignoreCase = true)) return
        val query = if (url.contains('?')) "?" + url.substringAfter('?') else ""

        // Support catch-up timeshift .ts <-> .m3u8 fallback too
        if (!isLive && clean.contains("/timeshift/", ignoreCase = true)) {
            if (clean.endsWith(".ts", ignoreCase = true)) {
                fallbackUrls.addLast(clean.dropLast(3) + ".m3u8$query")
            } else if (clean.endsWith(".m3u8", ignoreCase = true)) {
                fallbackUrls.addLast(clean.dropLast(5) + ".ts$query")
            }
            return
        }

        if (!isLive) return
        when {
            clean.endsWith(".ts", ignoreCase = true) -> {
                val base = clean.dropLast(3)
                fallbackUrls.addLast("$base.m3u8$query")
                if (clean.contains("/live/", ignoreCase = true)) {
                    fallbackUrls.addLast("$base$query")
                }
            }
            clean.endsWith(".m3u8", ignoreCase = true) -> {
                val base = clean.dropLast(5)
                fallbackUrls.addLast("$base.ts$query")
            }
            clean.contains("/live/", ignoreCase = true) -> {
                fallbackUrls.addLast("$clean.ts$query")
                fallbackUrls.addLast("$clean.m3u8$query")
            }
        }
    }

    private fun reconnectImmediately(reason: String, forceEvictPool: Boolean) {
        if (currentUrl.isBlank()) return
        cancelPendingRetry()
        isRecovering = true
        bufferingTickCount = 0
        frozenTickCount = 0
        lastWatchdogPositionMs = -1L
        lastWatchdogBufferedPosMs = -1L
        val resumePos = if (currentIsLive) {
            0L
        } else {
            val livePos = player.currentPosition.coerceAtLeast(0L)
            if (livePos > 1000L && pendingVodSeekMs == 0L) livePos else lastKnownVodPositionMs
        }
        rebuildFallbackQueue(currentUrl, currentIsLive)
        callback?.onAutoRecovering(1, reason)
        abortPreviousStreamSockets(evictPool = forceEvictPool)
        loadIntoReusedPlayer(currentUrl, resumePos)
        if (isForeground) {
            startWatchdog()
        }
    }

    /**
     * Continuous automatic recovery for BOTH Live TV and Movies/Series:
     * handles 1-connection IPTV slot release, refreshes Xtream session silently after repeated drops,
     * flushes wedged MediaCodec surfaces on every 3rd attempt, and preserves exact VOD position.
     */
    private fun triggerAutoRecovery(
        reason: String,
        keepPrimaryUrlFirst: Boolean = false,
        minDelayMs: Long = 0L,
        forceEvictPool: Boolean = true
    ) {
        if (!isForeground || isUserPaused || currentUrl.isBlank()) return
        val tokenAtFailure = streamToken
        isRecovering = true
        bufferingTickCount = 0
        frozenTickCount = 0
        lastWatchdogPositionMs = -1L
        lastWatchdogBufferedPosMs = -1L
        autoReconnectAttempt++

        if (autoReconnectAttempt == 2 || autoReconnectAttempt % 4 == 0) {
            triggerSilentSessionRefresh()
        }
        if (autoReconnectAttempt % 3 == 0) {
            flushVideoSurfaceForCleanDecode()
        }

        val resumePos = if (currentIsLive) {
            0L
        } else {
            val livePos = player.currentPosition.coerceAtLeast(0L)
            if (livePos > 1000L && pendingVodSeekMs == 0L) {
                lastKnownVodPositionMs = livePos
                livePos
            } else {
                lastKnownVodPositionMs
            }
        }

        val targetUrl = if (keepPrimaryUrlFirst) {
            currentUrl
        } else if (fallbackUrls.isNotEmpty()) {
            fallbackUrls.removeFirst()
        } else {
            rebuildFallbackQueue(currentUrl, currentIsLive)
            currentUrl
        }

        val baseDelayMs = when (autoReconnectAttempt) {
            1 -> 350L
            2 -> 800L
            3 -> 1500L
            4 -> 2200L
            else -> 3200L
        }
        val delayMs = maxOf(baseDelayMs, minDelayMs)

        callback?.onAutoRecovering(autoReconnectAttempt, reason)
        scheduleRetry(tokenAtFailure, delayMs, targetUrl, resumePos, forceEvictPool = forceEvictPool)
    }

    private fun scheduleRetry(
        expectedToken: Long,
        delayMs: Long,
        targetUrl: String,
        resumePositionMs: Long,
        forceEvictPool: Boolean
    ) {
        cancelPendingRetry()
        callback?.onBufferingChanged(true)
        val runnable = Runnable {
            pendingRetryRunnable = null
            if (streamToken != expectedToken || currentUrl.isBlank() || !isForeground || isUserPaused) {
                return@Runnable
            }
            abortPreviousStreamSockets(evictPool = forceEvictPool)
            loadIntoReusedPlayer(targetUrl, resumePositionMs)
            startWatchdog()
        }
        pendingRetryRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun cancelPendingRetry() {
        pendingRetryRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRetryRunnable = null
    }

    private fun abortPreviousStreamSockets(evictPool: Boolean) {
        player.stop()
        player.clearMediaItems()
        playerOkHttpClient.dispatcher.cancelAll()
        if (evictPool) {
            playerOkHttpClient.connectionPool.evictAll()
        }
    }

    private fun loadIntoReusedPlayer(url: String, startPositionMs: Long = 0L) {
        lastLoadStartMs = SystemClock.elapsedRealtime()
        bufferingTickCount = 0
        frozenTickCount = 0
        lastWatchdogPositionMs = -1L
        lastWatchdogBufferedPosMs = -1L
        callback?.onBufferingChanged(true)
        val mediaSource = buildMediaSource(url, streamToken)
        val cleanLower = url.substringBefore('?').lowercase()
        val isAdaptiveHlsOrDash = cleanLower.contains(".m3u8") || cleanLower.contains(".mpd")

        if (!currentIsLive && startPositionMs > 2_000L) {
            if (isAdaptiveHlsOrDash || cleanLower.startsWith("file://")) {
                // HLS/DASH & local files seek directly by segment/index cleanly
                pendingVodSeekMs = 0L
                postSeekGraceTicks = POST_SEEK_GRACE_SECONDS
                player.setMediaSource(mediaSource, startPositionMs)
            } else {
                // Two-stage Progressive HTTP VOD Resume: open byte-0 header first, then seek smoothly on STATE_READY
                pendingVodSeekMs = startPositionMs
                postSeekGraceTicks = POST_SEEK_GRACE_SECONDS
                player.setMediaSource(mediaSource, true)
            }
        } else {
            pendingVodSeekMs = 0L
            player.setMediaSource(mediaSource, true)
        }
        player.prepare()
        player.playWhenReady = true
    }

    private fun buildMediaSource(url: String, token: Long): MediaSource {
        val clean = url.substringBefore('?').lowercase()
        val itemBuilder = MediaItem.Builder()
            .setUri(Uri.parse(url))
            .setTag(token)

        if (currentIsLive) {
            itemBuilder.setLiveConfiguration(
                MediaItem.LiveConfiguration.Builder()
                    .setMinPlaybackSpeed(1.0f)
                    .setMaxPlaybackSpeed(1.0f)
                    .build()
            )
        }

        val mediaItem = itemBuilder.build()
        return when {
            clean.startsWith("file://") ->
                progressiveFactory.createMediaSource(mediaItem)
            clean.endsWith(".m3u8") || clean.contains(".m3u8") ->
                hlsFactory.createMediaSource(mediaItem)
            clean.endsWith(".mpd") || clean.contains(".mpd") ->
                defaultFactory.createMediaSource(mediaItem)
            clean.endsWith(".ts") || clean.endsWith(".m2ts") ||
                clean.endsWith(".mp4") || clean.endsWith(".mkv") ||
                clean.endsWith(".mp3") || clean.endsWith(".aac") ->
                progressiveFactory.createMediaSource(mediaItem)
            currentIsLive && clean.contains("/live/") ->
                progressiveFactory.createMediaSource(mediaItem)
            else -> defaultFactory.createMediaSource(mediaItem)
        }
    }

    companion object {
        private const val WATCHDOG_INTERVAL_MS = 1000L
        private const val LIVE_INITIAL_BUFFER_STALL_SECONDS = 10
        private const val LIVE_BUFFER_STALL_SECONDS = 5
        private const val VOD_INITIAL_BUFFER_STALL_SECONDS = 25
        private const val VOD_BUFFER_STALL_SECONDS = 10
        private const val READY_FREEZE_SECONDS = 4
        private const val POST_SEEK_GRACE_SECONDS = 12
        private const val SESSION_REFRESH_MIN_INTERVAL_MS = 12_000L
    }
}
