package com.smarterspro.androidtv.player

import android.content.Context
import android.net.Uri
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
import androidx.media3.ui.PlayerView
import okhttp3.OkHttpClient

/**
 * Reusable Singleton Media3 ExoPlayer engine for Android TV:
 * - Hardware MediaCodec decoding enabled (EXTENSION_RENDERER_MODE_OFF + decoder fallback)
 * - Fast IPTV Buffer: 1500ms min/playback buffer, 500ms rebuffer
 * - Single ExoPlayer instance reused across all channel zaps (<300ms switching, zero teardown)
 * - Automatic .ts <-> .m3u8 fallback for Xtream live channels
 */
@OptIn(UnstableApi::class)
class SharedPlayerManager(
    context: Context,
    okHttpClient: OkHttpClient
) {
    interface Callback {
        fun onBufferingChanged(isBuffering: Boolean)
        fun onPlaybackError(message: String)
        fun onPlayingStarted()
    }

    private val dataSourceFactory = OkHttpDataSource.Factory(okHttpClient)
        .setUserAgent("IPTVSmartersPro/4.0 (Android TV)")

    private val extractorsFactory = DefaultExtractorsFactory()
        .setConstantBitrateSeekingEnabled(true)
        .setTsExtractorTimestampSearchBytes(2 * 1024 * 1024)

    private val hlsFactory = HlsMediaSource.Factory(dataSourceFactory)
        .setAllowChunklessPreparation(true)

    private val progressiveFactory = ProgressiveMediaSource.Factory(
        dataSourceFactory,
        extractorsFactory
    )

    private val defaultFactory = DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory)

    val player: ExoPlayer

    private var currentUrl: String = ""
    private var currentIsLive: Boolean = true
    private var triedFallbackUrl: Boolean = false
    private var attachedView: PlayerView? = null
    private var callback: Callback? = null

    init {
        // Hardware MediaCodec decoding prioritized for HLS & MPEG-TS
        val renderersFactory = DefaultRenderersFactory(context.applicationContext)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)
            .setEnableDecoderFallback(true)

        // Exact buffer targets: 1500ms playback buffer, 500ms rebuffer for instant zapping
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                1500,  // minBufferMs
                15000, // maxBufferMs
                1500,  // bufferForPlaybackMs
                500    // bufferForPlaybackAfterRebufferMs
            )
            .setPrioritizeTimeOverSizeThresholds(true)
            .setBackBuffer(5000, false)
            .build()

        val trackSelector = DefaultTrackSelector(context.applicationContext).apply {
            setParameters(
                buildUponParameters()
                    .setTunnelingEnabled(false)
                    .setForceLowestBitrate(false)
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
                        callback?.onBufferingChanged(false)
                        if (player.playWhenReady) {
                            callback?.onPlayingStarted()
                        }
                    }
                    Player.STATE_IDLE, Player.STATE_ENDED -> callback?.onBufferingChanged(false)
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                if (currentIsLive && !triedFallbackUrl) {
                    val alt = buildAlternateLiveUrl(currentUrl)
                    if (alt != null) {
                        triedFallbackUrl = true
                        loadIntoReusedPlayer(alt)
                        return
                    }
                }
                callback?.onBufferingChanged(false)
                callback?.onPlaybackError("Yayın oynatılamadı (${error.errorCodeName}).")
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
     * Reuses the exact same ExoPlayer instance for <300ms channel zapping.
     */
    fun playStream(url: String, isLive: Boolean, forceRestart: Boolean = false) {
        if (url.isBlank()) return
        if (!forceRestart && url == currentUrl && player.playbackState != Player.STATE_IDLE) {
            player.playWhenReady = true
            return
        }
        currentUrl = url
        currentIsLive = isLive
        triedFallbackUrl = false
        loadIntoReusedPlayer(url)
    }

    fun retryCurrent() {
        if (currentUrl.isNotBlank()) {
            triedFallbackUrl = false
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

    fun seekByMs(deltaMs: Long) {
        if (currentIsLive) return
        val target = (player.currentPosition + deltaMs).coerceAtLeast(0L)
        val dur = player.duration
        player.seekTo(if (dur > 0) target.coerceAtMost(dur) else target)
    }

    fun stopPlayback() {
        player.stop()
        currentUrl = ""
    }

    fun release() {
        attachedView?.player = null
        attachedView = null
        player.release()
    }

    private fun loadIntoReusedPlayer(url: String) {
        callback?.onBufferingChanged(true)
        val mediaSource = buildMediaSource(url)
        player.setMediaSource(mediaSource, true)
        player.prepare()
        player.playWhenReady = true
    }

    private fun buildMediaSource(url: String): MediaSource {
        val clean = url.substringBefore('?').lowercase()
        val mediaItem = MediaItem.fromUri(Uri.parse(url))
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
}
