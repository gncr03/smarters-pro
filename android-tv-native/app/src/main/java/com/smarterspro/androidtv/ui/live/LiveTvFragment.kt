package com.smarterspro.androidtv.ui.live

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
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
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class LiveTvFragment : Fragment() {

    private var _binding: FragmentLiveTvBinding? = null
    private val binding get() = _binding!!

    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var categoryAdapter: CategoryAdapter
    private lateinit var channelAdapter: ChannelAdapter

    private val loadedChannels = ArrayList<MediaItemEntity>()
    private var selectedCategoryId: String = ""
    private var currentPage: Int = 0
    private var totalInCategory: Int = 0
    private var isLoadingPage: Boolean = false
    private var playingChannel: MediaItemEntity? = null

    private var pageLoadJob: Job? = null
    private var epgJob: Job? = null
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
        setupPreviewPlayer()
        loadCategoriesFirst()
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter { category ->
            selectCategory(category)
        }
        binding.rvLiveCategories.apply {
            layoutManager = LinearLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null // Zero fade/move animation on D-Pad navigation
            setHasFixedSize(true)
            setItemViewCacheSize(24)
        }

        channelAdapter = ChannelAdapter(
            onClick = { channel, position ->
                handleChannelClicked(channel, position)
            },
            onFocused = { channel, position ->
                // 0ms debounce: load Room-cached EPG in background & prefetch next 50 items near bottom
                loadEpgInBackground(channel)
                if (position >= loadedChannels.size - 12) {
                    loadNextChannelPage()
                }
            }
        )
        binding.rvLiveChannels.apply {
            layoutManager = LinearLayoutManager(requireContext())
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

    private fun setupPreviewPlayer() {
        attachPreviewCallback()
        binding.previewPlayerWrapper.setOnClickListener {
            val ch = playingChannel ?: loadedChannels.firstOrNull() ?: return@setOnClickListener
            val idx = loadedChannels.indexOfFirst { it.streamId == ch.streamId }.coerceAtLeast(0)
            openFullscreenFromPreview(ch, idx)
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
        playerManager.attachToView(binding.livePreviewPlayerView)
    }

    /**
     * Step 1 at startup: Load ONLY categories so Live TV opens instantaneously.
     */
    private fun loadCategoriesFirst() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val cats = mainActivity.app.repository.getCategories(profile, "live")
            if (_binding == null) return@launch
            val displayCats = if (cats.isNotEmpty()) {
                cats
            } else {
                listOf(
                    CategoryEntity(
                        profileId = profile.id,
                        mediaType = "live",
                        categoryId = XtreamApiClient.ALL_CATEGORY_ID,
                        categoryName = "Tüm Kanallar",
                        sortOrder = 0
                    )
                )
            }
            categoryAdapter.submitList(displayCats) {
                if (_binding != null && displayCats.isNotEmpty()) {
                    selectCategory(displayCats.first())
                }
            }
        }
    }

    private fun selectCategory(category: CategoryEntity) {
        if (selectedCategoryId == category.categoryId && loadedChannels.isNotEmpty()) return
        selectedCategoryId = category.categoryId
        categoryAdapter.selectedCategoryId = category.categoryId
        binding.tvSelectedCategory.text = category.categoryName

        pageLoadJob?.cancel()
        loadedChannels.clear()
        currentPage = 0
        totalInCategory = 0
        isLoadingPage = false
        channelAdapter.submitList(emptyList())
        loadNextChannelPage(reset = true)
    }

    /**
     * Loads channels in pages of 50 items from Room SQLite (fetching the selected category lazily on IO thread).
     */
    private fun loadNextChannelPage(reset: Boolean = false) {
        val profile = mainActivity.activeProfile ?: return
        if (isLoadingPage) return
        if (!reset && loadedChannels.size >= totalInCategory && totalInCategory > 0) return

        isLoadingPage = true
        if (reset) {
            binding.pbChannelsLoading.visibility = View.VISIBLE
        }

        val pageToLoad = currentPage
        val catId = selectedCategoryId
        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (pageItems, total) = mainActivity.app.repository.loadCategoryPage(
                    profile = profile,
                    mediaType = "live",
                    categoryId = catId,
                    pageIndex = pageToLoad
                )
                if (_binding == null || catId != selectedCategoryId) return@launch

                totalInCategory = total
                if (pageItems.isNotEmpty()) {
                    currentPage = pageToLoad + 1
                    loadedChannels.addAll(pageItems)
                    channelAdapter.submitList(ArrayList(loadedChannels))
                }
                binding.tvChannelCount.text = "${loadedChannels.size} / $totalInCategory"

                if (reset && loadedChannels.isNotEmpty() && playingChannel == null) {
                    val first = loadedChannels.first()
                    startPreviewPlayback(first)
                }
            } finally {
                isLoadingPage = false
                _binding?.pbChannelsLoading?.visibility = View.GONE
            }
        }
    }

    private fun handleChannelClicked(channel: MediaItemEntity, position: Int) {
        if (playingChannel?.streamId == channel.streamId) {
            // Second OK press promotes seamlessly to Fullscreen reusing exact same ExoPlayer
            openFullscreenFromPreview(channel, position)
        } else {
            startPreviewPlayback(channel)
        }
    }

    private fun startPreviewPlayback(channel: MediaItemEntity) {
        playingChannel = channel
        channelAdapter.playingStreamId = channel.streamId
        binding.tvPlayingChannelName.text = "${channel.num}. ${channel.name}"
        attachPreviewCallback()
        // Reuse singleton ExoPlayer instance (<300ms switch, zero recreation)
        mainActivity.app.playerManager.playStream(channel.streamUrl, isLive = true)
        loadEpgInBackground(channel)
    }

    private fun openFullscreenFromPreview(channel: MediaItemEntity, position: Int) {
        mainActivity.openFullscreenPlayer(
            title = "${channel.num}. ${channel.name}",
            subtitle = binding.tvEpgNow.text?.toString().orEmpty(),
            streamUrl = channel.streamUrl,
            isLive = true,
            channelList = ArrayList(loadedChannels),
            channelIndex = position,
            onExitReattach = {
                if (_binding != null) {
                    attachPreviewCallback()
                }
            }
        )
    }

    /**
     * Loads EPG asynchronously from Room SQLite cache (refreshes in IO coroutine only when expired).
     * Never freezes UI or D-Pad scrolling.
     */
    private fun loadEpgInBackground(channel: MediaItemEntity) {
        val profile = mainActivity.activeProfile ?: return
        epgJob?.cancel()
        epgJob = viewLifecycleOwner.lifecycleScope.launch {
            val list = mainActivity.app.repository.getCachedEpg(profile, channel.streamId)
            if (_binding == null) return@launch
            binding.tvPlayingChannelName.text = "${channel.num}. ${channel.name}"
            if (list.isEmpty()) {
                binding.tvEpgNow.text = "Şu an: Canlı Yayın"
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
        pageLoadJob?.cancel()
        epgJob?.cancel()
        mainActivity.app.playerManager.attachToView(null)
        _binding = null
        super.onDestroyView()
    }
}
