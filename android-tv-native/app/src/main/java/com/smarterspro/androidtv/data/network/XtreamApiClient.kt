package com.smarterspro.androidtv.data.network

import android.util.Base64
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.EpgEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.ProfileEntity
import com.smarterspro.androidtv.data.db.SeriesDetailModel
import com.smarterspro.androidtv.data.db.SeriesEpisodeModel
import com.smarterspro.androidtv.data.db.VodDetailModel
import com.smarterspro.androidtv.data.search.TurkishSearchNormalizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class XtreamApiClient(private val client: OkHttpClient) {

    private fun normalizeBase(rawUrl: String): String {
        val trimmed = rawUrl.trim().trimEnd('/')
        return if (trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true)) {
            trimmed
        } else {
            "http://$trimmed"
        }
    }

    private fun encodePathSeg(value: String): String {
        return URLEncoder.encode(value, "UTF-8").replace("+", "%20")
    }

    private fun buildApiUrl(
        profile: ProfileEntity,
        action: String? = null,
        extraParams: Map<String, String> = emptyMap()
    ): String {
        val base = normalizeBase(profile.serverUrl)
        val parsed = "$base/player_api.php".toHttpUrlOrNull()
            ?: throw IllegalArgumentException("Geçersiz sunucu adresi.")
        val builder = parsed.newBuilder()
            .addQueryParameter("username", profile.username)
            .addQueryParameter("password", profile.password)
        if (!action.isNullOrBlank()) {
            builder.addQueryParameter("action", action)
        }
        extraParams.forEach { (k, v) -> builder.addQueryParameter(k, v) }
        return builder.build().toString()
    }

    private suspend fun httpGetText(url: String): String = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", "IPTVSmartersPro/4.0 (Android TV)")
            .header("Accept", "application/json, text/plain, */*")
            .build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Sunucu yanıt hatası (HTTP ${resp.code})")
            }
            resp.body?.string().orEmpty()
        }
    }

    suspend fun authenticateXtream(profile: ProfileEntity): Boolean = withContext(Dispatchers.IO) {
        val raw = httpGetText(buildApiUrl(profile))
        val json = JSONObject(raw)
        val userInfo = json.optJSONObject("user_info")
            ?: throw IllegalStateException("Geçersiz Xtream yanıtı.")
        val auth = userInfo.optInt("auth", 0)
        if (auth == 0) {
            throw IllegalStateException("Kullanıcı adı veya şifre hatalı.")
        }
        true
    }

    suspend fun fetchCategories(
        profile: ProfileEntity,
        mediaType: String
    ): List<CategoryEntity> = withContext(Dispatchers.IO) {
        val action = when (mediaType) {
            "live" -> "get_live_categories"
            "vod" -> "get_vod_categories"
            else -> "get_series_categories"
        }
        val raw = httpGetText(buildApiUrl(profile, action))
        val arr = JSONArray(raw.ifBlank { "[]" })
        val result = ArrayList<CategoryEntity>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val catId = obj.optString("category_id").trim()
            val catName = obj.optString("category_name").trim()
            if (catId.isNotEmpty() && catName.isNotEmpty()) {
                result.add(
                    CategoryEntity(
                        profileId = profile.id,
                        mediaType = mediaType,
                        categoryId = catId,
                        categoryName = catName,
                        sortOrder = i
                    )
                )
            }
        }
        result
    }

    /**
     * Fetches ONLY the requested category from the IPTV server (lazy on-demand, never blocks startup).
     */
    suspend fun fetchCategoryItems(
        profile: ProfileEntity,
        mediaType: String,
        categoryId: String
    ): List<MediaItemEntity> = withContext(Dispatchers.IO) {
        val action = when (mediaType) {
            "live" -> "get_live_streams"
            "vod" -> "get_vod_streams"
            else -> "get_series"
        }
        val params = if (categoryId == ALL_CATEGORY_ID) emptyMap() else mapOf("category_id" to categoryId)
        val raw = httpGetText(buildApiUrl(profile, action, params))
        val arr = JSONArray(raw.ifBlank { "[]" })
        val base = normalizeBase(profile.serverUrl)
        val userEnc = encodePathSeg(profile.username)
        val passEnc = encodePathSeg(profile.password)

        val result = ArrayList<MediaItemEntity>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            when (mediaType) {
                "live" -> {
                    val sid = obj.optString("stream_id").trim()
                    if (sid.isEmpty()) continue
                    val cat = obj.optString("category_id", categoryId).ifBlank { categoryId }
                    val channelName = obj.optString("name", "Kanal ${i + 1}")
                    result.add(
                        MediaItemEntity(
                            profileId = profile.id,
                            mediaType = "live",
                            streamId = sid,
                            categoryId = cat,
                            num = obj.optInt("num", i + 1),
                            name = channelName,
                            streamUrl = "$base/live/$userEnc/$passEnc/$sid.ts",
                            logoUrl = obj.optString("stream_icon", ""),
                            rating = "",
                            containerExtension = "ts",
                            epgChannelId = obj.optString("epg_channel_id", ""),
                            plot = "",
                            releaseYear = "",
                            sortOrder = i,
                            normalizedName = TurkishSearchNormalizer.normalize(channelName),
                            tvArchive = obj.optInt("tv_archive", 0),
                            tvArchiveDuration = obj.optInt("tv_archive_duration", 0)
                        )
                    )
                }

                "vod" -> {
                    val sid = obj.optString("stream_id").trim()
                    if (sid.isEmpty()) continue
                    val ext = obj.optString("container_extension", "mp4").ifBlank { "mp4" }
                    val cat = obj.optString("category_id", categoryId).ifBlank { categoryId }
                    val movieName = obj.optString("name", "Film")
                    result.add(
                        MediaItemEntity(
                            profileId = profile.id,
                            mediaType = "vod",
                            streamId = sid,
                            categoryId = cat,
                            num = i + 1,
                            name = movieName,
                            streamUrl = "$base/movie/$userEnc/$passEnc/$sid.$ext",
                            logoUrl = obj.optString("stream_icon", ""),
                            rating = obj.optString("rating", ""),
                            containerExtension = ext,
                            epgChannelId = "",
                            plot = "",
                            releaseYear = "",
                            sortOrder = i,
                            normalizedName = TurkishSearchNormalizer.normalize(movieName)
                        )
                    )
                }

                else -> {
                    val sid = obj.optString("series_id").trim()
                    if (sid.isEmpty()) continue
                    val cat = obj.optString("category_id", categoryId).ifBlank { categoryId }
                    val release = obj.optString("releaseDate", "")
                    val seriesName = obj.optString("name", "Dizi")
                    result.add(
                        MediaItemEntity(
                            profileId = profile.id,
                            mediaType = "series",
                            streamId = sid,
                            categoryId = cat,
                            num = i + 1,
                            name = seriesName,
                            streamUrl = "",
                            logoUrl = obj.optString("cover", ""),
                            rating = obj.optString("rating", ""),
                            containerExtension = "",
                            epgChannelId = "",
                            plot = obj.optString("plot", ""),
                            releaseYear = if (release.length >= 4) release.substring(0, 4) else release,
                            sortOrder = i,
                            normalizedName = TurkishSearchNormalizer.normalize(seriesName)
                        )
                    )
                }
            }
        }
        result
    }

    suspend fun fetchShortEpg(
        profile: ProfileEntity,
        streamId: String
    ): List<EpgEntity> = withContext(Dispatchers.IO) {
        if (profile.type != "xtream") return@withContext emptyList()
        val raw = httpGetText(
            buildApiUrl(profile, "get_short_epg", mapOf("stream_id" to streamId, "limit" to "8"))
        )
        parseEpgListings(profile.id, streamId, raw)
    }

    /**
     * Fetches full EPG schedule (past catch-up + current + upcoming programs) via Xtream get_simple_data_table.
     */
    suspend fun fetchFullEpg(
        profile: ProfileEntity,
        streamId: String
    ): List<EpgEntity> = withContext(Dispatchers.IO) {
        if (profile.type != "xtream") return@withContext emptyList()
        val raw = try {
            httpGetText(
                buildApiUrl(profile, "get_simple_data_table", mapOf("stream_id" to streamId))
            )
        } catch (_: Exception) {
            ""
        }
        val parsed = parseEpgListings(profile.id, streamId, raw)
        if (parsed.isNotEmpty()) parsed else fetchShortEpg(profile, streamId)
    }

    private fun parseEpgListings(profileId: String, streamId: String, raw: String): List<EpgEntity> {
        val json = try {
            JSONObject(raw.ifBlank { "{}" })
        } catch (_: Exception) {
            return emptyList()
        }
        val arr = json.optJSONArray("epg_listings") ?: return emptyList()
        val now = System.currentTimeMillis()
        val list = ArrayList<EpgEntity>(arr.length())
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val startSec = obj.optLong("start_timestamp", 0L)
            val stopSec = obj.optLong("stop_timestamp", 0L)
            val startMs = if (startSec > 0L) startSec * 1000L else parseEpgDateMs(obj.optString("start", "")) ?: now
            val endMs = if (stopSec > 0L) stopSec * 1000L else parseEpgDateMs(obj.optString("end", "")) ?: (startMs + 3600_000L)
            list.add(
                EpgEntity(
                    profileId = profileId,
                    streamId = streamId,
                    title = decodeBase64Safe(obj.optString("title", "Program")),
                    description = decodeBase64Safe(obj.optString("description", "")),
                    startMs = startMs,
                    endMs = endMs,
                    fetchedAt = now
                )
            )
        }
        return list
    }

    private fun parseEpgDateMs(dateStr: String): Long? {
        if (dateStr.isBlank()) return null
        return try {
            SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).parse(dateStr.trim())?.time
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Standard Xtream Codes Catch-up / Timeshift playback URL:
     * {base}/timeshift/{username}/{password}/{durationMinutes}/{yyyy-MM-dd:HH-mm}/{streamId}.ts
     */
    fun buildCatchupUrl(
        profile: ProfileEntity,
        streamId: String,
        startMs: Long,
        endMs: Long
    ): String {
        val base = normalizeBase(profile.serverUrl)
        val userEnc = encodePathSeg(profile.username)
        val passEnc = encodePathSeg(profile.password)
        val durationMin = (((endMs - startMs) / 60_000L).coerceIn(5L, 360L)).toInt()
        val fmt = SimpleDateFormat("yyyy-MM-dd:HH-mm", Locale.US).apply {
            timeZone = TimeZone.getDefault()
        }
        val startFormatted = fmt.format(Date(startMs))
        return "$base/timeshift/$userEnc/$passEnc/$durationMin/$startFormatted/$streamId.ts"
    }

    suspend fun fetchVodDetail(profile: ProfileEntity, vodId: String): VodDetailModel? =
        withContext(Dispatchers.IO) {
            if (profile.type != "xtream") return@withContext null
            val raw = httpGetText(buildApiUrl(profile, "get_vod_info", mapOf("vod_id" to vodId)))
            val info = JSONObject(raw.ifBlank { "{}" }).optJSONObject("info") ?: return@withContext null
            val rel = info.optString("releasedate", "")
            VodDetailModel(
                plot = info.optString("plot", ""),
                genre = info.optString("genre", ""),
                year = if (rel.length >= 4) rel.substring(0, 4) else rel,
                duration = info.optString("duration", ""),
                rating = info.optString("rating", "")
            )
        }

    suspend fun fetchSeriesDetail(profile: ProfileEntity, seriesId: String): SeriesDetailModel =
        withContext(Dispatchers.IO) {
            if (profile.type != "xtream") return@withContext SeriesDetailModel("", emptyList())
            val raw = httpGetText(buildApiUrl(profile, "get_series_info", mapOf("series_id" to seriesId)))
            val root = JSONObject(raw.ifBlank { "{}" })
            val plot = root.optJSONObject("info")?.optString("plot", "").orEmpty()
            val episodesObj = root.optJSONObject("episodes")
            val base = normalizeBase(profile.serverUrl)
            val userEnc = encodePathSeg(profile.username)
            val passEnc = encodePathSeg(profile.password)
            val episodes = ArrayList<SeriesEpisodeModel>()

            if (episodesObj != null) {
                val seasonKeys = episodesObj.keys().asSequence().toList()
                    .sortedBy { it.toIntOrNull() ?: Int.MAX_VALUE }
                for (seasonKey in seasonKeys) {
                    val arr = episodesObj.optJSONArray(seasonKey) ?: continue
                    val seasonNum = seasonKey.toIntOrNull() ?: 1
                    for (i in 0 until arr.length()) {
                        val ep = arr.optJSONObject(i) ?: continue
                        val epId = ep.optString("id").trim()
                        if (epId.isEmpty()) continue
                        val ext = ep.optString("container_extension", "mp4").ifBlank { "mp4" }
                        val epNum = ep.optInt("episode_num", i + 1)
                        val infoObj = ep.optJSONObject("info")
                        episodes.add(
                            SeriesEpisodeModel(
                                id = epId,
                                seasonNum = seasonNum,
                                episodeNum = epNum,
                                title = ep.optString("title", "Bölüm $epNum"),
                                streamUrl = "$base/series/$userEnc/$passEnc/$epId.$ext",
                                duration = infoObj?.optString("duration", "").orEmpty()
                            )
                        )
                    }
                }
            }
            SeriesDetailModel(plot = plot, episodes = episodes)
        }

    /**
     * Streams M3U playlist line-by-line without holding giant raw strings in memory.
     */
    suspend fun fetchAndParseM3u(
        profile: ProfileEntity
    ): Pair<List<CategoryEntity>, List<MediaItemEntity>> = withContext(Dispatchers.IO) {
        val url = normalizeBase(profile.m3uUrl)
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", "IPTVSmartersPro/4.0 (Android TV)")
            .build()

        val categoriesMap = LinkedHashMap<String, CategoryEntity>()
        val items = ArrayList<MediaItemEntity>()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("M3U listesi indirilemedi (HTTP ${resp.code})")
            }
            val bodyStream = resp.body?.byteStream()
                ?: throw IllegalStateException("M3U içeriği boş.")
            BufferedReader(InputStreamReader(bodyStream, StandardCharsets.UTF_8)).use { reader ->
                var pendingName = ""
                var pendingGroup = "Genel"
                var pendingLogo = ""
                var line = reader.readLine()
                var idx = 0
                while (line != null) {
                    val trimmed = line.trim()
                    if (trimmed.startsWith("#EXTINF:", ignoreCase = true)) {
                        pendingGroup = extractAttr(trimmed, "group-title").ifBlank { "Genel" }
                        pendingLogo = extractAttr(trimmed, "tvg-logo")
                        val commaIdx = trimmed.lastIndexOf(',')
                        pendingName = if (commaIdx >= 0 && commaIdx + 1 < trimmed.length) {
                            trimmed.substring(commaIdx + 1).trim()
                        } else {
                            "Kanal ${idx + 1}"
                        }
                    } else if (trimmed.isNotEmpty() && !trimmed.startsWith("#")) {
                        val lower = trimmed.lowercase()
                        val mediaType = when {
                            lower.contains("/movie/") || lower.endsWith(".mkv") || lower.endsWith(".mp4") -> "vod"
                            lower.contains("/series/") -> "series"
                            else -> "live"
                        }
                        val catKey = "${mediaType}_$pendingGroup"
                        val catId = catKey.hashCode().toString()
                        if (!categoriesMap.containsKey(catKey)) {
                            categoriesMap[catKey] = CategoryEntity(
                                profileId = profile.id,
                                mediaType = mediaType,
                                categoryId = catId,
                                categoryName = pendingGroup,
                                sortOrder = categoriesMap.size
                            )
                        }
                        idx++
                        val itemName = pendingName.ifBlank { "Kanal $idx" }
                        items.add(
                            MediaItemEntity(
                                profileId = profile.id,
                                mediaType = mediaType,
                                streamId = "m3u_$idx",
                                categoryId = catId,
                                num = idx,
                                name = itemName,
                                streamUrl = trimmed,
                                logoUrl = pendingLogo,
                                rating = "",
                                containerExtension = "",
                                epgChannelId = "",
                                plot = "",
                                releaseYear = "",
                                sortOrder = idx,
                                normalizedName = TurkishSearchNormalizer.normalize(itemName)
                            )
                        )
                        pendingName = ""
                        pendingLogo = ""
                    }
                    line = reader.readLine()
                }
            }
        }
        Pair(categoriesMap.values.toList(), items)
    }

    private fun extractAttr(extinf: String, attr: String): String {
        val marker = "$attr=\""
        val start = extinf.indexOf(marker, ignoreCase = true)
        if (start < 0) return ""
        val valueStart = start + marker.length
        val end = extinf.indexOf('"', valueStart)
        return if (end > valueStart) extinf.substring(valueStart, end).trim() else ""
    }

    private fun decodeBase64Safe(raw: String): String {
        if (raw.isBlank()) return ""
        return try {
            val bytes = Base64.decode(raw, Base64.DEFAULT)
            String(bytes, StandardCharsets.UTF_8).trim()
        } catch (_: Exception) {
            raw.trim()
        }
    }

    companion object {
        const val ALL_CATEGORY_ID = "__ALL__"
    }
}
