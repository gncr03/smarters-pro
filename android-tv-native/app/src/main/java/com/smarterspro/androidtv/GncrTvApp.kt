package com.smarterspro.androidtv

import android.app.Application
import com.smarterspro.androidtv.data.db.AppDatabase
import com.smarterspro.androidtv.data.network.MacDeviceManager
import com.smarterspro.androidtv.data.network.OtaUpdateManager
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.data.security.ParentalPinManager
import com.smarterspro.androidtv.player.SharedPlayerManager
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
    lateinit var otaManager: OtaUpdateManager
        private set
    lateinit var macManager: MacDeviceManager
        private set
    lateinit var parentalManager: ParentalPinManager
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

        // Dedicated IPTV streaming OkHttpClient:
        // - Completely isolated from API/EPG/MAC calls so EPG never starves video streams.
        // - Zero idle connection pooling so switching channels immediately sends TCP FIN to the
        //   IPTV server and frees single-connection slots instead of hitting max_connections limits.
        val playerDispatcher = Dispatcher().apply {
            maxRequests = 32
            maxRequestsPerHost = 16
        }
        playerOkHttpClient = OkHttpClient.Builder()
            .dispatcher(playerDispatcher)
            .connectionPool(ConnectionPool(0, 1, TimeUnit.MILLISECONDS))
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .writeTimeout(8, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .retryOnConnectionFailure(true)
            .build()

        database = AppDatabase.getInstance(this)
        val apiClient = XtreamApiClient(okHttpClient)
        repository = IptvRepository(database, apiClient)
        playerManager = SharedPlayerManager(this, playerOkHttpClient)
        otaManager = OtaUpdateManager(this, okHttpClient)
        macManager = MacDeviceManager(this, okHttpClient)
        parentalManager = ParentalPinManager(this)
    }

    override fun onTerminate() {
        playerManager.release()
        super.onTerminate()
    }
}
