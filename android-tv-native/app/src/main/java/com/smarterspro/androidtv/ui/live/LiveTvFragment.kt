package com.smarterspro.androidtv.ui.live

import android.os.Bundle
import android.os.SystemClock
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.databinding.FragmentLiveTvBinding
import com.smarterspro.androidtv.player.SharedPlayerManager
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.CategoryAdapter
import com.smarterspro.androidtv.ui.adapters.ChannelAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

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

    private var lastClickedStreamId: String = ""
    private var lastClickedTimeMs: Long = 0L

    private var pageLoadJob: Job? = null
    private var searchDebounceJob: Job? = null
    private var epgJob: Job? = null
    private val trLocale = Locale("tr", "TR")
    private val timeFmt = SimpleDateFormat("HH:mm", Locale.getDefault())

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
        loadStateAndCategories(forceRefresh = false)
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter(
            onClick = { category ->
                handleCategoryClicked(category)
            },
            onLongClick = { category ->
                handleCategoryLongPressed(category)
            }
        )
        binding.rvLiveCategories.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null // Zero fade/move animation on D-Pad navigation
            setHasFixedSize(true)
            setItemViewCacheSize(24)
        }

        channelAdapter = ChannelAdapter(
            onClick = { channel, position ->
                handleChannelClicked(channel, position)
            },
            onLongClick = { channel, _ ->
                handleChannelLongPressed(channel)
            },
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
            itemAnimator = null // Zero animation for instant TV scrolling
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
    }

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
        })
        binding.livePreviewPlayerView.visibility = View.VISIBLE
        playerManager.attachToView(binding.livePreviewPlayerView)
    }

    /**
     * Step 1 at startup: Load favorites, locks, and categories ONLY (never all channels or EPG at once).
     * Automatically resumes the last watched category & channel so the remote continues right where it left off.
     */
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
        val q = query.lowercase(trLocale)
        return allDisplayCategories.filter { it.categoryName.lowercase(trLocale).contains(q) }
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

        // Clear category search text when switching to a new category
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
        loadedChannels.clear()
        currentPage = 0
        totalInCategory = 0
        isLoadingPage = false
        channelAdapter.submitList(emptyList())
        loadNextChannelPage(reset = true, forceRefresh = forceRefresh)
    }

    /**
     * Loads channels in pages of 50 items from Room SQLite (fetching the selected category lazily on IO thread).
     * Automatically locates and focuses the last watched channel when resuming.
     */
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
                        // Load next page automatically until the last watched channel is reached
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

        // Exclude other locked channels from Up/Down fullscreen zapping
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
            delay(250L)
            val list = mainActivity.app.repository.getCachedEpg(profile, channel.streamId)
            if (_binding == null) return@launch
            binding.tvPlayingChannelName.text = "${channel.num}. ${channel.name}"
            updateFavoriteButtonUi(channel)
            if (list.isEmpty()) {
                val currentText = binding.tvEpgNow.text?.toString().orEmpty()
                if (!currentText.startsWith("Yayın oynatılamadı")) {
                    binding.tvEpgNow.text = "Şu an: Canlı Yayın"
                }
                binding.tvEpgNext.text = ""
            } else {
                val nowItem = list[0]
                val nowTime = "${timeFmt.format(Date(nowItem.startMs))} - ${timeFmt.format(Date(nowItem.endMs))}"
                binding.tvEpgNow.text = "Şimdi ($nowTime): ${nowItem.title}"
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
        mainActivity.app.playerManager.attachToView(null)
        _binding = null
        super.onDestroyView()
    }
}
