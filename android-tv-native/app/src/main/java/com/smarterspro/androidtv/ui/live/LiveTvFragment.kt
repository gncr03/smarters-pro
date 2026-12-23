package com.smarterspro.androidtv.ui.live

import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.EpgEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.RecordingEntity
import com.smarterspro.androidtv.data.db.ReminderEntity
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.data.search.TurkishSearchNormalizer
import com.smarterspro.androidtv.databinding.FragmentLiveTvBinding
import com.smarterspro.androidtv.player.SharedPlayerManager
import com.smarterspro.androidtv.player.StreamRecorderManager
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.CategoryAdapter
import com.smarterspro.androidtv.ui.adapters.ChannelAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.UUID

class LiveTvFragment : Fragment(), MainActivity.RefreshableScreen {

    private var _binding: FragmentLiveTvBinding? = null
    private val binding get() = _binding!!

    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var categoryAdapter: CategoryAdapter
    private lateinit var channelAdapter: ChannelAdapter

    private val allDisplayCategories = ArrayList<CategoryEntity>()
    private val loadedChannels = ArrayList<MediaItemEntity>()
    private val favoriteIds = HashSet<String>()
    private val lockedChannelIds = HashSet<String>()
    private val lockedCategoryIds = HashSet<String>()
    private var selectedCategoryId: String = ""
    private var categoryFilterQuery: String = ""
    private var categorySearchQuery: String = ""
    private var currentPage: Int = 0
    private var totalInCategory: Int = 0
    private var isLoadingPage: Boolean = false
    private var playingChannel: MediaItemEntity? = null
    private var focusedOrActiveChannel: MediaItemEntity? = null
    private var pendingResumeStreamId: String? = null
    private var suppressSearchWatcher: Boolean = false
    private var currentChannelNowTitle: String = ""

    private var lastClickedStreamId: String = ""
    private var lastClickedTimeMs: Long = 0L

    private var pageLoadJob: Job? = null
    private var searchDebounceJob: Job? = null
    private var epgJob: Job? = null
    private var rowEpgPrefetchJob: Job? = null
    private val timeFmt = SimpleDateFormat("HH:mm", Locale.getDefault())
    private val dateTimeFmt = SimpleDateFormat("dd.MM HH:mm", Locale.getDefault())

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentLiveTvBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        setupRecyclerViews()
        setupCategorySearch()
        setupPreviewPlayer()
        setupRecorderListener()
        loadStateAndCategories(forceRefresh = false)
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter(
            onClick = { category -> handleCategoryClicked(category) },
            onLongClick = { category -> handleCategoryLongPressed(category) }
        )
        binding.rvLiveCategories.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(24)
        }

        channelAdapter = ChannelAdapter(
            onClick = { channel, position -> handleChannelClicked(channel, position) },
            onLongClick = { channel, _ -> handleChannelLongPressed(channel) },
            onFocused = { channel, position ->
                focusedOrActiveChannel = channel
                binding.tvPlayingChannelName.text = "${channel.num}. ${channel.name}"
                updateFavoriteButtonUi(channel)
                loadEpgInBackground(channel)
                if (position >= loadedChannels.size - 12) {
                    loadNextChannelPage()
                }
            }
        )
        binding.rvLiveChannels.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = channelAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(28)
            addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                    if (dy <= 0) return
                    val lm = rv.layoutManager as LinearLayoutManager
                    val lastVisible = lm.findLastVisibleItemPosition()
                    if (lastVisible >= loadedChannels.size - 12) {
                        loadNextChannelPage()
                    }
                }
            })
        }
    }

    private fun setupCategorySearch() {
        binding.etLiveCategoryFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val q = s?.toString()?.trim().orEmpty()
                if (q == categoryFilterQuery) return
                categoryFilterQuery = q
                applyCategoryFilter()
            }
        })

        binding.etLiveCategoryFilter.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                categoryFilterQuery = binding.etLiveCategoryFilter.text?.toString()?.trim().orEmpty()
                applyCategoryFilter()
                binding.rvLiveCategories.requestFocus()
                true
            } else {
                false
            }
        }

        binding.etLiveCategorySearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (suppressSearchWatcher) return
                val q = s?.toString()?.trim().orEmpty()
                if (q == categorySearchQuery) return
                categorySearchQuery = q
                searchDebounceJob?.cancel()
                searchDebounceJob = viewLifecycleOwner.lifecycleScope.launch {
                    delay(180L)
                    reloadCurrentCategoryChannels(forceRefresh = false)
                }
            }
        })

        binding.etLiveCategorySearch.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                searchDebounceJob?.cancel()
                categorySearchQuery = binding.etLiveCategorySearch.text?.toString()?.trim().orEmpty()
                reloadCurrentCategoryChannels(forceRefresh = false)
                binding.rvLiveChannels.requestFocus()
                true
            } else {
                false
            }
        }
    }

    private fun setupPreviewPlayer() {
        attachPreviewCallback()
        binding.previewPlayerWrapper.setOnClickListener {
            val ch = playingChannel ?: loadedChannels.firstOrNull() ?: return@setOnClickListener
            val idx = loadedChannels.indexOfFirst { it.streamId == ch.streamId }.coerceAtLeast(0)
            openFullscreenWithLockCheck(ch, idx)
        }
        binding.btnToggleFavorite.setOnClickListener {
            val target = playingChannel ?: focusedOrActiveChannel ?: loadedChannels.firstOrNull()
            if (target != null) {
                toggleFavoriteForChannel(target)
            }
        }
        binding.btnEpgGuide.setOnClickListener {
            val target = focusedOrActiveChannel ?: playingChannel ?: loadedChannels.firstOrNull()
            if (target != null) {
                openProgramGuideDialog(target)
            }
        }
        binding.btnRecordLive.setOnClickListener {
            toggleRecordingForCurrentChannel()
        }
        binding.btnRecordingsList.setOnClickListener {
            showRecordingsDialog()
        }
        binding.btnReminders.setOnClickListener {
            showRemindersMenuDialog()
        }
    }

    private fun setupRecorderListener() {
        mainActivity.app.streamRecorder.setListener(object : StreamRecorderManager.Listener {
            override fun onRecordingStateChanged(
                isRecording: Boolean,
                channelName: String,
                elapsedMs: Long,
                bytesWritten: Long
            ) {
                val b = _binding ?: return
                if (isRecording) {
                    val totalSec = (elapsedMs / 1000L).coerceAtLeast(0L)
                    val mm = totalSec / 60L
                    val ss = totalSec % 60L
                    val mb = bytesWritten / (1024.0 * 1024.0)
                    b.btnRecordLive.text = String.format(Locale.US, "■ Durdur %02d:%02d (%.1fMB)", mm, ss, mb)
                    b.btnRecordLive.isSelected = true
                } else {
                    b.btnRecordLive.text = "● Kaydet"
                    b.btnRecordLive.isSelected = false
                }
            }

            override fun onRecordingSaved(recording: RecordingEntity) {
                if (_binding != null) {
                    Toast.makeText(
                        requireContext(),
                        "Kayıt kaydedildi: ${recording.title}",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }

            override fun onRecordingError(message: String) {
                if (_binding != null) {
                    Toast.makeText(requireContext(), "Kayıt hatası: $message", Toast.LENGTH_SHORT).show()
                }
            }
        })
    }

    private fun toggleRecordingForCurrentChannel() {
        val recorder = mainActivity.app.streamRecorder
        if (recorder.isRecording) {
            recorder.stopRecording()
            Toast.makeText(requireContext(), "Kayıt durduruluyor...", Toast.LENGTH_SHORT).show()
            return
        }
        val profile = mainActivity.activeProfile ?: return
        val target = playingChannel ?: focusedOrActiveChannel ?: loadedChannels.firstOrNull()
        if (target == null) {
            Toast.makeText(requireContext(), "Önce bir kanal seçin.", Toast.LENGTH_SHORT).show()
            return
        }
        val title = if (currentChannelNowTitle.isNotBlank()) {
            "${target.name} - $currentChannelNowTitle"
        } else {
            target.name
        }
        val started = recorder.startRecording(
            profileId = profile.id,
            streamId = target.streamId,
            channelName = target.name,
            programTitle = title,
            streamUrl = target.streamUrl
        )
        if (started) {
            Toast.makeText(requireContext(), "Kayıt başlatıldı: ${target.name}", Toast.LENGTH_SHORT).show()
        }
    }

    /**
     * Opens the full EPG Program Guide & Catch-up (Geri İzle) dialog for the selected channel:
     * - Past programs -> Catch-up playback via Xtream timeshift URL (with seek controls)
     * - Current program -> Live fullscreen
     * - Upcoming programs -> One-click Match / Program Reminder toggle
     */
    private fun openProgramGuideDialog(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        Toast.makeText(requireContext(), "Program rehberi yükleniyor...", Toast.LENGTH_SHORT).show()
        viewLifecycleOwner.lifecycleScope.launch {
            val schedule = mainActivity.app.repository.getFullChannelEpg(profile, channel.streamId)
            val existingReminders = mainActivity.app.repository.getReminders(profile.id)
                .map { it.id }
                .toHashSet()
            if (_binding == null) return@launch

            if (schedule.isEmpty()) {
                AlertDialog.Builder(requireContext(), R.style.Theme_GncrTv_Dialog)
                    .setTitle("${channel.name} - Program Rehberi")
                    .setMessage("Bu kanal için sunucudan EPG bilgisi alınamadı. Yine de özel saatli hatırlatma ekleyebilirsiniz.")
                    .setPositiveButton("🔔 Hatırlatma Ekle") { _, _ ->
                        showQuickReminderDialog(channel)
                    }
                    .setNegativeButton("Kapat", null)
                    .show()
                return@launch
            }

            val now = System.currentTimeMillis()
            val labels = schedule.map { epg ->
                val range = "${timeFmt.format(Date(epg.startMs))}-${timeFmt.format(Date(epg.endMs))}"
                val reminderId = buildReminderId(profile.id, channel.streamId, epg.startMs)
                when {
                    epg.endMs <= now -> {
                        val dayTag = dateTimeFmt.format(Date(epg.startMs))
                        val catchTag = if (channel.tvArchive == 1) "⏪ Geri İzle" else "⏪ Arşiv Dene"
                        "$catchTag  [$dayTag]  ${epg.title}"
                    }
                    epg.startMs <= now && epg.endMs > now -> {
                        "● CANLI  [$range]  ${epg.title}"
                    }
                    else -> {
                        val bell = if (existingReminders.contains(reminderId)) "✅🔔" else "🔔"
                        "$bell  [$range]  ${epg.title}"
                    }
                }
            }.toTypedArray()

            AlertDialog.Builder(requireContext(), R.style.Theme_GncrTv_Dialog)
                .setTitle("${channel.name} - EPG & Geri İzle")
                .setItems(labels) { _, which ->
                    val chosen = schedule[which]
                    handleEpgEntrySelected(channel, chosen)
                }
                .setNeutralButton("🔔 Özel Hatırlatma") { _, _ ->
                    showQuickReminderDialog(channel)
                }
                .setNegativeButton("Kapat", null)
                .show()
        }
    }

    private fun handleEpgEntrySelected(channel: MediaItemEntity, epg: EpgEntity) {
        val profile = mainActivity.activeProfile ?: return
        val now = System.currentTimeMillis()
        when {
            epg.endMs <= now -> {
                if (profile.type != "xtream") {
                    Toast.makeText(
                        requireContext(),
                        "Geri izleme (Catch-up) yalnızca Xtream sunucularında desteklenir.",
                        Toast.LENGTH_SHORT
                    ).show()
                    return
                }
                val catchupUrl = mainActivity.app.repository.buildCatchupUrl(
                    profile = profile,
                    streamId = channel.streamId,
                    startMs = epg.startMs,
                    endMs = epg.endMs
                )
                val range = "${dateTimeFmt.format(Date(epg.startMs))} - ${timeFmt.format(Date(epg.endMs))}"
                mainActivity.openFullscreenPlayer(
                    title = "⏪ ${channel.name} - ${epg.title}",
                    subtitle = "Geri İzleme • $range",
                    streamUrl = catchupUrl,
                    isLive = false
                )
            }

            epg.startMs <= now -> {
                val idx = loadedChannels.indexOfFirst { it.streamId == channel.streamId }.coerceAtLeast(0)
                openFullscreenWithLockCheck(channel, idx)
            }

            else -> {
                val reminderId = buildReminderId(profile.id, channel.streamId, epg.startMs)
                viewLifecycleOwner.lifecycleScope.launch {
                    val exists = mainActivity.app.repository.hasReminder(reminderId)
                    if (exists) {
                        mainActivity.app.repository.deleteReminder(reminderId)
                        if (_binding != null) {
                            Toast.makeText(
                                requireContext(),
                                "Hatırlatma kaldırıldı: ${epg.title}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    } else {
                        mainActivity.app.repository.saveReminder(
                            ReminderEntity(
                                id = reminderId,
                                profileId = profile.id,
                                streamId = channel.streamId,
                                channelName = channel.name,
                                streamUrl = channel.streamUrl,
                                programTitle = epg.title,
                                startMs = epg.startMs,
                                endMs = epg.endMs,
                                triggered = false
                            )
                        )
                        if (_binding != null) {
                            Toast.makeText(
                                requireContext(),
                                "🔔 Hatırlatma eklendi (${timeFmt.format(Date(epg.startMs))}): ${epg.title}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
            }
        }
    }

    private fun showRemindersMenuDialog() {
        val target = focusedOrActiveChannel ?: playingChannel ?: loadedChannels.firstOrNull()
        val options = arrayOf(
            "➕ Yeni Hatırlatma Ekle (${target?.name ?: "Aktif Kanal"})",
            "📋 Planlı Hatırlatmaları Gör / Sil"
        )
        AlertDialog.Builder(requireContext(), R.style.Theme_GncrTv_Dialog)
            .setTitle("🔔 Hatırlatmalar")
            .setItems(options) { _, which ->
                when (which) {
                    0 -> if (target != null) {
                        showQuickReminderDialog(target)
                    } else {
                        Toast.makeText(requireContext(), "Önce bir kanal seçin.", Toast.LENGTH_SHORT).show()
                    }
                    1 -> showScheduledRemindersListDialog()
                }
            }
            .setNegativeButton("Kapat", null)
            .show()
    }

    private fun showQuickReminderDialog(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        val ctx = requireContext()

        val titleInput = EditText(ctx).apply {
            hint = "Program / Maç adı (ör. Derbi Maçı)"
            setText(if (currentChannelNowTitle.isNotBlank()) currentChannelNowTitle else "${channel.name} Yayını")
            setBackgroundResource(R.drawable.bg_tv_input)
            setTextColor(ContextCompat.getColor(ctx, R.color.tv_text_primary))
            setHintTextColor(ContextCompat.getColor(ctx, R.color.tv_text_muted))
            setPadding(24, 16, 24, 16)
            textSize = 14f
        }

        val defaultCal = Calendar.getInstance().apply { add(Calendar.MINUTE, 15) }
        val timeInput = EditText(ctx).apply {
            hint = "Saat (SS:DD ör. 20:45 veya +15)"
            setText(timeFmt.format(defaultCal.time))
            inputType = InputType.TYPE_CLASS_TEXT
            setBackgroundResource(R.drawable.bg_tv_input)
            setTextColor(ContextCompat.getColor(ctx, R.color.tv_text_primary))
            setHintTextColor(ContextCompat.getColor(ctx, R.color.tv_text_muted))
            setPadding(24, 16, 24, 16)
            textSize = 14f
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = 14 }
        }

        val helper = TextView(ctx).apply {
            text = "Kanal: ${channel.name}\nSaat (ör. 21:00) ya da dakika (ör. +30) yazın:"
            setTextColor(ContextCompat.getColor(ctx, R.color.tv_text_secondary))
            textSize = 12f
            setPadding(0, 0, 0, 12)
        }

        val container = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(40, 20, 40, 10)
            addView(helper)
            addView(titleInput)
            addView(timeInput)
        }

        AlertDialog.Builder(ctx, R.style.Theme_GncrTv_Dialog)
            .setTitle("🔔 Hatırlatma Ekle")
            .setView(container)
            .setPositiveButton("Kaydet") { _, _ ->
                val title = titleInput.text?.toString()?.trim().orEmpty().ifBlank { "${channel.name} Yayını" }
                val rawTime = timeInput.text?.toString()?.trim().orEmpty()
                val targetMs = parseReminderTimeMs(rawTime)
                if (targetMs == null) {
                    Toast.makeText(ctx, "Geçersiz saat formatı. Örnek: 20:45 veya +15", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                viewLifecycleOwner.lifecycleScope.launch {
                    mainActivity.app.repository.saveReminder(
                        ReminderEntity(
                            id = UUID.randomUUID().toString(),
                            profileId = profile.id,
                            streamId = channel.streamId,
                            channelName = channel.name,
                            streamUrl = channel.streamUrl,
                            programTitle = title,
                            startMs = targetMs,
                            endMs = targetMs + 2 * 60 * 60 * 1000L,
                            triggered = false
                        )
                    )
                    if (_binding != null) {
                        Toast.makeText(
                            ctx,
                            "🔔 Hatırlatma kuruldu: $title (${dateTimeFmt.format(Date(targetMs))})",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                }
            }
            .setNegativeButton("İptal", null)
            .show()
    }

    private fun parseReminderTimeMs(raw: String): Long? {
        val clean = raw.trim()
        if (clean.startsWith("+")) {
            val mins = clean.drop(1).toLongOrNull() ?: return null
            if (mins <= 0L) return null
            return System.currentTimeMillis() + mins * 60_000L
        }
        val parts = clean.split(":", ".")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, h)
            set(Calendar.MINUTE, m)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        if (cal.timeInMillis <= System.currentTimeMillis()) {
            cal.add(Calendar.DAY_OF_YEAR, 1)
        }
        return cal.timeInMillis
    }

    private fun showScheduledRemindersListDialog() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val list = mainActivity.app.repository.getReminders(profile.id)
                .filter { !it.triggered }
            if (_binding == null) return@launch
            if (list.isEmpty()) {
                Toast.makeText(requireContext(), "Planlanmış hatırlatma bulunmuyor.", Toast.LENGTH_SHORT).show()
                return@launch
            }
            val labels = list.map { r ->
                "🔔 ${dateTimeFmt.format(Date(r.startMs))} • ${r.channelName} — ${r.programTitle}"
            }.toTypedArray()

            AlertDialog.Builder(requireContext(), R.style.Theme_GncrTv_Dialog)
                .setTitle("Planlı Hatırlatmalar (Silmek için seçin)")
                .setItems(labels) { _, which ->
                    val target = list[which]
                    viewLifecycleOwner.lifecycleScope.launch {
                        mainActivity.app.repository.deleteReminder(target.id)
                        if (_binding != null) {
                            Toast.makeText(
                                requireContext(),
                                "Hatırlatma silindi: ${target.programTitle}",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                }
                .setNegativeButton("Kapat", null)
                .show()
        }
    }

    private fun showRecordingsDialog() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val list = mainActivity.app.repository.getRecordings(profile.id)
            if (_binding == null) return@launch
            if (list.isEmpty()) {
                Toast.makeText(requireContext(), "Henüz kaydedilmiş yayın bulunmuyor.", Toast.LENGTH_SHORT).show()
                return@launch
            }
            val labels = list.map { rec ->
                val mins = (rec.durationMs / 60_000L).coerceAtLeast(0L)
                val secs = ((rec.durationMs / 1000L) % 60L).coerceAtLeast(0L)
                val mb = rec.fileSizeBytes / (1024.0 * 1024.0)
                String.format(
                    Locale.US,
                    "🎬 %s (%02d:%02d • %.1f MB)",
                    rec.title,
                    mins,
                    secs,
                    mb
                )
            }.toTypedArray()

            AlertDialog.Builder(requireContext(), R.style.Theme_GncrTv_Dialog)
                .setTitle("📁 Kaydedilen Yayınlar")
                .setItems(labels) { _, which ->
                    val rec = list[which]
                    showRecordingItemActionDialog(rec)
                }
                .setNegativeButton("Kapat", null)
                .show()
        }
    }

    private fun showRecordingItemActionDialog(rec: RecordingEntity) {
        val actions = arrayOf("▶ Kaydı İzle", "🗑 Kaydı Sil")
        AlertDialog.Builder(requireContext(), R.style.Theme_GncrTv_Dialog)
            .setTitle(rec.title)
            .setItems(actions) { _, which ->
                when (which) {
                    0 -> {
                        val fileUri = Uri.fromFile(File(rec.filePath)).toString()
                        mainActivity.openFullscreenPlayer(
                            title = "🎬 ${rec.title}",
                            subtitle = "Kayıtlı Yayın • ${dateTimeFmt.format(Date(rec.startedAt))}",
                            streamUrl = fileUri,
                            isLive = false
                        )
                    }
                    1 -> {
                        viewLifecycleOwner.lifecycleScope.launch {
                            mainActivity.app.repository.deleteRecording(rec)
                            if (_binding != null) {
                                Toast.makeText(requireContext(), "Kayıt silindi.", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }
            }
            .setNegativeButton("Kapat", null)
            .show()
    }

    private fun buildReminderId(profileId: String, streamId: String, startMs: Long): String =
        "${profileId}_${streamId}_$startMs"

    private fun attachPreviewCallback() {
        val playerManager = mainActivity.app.playerManager
        playerManager.setCallback(object : SharedPlayerManager.Callback {
            override fun onBufferingChanged(isBuffering: Boolean) {
                _binding?.previewSpinner?.visibility = if (isBuffering) View.VISIBLE else View.GONE
            }

            override fun onPlaybackError(message: String) {
                _binding?.previewSpinner?.visibility = View.GONE
                _binding?.tvEpgNow?.text = message
            }

            override fun onPlayingStarted() {
                _binding?.previewSpinner?.visibility = View.GONE
            }

            override fun onLowBandwidthStepDown(message: String) {
                if (_binding != null) {
                    Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show()
                }
            }

            override fun onAutoRecovering(attempt: Int, message: String) {
                _binding?.previewSpinner?.visibility = View.VISIBLE
                _binding?.tvEpgNow?.text = message
            }
        })
        binding.livePreviewPlayerView.visibility = View.VISIBLE
        playerManager.attachToView(binding.livePreviewPlayerView)
    }

    private fun loadStateAndCategories(forceRefresh: Boolean) {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val favs = mainActivity.app.repository.getFavoriteIds(profile.id, "live")
            val lockedChs = mainActivity.app.repository.getLockedIds(profile.id, "item", "live")
            val lockedCats = mainActivity.app.repository.getLockedIds(profile.id, "category", "live")
            favoriteIds.clear()
            favoriteIds.addAll(favs)
            lockedChannelIds.clear()
            lockedChannelIds.addAll(lockedChs)
            lockedCategoryIds.clear()
            lockedCategoryIds.addAll(lockedCats)
            channelAdapter.setFavoriteIds(favoriteIds)
            channelAdapter.setLockedIds(lockedChannelIds)
            categoryAdapter.setLockedCategoryIds(lockedCategoryIds)

            val cats = mainActivity.app.repository.getCategories(profile, "live", forceRefresh)
            if (_binding == null) return@launch

            val displayCats = buildDisplayCategories(profile.id, cats)
            allDisplayCategories.clear()
            allDisplayCategories.addAll(displayCats)

            val savedCatId = mainActivity.app.parentalManager.getLastLiveCategory(profile.id)
            val savedStreamId = mainActivity.app.parentalManager.getLastLiveStreamId(profile.id)

            categoryAdapter.submitList(filterCategories(categoryFilterQuery)) {
                if (_binding != null && displayCats.isNotEmpty()) {
                    val keepCurrent = displayCats.firstOrNull { it.categoryId == selectedCategoryId }
                    val savedCat = if (!savedCatId.isNullOrBlank() && !lockedCategoryIds.contains(savedCatId)) {
                        displayCats.firstOrNull { it.categoryId == savedCatId }
                    } else {
                        null
                    }
                    val firstUnlocked = cats.firstOrNull { !lockedCategoryIds.contains(it.categoryId) }
                        ?: displayCats.first()
                    val initial = keepCurrent ?: savedCat ?: firstUnlocked
                    if (keepCurrent == null && savedCat != null && !savedStreamId.isNullOrBlank()) {
                        pendingResumeStreamId = savedStreamId
                    }
                    selectCategory(initial, forceRefresh = forceRefresh)
                }
            }
        }
    }

    override suspend fun refreshFromServer() {
        val profile = mainActivity.activeProfile ?: return
        val cats = mainActivity.app.repository.getCategories(profile, "live", forceRefresh = true)
        if (_binding == null) return

        val favs = mainActivity.app.repository.getFavoriteIds(profile.id, "live")
        val lockedChs = mainActivity.app.repository.getLockedIds(profile.id, "item", "live")
        val lockedCats = mainActivity.app.repository.getLockedIds(profile.id, "category", "live")
        favoriteIds.clear()
        favoriteIds.addAll(favs)
        lockedChannelIds.clear()
        lockedChannelIds.addAll(lockedChs)
        lockedCategoryIds.clear()
        lockedCategoryIds.addAll(lockedCats)
        channelAdapter.setFavoriteIds(favoriteIds)
        channelAdapter.setLockedIds(lockedChannelIds)
        channelAdapter.clearNowPlayingCache()
        categoryAdapter.setLockedCategoryIds(lockedCategoryIds)

        val displayCats = buildDisplayCategories(profile.id, cats)
        allDisplayCategories.clear()
        allDisplayCategories.addAll(displayCats)

        val target = displayCats.firstOrNull { it.categoryId == selectedCategoryId }
            ?: cats.firstOrNull { !lockedCategoryIds.contains(it.categoryId) }
            ?: displayCats.first()
        categoryAdapter.submitList(filterCategories(categoryFilterQuery)) {
            if (_binding != null) {
                selectCategory(target, forceRefresh = true)
            }
        }
    }

    private fun buildDisplayCategories(profileId: String, cats: List<CategoryEntity>): List<CategoryEntity> {
        val allCategory = CategoryEntity(
            profileId = profileId,
            mediaType = "live",
            categoryId = XtreamApiClient.ALL_CATEGORY_ID,
            categoryName = "TÜMÜ",
            sortOrder = -2
        )
        val favCategory = CategoryEntity(
            profileId = profileId,
            mediaType = "live",
            categoryId = IptvRepository.FAVORITES_CATEGORY_ID,
            categoryName = "★ FAVORİLER",
            sortOrder = -1
        )
        return ArrayList<CategoryEntity>(cats.size + 2).apply {
            add(allCategory)
            add(favCategory)
            addAll(cats)
        }
    }

    private fun filterCategories(query: String): List<CategoryEntity> {
        if (query.isBlank()) return ArrayList(allDisplayCategories)
        return allDisplayCategories.filter { TurkishSearchNormalizer.matches(it.categoryName, query) }
    }

    private fun applyCategoryFilter() {
        categoryAdapter.submitList(filterCategories(categoryFilterQuery))
    }

    private fun handleCategoryClicked(category: CategoryEntity) {
        if (lockedCategoryIds.contains(category.categoryId)) {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Kilitli Kategori",
                subtitle = "\"${category.categoryName}\" kategorisini açmak için şifreyi girin:"
            ) {
                selectCategory(category, forceRefresh = false)
            }
        } else {
            selectCategory(category, forceRefresh = false)
        }
    }

    private fun handleCategoryLongPressed(category: CategoryEntity) {
        if (category.categoryId == IptvRepository.FAVORITES_CATEGORY_ID ||
            category.categoryId == XtreamApiClient.ALL_CATEGORY_ID
        ) {
            Toast.makeText(requireContext(), "Bu bölüm kilitlenemez.", Toast.LENGTH_SHORT).show()
            return
        }
        val isLocked = lockedCategoryIds.contains(category.categoryId)
        mainActivity.app.parentalManager.showCategoryActionDialog(
            context = requireContext(),
            categoryTitle = category.categoryName,
            isLocked = isLocked
        ) {
            toggleLockForCategory(category)
        }
    }

    private fun toggleLockForCategory(category: CategoryEntity) {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val nowLocked = mainActivity.app.repository.toggleLock(
                profileId = profile.id,
                targetType = "category",
                mediaType = "live",
                targetId = category.categoryId
            )
            if (_binding == null) return@launch
            if (nowLocked) lockedCategoryIds.add(category.categoryId) else lockedCategoryIds.remove(category.categoryId)
            categoryAdapter.updateSingleLock(category.categoryId, nowLocked)
            Toast.makeText(
                requireContext(),
                if (nowLocked) "\"${category.categoryName}\" kilitlendi." else "\"${category.categoryName}\" kilidi kaldırıldı.",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun selectCategory(category: CategoryEntity, forceRefresh: Boolean = false) {
        if (!forceRefresh && selectedCategoryId == category.categoryId && loadedChannels.isNotEmpty()) return
        selectedCategoryId = category.categoryId
        categoryAdapter.selectedCategoryId = category.categoryId
        binding.tvSelectedCategory.text = category.categoryName

        if (categorySearchQuery.isNotEmpty()) {
            suppressSearchWatcher = true
            categorySearchQuery = ""
            binding.etLiveCategorySearch.setText("")
            suppressSearchWatcher = false
        }

        reloadCurrentCategoryChannels(forceRefresh = forceRefresh)
    }

    private fun reloadCurrentCategoryChannels(forceRefresh: Boolean) {
        pageLoadJob?.cancel()
        rowEpgPrefetchJob?.cancel()
        loadedChannels.clear()
        currentPage = 0
        totalInCategory = 0
        isLoadingPage = false
        channelAdapter.submitList(emptyList())
        loadNextChannelPage(reset = true, forceRefresh = forceRefresh)
    }

    private fun loadNextChannelPage(reset: Boolean = false, forceRefresh: Boolean = false) {
        val profile = mainActivity.activeProfile ?: return
        if (isLoadingPage) return
        if (!reset && loadedChannels.size >= totalInCategory && totalInCategory > 0) return

        isLoadingPage = true
        if (reset) {
            binding.pbChannelsLoading.visibility = View.VISIBLE
        }

        val pageToLoad = currentPage
        val catId = selectedCategoryId
        val querySnapshot = categorySearchQuery
        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (pageItems, total) = mainActivity.app.repository.loadCategoryPage(
                    profile = profile,
                    mediaType = "live",
                    categoryId = catId,
                    pageIndex = pageToLoad,
                    forceRefresh = forceRefresh,
                    searchQuery = querySnapshot
                )
                if (_binding == null || catId != selectedCategoryId || querySnapshot != categorySearchQuery) {
                    return@launch
                }

                totalInCategory = total
                if (pageItems.isNotEmpty()) {
                    currentPage = pageToLoad + 1
                    loadedChannels.addAll(pageItems)
                    channelAdapter.submitList(ArrayList(loadedChannels))
                    prefetchRowEpgForChannels(pageItems.take(18))
                }
                binding.tvChannelCount.text = "${loadedChannels.size} / $totalInCategory"

                val resumeId = pendingResumeStreamId
                if (!resumeId.isNullOrBlank() && querySnapshot.isEmpty()) {
                    val foundIdx = loadedChannels.indexOfFirst { it.streamId == resumeId }
                    if (foundIdx >= 0) {
                        pendingResumeStreamId = null
                        val resumed = loadedChannels[foundIdx]
                        if (!lockedChannelIds.contains(resumed.streamId)) {
                            startPreviewPlayback(resumed)
                        }
                        focusChannelAtPosition(foundIdx)
                    } else if (loadedChannels.size < totalInCategory && pageItems.isNotEmpty() && loadedChannels.size < 400) {
                        isLoadingPage = false
                        loadNextChannelPage(reset = false, forceRefresh = false)
                        return@launch
                    } else {
                        pendingResumeStreamId = null
                        if (playingChannel == null && loadedChannels.isNotEmpty()) {
                            val firstUnlocked = loadedChannels.firstOrNull { !lockedChannelIds.contains(it.streamId) }
                            if (firstUnlocked != null) startPreviewPlayback(firstUnlocked)
                        }
                    }
                } else if (reset && loadedChannels.isNotEmpty() && playingChannel == null && querySnapshot.isEmpty()) {
                    val firstUnlocked = loadedChannels.firstOrNull { !lockedChannelIds.contains(it.streamId) }
                    if (firstUnlocked != null) {
                        startPreviewPlayback(firstUnlocked)
                    }
                }
            } finally {
                isLoadingPage = false
                _binding?.pbChannelsLoading?.visibility = View.GONE
            }
        }
    }

    /**
     * Quietly populates "Now playing + end time" beside each visible channel row on IO thread
     * without blocking startup or saturating the IPTV server.
     */
    private fun prefetchRowEpgForChannels(channels: List<MediaItemEntity>) {
        val profile = mainActivity.activeProfile ?: return
        if (profile.type != "xtream" || channels.isEmpty()) return
        rowEpgPrefetchJob?.cancel()
        rowEpgPrefetchJob = viewLifecycleOwner.lifecycleScope.launch {
            delay(300L)
            val now = System.currentTimeMillis()
            for (ch in channels) {
                if (!isActive || _binding == null) break
                val list = mainActivity.app.repository.getCachedEpg(profile, ch.streamId)
                if (_binding == null) break
                val current = list.firstOrNull { it.startMs <= now && it.endMs > now } ?: list.firstOrNull()
                if (current != null) {
                    val endStr = timeFmt.format(Date(current.endMs))
                    channelAdapter.updateNowPlaying(ch.streamId, "${current.title} • $endStr'te biter")
                }
                delay(60L)
            }
        }
    }

    private fun focusChannelAtPosition(position: Int) {
        val b = _binding ?: return
        if (position !in loadedChannels.indices) return
        val lm = b.rvLiveChannels.layoutManager as? LinearLayoutManager
        lm?.scrollToPositionWithOffset(position, 80)
        b.rvLiveChannels.post {
            _binding?.rvLiveChannels?.findViewHolderForAdapterPosition(position)?.itemView?.requestFocus()
        }
    }

    private fun handleChannelClicked(channel: MediaItemEntity, position: Int) {
        if (lockedChannelIds.contains(channel.streamId)) {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Kilitli Kanal",
                subtitle = "\"${channel.name}\" kanalını izlemek için şifreyi girin:"
            ) {
                executeChannelClick(channel, position)
            }
        } else {
            executeChannelClick(channel, position)
        }
    }

    private fun executeChannelClick(channel: MediaItemEntity, position: Int) {
        val now = SystemClock.elapsedRealtime()
        val isRapidDoubleClick =
            lastClickedStreamId == channel.streamId && (now - lastClickedTimeMs) <= 750L
        val isAlreadyPlaying = playingChannel?.streamId == channel.streamId

        lastClickedStreamId = channel.streamId
        lastClickedTimeMs = now

        if (isAlreadyPlaying || isRapidDoubleClick) {
            if (!isAlreadyPlaying) {
                playingChannel = channel
                channelAdapter.playingStreamId = channel.streamId
                persistLastChannel(channel)
            }
            focusedOrActiveChannel = channel
            updateFavoriteButtonUi(channel)
            openFullscreenFromPreview(channel, position)
        } else {
            startPreviewPlayback(channel)
        }
    }

    private fun handleChannelLongPressed(channel: MediaItemEntity) {
        val isFav = favoriteIds.contains(channel.streamId)
        val isLocked = lockedChannelIds.contains(channel.streamId)
        mainActivity.app.parentalManager.showItemActionDialog(
            context = requireContext(),
            itemTitle = channel.name,
            isFavorite = isFav,
            isLocked = isLocked,
            onToggleFavorite = { toggleFavoriteForChannel(channel) },
            onToggleLock = { toggleLockForChannel(channel) }
        )
    }

    private fun toggleLockForChannel(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val nowLocked = mainActivity.app.repository.toggleLock(
                profileId = profile.id,
                targetType = "item",
                mediaType = "live",
                targetId = channel.streamId
            )
            if (_binding == null) return@launch
            if (nowLocked) lockedChannelIds.add(channel.streamId) else lockedChannelIds.remove(channel.streamId)
            channelAdapter.updateSingleLock(channel.streamId, nowLocked)
            Toast.makeText(
                requireContext(),
                if (nowLocked) "\"${channel.name}\" kilitlendi." else "\"${channel.name}\" kilidi kaldırıldı.",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun startPreviewPlayback(channel: MediaItemEntity) {
        playingChannel = channel
        focusedOrActiveChannel = channel
        channelAdapter.playingStreamId = channel.streamId
        persistLastChannel(channel)
        binding.tvPlayingChannelName.text = "${channel.num}. ${channel.name}"
        updateFavoriteButtonUi(channel)
        attachPreviewCallback()
        mainActivity.app.playerManager.playStream(channel.streamUrl, isLive = true)
        loadEpgInBackground(channel)
    }

    private fun persistLastChannel(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        if (selectedCategoryId.isNotBlank()) {
            mainActivity.app.parentalManager.saveLastLiveChannel(
                profileId = profile.id,
                categoryId = selectedCategoryId,
                streamId = channel.streamId
            )
        }
    }

    private fun toggleFavoriteForChannel(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val isNowFav = mainActivity.app.repository.toggleFavorite(
                profileId = profile.id,
                mediaType = "live",
                streamId = channel.streamId
            )
            if (_binding == null) return@launch

            if (isNowFav) {
                favoriteIds.add(channel.streamId)
            } else {
                favoriteIds.remove(channel.streamId)
            }
            channelAdapter.updateSingleFavorite(channel.streamId, isNowFav)
            updateFavoriteButtonUi(channel)
            Toast.makeText(
                requireContext(),
                if (isNowFav) "Favorilere eklendi: ${channel.name}" else "Favorilerden çıkarıldı: ${channel.name}",
                Toast.LENGTH_SHORT
            ).show()

            if (selectedCategoryId == IptvRepository.FAVORITES_CATEGORY_ID) {
                reloadCurrentCategoryChannels(forceRefresh = false)
            }
        }
    }

    private fun updateFavoriteButtonUi(channel: MediaItemEntity?) {
        val b = _binding ?: return
        val isFav = channel != null && favoriteIds.contains(channel.streamId)
        b.btnToggleFavorite.text = if (isFav) "★ Favori" else "☆ Favori Ekle"
        b.btnToggleFavorite.isSelected = isFav
    }

    private fun openFullscreenWithLockCheck(channel: MediaItemEntity, position: Int) {
        if (lockedChannelIds.contains(channel.streamId)) {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Kilitli Kanal",
                subtitle = "\"${channel.name}\" kanalını izlemek için şifreyi girin:"
            ) {
                openFullscreenFromPreview(channel, position)
            }
        } else {
            openFullscreenFromPreview(channel, position)
        }
    }

    private fun openFullscreenFromPreview(channel: MediaItemEntity, position: Int) {
        mainActivity.app.playerManager.attachToView(null)
        binding.livePreviewPlayerView.visibility = View.GONE

        val zapList = loadedChannels.filter {
            it.streamId == channel.streamId || !lockedChannelIds.contains(it.streamId)
        }
        val zapIdx = zapList.indexOfFirst { it.streamId == channel.streamId }.coerceAtLeast(0)

        mainActivity.openFullscreenPlayer(
            title = "${channel.num}. ${channel.name}",
            subtitle = binding.tvEpgNow.text?.toString().orEmpty(),
            streamUrl = channel.streamUrl,
            isLive = true,
            channelList = zapList,
            channelIndex = zapIdx,
            onChannelChanged = { zappedChannel ->
                playingChannel = zappedChannel
                focusedOrActiveChannel = zappedChannel
                persistLastChannel(zappedChannel)
                if (_binding != null) {
                    channelAdapter.playingStreamId = zappedChannel.streamId
                    binding.tvPlayingChannelName.text = "${zappedChannel.num}. ${zappedChannel.name}"
                    updateFavoriteButtonUi(zappedChannel)
                }
            },
            onExitReattach = {
                if (_binding != null) {
                    binding.livePreviewPlayerView.visibility = View.VISIBLE
                    attachPreviewCallback()
                    val active = playingChannel
                    if (active != null) {
                        val idx = loadedChannels.indexOfFirst { it.streamId == active.streamId }
                        if (idx >= 0) {
                            focusChannelAtPosition(idx)
                        }
                        loadEpgInBackground(active)
                    }
                }
            }
        )
    }

    private fun loadEpgInBackground(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        epgJob?.cancel()
        epgJob = viewLifecycleOwner.lifecycleScope.launch {
            delay(200L)
            val list = mainActivity.app.repository.getCachedEpg(profile, channel.streamId)
            if (_binding == null) return@launch
            binding.tvPlayingChannelName.text = "${channel.num}. ${channel.name}"
            updateFavoriteButtonUi(channel)
            if (list.isEmpty()) {
                currentChannelNowTitle = ""
                val currentText = binding.tvEpgNow.text?.toString().orEmpty()
                if (!currentText.startsWith("Yayın oynatılamadı")) {
                    binding.tvEpgNow.text = "Şu an: Canlı Yayın"
                }
                binding.tvEpgNext.text = ""
            } else {
                val nowItem = list[0]
                currentChannelNowTitle = nowItem.title
                val endStr = timeFmt.format(Date(nowItem.endMs))
                val nowTime = "${timeFmt.format(Date(nowItem.startMs))} - $endStr"
                binding.tvEpgNow.text = "Şimdi ($nowTime • $endStr'te biter): ${nowItem.title}"
                channelAdapter.updateNowPlaying(channel.streamId, "${nowItem.title} • $endStr'te biter")
                val nextItem = list.getOrNull(1)
                if (nextItem != null) {
                    val nextTime = "${timeFmt.format(Date(nextItem.startMs))} - ${timeFmt.format(Date(nextItem.endMs))}"
                    binding.tvEpgNext.text = "Sonra ($nextTime): ${nextItem.title}"
                } else {
                    binding.tvEpgNext.text = ""
                }
            }
        }
    }

    override fun onDestroyView() {
        searchDebounceJob?.cancel()
        pageLoadJob?.cancel()
        epgJob?.cancel()
        rowEpgPrefetchJob?.cancel()
        mainActivity.app.streamRecorder.setListener(null)
        mainActivity.app.playerManager.attachToView(null)
        _binding = null
        super.onDestroyView()
    }
}
