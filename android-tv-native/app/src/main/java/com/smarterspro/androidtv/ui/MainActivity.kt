package com.smarterspro.androidtv.ui

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.smarterspro.androidtv.GncrTvApp
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.ProfileEntity
import com.smarterspro.androidtv.data.network.MacFetchResult
import com.smarterspro.androidtv.databinding.ActivityMainBinding
import com.smarterspro.androidtv.player.SharedPlayerManager
import com.smarterspro.androidtv.ui.live.LiveTvFragment
import com.smarterspro.androidtv.ui.login.LoginFragment
import com.smarterspro.androidtv.ui.movies.MoviesFragment
import com.smarterspro.androidtv.ui.ota.OtaUpdateDialogFragment
import com.smarterspro.androidtv.ui.search.SearchFragment
import com.smarterspro.androidtv.ui.series.SeriesFragment
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    lateinit var binding: ActivityMainBinding
        private set

    val app: GncrTvApp get() = application as GncrTvApp

    var activeProfile: ProfileEntity? = null
        private set

    private var currentTab: String = TAB_LIVE
    private var isFullscreenOpen: Boolean = false
    private var fullscreenIsLive: Boolean = true
    private var fullscreenChannelList: List<MediaItemEntity> = emptyList()
    private var fullscreenChannelIndex: Int = -1
    private var fullscreenOnExitReattach: (() -> Unit)? = null

    private val osdHandler = Handler(Looper.getMainLooper())
    private val hideOsdRunnable = Runnable {
        binding.fullscreenOsd.visibility = View.GONE
    }
    private var fullscreenEpgJob: Job? = null
    private var macSyncLoopJob: Job? = null
    private var isMacSyncing: Boolean = false
    var lastMacStatusMessage: String =
        "Web MAC Panelinden bu adrese liste eklediğinizde otomatik yüklenir."
        private set

    private val timeFmt = SimpleDateFormat("HH:mm", Locale.getDefault())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        setupTopNav()
        setupFullscreenControls()
        loadInitialProfile()
        runSilentOtaCheck()
    }

    override fun onStart() {
        super.onStart()
        startMacSyncLoop()
    }

    private fun setupTopNav() {
        binding.tabLiveTv.setOnClickListener { switchTab(TAB_LIVE) }
        binding.tabMovies.setOnClickListener { switchTab(TAB_MOVIES) }
        binding.tabSeries.setOnClickListener { switchTab(TAB_SERIES) }
        binding.tabSearch.setOnClickListener { switchTab(TAB_SEARCH) }
        binding.tabRefresh.setOnClickListener { handleTopRefresh() }
        binding.tabAccounts.setOnClickListener { switchTab(TAB_LOGIN) }
        binding.tabUpdate.setOnClickListener {
            OtaUpdateDialogFragment.newInstance(autoTriggered = false)
                .show(supportFragmentManager, "ota_dialog")
        }
    }

    private fun handleTopRefresh() {
        binding.tabRefresh.isEnabled = false
        binding.tabRefresh.text = "Yenileniyor..."
        lifecycleScope.launch {
            try {
                val profile = activeProfile
                if (profile != null && profile.type == "m3u") {
                    app.repository.refreshM3uProfile(profile)
                }
                val current = supportFragmentManager.findFragmentById(R.id.fragmentContainer)
                if (current is RefreshableScreen) {
                    current.refreshFromServer()
                } else {
                    performMacSync(forceReload = true)
                }
            } catch (_: Exception) {
                // Keep existing cached view on transient network error
            } finally {
                binding.tabRefresh.text = "↻ Yenile"
                binding.tabRefresh.isEnabled = true
            }
        }
    }

    private fun setupFullscreenControls() {
        binding.btnFullscreenRetry.setOnClickListener {
            binding.fullscreenErrorBox.visibility = View.GONE
            app.playerManager.retryCurrent()
        }
    }

    private fun loadInitialProfile() {
        lifecycleScope.launch {
            val profile = app.repository.getActiveProfile()
            activeProfile = profile
            updateHeaderAccountLabel()
            if (profile == null) {
                switchTab(TAB_LOGIN)
            } else {
                switchTab(TAB_LIVE)
            }
        }
    }

    private fun runSilentOtaCheck() {
        lifecycleScope.launch {
            val remote = app.otaManager.fetchLatestManifest() ?: return@launch
            if (remote.versionCode > app.otaManager.currentVersionCode() &&
                !isFinishing &&
                supportFragmentManager.findFragmentByTag("ota_dialog") == null
            ) {
                OtaUpdateDialogFragment.newInstance(autoTriggered = true)
                    .show(supportFragmentManager, "ota_dialog")
            }
        }
    }

    fun onProfileActivated(profile: ProfileEntity) {
        activeProfile = profile
        updateHeaderAccountLabel()
        app.playerManager.stopPlayback()
        switchTab(TAB_LIVE)
    }

    private fun updateHeaderAccountLabel() {
        val label = activeProfile?.name
        binding.tvActiveAccount.text = if (!label.isNullOrBlank()) {
            label
        } else {
            "MAC: ${app.macManager.getDeviceIdentity().macAddress}"
        }
    }

    /**
     * Lightweight background MAC panel polling (15s interval while app is visible).
     * Runs strictly on Dispatchers.IO via OkHttp REST; zero impact on ExoPlayer or D-Pad navigation.
     */
    private fun startMacSyncLoop() {
        macSyncLoopJob?.cancel()
        macSyncLoopJob = lifecycleScope.launch {
            while (isActive) {
                performMacSync(forceReload = false)
                delay(15_000L)
            }
        }
    }

    fun triggerMacSyncNow(forceReload: Boolean = true) {
        lifecycleScope.launch {
            performMacSync(forceReload = forceReload)
        }
    }

    private suspend fun performMacSync(forceReload: Boolean) {
        if (isMacSyncing) return
        isMacSyncing = true
        try {
            val identity = app.macManager.getDeviceIdentity()
            when (val result = app.macManager.fetchMacDevice(identity.macId)) {
                is MacFetchResult.NotRegistered -> {
                    publishMacStatus("Bu MAC henüz panele eklenmemiş. Web MAC Panelinden bu adresi ekleyebilirsiniz.")
                    revokeActiveMacProfileIfNeeded("MAC adresi panelden silindiği için yayın kapatıldı.")
                }

                is MacFetchResult.Error -> {
                    if (forceReload) {
                        publishMacStatus("Panel kontrol edilemedi: ${result.message}")
                    }
                }

                is MacFetchResult.Found -> {
                    val dev = result.device
                    val pl = dev.activePlaylist
                    if (dev.status == "suspended") {
                        publishMacStatus("Bu MAC adresi yönetim panelinden askıya alındı.")
                        revokeActiveMacProfileIfNeeded("Bu MAC adresi yönetim panelinden askıya alındığı için yayın kapatıldı.")
                        return
                    }

                    if (pl == null) {
                        publishMacStatus("MAC kayıtlı (${dev.label}), panelden çalma listesi atanması bekleniyor.")
                        revokeActiveMacProfileIfNeeded("MAC adresine tanımlı çalma listesi panelden kaldırıldı.")
                        return
                    }

                    val expectedProfileId = "mac_${dev.macId}_${pl.id}"
                    val currentSig = dev.signature()
                    val lastSig = app.macManager.getLastSyncedSignature()
                    val currentActive = activeProfile ?: app.repository.getActiveProfile()

                    // Never hijack an active manual (non-MAC) session unless user explicitly clicked "Panelden Yenile"
                    val isManualSession = currentActive != null && !currentActive.id.startsWith("mac_")
                    if (isManualSession && !forceReload) {
                        publishMacStatus("Panelde aktif liste var: ${pl.name}")
                        return
                    }

                    // Already synced and active with identical credentials — zero work needed!
                    if (!forceReload &&
                        currentSig == lastSig &&
                        currentActive?.id == expectedProfileId
                    ) {
                        publishMacStatus("Panel senkronize: ${pl.name}")
                        return
                    }

                    publishMacStatus("Panel listesi yükleniyor: ${pl.name}...")
                    try {
                        val syncedProfile = app.repository.syncMacPlaylist(dev.macId, pl)
                        app.macManager.setLastSyncedSignature(currentSig)
                        publishMacStatus("Panel aktif: ${pl.name}")
                        if (!isFinishing) {
                            if (isFullscreenOpen) closeFullscreenPlayer()
                            onProfileActivated(syncedProfile)
                        }
                    } catch (e: Exception) {
                        publishMacStatus("Panel listesi açılamadı: ${e.message ?: "Bilgileri kontrol edin"}")
                    }
                }
            }
        } finally {
            isMacSyncing = false
        }
    }

    private suspend fun revokeActiveMacProfileIfNeeded(reason: String) {
        val current = activeProfile
        if (current != null && current.id.startsWith("mac_")) {
            app.macManager.clearLastSyncedSignature()
            app.repository.removeAllMacProfiles()
            activeProfile = null
            updateHeaderAccountLabel()
            if (isFullscreenOpen) {
                closeFullscreenPlayer()
            }
            app.playerManager.attachToView(null)
            app.playerManager.stopPlayback()
            publishMacStatus(reason)
            if (currentTab != TAB_LOGIN) {
                switchTab(TAB_LOGIN)
            }
        }
    }

    private fun publishMacStatus(message: String) {
        lastMacStatusMessage = message
        val current = supportFragmentManager.findFragmentById(R.id.fragmentContainer)
        if (current is LoginFragment) {
            current.updateMacStatus(message)
        }
    }

    fun switchTab(tab: String) {
        if (tab != TAB_LOGIN && activeProfile == null) {
            currentTab = TAB_LOGIN
            replaceFragmentInstant(LoginFragment())
            highlightActiveTab(TAB_LOGIN)
            return
        }

        // Stop preview playback when navigating away from Live TV
        if (currentTab == TAB_LIVE && tab != TAB_LIVE && !isFullscreenOpen) {
            app.playerManager.attachToView(null)
            app.playerManager.stopPlayback()
        }

        currentTab = tab
        val fragment: Fragment = when (tab) {
            TAB_LIVE -> LiveTvFragment()
            TAB_MOVIES -> MoviesFragment()
            TAB_SERIES -> SeriesFragment()
            TAB_SEARCH -> SearchFragment()
            else -> LoginFragment()
        }
        replaceFragmentInstant(fragment)
        highlightActiveTab(tab)
    }

    private fun replaceFragmentInstant(fragment: Fragment) {
        // commitNow with ZERO transitions/animations for instant TV tab switching
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, fragment)
            .commitNow()
    }

    private fun highlightActiveTab(tab: String) {
        binding.tabLiveTv.isSelected = tab == TAB_LIVE
        binding.tabMovies.isSelected = tab == TAB_MOVIES
        binding.tabSeries.isSelected = tab == TAB_SERIES
        binding.tabSearch.isSelected = tab == TAB_SEARCH
        binding.tabAccounts.isSelected = tab == TAB_LOGIN
    }

    /**
     * Opens Fullscreen Player reusing the exact same ExoPlayer instance (0 teardown, <300ms start).
     */
    fun openFullscreenPlayer(
        title: String,
        subtitle: String,
        streamUrl: String,
        isLive: Boolean,
        channelList: List<MediaItemEntity> = emptyList(),
        channelIndex: Int = -1,
        onExitReattach: (() -> Unit)? = null
    ) {
        if (isFullscreenOpen) return
        isFullscreenOpen = true
        fullscreenIsLive = isLive
        fullscreenChannelList = channelList
        fullscreenChannelIndex = channelIndex
        fullscreenOnExitReattach = onExitReattach

        // Detach preview surface first, then hide mainShell (and its preview SurfaceView)
        // completely so SurfaceFlinger destroys the small preview surface before fullscreen renders.
        app.playerManager.attachToView(null)
        binding.mainShell.visibility = View.GONE
        binding.fullscreenErrorBox.visibility = View.GONE
        binding.fullscreenPlayerView.visibility = View.VISIBLE
        binding.fullscreenPlayerContainer.visibility = View.VISIBLE
        binding.osdTitle.text = title
        binding.osdSubtitle.text = subtitle
        binding.osdBadge.visibility = if (isLive) View.VISIBLE else View.GONE
        binding.osdControlsHint.text = if (isLive) {
            "Yukarı/Aşağı: Kanal Değiştir  •  OK: Oynat/Duraklat  •  Geri: Listeye Dön"
        } else {
            "Sol/Sağ: ±15sn Sar  •  OK: Oynat/Duraklat  •  Geri: Kapat"
        }

        app.playerManager.setCallback(object : SharedPlayerManager.Callback {
            override fun onBufferingChanged(isBuffering: Boolean) {
                binding.fullscreenSpinner.visibility = if (isBuffering) View.VISIBLE else View.GONE
            }

            override fun onPlaybackError(message: String) {
                binding.fullscreenSpinner.visibility = View.GONE
                binding.fullscreenErrorText.text = message
                binding.fullscreenErrorBox.visibility = View.VISIBLE
                binding.btnFullscreenRetry.requestFocus()
            }

            override fun onPlayingStarted() {
                binding.fullscreenErrorBox.visibility = View.GONE
                binding.fullscreenSpinner.visibility = View.GONE
            }
        })

        app.playerManager.attachToView(binding.fullscreenPlayerView)
        app.playerManager.playStream(streamUrl, isLive)
        showOsdBriefly()

        if (isLive && channelIndex in channelList.indices) {
            loadFullscreenEpgAsync(channelList[channelIndex])
        }
    }

    private fun closeFullscreenPlayer() {
        if (!isFullscreenOpen) return
        isFullscreenOpen = false
        fullscreenEpgJob?.cancel()
        osdHandler.removeCallbacks(hideOsdRunnable)

        app.playerManager.attachToView(null)
        binding.fullscreenPlayerView.visibility = View.GONE
        binding.fullscreenPlayerContainer.visibility = View.GONE
        binding.fullscreenErrorBox.visibility = View.GONE
        binding.fullscreenSpinner.visibility = View.GONE
        binding.mainShell.visibility = View.VISIBLE

        val reattach = fullscreenOnExitReattach
        fullscreenOnExitReattach = null
        if (reattach != null) {
            reattach.invoke()
        } else {
            app.playerManager.stopPlayback()
        }
    }

    /**
     * <300ms Live TV Channel Zapping reusing the exact same ExoPlayer instance with 0ms D-Pad debounce.
     */
    private fun zapFullscreenChannel(delta: Int) {
        if (!fullscreenIsLive || fullscreenChannelList.isEmpty()) return
        val size = fullscreenChannelList.size
        fullscreenChannelIndex = ((fullscreenChannelIndex + delta) % size + size) % size
        val next = fullscreenChannelList[fullscreenChannelIndex]

        binding.fullscreenErrorBox.visibility = View.GONE
        binding.osdTitle.text = "${next.num}. ${next.name}"
        binding.osdSubtitle.text = "Yayın açılıyor..."
        showOsdBriefly()

        // Reuse existing ExoPlayer directly — zero release/recreate!
        app.playerManager.playStream(next.streamUrl, isLive = true)
        loadFullscreenEpgAsync(next)
    }

    private fun loadFullscreenEpgAsync(channel: MediaItemEntity) {
        val profile = activeProfile ?: return
        fullscreenEpgJob?.cancel()
        fullscreenEpgJob = lifecycleScope.launch {
            val programs = app.repository.getCachedEpg(profile, channel.streamId)
            if (!isFullscreenOpen) return@launch
            val first = programs.firstOrNull()
            if (first != null) {
                val range = "${timeFmt.format(Date(first.startMs))} - ${timeFmt.format(Date(first.endMs))}"
                binding.osdSubtitle.text = "$range  ${first.title}"
            } else {
                binding.osdSubtitle.text = "CANLI YAYIN"
            }
        }
    }

    private fun showOsdBriefly() {
        osdHandler.removeCallbacks(hideOsdRunnable)
        binding.fullscreenOsd.visibility = View.VISIBLE
        osdHandler.postDelayed(hideOsdRunnable, 4000L)
    }

    /**
     * 0ms debounce KeyEvent dispatch for TV Remote D-Pad & Channel keys.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (isFullscreenOpen && event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_BACK -> {
                    closeFullscreenPlayer()
                    return true
                }

                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_CHANNEL_UP -> {
                    if (fullscreenIsLive) {
                        zapFullscreenChannel(-1)
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                    if (fullscreenIsLive) {
                        zapFullscreenChannel(1)
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_LEFT -> {
                    if (!fullscreenIsLive) {
                        app.playerManager.seekByMs(-15_000L)
                        showOsdBriefly()
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if (!fullscreenIsLive) {
                        app.playerManager.seekByMs(15_000L)
                        showOsdBriefly()
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    if (binding.fullscreenErrorBox.visibility == View.VISIBLE) {
                        binding.fullscreenErrorBox.visibility = View.GONE
                        app.playerManager.retryCurrent()
                    } else {
                        app.playerManager.togglePlayPause()
                        showOsdBriefly()
                    }
                    return true
                }
            }
        }

        if (!isFullscreenOpen && event.action == KeyEvent.ACTION_DOWN) {
            if (event.keyCode == KeyEvent.KEYCODE_SEARCH && activeProfile != null) {
                switchTab(TAB_SEARCH)
                return true
            }
            if (event.keyCode == KeyEvent.KEYCODE_BACK) {
                val current = supportFragmentManager.findFragmentById(R.id.fragmentContainer)
                if (current is BackPressHandler && current.onTvBackPressed()) {
                    return true
                }
            }
        }

        return super.dispatchKeyEvent(event)
    }

    override fun onStop() {
        super.onStop()
        macSyncLoopJob?.cancel()
        app.playerManager.player.pause()
    }

    interface BackPressHandler {
        fun onTvBackPressed(): Boolean
    }

    interface RefreshableScreen {
        suspend fun refreshFromServer()
    }

    companion object {
        const val TAB_LIVE = "live"
        const val TAB_MOVIES = "movies"
        const val TAB_SERIES = "series"
        const val TAB_SEARCH = "search"
        const val TAB_LOGIN = "login"
    }
}
