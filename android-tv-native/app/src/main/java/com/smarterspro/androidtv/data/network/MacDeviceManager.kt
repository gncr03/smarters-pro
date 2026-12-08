package com.smarterspro.androidtv.data.network

import android.annotation.SuppressLint
import android.content.Context
import android.provider.Settings
import com.smarterspro.androidtv.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom

data class MacIdentity(
    val macId: String,      // 12 uppercase hex chars, e.g. 02A43B9F12C8
    val macAddress: String  // AA:BB:CC:DD:EE:FF
)

data class MacActivePlaylist(
    val id: String,
    val name: String,
    val type: String,       // "xtream" | "m3u_url"
    val serverUrl: String,
    val username: String,
    val password: String,
    val m3uUrl: String
) {
    fun signature(): String =
        "$id|$name|$type|$serverUrl|$username|$password|$m3uUrl"
}

data class MacDeviceSnapshot(
    val macId: String,
    val macAddress: String,
    val label: String,
    val status: String, // "active" | "suspended"
    val activePlaylist: MacActivePlaylist?
) {
    fun signature(): String =
        "$macId|$status|${activePlaylist?.signature() ?: "NONE"}"
}

sealed class MacFetchResult {
    data class Found(val device: MacDeviceSnapshot) : MacFetchResult()
    data object NotRegistered : MacFetchResult()
    data class Error(val message: String) : MacFetchResult()
}

/**
 * Lightweight, zero-overhead MAC Panel client for Android TV.
 * Reads macDevices/{macId} via Firestore REST API using the shared OkHttpClient on Dispatchers.IO.
 * Adds ZERO startup latency, ZERO extra SDK bloat, and ZERO UI thread impact.
 */
class MacDeviceManager(
    private val context: Context,
    private val client: OkHttpClient
) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getDeviceIdentity(): MacIdentity {
        val saved = prefs.getString(KEY_MAC_ADDRESS, "").orEmpty()
        val formatted = if (isValidMac(saved)) {
            formatMac(saved)
        } else {
            val generated = generateStableDeviceMac()
            prefs.edit().putString(KEY_MAC_ADDRESS, generated).apply()
            generated
        }
        return MacIdentity(
            macId = normalizeMacId(formatted),
            macAddress = formatted
        )
    }

    fun setCustomMacAddress(raw: String): MacIdentity? {
        val hex = normalizeMacId(raw)
        if (hex.length != 12) return null
        val formatted = formatMac(hex)
        prefs.edit().putString(KEY_MAC_ADDRESS, formatted).apply()
        return MacIdentity(macId = hex, macAddress = formatted)
    }

    fun resetToDefaultMac(): MacIdentity {
        val generated = generateStableDeviceMac()
        prefs.edit().putString(KEY_MAC_ADDRESS, generated).apply()
        return MacIdentity(macId = normalizeMacId(generated), macAddress = generated)
    }

    fun getLastSyncedSignature(): String =
        prefs.getString(KEY_LAST_SYNCED_SIG, "").orEmpty()

    fun setLastSyncedSignature(sig: String) {
        prefs.edit().putString(KEY_LAST_SYNCED_SIG, sig).apply()
    }

    fun clearLastSyncedSignature() {
        prefs.edit().remove(KEY_LAST_SYNCED_SIG).apply()
    }

    suspend fun fetchMacDevice(macId: String = getDeviceIdentity().macId): MacFetchResult =
        withContext(Dispatchers.IO) {
            val cleanMacId = normalizeMacId(macId)
            if (cleanMacId.length != 12) {
                return@withContext MacFetchResult.Error("Geçersiz MAC adresi.")
            }

            val projectId = BuildConfig.FIREBASE_PROJECT_ID
            val dbId = BuildConfig.FIREBASE_DB_ID
            val apiKey = BuildConfig.FIREBASE_API_KEY
            if (projectId.isBlank() || dbId.isBlank() || apiKey.isBlank()) {
                return@withContext MacFetchResult.Error("Panel bağlantı yapılandırması eksik.")
            }

            val url = "https://firestore.googleapis.com/v1/projects/${enc(projectId)}" +
                "/databases/${enc(dbId)}/documents/macDevices/${enc(cleanMacId)}?key=${enc(apiKey)}"

            try {
                val req = Request.Builder()
                    .url(url)
                    .header("Cache-Control", "no-cache")
                    .header("Accept", "application/json")
                    .build()

                client.newCall(req).execute().use { resp ->
                    when (resp.code) {
                        404 -> MacFetchResult.NotRegistered
                        200 -> {
                            val bodyText = resp.body?.string().orEmpty()
                            val snapshot = parseFirestoreDocument(cleanMacId, bodyText)
                            if (snapshot != null) {
                                MacFetchResult.Found(snapshot)
                            } else {
                                MacFetchResult.NotRegistered
                            }
                        }
                        else -> MacFetchResult.Error("Panel yanıt hatası (HTTP ${resp.code})")
                    }
                }
            } catch (e: Exception) {
                MacFetchResult.Error(e.message ?: "Panele bağlanılamadı.")
            }
        }

    private fun parseFirestoreDocument(macId: String, rawJson: String): MacDeviceSnapshot? {
        if (rawJson.isBlank()) return null
        val root = JSONObject(rawJson)
        val fields = root.optJSONObject("fields") ?: return null

        fun str(obj: JSONObject, key: String): String =
            obj.optJSONObject(key)?.optString("stringValue", "").orEmpty()

        val activePlFields = fields.optJSONObject("activePlaylist")
            ?.optJSONObject("mapValue")
            ?.optJSONObject("fields")

        val activePlaylist = if (activePlFields != null) {
            val plId = str(activePlFields, "id")
            if (plId.isNotBlank()) {
                MacActivePlaylist(
                    id = plId,
                    name = str(activePlFields, "name").ifBlank { "MAC Listesi" },
                    type = if (str(activePlFields, "type") == "m3u_url") "m3u_url" else "xtream",
                    serverUrl = str(activePlFields, "serverUrl"),
                    username = str(activePlFields, "username"),
                    password = str(activePlFields, "password"),
                    m3uUrl = str(activePlFields, "m3uUrl")
                )
            } else {
                null
            }
        } else {
            null
        }

        val statusRaw = str(fields, "status")
        return MacDeviceSnapshot(
            macId = macId,
            macAddress = str(fields, "macAddress").ifBlank { formatMac(macId) },
            label = str(fields, "label").ifBlank { macId },
            status = if (statusRaw == "suspended") "suspended" else "active",
            activePlaylist = activePlaylist
        )
    }

    @SuppressLint("HardwareIds")
    private fun generateStableDeviceMac(): String {
        val bytes = ByteArray(6)
        val androidId = try {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID).orEmpty()
        } catch (_: Exception) {
            ""
        }

        if (androidId.isNotBlank()) {
            val digest = MessageDigest.getInstance("SHA-256")
                .digest("gncrtv_mac_v1:$androidId".toByteArray(Charsets.UTF_8))
            System.arraycopy(digest, 0, bytes, 0, 6)
        } else {
            SecureRandom().nextBytes(bytes)
        }

        // Locally administered unicast MAC (exact same bit pattern as Web macService.ts)
        bytes[0] = ((bytes[0].toInt() and 0xFE) or 0x02).toByte()
        return bytes.joinToString(":") { b ->
            String.format("%02X", b.toInt() and 0xFF)
        }
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

    companion object {
        private const val PREFS_NAME = "gncrtv_mac_prefs"
        private const val KEY_MAC_ADDRESS = "device_mac_address_v1"
        private const val KEY_LAST_SYNCED_SIG = "last_synced_mac_playlist_sig"
        private val HEX_ONLY = Regex("[^0-9A-F]")

        fun normalizeMacId(raw: String): String =
            raw.uppercase().replace(HEX_ONLY, "").take(12)

        fun isValidMac(raw: String): Boolean = normalizeMacId(raw).length == 12

        fun formatMac(raw: String): String {
            val hex = normalizeMacId(raw)
            if (hex.length != 12) return raw.trim().uppercase()
            return hex.chunked(2).joinToString(":")
        }
    }
}
