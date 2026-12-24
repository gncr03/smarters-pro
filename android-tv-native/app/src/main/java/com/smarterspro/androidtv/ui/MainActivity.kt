package com.smarterspro.androidtv.ui

import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.SeekBar
import android.widget.Toast
import kotlin.math.abs
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.smarterspro.androidtv.GncrTvApp
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.ProfileEntity
import com.smarterspro.androidtv.data.db.ReminderEntity
import com.smarterspro.androidtv.data.network.MacDeviceManager
import com.smarterspro.androidtv.data.network.MacFetchResult
import com.smarterspro.androidtv.data.playback.WatchProgressManager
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
    private var fullscreenOnChannelChanged: ((MediaItemEntity) -> Unit)? = null
    private var isUserDraggingSeekBar: Boolean = false
    private var lastBackPressMs: Long = 0L

    private val osdHandler = Handler(Looper.getMainLooper())
    private val hideOsdRunnable = Runnable {
        binding.fullscreenOsd.visibility = View.GONE
        stopVodProgressTicker()
    }
    private val vodProgressRunnable = object : Runnable {
        override fun run() {
            if (!isFullscreenOpen || fullscreenIsLive || binding.fullscreenOsd.visibility != View.VISIBLE) {
                return
            }
            updateVodProgressUi()
            osdHandler.postDelayed(this, 1000L)
        }
    }

    private var fullscreenProgressKey: String? = null
    private var fullscreenEpgJob: Job? = null
    private var progressSaveJob: Job? = null
    private var macSyncLoopJob: Job? = null
    private var reminderLoopJob: Job? = null
    private var isMacSyncing: Boolean = false
    private var isMacLicenseExpired: Boolean = false
    var lastMacStatusMessage: String =
        "Web MAC Panelinden bu adrese liste eklediğinizde otomatik yüklenir."
        private set

    private val timeFmt = SimpleDateFormat("HH:mm", Locale.getDefault())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        setupTopNav()
        setupFullscreenControls()
        setupMacExpiredOverlay()
        app.playerManager.setSessionRefreshHook {
            val profile = activeProfile
            if (profile != null && profile.type == "xtream") {
                lifecycleScope.launch {
                    app.repository.pingXtreamSession(profile)
                }
            }
        }
        if (!checkCachedMacExpiry()) {
            loadInitialProfile()
            runSilentOtaCheck()
        }
    }

    override fun onStart() {
        super.onStart()
        startMacSyncLoop()
        startReminderMonitorLoop()
        if (!isMacLicenseExpired) {
            app.playerManager.onAppForeground()
        }
    }

    private fun setupTopNav() {
        binding.tabLiveTv.setOnClickListener { switchTab(TAB_LIVE) }
        binding.tabMovies.setOnClickListener { switchTab(TAB_MOVIES) }
        binding.tabSeries.setOnClickListener { switchTab(TAB_SERIES) }
        binding.tabSearch.setOnClickListener { switchTab(TAB_SEARCH) }
        binding.tabLowBandwidth.setOnClickListener { toggleLowBandwidthMode() }
        binding.tabRefresh.setOnClickListener { handleTopRefresh() }
        binding.tabAccounts.setOnClickListener { switchTab(TAB_LOGIN) }
        binding.tabUpdate.setOnClickListener {
            OtaUpdateDialogFragment.newInstance(autoTriggered = false)
                .show(supportFragmentManager, "ota_dialog")
        }
        updateLowBandwidthTabUi()
    }

    private fun toggleLowBandwidthMode() {
        val next = !app.playerManager.isLowBandwidthEnabled()
        app.playerManager.setLowBandwidthMode(next)
        app.parentalManager.setLowBandwidthModeEnabled(next)
        updateLowBandwidthTabUi()
        Toast.makeText(
            this,
            if (next) {
                "Düşük İnternet Modu AÇIK: Kalite otomatik düşürülüp takılma azaltılır."
            } else {
                "Düşük İnternet Modu KAPALI: Tam UHD/4K kalite aktif."
            },
            Toast.LENGTH_SHORT
        ).show()
    }

    private fun updateLowBandwidthTabUi() {
        val enabled = app.playerManager.isLowBandwidthEnabled()
        binding.tabLowBandwidth.isSelected = enabled
        binding.tabLowBandwidth.text = if (enabled) "📶 Düşük: AÇIK" else "📶 Düşük İnt."
    }

    private fun startReminderMonitorLoop() {
        reminderLoopJob?.cancel()
        reminderLoopJob = lifecycleScope.launch {
            while (isActive) {
                try {
                    val dueList = app.repository.getDueReminders(System.currentTimeMillis())
                    for (reminder in dueList) {
                        app.repository.markReminderTriggered(reminder.id)
                        if (!isFinishing) {
                            showDueReminderPopup(reminder)
                        }
                    }
                } catch (_: Exception) {
                    // Ignore transient DB errors
                }
                delay(10_000L)
            }
        }
    }

    private fun showDueReminderPopup(reminder: ReminderEntity) {
        if (isMacLicenseExpired) return
        AlertDialog.Builder(this, R.style.Theme_GncrTv_Dialog)
            .setTitle("🔔 Hatırlatma Zamanı!")
            .setMessage("${reminder.programTitle}\nKanal: ${reminder.channelName}\nYayın başlamak üzere!")
            .setPositiveButton("▶ Şimdi İzle") { _, _ ->
                if (isMacLicenseExpired) return@setPositiveButton
                if (isFullscreenOpen) {
                    closeFullscreenPlayer()
                }
                openFullscreenPlayer(
                    title = reminder.channelName,
                    subtitle = "🔔 ${reminder.programTitle}",
                    streamUrl = reminder.streamUrl,
                    isLive = true
                )
            }
            .setNegativeButton("Kapat", null)
            .show()
    }

    /**
     * Refreshes ALL content across Live TV, Movies, and Series (and MAC panel if linked),
     * then reloads the currently active tab immediately without losing Favorites or Locks.
     */
    private fun handleTopRefresh() {
        if (isMacLicenseExpired || !binding.tabRefresh.isEnabled) return
        binding.tabRefresh.isEnabled = false
        binding.tabRefresh.text = "Yenileniyor..."
        Toast.makeText(this, "Canlı TV, Filmler ve Diziler yenileniyor...", Toast.LENGTH_SHORT).show()

        lifecycleScope.launch {
            var success = false
            try {
                val profile = activeProfile
                if (profile != null) {
                    app.repository.refreshAllProfileContent(profile)
                    success = true
                    if (profile.id.startsWith("mac_")) {
                        performMacSync(forceReload = false)
                    }
                    val current = supportFragmentManager.findFragmentById(R.id.fragmentContainer)
                    if (current is RefreshableScreen) {
                        current.refreshFromServer()
                    }
                } else {
                    performMacSync(forceReload = true)
                    success = true
                }
            } catch (e: Exception) {
                Toast.makeText(
                    this@MainActivity,
                    "Yenileme hatası: ${e.message ?: "Bağlantıyı kontrol edin"}",
                    Toast.LENGTH_SHORT
                ).show()
            } finally {
                binding.tabRefresh.text = "↻ Yenile"
                binding.tabRefresh.isEnabled = true
                if (success) {
                    Toast.makeText(
                        this@MainActivity,
                        "Canlı TV, Filmler ve Diziler güncellendi.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
    }

    private fun setupFullscreenControls() {
        binding.btnFullscreenRetry.setOnClickListener {
            binding.fullscreenErrorBox.visibility = View.GONE
            app.playerManager.retryCurrent()
        }

        binding.fullscreenPlayerView.setOnClickListener {
            if (isFullscreenOpen) {
                if (binding.fullscreenOsd.visibility == View.VISIBLE) {
                    binding.fullscreenOsd.visibility = View.GONE
                    stopVodProgressTicker()
                } else {
                    showOsdBriefly()
                }
            }
        }

        binding.btnSeekBack.setOnClickListener {
            if (!fullscreenIsLive) {
                performVodSeek(-30_000L)
            }
        }

        binding.btnSeekForward.setOnClickListener {
            if (!fullscreenIsLive) {
                performVodSeek(30_000L)
            }
        }

        binding.btnOsdPlayPause.setOnClickListener {
            val playing = app.playerManager.togglePlayPause()
            binding.btnOsdPlayPause.text = if (playing) "Duraklat" else "Oynat"
            if (!playing) saveCurrentVodProgressNow()
            showOsdBriefly()
        }

        binding.osdSeekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (fromUser && !fullscreenIsLive) {
                    val dur = app.playerManager.durationMs()
                    if (dur > 0) {
                        val previewPos = (dur * progress) / 1000L
                        binding.tvOsdCurrentTime.text = formatDurationMs(previewPos)
                    }
                }
            }

            override fun onStartTrackingTouch(seekBar: SeekBar?) {
                isUserDraggingSeekBar = true
                osdHandler.removeCallbacks(hideOsdRunnable)
            }

            override fun onStopTrackingTouch(seekBar: SeekBar?) {
                isUserDraggingSeekBar = false
                val dur = app.playerManager.durationMs()
                if (!fullscreenIsLive && dur > 0 && seekBar != null) {
                    val targetMs = (dur * seekBar.progress) / 1000L
                    app.playerManager.seekToMs(targetMs)
                    saveCurrentVodProgressNow()
                }
                showOsdBriefly()
            }
        })
    }

    private fun performVodSeek(deltaMs: Long) {
        val newPos = app.playerManager.seekByMs(deltaMs)
        val dur = app.playerManager.durationMs()
        val deltaSec = deltaMs / 1000L
        val sign = if (deltaSec > 0) "+${deltaSec}sn" else "${deltaSec}sn"
        binding.osdSubtitle.text = "$sign  •  ${formatDurationMs(newPos)} / ${formatDurationMs(dur)}"
        updateVodProgressUi()
        saveCurrentVodProgressNow()
        showOsdBriefly()
    }

    private fun updateVodProgressUi() {
        if (fullscreenIsLive || isUserDraggingSeekBar) return
        val pos = app.playerManager.currentPositionMs()
        val dur = app.playerManager.durationMs()
        binding.tvOsdCurrentTime.text = formatDurationMs(pos)
        binding.tvOsdDuration.text = formatDurationMs(dur)
        binding.btnOsdPlayPause.text = if (app.playerManager.player.isPlaying) "Duraklat" else "Oynat"
        if (dur > 0L) {
            binding.osdSeekBar.progress = ((pos * 1000L) / dur).toInt().coerceIn(0, 1000)
        } else {
            binding.osdSeekBar.progress = 0
        }
    }

    private fun formatDurationMs(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val h = totalSec / 3600L
        val m = (totalSec % 3600L) / 60L
        val s = totalSec % 60L
        return if (h > 0) {
            String.format(Locale.US, "%02d:%02d:%02d", h, m, s)
        } else {
            String.format(Locale.US, "%02d:%02d", m, s)
        }
    }

    private fun startVodProgressTicker() {
        if (fullscreenIsLive) return
        osdHandler.removeCallbacks(vodProgressRunnable)
        updateVodProgressUi()
        osdHandler.postDelayed(vodProgressRunnable, 1000L)
    }

    private fun stopVodProgressTicker() {
        osdHandler.removeCallbacks(vodProgressRunnable)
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
                !isMacLicenseExpired &&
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

    private fun setupMacExpiredOverlay() {
        binding.btnRecheckMacExpiry.setOnClickListener {
            Toast.makeText(this, "MAC süresi panelden kontrol ediliyor...", Toast.LENGTH_SHORT).show()
            triggerMacSyncNow(forceReload = true)
        }
        binding.btnExpiredExit.setOnClickListener {
            finishAffinity()
        }
    }

    private fun checkCachedMacExpiry(): Boolean {
        val identity = app.macManager.getDeviceIdentity()
        val cachedExp = app.macManager.getCachedExpiry(identity.macId)
        if (cachedExp != null && app.macManager.currentServerTimeMs() >= cachedExp) {
            enforceMacExpiredLock(identity.macAddress, cachedExp)
            return true
        }
        return false
    }

    private fun enforceMacExpiredLock(macAddress: String, expiresAtMs: Long?) {
        val alreadyLocked = isMacLicenseExpired
        isMacLicenseExpired = true

        if (isFullscreenOpen) {
            fullscreenOnExitReattach = null
            fullscreenOnChannelChanged = null
            closeFullscreenPlayer()
        }
        app.streamRecorder.stopRecording()
        app.playerManager.attachToView(null)
        app.playerManager.stopPlayback()

        binding.mainShell.visibility = View.GONE
        binding.fullscreenPlayerContainer.visibility = View.GONE
        binding.tvExpiredMacAddress.text = macAddress
        binding.tvExpiredDateInfo.text = if (expiresAtMs != null && expiresAtMs > 0L) {
            "Süre Bitiş Tarihi: ${MacDeviceManager.formatExpiryDate(expiresAtMs)}"
        } else {
            "Tanımlanan kullanım süresi sona erdi."
        }
        binding.macExpiredOverlay.visibility = View.VISIBLE

        if (!alreadyLocked || (!binding.btnRecheckMacExpiry.hasFocus() && !binding.btnExpiredExit.hasFocus())) {
            binding.btnRecheckMacExpiry.post {
                if (isMacLicenseExpired && !isFinishing) {
                    binding.btnRecheckMacExpiry.requestFocus()
                }
            }
        }
    }

    private fun clearMacExpiredLock() {
        if (!isMacLicenseExpired) return
        isMacLicenseExpired = false
        binding.macExpiredOverlay.visibility = View.GONE
        binding.mainShell.visibility = View.VISIBLE
        if (supportFragmentManager.findFragmentById(R.id.fragmentContainer) == null) {
            loadInitialProfile()
            runSilentOtaCheck()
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
                checkCachedMacExpiry()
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
                    app.macManager.clearCachedExpiry()
                    clearMacExpiredLock()
                    publishMacStatus("Bu MAC henüz panele eklenmemiş. Web MAC Panelinden bu adresi ekleyebilirsiniz.")
                    revokeActiveMacProfileIfNeeded("MAC adresi panelden silindiği için yayın kapatıldı.")
                }

                is MacFetchResult.Error -> {
                    checkCachedMacExpiry()
                    if (forceReload) {
                        publishMacStatus("Panel kontrol edilemedi: ${result.message}")
                        if (isMacLicenseExpired) {
                            Toast.makeText(
                                this@MainActivity,
                                "Panel kontrol edilemedi: ${result.message}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }

                is MacFetchResult.Found -> {
                    val dev = result.device
                    app.macManager.cacheExpiry(dev.macId, dev.expiresAtMs)

                    if (dev.isExpired(app.macManager.currentServerTimeMs())) {
                        val expStr = dev.expiresAtMs?.let { MacDeviceManager.formatExpiryDate(it) }
                        publishMacStatus(
                            if (expStr != null) "Uygulama süresi doldu ($expStr)."
                            else "Uygulama kullanım süresi doldu."
                        )
                        enforceMacExpiredLock(dev.macAddress, dev.expiresAtMs)
                        if (forceReload) {
                            Toast.makeText(
                                this@MainActivity,
                                "Bu MAC adresinin kullanım süresi hâlâ dolmuş durumda.",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                        return
                    }

                    val wasExpired = isMacLicenseExpired
                    if (wasExpired) {
                        clearMacExpiredLock()
                        Toast.makeText(
                            this@MainActivity,
                            "MAC süresi yenilendi. Uygulama açıldı.",
                            Toast.LENGTH_SHORT
                        ).show()
                    }

                    val expSuffix = dev.expiresAtMs?.let {
                        " • Bitiş: ${MacDeviceManager.formatExpiryDate(it)}"
                    }.orEmpty()

                    val pl = dev.activePlaylist
                    if (dev.status == "suspended") {
                        publishMacStatus("Bu MAC adresi yönetim panelinden askıya alındı.")
                        revokeActiveMacProfileIfNeeded("Bu MAC adresi yönetim panelinden askıya alındığı için yayın kapatıldı.")
                        return
                    }

                    if (pl == null) {
                        publishMacStatus("MAC kayıtlı (${dev.label})$expSuffix, panelden çalma listesi atanması bekleniyor.")
                        revokeActiveMacProfileIfNeeded("MAC adresine tanımlı çalma listesi panelden kaldırıldı.")
                        return
                    }

                    val expectedProfileId = "mac_${dev.macId}_${pl.id}"
                    val currentSig = dev.signature()
                    val lastSig = app.macManager.getLastSyncedSignature()
                    val currentActive = activeProfile ?: app.repository.getActiveProfile()

                    val isManualSession = currentActive != null && !currentActive.id.startsWith("mac_")
                    if (isManualSession && !forceReload) {
                        publishMacStatus("Panelde aktif liste var: ${pl.name}$expSuffix")
                        return
                    }

                    if (!forceReload &&
                        !wasExpired &&
                        currentSig == lastSig &&
                        currentActive?.id == expectedProfileId
                    ) {
                        publishMacStatus("Panel senkronize: ${pl.name}$expSuffix")
                        return
                    }

                    publishMacStatus("Panel listesi yükleniyor: ${pl.name}...")
                    try {
                        val syncedProfile = app.repository.syncMacPlaylist(dev.macId, pl)
                        app.macManager.setLastSyncedSignature(currentSig)
                        publishMacStatus("Panel aktif: ${pl.name}$expSuffix")
                        if (!isFinishing && !isMacLicenseExpired) {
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
            if (currentTab != TAB_LOGIN && !isMacLicenseExpired) {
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
        if (isMacLicenseExpired) return
        if (tab != TAB_LOGIN && activeProfile == null) {
            currentTab = TAB_LOGIN
            replaceFragmentInstant(LoginFragment())
            highlightActiveTab(TAB_LOGIN)
            return
        }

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
     * Checks saved watch progress for a Movie or Series Episode.
     * If partially watched, prompts the user to Resume from where they left off or Restart from 00:00.
     */
    fun playVodWithResumePrompt(
        mediaKey: String,
        title: String,
        subtitle: String,
        streamUrl: String,
        onExit: (() -> Unit)? = null
    ) {
        if (isMacLicenseExpired) return
        val profile = activeProfile
        val saved = if (profile != null) {
            app.watchProgressManager.getProgress(profile.id, mediaKey)
        } else {
            null
        }
        val exitCallback: () -> Unit = {
            app.playerManager.stopPlayback()
            onExit?.invoke()
        }
        if (saved != null) {
            app.watchProgressManager.showResumeOrRestartDialog(
                context = this,
                title = title,
                progress = saved,
                onResume = { resumePosMs ->
                    openFullscreenPlayer(
                        title = title,
                        subtitle = subtitle.ifBlank { "Kaldığı yerden: ${WatchProgressManager.formatTime(resumePosMs)}" },
                        streamUrl = streamUrl,
                        isLive = false,
                        progressKey = mediaKey,
                        startPositionMs = resumePosMs,
                        onExitReattach = exitCallback
                    )
                },
                onRestart = {
                    if (profile != null) {
                        app.watchProgressManager.clearProgress(profile.id, mediaKey)
                    }
                    openFullscreenPlayer(
                        title = title,
                        subtitle = subtitle,
                        streamUrl = streamUrl,
                        isLive = false,
                        progressKey = mediaKey,
                        startPositionMs = 0L,
                        onExitReattach = exitCallback
                    )
                }
            )
        } else {
            openFullscreenPlayer(
                title = title,
                subtitle = subtitle,
                streamUrl = streamUrl,
                isLive = false,
                progressKey = mediaKey,
                startPositionMs = 0L,
                onExitReattach = exitCallback
            )
        }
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
        onChannelChanged: ((MediaItemEntity) -> Unit)? = null,
        onExitReattach: (() -> Unit)? = null,
        progressKey: String? = null,
        startPositionMs: Long = 0L
    ) {
        if (isMacLicenseExpired || isFullscreenOpen) return
        isFullscreenOpen = true
        fullscreenIsLive = isLive
        fullscreenProgressKey = if (isLive) null else progressKey
        fullscreenChannelList = channelList
        fullscreenChannelIndex = channelIndex
        fullscreenOnChannelChanged = onChannelChanged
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
        binding.osdQualityBadge.text = ""
        binding.osdQualityBadge.visibility = View.GONE
        binding.osdBadge.visibility = if (isLive) View.VISIBLE else View.GONE
        binding.osdVodControls.visibility = if (isLive) View.GONE else View.VISIBLE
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
                updateVodProgressUi()
            }

            override fun onVideoFormatChanged(
                width: Int,
                height: Int,
                frameRate: Float,
                codecLabel: String
            ) {
                if (!isFullscreenOpen) return
                updateFullscreenQualityBadge(width, height, frameRate, codecLabel)
                applyDisplayRefreshRateForFps(frameRate)
            }

            override fun onLowBandwidthStepDown(message: String) {
                if (isFullscreenOpen) {
                    Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show()
                }
            }

            override fun onAutoRecovering(attempt: Int, message: String) {
                if (!isFullscreenOpen) return
                binding.fullscreenErrorBox.visibility = View.GONE
                binding.fullscreenSpinner.visibility = View.VISIBLE
                binding.osdSubtitle.text = message
                if (attempt == 1 || attempt % 3 == 0) {
                    showOsdBriefly()
                }
            }

            override fun onPlaybackEnded() {
                val key = fullscreenProgressKey
                val pid = activeProfile?.id
                if (!fullscreenIsLive && !key.isNullOrBlank() && !pid.isNullOrBlank()) {
                    app.watchProgressManager.clearProgress(pid, key)
                }
            }
        })

        app.playerManager.attachToView(binding.fullscreenPlayerView)
        app.playerManager.playStream(
            url = streamUrl,
            isLive = isLive,
            forceRestart = !isLive,
            startPositionMs = if (isLive) 0L else startPositionMs
        )
        startVodProgressSaveLoop()
        showOsdBriefly()

        if (isLive && channelIndex in channelList.indices) {
            loadFullscreenEpgAsync(channelList[channelIndex])
        }
    }

    private fun startVodProgressSaveLoop() {
        progressSaveJob?.cancel()
        if (fullscreenIsLive || fullscreenProgressKey.isNullOrBlank()) return
        progressSaveJob = lifecycleScope.launch {
            while (isActive && isFullscreenOpen && !fullscreenIsLive) {
                delay(5_000L)
                saveCurrentVodProgressNow()
            }
        }
    }

    private fun saveCurrentVodProgressNow() {
        if (!isFullscreenOpen || fullscreenIsLive) return
        val key = fullscreenProgressKey ?: return
        val pid = activeProfile?.id ?: return
        val pos = app.playerManager.currentPositionMs()
        val dur = app.playerManager.durationMs()
        app.watchProgressManager.saveProgress(pid, key, pos, dur)
    }

    private fun updateFullscreenQualityBadge(
        width: Int,
        height: Int,
        frameRate: Float,
        codecLabel: String
    ) {
        val resLabel = when {
            width >= 3800 || height >= 2100 -> "4K UHD"
            width >= 2500 || height >= 1400 -> "QHD"
            width >= 1900 || height >= 1060 -> "FHD"
            width >= 1260 || height >= 700 -> "HD"
            else -> "${height}p"
        }
        val parts = ArrayList<String>(3)
        parts.add(resLabel)
        if (codecLabel.isNotBlank()) parts.add(codecLabel)
        if (frameRate >= 20f && frameRate <= 125f) {
            parts.add("${Math.round(frameRate)}fps")
        }
        binding.osdQualityBadge.text = parts.joinToString(" • ")
        binding.osdQualityBadge.visibility = View.VISIBLE
    }

    /**
     * Matches Android TV HDMI refresh rate (e.g. 50Hz for 25fps/50fps Turkish & European football matches)
     * while strictly preserving the current physical display resolution to eliminate 50fps-on-60Hz judder.
     */
    private fun applyDisplayRefreshRateForFps(frameRate: Float) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        if (frameRate < 20f || frameRate > 125f) return
        try {
            val activeDisplay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                display
            } else {
                @Suppress("DEPRECATION")
                windowManager.defaultDisplay
            } ?: return

            val currentMode = activeDisplay.mode
            val sameResModes = activeDisplay.supportedModes.filter { mode ->
                mode.physicalWidth == currentMode.physicalWidth &&
                    mode.physicalHeight == currentMode.physicalHeight
            }
            if (sameResModes.isEmpty()) return

            val targetRates = listOf(frameRate, frameRate * 2f, frameRate * 4f, frameRate * 5f)
            var matchedMode = sameResModes.firstOrNull { mode ->
                abs(mode.refreshRate - frameRate) <= 0.35f
            }
            if (matchedMode == null) {
                for (rate in targetRates.drop(1)) {
                    val candidate = sameResModes.firstOrNull { mode ->
                        abs(mode.refreshRate - rate) <= 0.35f
                    }
                    if (candidate != null) {
                        matchedMode = candidate
                        break
                    }
                }
            }
            val chosen = matchedMode ?: return
            if (abs(currentMode.refreshRate - chosen.refreshRate) <= 0.35f) return

            val params = window.attributes
            if (params.preferredDisplayModeId != chosen.modeId) {
                params.preferredDisplayModeId = chosen.modeId
                window.attributes = params
            }
        } catch (_: Throwable) {
            // Safely ignore on TV devices with restricted display mode APIs
        }
    }

    private fun resetDisplayRefreshRate() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        try {
            val params = window.attributes
            if (params.preferredDisplayModeId != 0) {
                params.preferredDisplayModeId = 0
                window.attributes = params
            }
        } catch (_: Throwable) {
            // Ignore
        }
    }

    private fun closeFullscreenPlayer() {
        if (!isFullscreenOpen) return
        saveCurrentVodProgressNow()
        progressSaveJob?.cancel()
        fullscreenProgressKey = null
        isFullscreenOpen = false
        fullscreenEpgJob?.cancel()
        osdHandler.removeCallbacks(hideOsdRunnable)
        stopVodProgressTicker()
        resetDisplayRefreshRate()

        app.playerManager.attachToView(null)
        binding.fullscreenPlayerView.visibility = View.GONE
        binding.fullscreenPlayerContainer.visibility = View.GONE
        binding.fullscreenErrorBox.visibility = View.GONE
        binding.fullscreenSpinner.visibility = View.GONE
        binding.osdQualityBadge.visibility = View.GONE
        binding.mainShell.visibility = View.VISIBLE

        val reattach = fullscreenOnExitReattach
        fullscreenOnExitReattach = null
        fullscreenOnChannelChanged = null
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
        binding.osdQualityBadge.visibility = View.GONE
        binding.osdTitle.text = "${next.num}. ${next.name}"
        binding.osdSubtitle.text = "Yayın açılıyor..."
        showOsdBriefly()

        // Notify LiveTvFragment so last watched channel is persisted & focused when exiting fullscreen
        fullscreenOnChannelChanged?.invoke(next)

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
        if (!fullscreenIsLive) {
            startVodProgressTicker()
        }
        osdHandler.postDelayed(hideOsdRunnable, 4500L)
    }

    /**
     * 0ms debounce KeyEvent dispatch for TV Remote D-Pad, Seek, Search, Channel, and Double-Back Exit.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (isMacLicenseExpired) {
            if (event.action == KeyEvent.ACTION_DOWN) {
                if (event.keyCode == KeyEvent.KEYCODE_SEARCH) {
                    return true
                }
                if (event.keyCode == KeyEvent.KEYCODE_BACK) {
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastBackPressMs <= 2000L) {
                        finishAffinity()
                    } else {
                        lastBackPressMs = now
                        Toast.makeText(
                            this,
                            "Çıkmak için tekrar Geri tuşuna basın",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                    return true
                }
            }
            return super.dispatchKeyEvent(event)
        }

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
                    } else {
                        showOsdBriefly()
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_CHANNEL_DOWN -> {
                    if (fullscreenIsLive) {
                        zapFullscreenChannel(1)
                        return true
                    } else {
                        showOsdBriefly()
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    if (!fullscreenIsLive) {
                        performVodSeek(-15_000L)
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    if (!fullscreenIsLive) {
                        performVodSeek(15_000L)
                        return true
                    }
                }

                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    if (binding.fullscreenErrorBox.visibility == View.VISIBLE) {
                        binding.fullscreenErrorBox.visibility = View.GONE
                        app.playerManager.retryCurrent()
                    } else {
                        val playing = app.playerManager.togglePlayPause()
                        binding.btnOsdPlayPause.text = if (playing) "Duraklat" else "Oynat"
                        if (!playing) saveCurrentVodProgressNow()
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
                val now = SystemClock.elapsedRealtime()
                if (now - lastBackPressMs <= 2000L) {
                    finishAffinity()
                } else {
                    lastBackPressMs = now
                    Toast.makeText(
                        this,
                        "Çıkmak için tekrar Geri tuşuna basın",
                        Toast.LENGTH_SHORT
                    ).show()
                }
                return true
            }
        }

        return super.dispatchKeyEvent(event)
    }

    override fun onStop() {
        super.onStop()
        saveCurrentVodProgressNow()
        progressSaveJob?.cancel()
        macSyncLoopJob?.cancel()
        reminderLoopJob?.cancel()
        stopVodProgressTicker()
        resetDisplayRefreshRate()
        app.playerManager.onAppBackground()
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
