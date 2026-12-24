package com.smarterspro.androidtv.data.repository

import com.smarterspro.androidtv.data.db.AppDatabase
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.EpgEntity
import com.smarterspro.androidtv.data.db.FavoriteEntity
import com.smarterspro.androidtv.data.db.LockedItemEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.ProfileEntity
import com.smarterspro.androidtv.data.db.RecordingEntity
import com.smarterspro.androidtv.data.db.ReminderEntity
import com.smarterspro.androidtv.data.db.SeriesDetailModel
import com.smarterspro.androidtv.data.db.VodDetailModel
import com.smarterspro.androidtv.data.network.MacActivePlaylist
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.search.TurkishSearchNormalizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class IptvRepository(
    private val db: AppDatabase,
    private val api: XtreamApiClient
) {
    private val indexedSearchKeys = ConcurrentHashMap.newKeySet<String>()

    companion object {
        const val PAGE_SIZE = 50
        const val FAVORITES_CATEGORY_ID = "__FAVORITES__"
        private const val EPG_CACHE_TTL_MS = 20 * 60 * 1000L // 20 min SQLite EPG cache for fresh now-playing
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

    /**
     * Lightweight silent Xtream session ping (refreshes IP/session authorization on strict IPTV panels
     * so channels continue opening without requiring the user to manually reload from Accounts).
     */
    suspend fun pingXtreamSession(profile: ProfileEntity): Boolean = withContext(Dispatchers.IO) {
        if (profile.type != "xtream") return@withContext false
        try {
            api.authenticateXtream(profile)
        } catch (_: Exception) {
            false
        }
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
     * Supports Turkish diacritic-insensitive search (c/ç, s/ş, g/ğ, i/ı/İ, o/ö, u/ü) inside any category.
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
        val normPattern = TurkishSearchNormalizer.toLikePattern(cleanQuery)
        val rawPattern = "%$cleanQuery%"

        if (categoryId == FAVORITES_CATEGORY_ID) {
            if (cleanQuery.isNotEmpty()) {
                val totalFavs = db.favoriteDao().countSearchFavoriteItems(profile.id, mediaType, normPattern, rawPattern)
                val favItems = db.favoriteDao().searchFavoriteItemsPage(profile.id, mediaType, normPattern, rawPattern, PAGE_SIZE, offset)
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
            return@withContext if (isAll) {
                val matchedTotal = db.mediaItemDao().countSearchByType(profile.id, mediaType, normPattern, rawPattern)
                val matchedItems = db.mediaItemDao().searchByType(profile.id, mediaType, normPattern, rawPattern, PAGE_SIZE, offset)
                Pair(matchedItems, matchedTotal)
            } else {
                val matchedTotal = db.mediaItemDao().countSearchInCategory(profile.id, mediaType, categoryId, normPattern, rawPattern)
                val matchedItems = db.mediaItemDao().searchInCategory(profile.id, mediaType, categoryId, normPattern, rawPattern, PAGE_SIZE, offset)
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

    suspend fun refreshAllProfileContent(profile: ProfileEntity): Unit = withContext(Dispatchers.IO) {
        if (profile.type == "m3u") {
            refreshM3uProfile(profile)
            return@withContext
        }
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

    /**
     * Reads EPG from Room SQLite cache first; refreshes asynchronously when missing or stale.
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
                    db.epgDao().pruneExpired(now - 7 * 24 * 60 * 60 * 1000L)
                }
                db.epgDao().getUpcomingForChannel(profile.id, streamId, now)
            } catch (_: Exception) {
                cached
            }
        }

    /**
     * Fetches full EPG schedule (past catch-up + current + upcoming) for the Program Guide overlay.
     */
    suspend fun getFullChannelEpg(profile: ProfileEntity, streamId: String): List<EpgEntity> =
        withContext(Dispatchers.IO) {
            val now = System.currentTimeMillis()
            val pastCutoff = now - 3 * 24 * 60 * 60 * 1000L
            if (profile.type == "xtream") {
                try {
                    val remote = api.fetchFullEpg(profile, streamId)
                    if (remote.isNotEmpty()) {
                        db.epgDao().insertAll(remote)
                        db.epgDao().pruneExpired(now - 7 * 24 * 60 * 60 * 1000L)
                    }
                } catch (_: Exception) {
                    // Fallback to cached Room rows below
                }
            }
            db.epgDao().getFullScheduleForChannel(profile.id, streamId, pastCutoff)
        }

    fun buildCatchupUrl(
        profile: ProfileEntity,
        streamId: String,
        startMs: Long,
        endMs: Long
    ): String = api.buildCatchupUrl(profile, streamId, startMs, endMs)

    // --- Reminders ---

    suspend fun getReminders(profileId: String): List<ReminderEntity> = withContext(Dispatchers.IO) {
        db.reminderDao().getAllForProfile(profileId)
    }

    suspend fun getDueReminders(nowMs: Long): List<ReminderEntity> = withContext(Dispatchers.IO) {
        db.reminderDao().getDueReminders(nowMs)
    }

    suspend fun saveReminder(reminder: ReminderEntity) = withContext(Dispatchers.IO) {
        db.reminderDao().upsert(reminder)
    }

    suspend fun markReminderTriggered(id: String) = withContext(Dispatchers.IO) {
        db.reminderDao().markTriggered(id)
        db.reminderDao().pruneOldTriggered(System.currentTimeMillis() - 24 * 60 * 60 * 1000L)
    }

    suspend fun deleteReminder(id: String) = withContext(Dispatchers.IO) {
        db.reminderDao().deleteById(id)
    }

    suspend fun hasReminder(id: String): Boolean = withContext(Dispatchers.IO) {
        db.reminderDao().exists(id)
    }

    // --- Recordings (DVR) ---

    suspend fun getRecordings(profileId: String): List<RecordingEntity> = withContext(Dispatchers.IO) {
        db.recordingDao().getAllForProfile(profileId).filter { File(it.filePath).exists() }
    }

    suspend fun saveRecording(recording: RecordingEntity) = withContext(Dispatchers.IO) {
        db.recordingDao().upsert(recording)
    }

    suspend fun deleteRecording(recording: RecordingEntity) = withContext(Dispatchers.IO) {
        try {
            File(recording.filePath).delete()
        } catch (_: Exception) {
            // Ignore
        }
        db.recordingDao().deleteById(recording.id)
    }

    suspend fun getVodDetail(profile: ProfileEntity, vodId: String): VodDetailModel? =
        api.fetchVodDetail(profile, vodId)

    suspend fun getSeriesDetail(profile: ProfileEntity, seriesId: String): SeriesDetailModel =
        api.fetchSeriesDetail(profile, seriesId)

    /**
     * Paginated Turkish-normalized SQLite search (50 items/page) across Live TV, Movies, and Series.
     * Matches seamlessly whether user types c or ç, s or ş, g or ğ, i or ı/İ, o or ö, u or ü.
     */
    suspend fun searchMediaPage(
        profileId: String,
        query: String,
        mediaTypeFilter: String?, // null = all, or "live" | "vod" | "series"
        pageIndex: Int
    ): Pair<List<MediaItemEntity>, Int> = withContext(Dispatchers.IO) {
        val clean = query.trim()
        if (clean.isEmpty()) return@withContext Pair(emptyList(), 0)

        val normPattern = TurkishSearchNormalizer.toLikePattern(clean)
        val rawPattern = "%$clean%"
        val offset = pageIndex * PAGE_SIZE

        if (mediaTypeFilter.isNullOrBlank()) {
            val total = db.mediaItemDao().countSearchAll(profileId, normPattern, rawPattern)
            val items = db.mediaItemDao().searchAll(profileId, normPattern, rawPattern, PAGE_SIZE, offset)
            Pair(items, total)
        } else {
            val total = db.mediaItemDao().countSearchByType(profileId, mediaTypeFilter, normPattern, rawPattern)
            val items = db.mediaItemDao().searchByType(profileId, mediaTypeFilter, normPattern, rawPattern, PAGE_SIZE, offset)
            Pair(items, total)
        }
    }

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
