package com.smarterspro.androidtv.player

import android.content.Context
import android.net.Uri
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

/**
 * Reusable Singleton Media3 ExoPlayer engine tuned for Android TV Live Sports, RAW, 4K UHD, HEVC,
 * Catch-up Timeshift, Local DVR Recordings, and Automatic Low-Bandwidth Mode:
 * - Hardware MediaCodec decoding + asynchronous buffer queueing + FFmpeg audio fallback (AC3/EAC3/MP2/DTS).
 * - Locked 1.0x live playback speed + disabled AudioTrackPlaybackParams (zero sports judder/titreme).
 * - Low-Bandwidth Mode: dynamically caps adaptive bitrate/resolution/fps, prefers adaptive HLS when available,
 *   and steps down automatically on repeated rebuffers so slow connections play without freezing.
 * - Supports both HTTP IPTV streams and local file:// DVR recordings cleanly.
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
        fun onPlaybackEnded() = Unit
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingRetryRunnable: Runnable? = null

    private val httpDataSourceFactory = OkHttpDataSource.Factory(playerOkHttpClient)
        .setUserAgent("IPTVSmartersPro/4.0 (Android TV)")
        .setDefaultRequestProperties(
            mapOf(
                "Connection" to "close",
                "Accept" to "*/*"
            )
        )

    // DefaultDataSource wraps OkHttp for HTTP/HTTPS AND supports local file:// DVR recordings natively
    private val dataSourceFactory = DefaultDataSource.Factory(
        context.applicationContext,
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

    private val fallbackUrls = ArrayDeque<String>()
    private var transientRetryCount: Int = 0
    private var streamToken: Long = 0L
    private var lastLoadStartMs: Long = 0L
    private var lastReportedFormatKey: String = ""
    private var attachedView: PlayerView? = null
    private var callback: Callback? = null

    init {
        val renderersFactory = DefaultRenderersFactory(context.applicationContext)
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

        // Fast zap start (1500ms) + steady 4500ms live jitter absorption + 64MB allocator headroom for 4K/RAW
        val allocator = DefaultAllocator(true, 64 * 1024)
        val loadControl = DefaultLoadControl.Builder()
            .setAllocator(allocator)
            .setBufferDurationsMs(
                4500,  // minBufferMs
                40000, // maxBufferMs
                1500,  // bufferForPlaybackMs
                2500   // bufferForPlaybackAfterRebufferMs
            )
            .setTargetBufferBytes(64 * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBackBuffer(5000, false)
            .build()

        trackSelector = DefaultTrackSelector(context.applicationContext)
        applyTrackSelectorParameters()

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        player = ExoPlayer.Builder(context.applicationContext, renderersFactory)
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
                        hasPlayedSinceLoad = true
                        transientRetryCount = 0
                        callback?.onBufferingChanged(false)
                        notifyVideoFormatIfAvailable()
                        if (player.playWhenReady) {
                            callback?.onPlayingStarted()
                        }
                    }
                    Player.STATE_ENDED -> {
                        val activeTag = player.currentMediaItem?.localConfiguration?.tag as? Long
                        if (activeTag != null && activeTag != streamToken) return
                        if (currentIsLive && currentUrl.isNotBlank()) {
                            handleLiveStreamRecovery("Bağlantı koptu")
                        } else {
                            callback?.onBufferingChanged(false)
                            callback?.onPlaybackEnded()
                        }
                    }
                    Player.STATE_IDLE -> callback?.onBufferingChanged(false)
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
                    (SystemClock.elapsedRealtime() - lastLoadStartMs) < 300L
                ) {
                    return
                }
                if (currentIsLive && currentUrl.isNotBlank()) {
                    handleLiveStreamRecovery(error.errorCodeName)
                } else if (!currentIsLive && fallbackUrls.isNotEmpty()) {
                    // Catch-up timeshift URLs can also retry .ts <-> .m3u8
                    val alt = fallbackUrls.removeFirst()
                    scheduleRetry(streamToken, 300L, alt)
                } else {
                    callback?.onBufferingChanged(false)
                    callback?.onPlaybackError("Yayın oynatılamadı (${error.errorCodeName}).")
                }
            }
        })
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
            // If currently on fixed .ts, switch to adaptive .m3u8 variant if available
            val clean = currentUrl.substringBefore('?')
            if (clean.endsWith(".ts", ignoreCase = true) && fallbackUrls.any { it.contains(".m3u8", true) }) {
                val hlsUrl = fallbackUrls.first { it.contains(".m3u8", true) }
                fallbackUrls.remove(hlsUrl)
                scheduleRetry(streamToken, 250L, hlsUrl)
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
        if (!forceRestart &&
            startPositionMs <= 0L &&
            url == currentUrl &&
            player.playbackState != Player.STATE_IDLE &&
            player.playbackState != Player.STATE_ENDED &&
            player.playerError == null
        ) {
            player.playWhenReady = true
            lastReportedFormatKey = ""
            notifyVideoFormatIfAvailable()
            return
        }
        cancelPendingRetry()
        streamToken++
        currentUrl = url
        currentIsLive = isLive
        hasPlayedSinceLoad = false
        lowBandwidthUltraStepDown = false
        recentRebufferTimestamps.clear()
        applyTrackSelectorParameters()
        lastReportedFormatKey = ""
        transientRetryCount = 0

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

        abortPreviousStreamSockets()
        loadIntoReusedPlayer(effectiveUrl, if (isLive) 0L else startPositionMs.coerceAtLeast(0L))
    }

    fun retryCurrent() {
        if (currentUrl.isNotBlank()) {
            cancelPendingRetry()
            streamToken++
            hasPlayedSinceLoad = false
            lastReportedFormatKey = ""
            transientRetryCount = 0
            rebuildFallbackQueue(currentUrl, currentIsLive)
            abortPreviousStreamSockets()
            loadIntoReusedPlayer(currentUrl)
        }
    }

    fun togglePlayPause(): Boolean {
        return if (player.isPlaying) {
            player.pause()
            false
        } else {
            player.play()
            true
        }
    }

    fun seekByMs(deltaMs: Long): Long {
        if (currentIsLive) return 0L
        val target = (player.currentPosition + deltaMs).coerceAtLeast(0L)
        val dur = player.duration
        val clamped = if (dur > 0) target.coerceAtMost(dur) else target
        player.seekTo(clamped)
        return clamped
    }

    fun seekToMs(positionMs: Long) {
        if (currentIsLive) return
        val dur = player.duration
        val clamped = if (dur > 0) positionMs.coerceIn(0L, dur) else positionMs.coerceAtLeast(0L)
        player.seekTo(clamped)
    }

    fun currentPositionMs(): Long = player.currentPosition.coerceAtLeast(0L)

    fun durationMs(): Long = player.duration.coerceAtLeast(0L)

    fun stopPlayback() {
        cancelPendingRetry()
        streamToken++
        currentUrl = ""
        hasPlayedSinceLoad = false
        lastReportedFormatKey = ""
        fallbackUrls.clear()
        transientRetryCount = 0
        abortPreviousStreamSockets()
    }

    fun release() {
        cancelPendingRetry()
        abortPreviousStreamSockets()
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

    private fun handleLiveStreamRecovery(reason: String) {
        val tokenAtFailure = streamToken

        if (fallbackUrls.isNotEmpty()) {
            val alt = fallbackUrls.removeFirst()
            scheduleRetry(tokenAtFailure, 350L, alt)
            return
        }

        if (transientRetryCount < MAX_TRANSIENT_RETRIES) {
            transientRetryCount++
            val delayMs = 450L * transientRetryCount
            scheduleRetry(tokenAtFailure, delayMs, currentUrl)
            return
        }

        callback?.onBufferingChanged(false)
        callback?.onPlaybackError("Yayın oynatılamadı ($reason).")
    }

    private fun scheduleRetry(expectedToken: Long, delayMs: Long, targetUrl: String) {
        cancelPendingRetry()
        callback?.onBufferingChanged(true)
        val runnable = Runnable {
            if (streamToken != expectedToken || currentUrl.isBlank()) return@Runnable
            abortPreviousStreamSockets()
            loadIntoReusedPlayer(targetUrl)
        }
        pendingRetryRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun cancelPendingRetry() {
        pendingRetryRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRetryRunnable = null
    }

    private fun abortPreviousStreamSockets() {
        player.stop()
        player.clearMediaItems()
        playerOkHttpClient.dispatcher.cancelAll()
        playerOkHttpClient.connectionPool.evictAll()
    }

    private fun loadIntoReusedPlayer(url: String, startPositionMs: Long = 0L) {
        lastLoadStartMs = SystemClock.elapsedRealtime()
        callback?.onBufferingChanged(true)
        val mediaSource = buildMediaSource(url, streamToken)
        if (!currentIsLive && startPositionMs > 0L) {
            player.setMediaSource(mediaSource, startPositionMs)
        } else {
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
        private const val MAX_TRANSIENT_RETRIES = 2
    }
}
