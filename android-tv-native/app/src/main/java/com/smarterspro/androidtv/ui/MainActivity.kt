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
import com.smarterspro.androidtv.databinding.ActivityMainBinding
import com.smarterspro.androidtv.player.SharedPlayerManager
import com.smarterspro.androidtv.ui.live.LiveTvFragment
import com.smarterspro.androidtv.ui.login.LoginFragment
import com.smarterspro.androidtv.ui.movies.MoviesFragment
import com.smarterspro.androidtv.ui.ota.OtaUpdateDialogFragment
import com.smarterspro.androidtv.ui.series.SeriesFragment
import kotlinx.coroutines.Job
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

    private fun setupTopNav() {
        binding.tabLiveTv.setOnClickListener { switchTab(TAB_LIVE) }
        binding.tabMovies.setOnClickListener { switchTab(TAB_MOVIES) }
        binding.tabSeries.setOnClickListener { switchTab(TAB_SERIES) }
        binding.tabAccounts.setOnClickListener { switchTab(TAB_LOGIN) }
        binding.tabUpdate.setOnClickListener {
            OtaUpdateDialogFragment.newInstance(autoTriggered = false)
                .show(supportFragmentManager, "ota_dialog")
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
        binding.tvActiveAccount.text = activeProfile?.name.orEmpty()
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
        isFullscreenOpen = true
        fullscreenIsLive = isLive
        fullscreenChannelList = channelList
        fullscreenChannelIndex = channelIndex
        fullscreenOnExitReattach = onExitReattach

        binding.fullscreenErrorBox.visibility = View.GONE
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
        binding.fullscreenPlayerContainer.visibility = View.GONE
        binding.fullscreenErrorBox.visibility = View.GONE
        binding.fullscreenSpinner.visibility = View.GONE

        val reattach = fullscreenOnExitReattach
        fullscreenOnExitReattach = null
        if (reattach != null) {
            reattach.invoke()
        } else {
            app.playerManager.attachToView(null)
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

        if (!isFullscreenOpen && event.action == KeyEvent.ACTION_DOWN && event.keyCode == KeyEvent.KEYCODE_BACK) {
            val current = supportFragmentManager.findFragmentById(R.id.fragmentContainer)
            if (current is BackPressHandler && current.onTvBackPressed()) {
                return true
            }
        }

        return super.dispatchKeyEvent(event)
    }

    override fun onStop() {
        super.onStop()
        app.playerManager.player.pause()
    }

    interface BackPressHandler {
        fun onTvBackPressed(): Boolean
    }

    companion object {
        const val TAB_LIVE = "live"
        const val TAB_MOVIES = "movies"
        const val TAB_SERIES = "series"
        const val TAB_LOGIN = "login"
    }
}
