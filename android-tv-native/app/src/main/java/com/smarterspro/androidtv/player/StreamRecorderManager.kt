package com.smarterspro.androidtv.player

import android.content.Context
import android.os.Environment
import android.os.Handler
import android.os.Looper
import com.smarterspro.androidtv.data.db.RecordingEntity
import com.smarterspro.androidtv.data.repository.IptvRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight background DVR live stream recorder:
 * - Writes live MPEG-TS/HTTP bytes directly to app-scoped Movies/GncrTv_Kayitlar (no storage permission prompt on Android TV).
 * - Runs strictly on Dispatchers.IO so ExoPlayer playback & D-Pad UI stay completely fluid.
 * - Saves RecordingEntity metadata into Room SQLite so recorded matches/programs can be watched anytime.
 */
class StreamRecorderManager(
    private val context: Context,
    private val okHttpClient: OkHttpClient,
    private val repository: IptvRepository
) {
    interface Listener {
        fun onRecordingStateChanged(
            isRecording: Boolean,
            channelName: String,
            elapsedMs: Long,
            bytesWritten: Long
        )
        fun onRecordingSaved(recording: RecordingEntity) = Unit
        fun onRecordingError(message: String) = Unit
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val stopRequested = AtomicBoolean(false)

    private var recordJob: Job? = null
    private var activeCall: Call? = null
    private var listener: Listener? = null

    @Volatile
    var isRecording: Boolean = false
        private set

    @Volatile
    var activeChannelName: String = ""
        private set

    @Volatile
    var activeStreamId: String = ""
        private set

    @Volatile
    private var startedAtMs: Long = 0L

    @Volatile
    private var bytesWritten: Long = 0L

    fun setListener(l: Listener?) {
        listener = l
        if (l != null) {
            val elapsed = if (isRecording) (System.currentTimeMillis() - startedAtMs).coerceAtLeast(0L) else 0L
            l.onRecordingStateChanged(isRecording, activeChannelName, elapsed, bytesWritten)
        }
    }

    fun startRecording(
        profileId: String,
        streamId: String,
        channelName: String,
        programTitle: String,
        streamUrl: String
    ): Boolean {
        if (isRecording || streamUrl.isBlank()) return false

        // Prefer .ts direct stream for single-file DVR recording when given an .m3u8 URL
        val recordUrl = if (streamUrl.substringBefore('?').endsWith(".m3u8", ignoreCase = true)) {
            val clean = streamUrl.substringBefore('?')
            val query = if (streamUrl.contains('?')) "?" + streamUrl.substringAfter('?') else ""
            clean.dropLast(5) + ".ts$query"
        } else {
            streamUrl
        }

        val dir = getRecordingsDir()
        if (!dir.exists()) dir.mkdirs()

        val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
        val safeName = channelName.replace(Regex("[^A-Za-z0-9_-]+"), "_").take(28).ifBlank { "kanal" }
        val outFile = File(dir, "${safeName}_$stamp.ts")

        stopRequested.set(false)
        isRecording = true
        activeChannelName = channelName
        activeStreamId = streamId
        startedAtMs = System.currentTimeMillis()
        bytesWritten = 0L
        notifyState(true, channelName, 0L, 0L)

        val recordingId = UUID.randomUUID().toString()
        val finalTitle = programTitle.ifBlank { "$channelName ($stamp)" }

        recordJob = scope.launch {
            var lastTickMs = 0L
            try {
                val req = Request.Builder()
                    .url(recordUrl)
                    .header("User-Agent", "IPTVSmartersPro/4.0 (Android TV)")
                    .header("Accept", "*/*")
                    .build()

                val call = okHttpClient.newCall(req)
                activeCall = call

                call.execute().use { resp ->
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("Sunucu kayıt akışını reddetti (HTTP ${resp.code})")
                    }
                    val input = resp.body?.byteStream()
                        ?: throw IllegalStateException("Kayıt akışı boş döndü.")

                    BufferedOutputStream(FileOutputStream(outFile), 64 * 1024).use { out ->
                        val buffer = ByteArray(32 * 1024)
                        while (isActive && !stopRequested.get()) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            if (read > 0) {
                                out.write(buffer, 0, read)
                                bytesWritten += read
                                val now = System.currentTimeMillis()
                                if (now - lastTickMs >= 1000L) {
                                    lastTickMs = now
                                    notifyState(true, channelName, now - startedAtMs, bytesWritten)
                                }
                            }
                        }
                        out.flush()
                    }
                }
            } catch (e: Exception) {
                if (!stopRequested.get()) {
                    val msg = e.message ?: "Kayıt bağlantısı kesildi."
                    mainHandler.post { listener?.onRecordingError(msg) }
                }
            } finally {
                val elapsed = (System.currentTimeMillis() - startedAtMs).coerceAtLeast(0L)
                val finalSize = if (outFile.exists()) outFile.length() else 0L
                activeCall = null
                isRecording = false
                activeChannelName = ""
                activeStreamId = ""
                bytesWritten = 0L

                if (finalSize > 64 * 1024L) {
                    val entity = RecordingEntity(
                        id = recordingId,
                        profileId = profileId,
                        streamId = streamId,
                        channelName = channelName,
                        title = finalTitle,
                        filePath = outFile.absolutePath,
                        startedAt = startedAtMs,
                        durationMs = elapsed,
                        fileSizeBytes = finalSize
                    )
                    repository.saveRecording(entity)
                    mainHandler.post { listener?.onRecordingSaved(entity) }
                } else {
                    try {
                        outFile.delete()
                    } catch (_: Exception) {
                        // Ignore
                    }
                }
                notifyState(false, "", 0L, 0L)
            }
        }
        return true
    }

    fun stopRecording() {
        if (!isRecording) return
        stopRequested.set(true)
        try {
            activeCall?.cancel()
        } catch (_: Exception) {
            // Ignore
        }
        recordJob?.cancel()
    }

    private fun getRecordingsDir(): File {
        val base = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: context.filesDir
        return File(base, "GncrTv_Kayitlar")
    }

    private fun notifyState(recording: Boolean, channel: String, elapsed: Long, bytes: Long) {
        mainHandler.post {
            listener?.onRecordingStateChanged(recording, channel, elapsed, bytes)
        }
    }
}
