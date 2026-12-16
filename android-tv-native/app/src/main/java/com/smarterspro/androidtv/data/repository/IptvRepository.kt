package com.smarterspro.androidtv.data.repository

import com.smarterspro.androidtv.data.db.AppDatabase
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.EpgEntity
import com.smarterspro.androidtv.data.db.FavoriteEntity
import com.smarterspro.androidtv.data.db.LockedItemEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.ProfileEntity
import com.smarterspro.androidtv.data.db.SeriesDetailModel
import com.smarterspro.androidtv.data.db.VodDetailModel
import com.smarterspro.androidtv.data.network.MacActivePlaylist
import com.smarterspro.androidtv.data.network.XtreamApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class IptvRepository(
    private val db: AppDatabase,
    private val api: XtreamApiClient
) {
    private val trLocale = Locale("tr", "TR")
    private val indexedSearchKeys = ConcurrentHashMap.newKeySet<String>()

    companion object {
        const val PAGE_SIZE = 50
        const val FAVORITES_CATEGORY_ID = "__FAVORITES__"
        private const val EPG_CACHE_TTL_MS = 6 * 60 * 60 * 1000L // 6 hours SQLite EPG cache
    }

    suspend fun getAllProfiles(): List<ProfileEntity> = withContext(Dispatchers.IO) {
        db.profileDao().getAll()
    }

    suspend fun getActiveProfile(): ProfileEntity? = withContext(Dispatchers.IO) {
        db.profileDao().getActive()
    }

    suspend fun activateProfile(profileId: String): ProfileEntity? = withContext(Dispatchers.IO) {
        db.profileDao().clearActive()
        db.profileDao().markActive(profileId, System.currentTimeMillis())
        db.profileDao().getActive()
    }

    suspend fun loginXtreamAndSyncCategories(
        name: String,
        serverUrl: String,
        username: String,
        password: String
    ): ProfileEntity = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val profile = ProfileEntity(
            id = UUID.randomUUID().toString(),
            name = name.ifBlank { username },
            type = "xtream",
            serverUrl = serverUrl.trim(),
            username = username.trim(),
            password = password.trim(),
            m3uUrl = "",
            isActive = true,
            updatedAt = now
        )
        api.authenticateXtream(profile)
        db.profileDao().clearActive()
        db.profileDao().upsert(profile)

        // Startup fetches ONLY categories (tiny payload), NEVER all channels or EPG at once
        syncCategoriesForType(profile, "live")
        syncCategoriesForType(profile, "vod")
        syncCategoriesForType(profile, "series")
        profile
    }

    suspend fun loginM3uAndSync(name: String, m3uUrl: String): ProfileEntity =
        withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            val profile = ProfileEntity(
                id = UUID.randomUUID().toString(),
                name = name.ifBlank { "M3U Liste" },
                type = "m3u",
                serverUrl = "",
                username = "",
                password = "",
                m3uUrl = m3uUrl.trim(),
                isActive = true,
                updatedAt = now
            )
            val (categories, items) = api.fetchAndParseM3u(profile)
            db.profileDao().clearActive()
            db.profileDao().upsert(profile)
            if (categories.isNotEmpty()) {
                db.categoryDao().insertAll(categories)
            }
            if (items.isNotEmpty()) {
                items.chunked(500).forEach { batch ->
                    db.mediaItemDao().insertAll(batch)
                }
            }
            profile
        }

    /**
     * Syncs a playlist assigned to this device's MAC address from the Web MAC Panel.
     * Uses lazy categories-first loading for Xtream so playback & startup stay instant.
     */
    suspend fun syncMacPlaylist(
        macId: String,
        playlist: MacActivePlaylist
    ): ProfileEntity = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        val profileId = "mac_${macId}_${playlist.id}"
        val isM3u = playlist.type == "m3u_url"

        val profile = ProfileEntity(
            id = profileId,
            name = playlist.name.ifBlank { "MAC Listesi" },
            type = if (isM3u) "m3u" else "xtream",
            serverUrl = if (isM3u) "" else playlist.serverUrl.trim(),
            username = if (isM3u) "" else playlist.username.trim(),
            password = if (isM3u) "" else playlist.password.trim(),
            m3uUrl = if (isM3u) playlist.m3uUrl.trim() else "",
            isActive = true,
            updatedAt = now
        )

        // Remove stale MAC profiles for this MAC so only the current panel playlist remains
        val existingProfiles = db.profileDao().getAll()
        for (old in existingProfiles) {
            if (old.id.startsWith("mac_")) {
                clearProfileMediaCache(old.id)
                if (old.id != profileId) {
                    db.profileDao().deleteById(old.id)
                }
            }
        }

        if (!isM3u) {
            api.authenticateXtream(profile)
            db.profileDao().clearActive()
            db.profileDao().upsert(profile)
            syncCategoriesForType(profile, "live")
            syncCategoriesForType(profile, "vod")
            syncCategoriesForType(profile, "series")
        } else {
            val (categories, items) = api.fetchAndParseM3u(profile)
            db.profileDao().clearActive()
            db.profileDao().upsert(profile)
            if (categories.isNotEmpty()) {
                db.categoryDao().insertAll(categories)
            }
            if (items.isNotEmpty()) {
                items.chunked(500).forEach { batch ->
                    db.mediaItemDao().insertAll(batch)
                }
            }
        }
        profile
    }

    suspend fun removeAllMacProfiles(): Unit = withContext(Dispatchers.IO) {
        val existing = db.profileDao().getAll()
        for (p in existing) {
            if (p.id.startsWith("mac_")) {
                clearProfileMediaCache(p.id)
                db.profileDao().deleteById(p.id)
            }
        }
    }

    private suspend fun clearProfileMediaCache(profileId: String) {
        for (type in listOf("live", "vod", "series")) {
            indexedSearchKeys.remove("${profileId}_$type")
            db.categoryDao().deleteForType(profileId, type)
            db.mediaItemDao().deleteAllForType(profileId, type)
        }
    }

    suspend fun getCategories(
        profile: ProfileEntity,
        mediaType: String,
        forceRefresh: Boolean = false
    ): List<CategoryEntity> = withContext(Dispatchers.IO) {
        val cached = db.categoryDao().getCategories(profile.id, mediaType)
        if (cached.isNotEmpty() && !forceRefresh) {
            return@withContext cached
        }
        if (profile.type == "xtream") {
            return@withContext syncCategoriesForType(profile, mediaType)
        }
        cached
    }

    private suspend fun syncCategoriesForType(
        profile: ProfileEntity,
        mediaType: String
    ): List<CategoryEntity> {
        return try {
            val remote = api.fetchCategories(profile, mediaType)
            db.categoryDao().deleteForType(profile.id, mediaType)
            if (remote.isNotEmpty()) {
                db.categoryDao().insertAll(remote)
            }
            remote
        } catch (_: Exception) {
            db.categoryDao().getCategories(profile.id, mediaType)
        }
    }

    /**
     * Loads a single page (50 items) from Room SQLite. If the selected category hasn't been
     * downloaded yet (or forceRefresh is true), fetches ONLY that category lazily in background IO coroutine.
     * Supports instant paginated search within the selected category (including Favorites).
     */
    suspend fun loadCategoryPage(
        profile: ProfileEntity,
        mediaType: String,
        categoryId: String,
        pageIndex: Int,
        forceRefresh: Boolean = false,
        searchQuery: String = ""
    ): Pair<List<MediaItemEntity>, Int> = withContext(Dispatchers.IO) {
        val offset = pageIndex * PAGE_SIZE
        val cleanQuery = searchQuery.trim()

        if (categoryId == FAVORITES_CATEGORY_ID) {
            if (cleanQuery.isNotEmpty()) {
                val (qRaw, qLower, qUpper, qTitle) = buildTurkishLikePatterns(cleanQuery)
                val totalFavs = db.favoriteDao().countSearchFavoriteItems(profile.id, mediaType, qRaw, qLower, qUpper, qTitle)
                val favItems = db.favoriteDao().searchFavoriteItemsPage(profile.id, mediaType, qRaw, qLower, qUpper, qTitle, PAGE_SIZE, offset)
                return@withContext Pair(favItems, totalFavs)
            }
            val totalFavs = db.favoriteDao().countFavoriteItems(profile.id, mediaType)
            val favItems = db.favoriteDao().getFavoriteItemsPage(profile.id, mediaType, PAGE_SIZE, offset)
            return@withContext Pair(favItems, totalFavs)
        }

        val isAll = categoryId == XtreamApiClient.ALL_CATEGORY_ID
        val fullKey = "${profile.id}_$mediaType"
        var total = if (isAll) {
            db.mediaItemDao().countAll(profile.id, mediaType)
        } else {
            db.mediaItemDao().countByCategory(profile.id, mediaType, categoryId)
        }

        val needsRemoteFetch = pageIndex == 0 && profile.type == "xtream" && (
            total == 0 || forceRefresh || (isAll && !indexedSearchKeys.contains(fullKey))
        )

        if (needsRemoteFetch) {
            val remote = api.fetchCategoryItems(profile, mediaType, categoryId)
            if (remote.isNotEmpty()) {
                if (isAll) {
                    db.mediaItemDao().deleteAllForType(profile.id, mediaType)
                    indexedSearchKeys.add(fullKey)
                } else {
                    db.mediaItemDao().deleteCategoryItems(profile.id, mediaType, categoryId)
                }
                remote.chunked(500).forEach { batch ->
                    db.mediaItemDao().insertAll(batch)
                }
                total = remote.size
            }
        }

        if (cleanQuery.isNotEmpty()) {
            val (qRaw, qLower, qUpper, qTitle) = buildTurkishLikePatterns(cleanQuery)
            return@withContext if (isAll) {
                val matchedTotal = db.mediaItemDao().countSearchByType(profile.id, mediaType, qRaw, qLower, qUpper, qTitle)
                val matchedItems = db.mediaItemDao().searchByType(profile.id, mediaType, qRaw, qLower, qUpper, qTitle, PAGE_SIZE, offset)
                Pair(matchedItems, matchedTotal)
            } else {
                val matchedTotal = db.mediaItemDao().countSearchInCategory(profile.id, mediaType, categoryId, qRaw, qLower, qUpper, qTitle)
                val matchedItems = db.mediaItemDao().searchInCategory(profile.id, mediaType, categoryId, qRaw, qLower, qUpper, qTitle, PAGE_SIZE, offset)
                Pair(matchedItems, matchedTotal)
            }
        }

        val pageItems = if (isAll) {
            db.mediaItemDao().getPageAll(profile.id, mediaType, PAGE_SIZE, offset)
        } else {
            db.mediaItemDao().getPageByCategory(profile.id, mediaType, categoryId, PAGE_SIZE, offset)
        }
        Pair(pageItems, total)
    }

    suspend fun getFavoriteIds(profileId: String, mediaType: String): Set<String> =
        withContext(Dispatchers.IO) {
            db.favoriteDao().getFavoriteIds(profileId, mediaType).toHashSet()
        }

    suspend fun toggleFavorite(
        profileId: String,
        mediaType: String,
        streamId: String
    ): Boolean = withContext(Dispatchers.IO) {
        val exists = db.favoriteDao().isFavorite(profileId, mediaType, streamId)
        if (exists) {
            db.favoriteDao().delete(profileId, mediaType, streamId)
            false
        } else {
            db.favoriteDao().upsert(
                FavoriteEntity(
                    profileId = profileId,
                    mediaType = mediaType,
                    streamId = streamId,
                    addedAt = System.currentTimeMillis()
                )
            )
            true
        }
    }

    suspend fun getLockedIds(
        profileId: String,
        targetType: String,
        mediaType: String
    ): Set<String> = withContext(Dispatchers.IO) {
        db.lockedItemDao().getLockedIds(profileId, targetType, mediaType).toHashSet()
    }

    suspend fun toggleLock(
        profileId: String,
        targetType: String,
        mediaType: String,
        targetId: String
    ): Boolean = withContext(Dispatchers.IO) {
        val exists = db.lockedItemDao().isLocked(profileId, targetType, mediaType, targetId)
        if (exists) {
            db.lockedItemDao().delete(profileId, targetType, mediaType, targetId)
            false
        } else {
            db.lockedItemDao().upsert(
                LockedItemEntity(
                    profileId = profileId,
                    targetType = targetType,
                    mediaType = mediaType,
                    targetId = targetId,
                    lockedAt = System.currentTimeMillis()
                )
            )
            true
        }
    }

    /**
     * Full profile refresh triggered by top bar "↻ Yenile":
     * Updates ALL Live TV, Movies, and Series categories and clears stale media cache
     * while preserving all user Favorites & Locks.
     */
    suspend fun refreshAllProfileContent(profile: ProfileEntity): Unit = withContext(Dispatchers.IO) {
        if (profile.type == "m3u") {
            refreshM3uProfile(profile)
            return@withContext
        }
        // Clear stale items & search index so every Live/Movie/Series category pulls fresh server data
        for (type in listOf("live", "vod", "series")) {
            indexedSearchKeys.remove("${profile.id}_$type")
            db.mediaItemDao().deleteAllForType(profile.id, type)
            syncCategoriesForType(profile, type)
        }
    }

    suspend fun refreshM3uProfile(profile: ProfileEntity): Unit = withContext(Dispatchers.IO) {
        if (profile.type != "m3u" || profile.m3uUrl.isBlank()) return@withContext
        val (categories, items) = api.fetchAndParseM3u(profile)
        clearProfileMediaCache(profile.id)
        if (categories.isNotEmpty()) {
            db.categoryDao().insertAll(categories)
        }
        if (items.isNotEmpty()) {
            items.chunked(500).forEach { batch ->
                db.mediaItemDao().insertAll(batch)
            }
        }
    }

    private data class LikePatterns(val raw: String, val lower: String, val upper: String, val title: String)

    private fun buildTurkishLikePatterns(clean: String): LikePatterns {
        val raw = "%$clean%"
        val lower = "%${clean.lowercase(trLocale)}%"
        val upper = "%${clean.uppercase(trLocale)}%"
        val title = "%" + clean.lowercase(trLocale).replaceFirstChar {
            if (it.isLowerCase()) it.titlecase(trLocale) else it.toString()
        } + "%"
        return LikePatterns(raw, lower, upper, title)
    }

    /**
     * Reads EPG from Room SQLite cache first; refreshes asynchronously only when missing or older than 6h.
     */
    suspend fun getCachedEpg(profile: ProfileEntity, streamId: String): List<EpgEntity> =
        withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            val cached = db.epgDao().getUpcomingForChannel(profile.id, streamId, now)
            val lastFetched = db.epgDao().getLastFetchedAt(profile.id, streamId) ?: 0L
            val isFresh = (now - lastFetched) < EPG_CACHE_TTL_MS

            if (cached.isNotEmpty() && isFresh) {
                return@withContext cached
            }

            if (profile.type != "xtream") {
                return@withContext cached
            }

            return@withContext try {
                val remote = api.fetchShortEpg(profile, streamId)
                if (remote.isNotEmpty()) {
                    db.epgDao().insertAll(remote)
                    db.epgDao().pruneExpired(now - 24 * 60 * 60 * 1000L)
                }
                db.epgDao().getUpcomingForChannel(profile.id, streamId, now)
            } catch (_: Exception) {
                cached
            }
        }

    suspend fun getVodDetail(profile: ProfileEntity, vodId: String): VodDetailModel? =
        api.fetchVodDetail(profile, vodId)

    suspend fun getSeriesDetail(profile: ProfileEntity, seriesId: String): SeriesDetailModel =
        api.fetchSeriesDetail(profile, seriesId)

    /**
     * Paginated SQLite search (50 items/page) across Live TV, Movies, and Series.
     * Supports Turkish casing variants without loading the full table into memory.
     */
    suspend fun searchMediaPage(
        profileId: String,
        query: String,
        mediaTypeFilter: String?, // null = all, or "live" | "vod" | "series"
        pageIndex: Int
    ): Pair<List<MediaItemEntity>, Int> = withContext(Dispatchers.IO) {
        val clean = query.trim()
        if (clean.isEmpty()) return@withContext Pair(emptyList(), 0)

        val raw = "%$clean%"
        val lower = "%${clean.lowercase(trLocale)}%"
        val upper = "%${clean.uppercase(trLocale)}%"
        val title = "%" + clean.lowercase(trLocale).replaceFirstChar {
            if (it.isLowerCase()) it.titlecase(trLocale) else it.toString()
        } + "%"
        val offset = pageIndex * PAGE_SIZE

        if (mediaTypeFilter.isNullOrBlank()) {
            val total = db.mediaItemDao().countSearchAll(profileId, raw, lower, upper, title)
            val items = db.mediaItemDao().searchAll(profileId, raw, lower, upper, title, PAGE_SIZE, offset)
            Pair(items, total)
        } else {
            val total = db.mediaItemDao().countSearchByType(profileId, mediaTypeFilter, raw, lower, upper, title)
            val items = db.mediaItemDao().searchByType(profileId, mediaTypeFilter, raw, lower, upper, title, PAGE_SIZE, offset)
            Pair(items, total)
        }
    }

    /**
     * On-demand background indexing for Xtream Search ONLY (never triggered at app startup).
     * Downloads the requested mediaType catalog into Room SQLite once per session if needed
     * so Search finds channels, movies, and series even in categories not yet opened.
     */
    suspend fun ensureSearchIndexForType(
        profile: ProfileEntity,
        mediaType: String,
        forceRefresh: Boolean = false
    ): Boolean = withContext(Dispatchers.IO) {
        if (profile.type != "xtream") return@withContext false
        val key = "${profile.id}_$mediaType"
        if (!forceRefresh && indexedSearchKeys.contains(key)) return@withContext false

        return@withContext try {
            val remote = api.fetchCategoryItems(profile, mediaType, XtreamApiClient.ALL_CATEGORY_ID)
            if (remote.isNotEmpty()) {
                remote.chunked(500).forEach { batch ->
                    db.mediaItemDao().insertAll(batch)
                }
            }
            indexedSearchKeys.add(key)
            true
        } catch (_: Exception) {
            false
        }
    }
}
