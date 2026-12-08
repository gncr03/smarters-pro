package com.smarterspro.androidtv.data.network

import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.smarterspro.androidtv.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

data class OtaManifest(
    val versionCode: Int,
    val versionName: String,
    val apkUrl: String,
    val releaseNotes: String
)

class OtaUpdateManager(
    private val context: Context,
    private val client: OkHttpClient
) {
    private val manifestUrls = listOf(
        "https://raw.githubusercontent.com/gncr03/smarters-pro/main/version.json",
        "https://cdn.jsdelivr.net/gh/gncr03/smarters-pro@main/version.json"
    )

    fun currentVersionCode(): Int = BuildConfig.VERSION_CODE
    fun currentVersionName(): String = BuildConfig.VERSION_NAME

    suspend fun fetchLatestManifest(): OtaManifest? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        for (baseUrl in manifestUrls) {
            try {
                val req = Request.Builder()
                    .url("$baseUrl?t=$now")
                    .header("Cache-Control", "no-cache")
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use
                    val text = resp.body?.string().orEmpty()
                    val json = JSONObject(text)
                    val code = json.optInt("versionCode", 0)
                    val name = json.optString("versionName", "1.0.0")
                    val notes = json.optString("releaseNotes", "")
                    val apkUrl = selectBestAbiApkUrl(json)
                    if (code > 0 && apkUrl.startsWith("https://", ignoreCase = true)) {
                        return@withContext OtaManifest(code, name, apkUrl, notes)
                    }
                }
            } catch (_: Exception) {
                // Try next mirror
            }
        }
        null
    }

    private fun selectBestAbiApkUrl(json: JSONObject): String {
        val abiMap = json.optJSONObject("apkUrls")
        if (abiMap != null) {
            for (abi in Build.SUPPORTED_ABIS) {
                val matched = abiMap.optString(abi, "").trim()
                if (matched.startsWith("https://", ignoreCase = true)) {
                    return matched
                }
            }
        }
        return json.optString("apkUrl", "").trim()
    }

    suspend fun downloadAndInstall(
        apkUrl: String,
        onProgress: (percent: Int) -> Unit
    ): Result<Boolean> = withContext(Dispatchers.IO) {
        try {
            if (!apkUrl.startsWith("https://", ignoreCase = true)) {
                return@withContext Result.failure(IllegalArgumentException("Geçersiz APK adresi."))
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !context.packageManager.canRequestPackageInstalls()
            ) {
                val permIntent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                    data = android.net.Uri.parse("package:${context.packageName}")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(permIntent)
                return@withContext Result.success(false)
            }

            val outDir = context.externalCacheDir ?: context.cacheDir
            val apkFile = File(outDir, "gncrtv_update.apk")
            if (apkFile.exists()) apkFile.delete()

            val req = Request.Builder().url(apkUrl).build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    return@withContext Result.failure(
                        IllegalStateException("APK indirilemedi (HTTP ${resp.code})")
                    )
                }
                val body = resp.body ?: return@withContext Result.failure(
                    IllegalStateException("Boş APK yanıtı.")
                )
                val total = body.contentLength()
                var downloaded = 0L
                var lastPct = -1
                val buffer = ByteArray(16 * 1024)

                body.byteStream().use { input ->
                    FileOutputStream(apkFile).use { output ->
                        var read = input.read(buffer)
                        while (read != -1) {
                            output.write(buffer, 0, read)
                            downloaded += read
                            if (total > 0) {
                                val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    withContext(Dispatchers.Main) { onProgress(pct) }
                                }
                            }
                            read = input.read(buffer)
                        }
                    }
                }
            }

            val apkUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(installIntent)
            Result.success(true)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}
