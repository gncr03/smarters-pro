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
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

data class MacIdentity(
    val macId: String,      // Mixed letter+digit ID (e.g. GNCR2026A1) or legacy 12-hex MAC
    val macAddress: String  // Plain mixed code (GNCR2026A1) or legacy AA:BB:CC:DD:EE:FF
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
    val activePlaylist: MacActivePlaylist?,
    val expiresAtMs: Long? = null
) {
    fun isExpired(nowMs: Long): Boolean =
        expiresAtMs != null && expiresAtMs > 0L && nowMs >= expiresAtMs

    fun signature(): String =
        "$macId|$status|${expiresAtMs ?: "NONE"}|${activePlaylist?.signature() ?: "NONE"}"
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

    @Volatile
    private var serverTimeOffsetMs: Long = 0L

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
        if (!isValidMac(raw)) return null
        val clean = normalizeMacId(raw)
        val formatted = formatMac(raw)
        prefs.edit().putString(KEY_MAC_ADDRESS, formatted).apply()
        clearCachedExpiry()
        return MacIdentity(macId = clean, macAddress = formatted)
    }

    fun resetToDefaultMac(): MacIdentity {
        val generated = generateStableDeviceMac()
        prefs.edit().putString(KEY_MAC_ADDRESS, generated).apply()
        clearCachedExpiry()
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

    fun currentServerTimeMs(): Long {
        val estimated = System.currentTimeMillis() + serverTimeOffsetMs
        val maxSeen = prefs.getLong(KEY_MAX_SEEN_SERVER_MS, 0L)
        return if (maxSeen > estimated) maxSeen else estimated
    }

    fun cacheExpiry(macId: String, expiresAtMs: Long?) {
        val clean = normalizeMacId(macId)
        val editor = prefs.edit().putString(KEY_CACHED_EXPIRY_MAC, clean)
        if (expiresAtMs != null && expiresAtMs > 0L) {
            editor.putLong(KEY_CACHED_EXPIRY_MS, expiresAtMs)
        } else {
            editor.remove(KEY_CACHED_EXPIRY_MS)
        }
        editor.apply()
    }

    fun getCachedExpiry(macId: String): Long? {
        val clean = normalizeMacId(macId)
        val savedMac = prefs.getString(KEY_CACHED_EXPIRY_MAC, "").orEmpty()
        if (savedMac != clean) return null
        if (!prefs.contains(KEY_CACHED_EXPIRY_MS)) return null
        val value = prefs.getLong(KEY_CACHED_EXPIRY_MS, -1L)
        return if (value > 0L) value else null
    }

    fun clearCachedExpiry() {
        prefs.edit()
            .remove(KEY_CACHED_EXPIRY_MAC)
            .remove(KEY_CACHED_EXPIRY_MS)
            .apply()
    }

    private fun updateServerTimeFromHeader(dateHeader: String?) {
        if (dateHeader.isNullOrBlank()) return
        try {
            val parser = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US).apply {
                timeZone = TimeZone.getTimeZone("GMT")
            }
            val parsed = parser.parse(dateHeader.trim()) ?: return
            val serverMs = parsed.time
            if (serverMs > 1_700_000_000_000L) {
                serverTimeOffsetMs = serverMs - System.currentTimeMillis()
                val prevMax = prefs.getLong(KEY_MAX_SEEN_SERVER_MS, 0L)
                if (serverMs > prevMax) {
                    prefs.edit().putLong(KEY_MAX_SEEN_SERVER_MS, serverMs).apply()
                }
            }
        } catch (_: Exception) {
            // Ignore unparseable Date headers
        }
    }

    suspend fun fetchMacDevice(macId: String = getDeviceIdentity().macId): MacFetchResult =
        withContext(Dispatchers.IO) {
            val cleanMacId = normalizeMacId(macId)
            if (!isStrongMacId(cleanMacId)) {
                return@withContext MacFetchResult.Error("Geçersiz kod. Hem harf hem rakam içeren bir kod girin.")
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
                    updateServerTimeFromHeader(resp.header("Date"))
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

        fun optLong(obj: JSONObject, key: String): Long? {
            val field = obj.optJSONObject(key) ?: return null
            if (field.has("nullValue")) return null
            if (field.has("integerValue")) {
                val parsed = field.optString("integerValue", "").toLongOrNull()
                if (parsed != null && parsed > 0L) return parsed
            }
            if (field.has("doubleValue")) {
                val parsed = field.optDouble("doubleValue", Double.NaN)
                if (!parsed.isNaN() && !parsed.isInfinite() && parsed > 0.0) {
                    return parsed.toLong()
                }
            }
            return null
        }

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
        val expiresAtMs = optLong(fields, "expiresAt")
        return MacDeviceSnapshot(
            macId = macId,
            macAddress = str(fields, "macAddress").ifBlank { formatMac(macId) },
            label = str(fields, "label").ifBlank { macId },
            status = if (statusRaw == "suspended") "suspended" else "active",
            activePlaylist = activePlaylist,
            expiresAtMs = expiresAtMs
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
        private const val KEY_CACHED_EXPIRY_MAC = "cached_mac_expiry_mac_id_v1"
        private const val KEY_CACHED_EXPIRY_MS = "cached_mac_expiry_ms_v1"
        private const val KEY_MAX_SEEN_SERVER_MS = "max_seen_server_time_ms_v1"
        private val ALNUM_ONLY = Regex("[^0-9A-Z]")
        private val LEGACY_HEX_MAC = Regex("^[0-9A-F]{12}$")
        private val HAS_LETTER = Regex("[A-Z]")
        private val HAS_DIGIT = Regex("[0-9]")

        fun normalizeMacId(raw: String): String =
            raw.uppercase().replace(ALNUM_ONLY, "").take(128)

        fun isMixedLetterDigitCode(raw: String): Boolean {
            val clean = normalizeMacId(raw)
            return clean.length in 2..128 &&
                HAS_LETTER.containsMatchIn(clean) &&
                HAS_DIGIT.containsMatchIn(clean)
        }

        fun isStrongMacId(macId: String): Boolean {
            val clean = normalizeMacId(macId)
            return isMixedLetterDigitCode(clean) || LEGACY_HEX_MAC.matches(clean)
        }

        fun isValidMac(raw: String): Boolean {
            val trimmed = raw.trim().uppercase()
            val clean = normalizeMacId(trimmed)
            val isLegacyColon =
                trimmed.contains(':') && clean.length == 12 && LEGACY_HEX_MAC.matches(clean)
            return isMixedLetterDigitCode(raw) || isLegacyColon
        }

        fun formatMac(raw: String): String {
            val trimmed = raw.trim().uppercase()
            val clean = normalizeMacId(trimmed)
            if (trimmed.contains(':') && clean.length == 12 && LEGACY_HEX_MAC.matches(clean)) {
                return clean.chunked(2).joinToString(":")
            }
            return clean.ifEmpty { trimmed }
        }

        fun formatExpiryDate(ms: Long): String {
            val fmt = SimpleDateFormat("dd.MM.yyyy HH:mm", Locale("tr", "TR"))
            return fmt.format(Date(ms))
        }
    }
}
