package com.smarterspro.androidtv.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "profiles")
data class ProfileEntity(
    @PrimaryKey val id: String,
    val name: String,
    val type: String, // "xtream" | "m3u"
    val serverUrl: String,
    val username: String,
    val password: String,
    val m3uUrl: String,
    val isActive: Boolean,
    val updatedAt: Long
)

@Entity(
    tableName = "categories",
    primaryKeys = ["profileId", "mediaType", "categoryId"],
    indices = [Index(value = ["profileId", "mediaType", "sortOrder"])]
)
data class CategoryEntity(
    val profileId: String,
    val mediaType: String, // "live" | "vod" | "series"
    val categoryId: String,
    val categoryName: String,
    val sortOrder: Int
)

@Entity(
    tableName = "media_items",
    primaryKeys = ["profileId", "mediaType", "streamId"],
    indices = [
        Index(value = ["profileId", "mediaType", "categoryId", "sortOrder"]),
        Index(value = ["profileId", "mediaType", "sortOrder"]),
        Index(value = ["profileId", "mediaType", "normalizedName"])
    ]
)
data class MediaItemEntity(
    val profileId: String,
    val mediaType: String, // "live" | "vod" | "series"
    val streamId: String,
    val categoryId: String,
    val num: Int,
    val name: String,
    val streamUrl: String,
    val logoUrl: String,
    val rating: String,
    val containerExtension: String,
    val epgChannelId: String,
    val plot: String,
    val releaseYear: String,
    val sortOrder: Int,
    val normalizedName: String = "",
    val tvArchive: Int = 0,
    val tvArchiveDuration: Int = 0
)

@Entity(
    tableName = "epg_programs",
    primaryKeys = ["profileId", "streamId", "startMs"],
    indices = [Index(value = ["profileId", "streamId", "endMs"])]
)
data class EpgEntity(
    val profileId: String,
    val streamId: String,
    val title: String,
    val description: String,
    val startMs: Long,
    val endMs: Long,
    val fetchedAt: Long
)

@Entity(
    tableName = "favorites",
    primaryKeys = ["profileId", "mediaType", "streamId"],
    indices = [Index(value = ["profileId", "mediaType", "addedAt"])]
)
data class FavoriteEntity(
    val profileId: String,
    val mediaType: String,
    val streamId: String,
    val addedAt: Long
)

@Entity(
    tableName = "locked_items",
    primaryKeys = ["profileId", "targetType", "mediaType", "targetId"],
    indices = [Index(value = ["profileId", "targetType", "mediaType"])]
)
data class LockedItemEntity(
    val profileId: String,
    val targetType: String, // "item" | "category"
    val mediaType: String,  // "live" | "vod" | "series"
    val targetId: String,
    val lockedAt: Long
)

@Entity(
    tableName = "reminders",
    indices = [Index(value = ["profileId", "triggered", "startMs"])]
)
data class ReminderEntity(
    @PrimaryKey val id: String,
    val profileId: String,
    val streamId: String,
    val channelName: String,
    val streamUrl: String,
    val programTitle: String,
    val startMs: Long,
    val endMs: Long,
    val triggered: Boolean = false
)

@Entity(
    tableName = "recordings",
    indices = [Index(value = ["profileId", "startedAt"])]
)
data class RecordingEntity(
    @PrimaryKey val id: String,
    val profileId: String,
    val streamId: String,
    val channelName: String,
    val title: String,
    val filePath: String,
    val startedAt: Long,
    val durationMs: Long,
    val fileSizeBytes: Long
)

data class SeriesEpisodeModel(
    val id: String,
    val seasonNum: Int,
    val episodeNum: Int,
    val title: String,
    val streamUrl: String,
    val duration: String
)

data class SeriesDetailModel(
    val plot: String,
    val episodes: List<SeriesEpisodeModel>
)

data class VodDetailModel(
    val plot: String,
    val genre: String,
    val year: String,
    val duration: String,
    val rating: String
)
