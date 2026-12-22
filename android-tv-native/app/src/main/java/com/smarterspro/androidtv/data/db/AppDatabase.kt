package com.smarterspro.androidtv.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
    entities = [
        ProfileEntity::class,
        CategoryEntity::class,
        MediaItemEntity::class,
        EpgEntity::class,
        FavoriteEntity::class,
        LockedItemEntity::class,
        ReminderEntity::class,
        RecordingEntity::class
    ],
    version = 4,
    exportSchema = false
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun profileDao(): ProfileDao
    abstract fun categoryDao(): CategoryDao
    abstract fun mediaItemDao(): MediaItemDao
    abstract fun epgDao(): EpgDao
    abstract fun favoriteDao(): FavoriteDao
    abstract fun lockedItemDao(): LockedItemDao
    abstract fun reminderDao(): ReminderDao
    abstract fun recordingDao(): RecordingDao

    companion object {
        @Volatile
        private var INSTANCE: AppDatabase? = null

        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `favorites` (
                        `profileId` TEXT NOT NULL,
                        `mediaType` TEXT NOT NULL,
                        `streamId` TEXT NOT NULL,
                        `addedAt` INTEGER NOT NULL,
                        PRIMARY KEY(`profileId`, `mediaType`, `streamId`)
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_favorites_profileId_mediaType_addedAt` ON `favorites` (`profileId`, `mediaType`, `addedAt`)"
                )
            }
        }

        private val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `locked_items` (
                        `profileId` TEXT NOT NULL,
                        `targetType` TEXT NOT NULL,
                        `mediaType` TEXT NOT NULL,
                        `targetId` TEXT NOT NULL,
                        `lockedAt` INTEGER NOT NULL,
                        PRIMARY KEY(`profileId`, `targetType`, `mediaType`, `targetId`)
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_locked_items_profileId_targetType_mediaType` ON `locked_items` (`profileId`, `targetType`, `mediaType`)"
                )
            }
        }

        private val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE `media_items` ADD COLUMN `normalizedName` TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE `media_items` ADD COLUMN `tvArchive` INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE `media_items` ADD COLUMN `tvArchiveDuration` INTEGER NOT NULL DEFAULT 0")
                db.execSQL(
                    """
                    UPDATE `media_items` SET `normalizedName` = LOWER(
                        REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                        REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
                        REPLACE(`name`,
                        'Ç','c'),'ç','c'),'Ğ','g'),'ğ','g'),'İ','i'),'I','i'),
                        'ı','i'),'Ö','o'),'ö','o'),'Ş','s'),'ş','s'),'Ü','u'),'ü','u')
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_media_items_profileId_mediaType_normalizedName` ON `media_items` (`profileId`, `mediaType`, `normalizedName`)"
                )
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `reminders` (
                        `id` TEXT NOT NULL,
                        `profileId` TEXT NOT NULL,
                        `streamId` TEXT NOT NULL,
                        `channelName` TEXT NOT NULL,
                        `streamUrl` TEXT NOT NULL,
                        `programTitle` TEXT NOT NULL,
                        `startMs` INTEGER NOT NULL,
                        `endMs` INTEGER NOT NULL,
                        `triggered` INTEGER NOT NULL,
                        PRIMARY KEY(`id`)
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_reminders_profileId_triggered_startMs` ON `reminders` (`profileId`, `triggered`, `startMs`)"
                )
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `recordings` (
                        `id` TEXT NOT NULL,
                        `profileId` TEXT NOT NULL,
                        `streamId` TEXT NOT NULL,
                        `channelName` TEXT NOT NULL,
                        `title` TEXT NOT NULL,
                        `filePath` TEXT NOT NULL,
                        `startedAt` INTEGER NOT NULL,
                        `durationMs` INTEGER NOT NULL,
                        `fileSizeBytes` INTEGER NOT NULL,
                        PRIMARY KEY(`id`)
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_recordings_profileId_startedAt` ON `recordings` (`profileId`, `startedAt`)"
                )
            }
        }

        fun getInstance(context: Context): AppDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    AppDatabase::class.java,
                    "gncrtv_cache.db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4)
                    .fallbackToDestructiveMigration()
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
