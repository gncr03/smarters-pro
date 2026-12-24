package com.smarterspro.androidtv

import android.app.Application
import com.smarterspro.androidtv.data.db.AppDatabase
import com.smarterspro.androidtv.data.network.MacDeviceManager
import com.smarterspro.androidtv.data.network.OtaUpdateManager
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.playback.WatchProgressManager
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.data.security.ParentalPinManager
import com.smarterspro.androidtv.player.SharedPlayerManager
import com.smarterspro.androidtv.player.StreamRecorderManager
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class GncrTvApp : Application() {
    lateinit var okHttpClient: OkHttpClient
        private set
    lateinit var playerOkHttpClient: OkHttpClient
        private set
    lateinit var database: AppDatabase
        private set
    lateinit var repository: IptvRepository
        private set
    lateinit var playerManager: SharedPlayerManager
        private set
    lateinit var streamRecorder: StreamRecorderManager
        private set
    lateinit var otaManager: OtaUpdateManager
        private set
    lateinit var macManager: MacDeviceManager
        private set
    lateinit var parentalManager: ParentalPinManager
        private set
    lateinit var watchProgressManager: WatchProgressManager
        private set

    override fun onCreate() {
        super.onCreate()
        okHttpClient = OkHttpClient.Builder()
            .connectionPool(ConnectionPool(6, 2, TimeUnit.MINUTES))
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .retryOnConnectionFailure(true)
            .build()

        // Dedicated IPTV streaming OkHttpClient (isolated from API/EPG/MAC with clean keep-alive pool for fast HLS & VOD seeking)
        val playerDispatcher = Dispatcher().apply {
            maxRequests = 32
            maxRequestsPerHost = 16
        }
        playerOkHttpClient = OkHttpClient.Builder()
            .dispatcher(playerDispatcher)
            .connectionPool(ConnectionPool(5, 45, TimeUnit.SECONDS))
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(12, TimeUnit.SECONDS)
            .pingInterval(20, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .retryOnConnectionFailure(true)
            .build()

        database = AppDatabase.getInstance(this)
        val apiClient = XtreamApiClient(okHttpClient)
        repository = IptvRepository(database, apiClient)
        parentalManager = ParentalPinManager(this)
        watchProgressManager = WatchProgressManager(this)
        playerManager = SharedPlayerManager(this, playerOkHttpClient).apply {
            setLowBandwidthMode(parentalManager.isLowBandwidthModeEnabled())
        }
        streamRecorder = StreamRecorderManager(this, okHttpClient, repository)
        otaManager = OtaUpdateManager(this, okHttpClient)
        macManager = MacDeviceManager(this, okHttpClient)
    }

    override fun onTerminate() {
        streamRecorder.stopRecording()
        playerManager.release()
        super.onTerminate()
    }
}
