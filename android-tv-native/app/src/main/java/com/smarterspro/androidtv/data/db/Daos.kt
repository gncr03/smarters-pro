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
          AND (normalizedName LIKE :normPattern OR name LIKE :rawPattern)
        ORDER BY CASE mediaType WHEN 'live' THEN 0 WHEN 'vod' THEN 1 ELSE 2 END, sortOrder ASC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchAll(
        profileId: String,
        normPattern: String,
        rawPattern: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items
        WHERE profileId = :profileId
          AND (normalizedName LIKE :normPattern OR name LIKE :rawPattern)
        """
    )
    suspend fun countSearchAll(
        profileId: String,
        normPattern: String,
        rawPattern: String
    ): Int

    @Query(
        """
        SELECT * FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND (normalizedName LIKE :normPattern OR name LIKE :rawPattern)
        ORDER BY sortOrder ASC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchByType(
        profileId: String,
        mediaType: String,
        normPattern: String,
        rawPattern: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND (normalizedName LIKE :normPattern OR name LIKE :rawPattern)
        """
    )
    suspend fun countSearchByType(
        profileId: String,
        mediaType: String,
        normPattern: String,
        rawPattern: String
    ): Int

    @Query(
        """
        SELECT * FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND categoryId = :categoryId
          AND (normalizedName LIKE :normPattern OR name LIKE :rawPattern)
        ORDER BY sortOrder ASC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchInCategory(
        profileId: String,
        mediaType: String,
        categoryId: String,
        normPattern: String,
        rawPattern: String,
        limit: Int,
        offset: Int
    ): List<MediaItemEntity>

    @Query(
        """
        SELECT COUNT(*) FROM media_items
        WHERE profileId = :profileId
          AND mediaType = :mediaType
          AND categoryId = :categoryId
          AND (normalizedName LIKE :normPattern OR name LIKE :rawPattern)
        """
    )
    suspend fun countSearchInCategory(
        profileId: String,
        mediaType: String,
        categoryId: String,
        normPattern: String,
        rawPattern: String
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
        "SELECT * FROM epg_programs WHERE profileId = :profileId AND streamId = :streamId AND endMs >= :fromMs ORDER BY startMs ASC LIMIT 120"
    )
    suspend fun getFullScheduleForChannel(
        profileId: String,
        streamId: String,
        fromMs: Long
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
          AND (m.normalizedName LIKE :normPattern OR m.name LIKE :rawPattern)
        ORDER BY f.addedAt DESC
        LIMIT :limit OFFSET :offset
        """
    )
    suspend fun searchFavoriteItemsPage(
        profileId: String,
        mediaType: String,
        normPattern: String,
        rawPattern: String,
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
          AND (m.normalizedName LIKE :normPattern OR m.name LIKE :rawPattern)
        """
    )
    suspend fun countSearchFavoriteItems(
        profileId: String,
        mediaType: String,
        normPattern: String,
        rawPattern: String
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

@Dao
interface ReminderDao {
    @Query("SELECT * FROM reminders WHERE profileId = :profileId ORDER BY startMs ASC")
    suspend fun getAllForProfile(profileId: String): List<ReminderEntity>

    @Query("SELECT * FROM reminders WHERE triggered = 0 AND startMs <= :nowMs ORDER BY startMs ASC")
    suspend fun getDueReminders(nowMs: Long): List<ReminderEntity>

    @Query("SELECT EXISTS(SELECT 1 FROM reminders WHERE id = :id)")
    suspend fun exists(id: String): Boolean

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(reminder: ReminderEntity)

    @Query("UPDATE reminders SET triggered = 1 WHERE id = :id")
    suspend fun markTriggered(id: String)

    @Query("DELETE FROM reminders WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM reminders WHERE triggered = 1 AND endMs < :cutoffMs")
    suspend fun pruneOldTriggered(cutoffMs: Long)
}

@Dao
interface RecordingDao {
    @Query("SELECT * FROM recordings WHERE profileId = :profileId ORDER BY startedAt DESC")
    suspend fun getAllForProfile(profileId: String): List<RecordingEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(recording: RecordingEntity)

    @Query("DELETE FROM recordings WHERE id = :id")
    suspend fun deleteById(id: String)
}
