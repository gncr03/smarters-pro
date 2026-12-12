package com.smarterspro.androidtv.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

@Dao
interface ProfileDao {
    @Query("SELECT * FROM profiles ORDER BY updatedAt DESC")
    suspend fun getAll(): List<ProfileEntity>

    @Query("SELECT * FROM profiles WHERE isActive = 1 LIMIT 1")
    suspend fun getActive(): ProfileEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(profile: ProfileEntity)

    @Query("UPDATE profiles SET isActive = 0")
    suspend fun clearActive()

    @Query("UPDATE profiles SET isActive = 1, updatedAt = :now WHERE id = :id")
    suspend fun markActive(id: String, now: Long)

    @Query("DELETE FROM profiles WHERE id = :id")
    suspend fun deleteById(id: String)
}

@Dao
interface CategoryDao {
    @Query(
        "SELECT * FROM categories WHERE profileId = :profileId AND mediaType = :mediaType ORDER BY sortOrder ASC"
    )
    suspend fun getCategories(profileId: String, mediaType: String): List<CategoryEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(items: List<CategoryEntity>)

    @Query("DELETE FROM categories WHERE profileId = :profileId AND mediaType = :mediaType")
    suspend fun deleteForType(profileId: String, mediaType: String)
}

@Dao
interface MediaItemDao {
    @Query(
        "SELECT * FROM media_items WHERE profileId = :profileId AND mediaType = :mediaType AND categoryId = :categoryId ORDER BY sortOrder ASC LIMIT :limit OFFSET :offset"
    )
    suspend fun getPageByCategory(
        profileId: String,
        mediaType: String,
        categoryId: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        "SELECT * FROM media_items WHERE profileId = :profileId AND mediaType = :mediaType ORDER BY sortOrder ASC LIMIT :limit OFFSET :offset"
    )
    suspend fun getPageAll(
        profileId: String,
        mediaType: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        "SELECT COUNT(*) FROM media_items WHERE profileId = :profileId AND mediaType = :mediaType AND categoryId = :categoryId"
    )
    suspend fun countByCategory(profileId: String, mediaType: String, categoryId: String): Int

    @Query("SELECT COUNT(*) FROM media_items WHERE profileId = :profileId AND mediaType = :mediaType")
    suspend fun countAll(profileId: String, mediaType: String): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(items: List<MediaItemEntity>)

    @Query(
        "DELETE FROM media_items WHERE profileId = :profileId AND mediaType = :mediaType AND categoryId = :categoryId"
    )
    suspend fun deleteCategoryItems(profileId: String, mediaType: String, categoryId: String)

    @Query("DELETE FROM media_items WHERE profileId = :profileId AND mediaType = :mediaType")
    suspend fun deleteAllForType(profileId: String, mediaType: String)

    @Query(
        """
        SELECT * FROM media_items
        WHERE profileId = :profileId
          AND (name LIKE :qRaw OR name LIKE :qLower OR name LIKE :qUpper OR name LIKE :qTitle)
        ORDER BY CASE mediaType WHEN 'live' THEN 0 WHEN 'vod' THEN 1 ELSE 2 END, sortOrder ASC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchAll(
        profileId: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items
        WHERE profileId = :profileId
          AND (name LIKE :qRaw OR name LIKE :qLower OR name LIKE :qUpper OR name LIKE :qTitle)
        """
    )
    suspend fun countSearchAll(
        profileId: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String
    ): Int

    @Query(
        """
        SELECT * FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND (name LIKE :qRaw OR name LIKE :qLower OR name LIKE :qUpper OR name LIKE :qTitle)
        ORDER BY sortOrder ASC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchByType(
        profileId: String,
        mediaType: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND (name LIKE :qRaw OR name LIKE :qLower OR name LIKE :qUpper OR name LIKE :qTitle)
        """
    )
    suspend fun countSearchByType(
        profileId: String,
        mediaType: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String
    ): Int

    @Query(
        """
        SELECT * FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND categoryId = :categoryId
          AND (name LIKE :qRaw OR name LIKE :qLower OR name LIKE :qUpper OR name LIKE :qTitle)
        ORDER BY sortOrder ASC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchInCategory(
        profileId: String,
        mediaType: String,
        categoryId: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND categoryId = :categoryId
          AND (name LIKE :qRaw OR name LIKE :qLower OR name LIKE :qUpper OR name LIKE :qTitle)
        """
    )
    suspend fun countSearchInCategory(
        profileId: String,
        mediaType: String,
        categoryId: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String
    ): Int
}

@Dao
interface EpgDao {
    @Query(
        "SELECT * FROM epg_programs WHERE profileId = :profileId AND streamId = :streamId AND endMs > :nowMs ORDER BY startMs ASC LIMIT 4"
    )
    suspend fun getUpcomingForChannel(
        profileId: String,
        streamId: String,
        nowMs: Long
    ): List<EpgEntity>

    @Query(
        "SELECT MAX(fetchedAt) FROM epg_programs WHERE profileId = :profileId AND streamId = :streamId"
    )
    suspend fun getLastFetchedAt(profileId: String, streamId: String): Long?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(items: List<EpgEntity>)

    @Query("DELETE FROM epg_programs WHERE endMs < :cutoffMs")
    suspend fun pruneExpired(cutoffMs: Long)
}

@Dao
interface FavoriteDao {
    @Query("SELECT streamId FROM favorites WHERE profileId = :profileId AND mediaType = :mediaType")
    suspend fun getFavoriteIds(profileId: String, mediaType: String): List<String>

    @Query(
        "SELECT EXISTS(SELECT 1 FROM favorites WHERE profileId = :profileId AND mediaType = :mediaType AND streamId = :streamId)"
    )
    suspend fun isFavorite(profileId: String, mediaType: String, streamId: String): Boolean

    @Query(
        """
        SELECT m.* FROM media_items m
        INNER JOIN favorites f
            ON m.profileId = f.profileId
            AND m.mediaType = f.mediaType
            AND m.streamId = f.streamId
        WHERE f.profileId = :profileId AND f.mediaType = :mediaType
        ORDER BY f.addedAt DESC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun getFavoriteItemsPage(
        profileId: String,
        mediaType: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items m
        INNER JOIN favorites f
            ON m.profileId = f.profileId
            AND m.mediaType = f.mediaType
            AND m.streamId = f.streamId
        WHERE f.profileId = :profileId AND f.mediaType = :mediaType
        """
    )
    suspend fun countFavoriteItems(profileId: String, mediaType: String): Int

    @Query(
        """
        SELECT m.* FROM media_items m
        INNER JOIN favorites f
            ON m.profileId = f.profileId
            AND m.mediaType = f.mediaType
            AND m.streamId = f.streamId
        WHERE f.profileId = :profileId AND f.mediaType = :mediaType
          AND (m.name LIKE :qRaw OR m.name LIKE :qLower OR m.name LIKE :qUpper OR m.name LIKE :qTitle)
        ORDER BY f.addedAt DESC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchFavoriteItemsPage(
        profileId: String,
        mediaType: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items m
        INNER JOIN favorites f
            ON m.profileId = f.profileId
            AND m.mediaType = f.mediaType
            AND m.streamId = f.streamId
        WHERE f.profileId = :profileId AND f.mediaType = :mediaType
          AND (m.name LIKE :qRaw OR m.name LIKE :qLower OR m.name LIKE :qUpper OR m.name LIKE :qTitle)
        """
    )
    suspend fun countSearchFavoriteItems(
        profileId: String,
        mediaType: String,
        qRaw: String,
        qLower: String,
        qUpper: String,
        qTitle: String
    ): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(favorite: FavoriteEntity)

    @Query("DELETE FROM favorites WHERE profileId = :profileId AND mediaType = :mediaType AND streamId = :streamId")
    suspend fun delete(profileId: String, mediaType: String, streamId: String)

    @Query("DELETE FROM favorites WHERE profileId = :profileId")
    suspend fun deleteForProfile(profileId: String)
}

@Dao
interface LockedItemDao {
    @Query("SELECT targetId FROM locked_items WHERE profileId = :profileId AND targetType = :targetType AND mediaType = :mediaType")
    suspend fun getLockedIds(profileId: String, targetType: String, mediaType: String): List<String>

    @Query(
        "SELECT EXISTS(SELECT 1 FROM locked_items WHERE profileId = :profileId AND targetType = :targetType AND mediaType = :mediaType AND targetId = :targetId)"
    )
    suspend fun isLocked(profileId: String, targetType: String, mediaType: String, targetId: String): Boolean

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: LockedItemEntity)

    @Query(
        "DELETE FROM locked_items WHERE profileId = :profileId AND targetType = :targetType AND mediaType = :mediaType AND targetId = :targetId"
    )
    suspend fun delete(profileId: String, targetType: String, mediaType: String, targetId: String)

    @Query("DELETE FROM locked_items WHERE profileId = :profileId")
    suspend fun deleteForProfile(profileId: String)
}
