package com.smarterspro.androidtv.data.playback

import android.content.Context
import androidx.appcompat.app.AlertDialog
import com.smarterspro.androidtv.R
import java.util.Locale

data class WatchProgress(
    val positionMs: Long,
    val durationMs: Long,
    val updatedAtMs: Long
)

/**
 * Lightweight local playback progress store for Movies (VOD) and Series Episodes.
 * Uses SharedPreferences for 0ms main-thread read/write with zero DB migration overhead.
 */
class WatchProgressManager(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveProgress(profileId: String, mediaKey: String, positionMs: Long, durationMs: Long) {
        if (profileId.isBlank() || mediaKey.isBlank()) return
        val key = storageKey(profileId, mediaKey)
        if (positionMs < MIN_SAVE_POSITION_MS) return

        // If the viewer finished >= 95% (or within the final 30s of content longer than 2 min), clear progress
        val isCompleted = durationMs > 0L && (
            positionMs.toFloat() / durationMs.toFloat() >= COMPLETION_RATIO ||
                (durationMs > 120_000L && (durationMs - positionMs) <= COMPLETION_TAIL_MS)
            )
        if (isCompleted) {
            prefs.edit().remove(key).apply()
            return
        }

        val payload = "$positionMs|${durationMs.coerceAtLeast(0L)}|${System.currentTimeMillis()}"
        prefs.edit().putString(key, payload).apply()
    }

    fun getProgress(profileId: String, mediaKey: String): WatchProgress? {
        if (profileId.isBlank() || mediaKey.isBlank()) return null
        val raw = prefs.getString(storageKey(profileId, mediaKey), null) ?: return null
        val parts = raw.split('|')
        if (parts.size < 2) return null
        val pos = parts[0].toLongOrNull() ?: return null
        val dur = parts[1].toLongOrNull() ?: 0L
        val updated = parts.getOrNull(2)?.toLongOrNull() ?: 0L
        if (pos < MIN_SAVE_POSITION_MS) return null
        return WatchProgress(positionMs = pos, durationMs = dur, updatedAtMs = updated)
    }

    fun clearProgress(profileId: String, mediaKey: String) {
        if (profileId.isBlank() || mediaKey.isBlank()) return
        prefs.edit().remove(storageKey(profileId, mediaKey)).apply()
    }

    fun showResumeOrRestartDialog(
        context: Context,
        title: String,
        progress: WatchProgress,
        onResume: (Long) -> Unit,
        onRestart: () -> Unit
    ) {
        val posText = formatTime(progress.positionMs)
        val detail = if (progress.durationMs > 0L) {
            "Bu içeriği daha önce yarıda bıraktınız.\nKaldığınız yer: $posText / ${formatTime(progress.durationMs)}"
        } else {
            "Bu içeriği daha önce yarıda bıraktınız.\nKaldığınız yer: $posText"
        }

        AlertDialog.Builder(context, R.style.Theme_GncrTv_Dialog)
            .setTitle(title)
            .setMessage(detail)
            .setPositiveButton("▶ Kaldığı Yerden Devam Et ($posText)") { _, _ ->
                onResume(progress.positionMs)
            }
            .setNeutralButton("↺ Baştan Başla") { _, _ ->
                onRestart()
            }
            .setNegativeButton("İptal", null)
            .show()
    }

    private fun storageKey(profileId: String, mediaKey: String): String =
        "wp_${profileId}_$mediaKey"

    companion object {
        private const val PREFS_NAME = "gncrtv_watch_progress"
        private const val MIN_SAVE_POSITION_MS = 10_000L
        private const val COMPLETION_RATIO = 0.95f
        private const val COMPLETION_TAIL_MS = 30_000L

        fun movieKey(streamId: String): String = "vod:$streamId"

        fun episodeKey(seriesId: String, episodeId: String, streamUrl: String): String {
            val epToken = episodeId.ifBlank { streamUrl.hashCode().toString() }
            return "ep:$seriesId:$epToken"
        }

        fun formatTime(ms: Long): String {
            val totalSec = (ms / 1000L).coerceAtLeast(0L)
            val h = totalSec / 3600L
            val m = (totalSec % 3600L) / 60L
            val s = totalSec % 60L
            return if (h > 0) {
                String.format(Locale.US, "%02d:%02d:%02d", h, m, s)
            } else {
                String.format(Locale.US, "%02d:%02d", m, s)
            }
        }
    }
}
