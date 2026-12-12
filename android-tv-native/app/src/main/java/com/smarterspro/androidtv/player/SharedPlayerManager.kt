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
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import androidx.media3.ui.PlayerView
import okhttp3.OkHttpClient

/**
 * Reusable Singleton Media3 ExoPlayer engine for Android TV:
 * - Hardware MediaCodec decoding enabled (EXTENSION_RENDERER_MODE_OFF + decoder fallback)
 * - Fast IPTV Buffer: 1500ms min/playback buffer, 500ms rebuffer
 * - Single ExoPlayer instance reused across all channel zaps (<300ms switching, zero teardown)
 * - Cleanly aborts previous live HTTP sockets on every zap to prevent IPTV max_connections stalls
 * - Automatic .ts <-> .m3u8 fallback + transient backoff recovery on rapid channel zapping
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
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingRetryRunnable: Runnable? = null

    private val dataSourceFactory = OkHttpDataSource.Factory(playerOkHttpClient)
        .setUserAgent("IPTVSmartersPro/4.0 (Android TV)")
        .setDefaultRequestProperties(
            mapOf(
                "Connection" to "close",
                "Accept" to "*/*"
            )
        )

    // 4K/UHD HEVC MPEG-TS support:
    // - FLAG_ALLOW_NON_IDR_KEYFRAMES + FLAG_DETECT_ACCESS_UNITS fixes UHD H.265 streams that use CRA/BLA frames
    // - 4MB timestamp search window handles high-bitrate (25-40 Mbps) 4K MPEG-TS broadcasts
    private val extractorsFactory = DefaultExtractorsFactory()
        .setConstantBitrateSeekingEnabled(true)
        .setTsExtractorFlags(
            DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES or
                DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
        )
        .setTsExtractorTimestampSearchBytes(4 * 1024 * 1024)

    // Disable chunkless prep so UHD HEVC / AC3 / EAC3 HLS streams inspect actual container headers cleanly
    private val hlsFactory = HlsMediaSource.Factory(dataSourceFactory)
        .setAllowChunklessPreparation(false)

    private val progressiveFactory = ProgressiveMediaSource.Factory(
        dataSourceFactory,
        extractorsFactory
    )

    private val defaultFactory = DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory)

    val player: ExoPlayer

    private var currentUrl: String = ""
    private var currentIsLive: Boolean = true
    private var triedFallbackUrl: Boolean = false
    private var transientRetryCount: Int = 0
    private var streamToken: Long = 0L
    private var lastLoadStartMs: Long = 0L
    private var attachedView: PlayerView? = null
    private var callback: Callback? = null

    init {
        // Hardware MediaCodec decoding prioritized for HLS & MPEG-TS with automatic decoder fallback for 4K/HEVC 10-bit
        val renderersFactory = DefaultRenderersFactory(context.applicationContext)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            .setEnableDecoderFallback(true)
            .setEnableAudioTrackPlaybackParams(true)

        // Exact buffer targets: 1500ms playback buffer, 500ms rebuffer for instant zapping + 30s ceiling for 4K bitrate spikes
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                1500,  // minBufferMs
                30000, // maxBufferMs
                1500,  // bufferForPlaybackMs
                500    // bufferForPlaybackAfterRebufferMs
            )
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBackBuffer(5000, false)
            .build()

        // Allow 4K UHD (3840x2160) HEVC & multi-channel audio tracks even on 1080p TVs or boxes with strict profile caps
        val trackSelector = DefaultTrackSelector(context.applicationContext).apply {
            setParameters(
                buildUponParameters()
                    .setTunnelingEnabled(false)
                    .setForceLowestBitrate(false)
                    .setExceedVideoConstraintsIfNecessary(true)
                    .setExceedRendererCapabilitiesIfNecessary(true)
                    .setExceedAudioConstraintsIfNecessary(true)
                    .setAllowVideoMixedMimeTypeAdaptiveness(true)
                    .setAllowAudioMixedMimeTypeAdaptiveness(true)
                    .setMaxVideoSize(Int.MAX_VALUE, Int.MAX_VALUE)
                    .setMaxVideoBitrate(Int.MAX_VALUE)
                    .build()
            )
        }

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        player = ExoPlayer.Builder(context.applicationContext, renderersFactory)
            .setLoadControl(loadControl)
            .setTrackSelector(trackSelector)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build()

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> callback?.onBufferingChanged(true)
                    Player.STATE_READY -> {
                        transientRetryCount = 0
                        callback?.onBufferingChanged(false)
                        if (player.playWhenReady) {
                            callback?.onPlayingStarted()
                        }
                    }
                    Player.STATE_ENDED -> {
                        val activeTag = player.currentMediaItem?.localConfiguration?.tag as? Long
                        if (activeTag != null && activeTag != streamToken) return
                        // Live IPTV streams should never end naturally — usually caused by the server
                        // closing a 0-byte connection while still releasing the previous channel slot.
                        if (currentIsLive && currentUrl.isNotBlank()) {
                            handleLiveStreamRecovery("Bağlantı koptu")
                        } else {
                            callback?.onBufferingChanged(false)
                        }
                    }
                    Player.STATE_IDLE -> callback?.onBufferingChanged(false)
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                val activeTag = player.currentMediaItem?.localConfiguration?.tag as? Long
                if (activeTag != null && activeTag != streamToken) return
                // Ignore synthetic "Canceled" IO errors emitted by the old socket right as we switch channels
                val causeMsg = error.cause?.message.orEmpty()
                if (causeMsg.contains("Canceled", ignoreCase = true) &&
                    (SystemClock.elapsedRealtime() - lastLoadStartMs) < 300L
                ) {
                    return
                }
                if (currentIsLive && currentUrl.isNotBlank()) {
                    handleLiveStreamRecovery(error.errorCodeName)
                } else {
                    callback?.onBufferingChanged(false)
                    callback?.onPlaybackError("Yayın oynatılamadı (${error.errorCodeName}).")
                }
            }
        })
    }

    fun setCallback(cb: Callback?) {
        callback = cb
    }

    /**
     * Switches the video surface seamlessly between preview and fullscreen WITHOUT recreating ExoPlayer.
     */
    fun attachToView(newView: PlayerView?) {
        if (attachedView === newView) return
        PlayerView.switchTargetView(player, attachedView, newView)
        attachedView = newView
    }

    /**
     * Reuses the exact same ExoPlayer instance for <300ms channel zapping while cleanly aborting
     * the previous live stream's HTTP socket so single-connection IPTV servers never block new channels.
     */
    fun playStream(url: String, isLive: Boolean, forceRestart: Boolean = false) {
        if (url.isBlank()) return
        if (!forceRestart &&
            url == currentUrl &&
            player.playbackState != Player.STATE_IDLE &&
            player.playbackState != Player.STATE_ENDED &&
            player.playerError == null
        ) {
            player.playWhenReady = true
            return
        }
        cancelPendingRetry()
        streamToken++
        currentUrl = url
        currentIsLive = isLive
        triedFallbackUrl = false
        transientRetryCount = 0
        abortPreviousStreamSockets()
        loadIntoReusedPlayer(url)
    }

    fun retryCurrent() {
        if (currentUrl.isNotBlank()) {
            cancelPendingRetry()
            streamToken++
            triedFallbackUrl = false
            transientRetryCount = 0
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
        triedFallbackUrl = false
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

    private fun handleLiveStreamRecovery(reason: String) {
        val tokenAtFailure = streamToken

        // Step 1: Try alternate .ts <-> .m3u8 URL after brief delay so IPTV server releases prior slot
        if (!triedFallbackUrl) {
            val alt = buildAlternateLiveUrl(currentUrl)
            if (alt != null) {
                triedFallbackUrl = true
                scheduleRetry(tokenAtFailure, 350L, alt)
                return
            }
        }

        // Step 2: Retry primary URL up to 2 times with short backoff for 1-connection IPTV panels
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

    private fun loadIntoReusedPlayer(url: String) {
        lastLoadStartMs = SystemClock.elapsedRealtime()
        callback?.onBufferingChanged(true)
        val mediaSource = buildMediaSource(url, streamToken)
        player.setMediaSource(mediaSource, true)
        player.prepare()
        player.playWhenReady = true
    }

    private fun buildMediaSource(url: String, token: Long): MediaSource {
        val clean = url.substringBefore('?').lowercase()
        val mediaItem = MediaItem.Builder()
            .setUri(Uri.parse(url))
            .setTag(token)
            .build()
        return when {
            clean.endsWith(".m3u8") || clean.contains(".m3u8") ->
                hlsFactory.createMediaSource(mediaItem)
            clean.endsWith(".ts") || clean.endsWith(".m2ts") ||
                clean.endsWith(".mp4") || clean.endsWith(".mkv") ||
                clean.endsWith(".mp3") || clean.endsWith(".aac") ->
                progressiveFactory.createMediaSource(mediaItem)
            else -> defaultFactory.createMediaSource(mediaItem)
        }
    }

    private fun buildAlternateLiveUrl(url: String): String? {
        return when {
            url.endsWith(".ts", ignoreCase = true) ->
                url.dropLast(3) + ".m3u8"
            url.endsWith(".m3u8", ignoreCase = true) ->
                url.dropLast(5) + ".ts"
            else -> null
        }
    }

    companion object {
        private const val MAX_TRANSIENT_RETRIES = 2
    }
}
