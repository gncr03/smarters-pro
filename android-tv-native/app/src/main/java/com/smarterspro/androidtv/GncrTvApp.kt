package com.smarterspro.androidtv

import android.app.Application
import com.smarterspro.androidtv.data.db.AppDatabase
import com.smarterspro.androidtv.data.network.MacDeviceManager
import com.smarterspro.androidtv.data.network.OtaUpdateManager
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.player.SharedPlayerManager
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

class GncrTvApp : Application() {
    lateinit var okHttpClient: OkHttpClient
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

    override fun onCreate() {
        super.onCreate()
        okHttpClient = OkHttpClient.Builder()
            .connectionPool(ConnectionPool(8, 5, TimeUnit.MINUTES))
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .retryOnConnectionFailure(true)
            .build()

        database = AppDatabase.getInstance(this)
        val apiClient = XtreamApiClient(okHttpClient)
        repository = IptvRepository(database, apiClient)
        playerManager = SharedPlayerManager(this, okHttpClient)
        otaManager = OtaUpdateManager(this, okHttpClient)
        macManager = MacDeviceManager(this, okHttpClient)
    }

    override fun onTerminate() {
        playerManager.release()
        super.onTerminate()
    }
}
