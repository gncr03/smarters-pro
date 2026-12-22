package com.smarterspro.androidtv.ui.search

import android.content.Context
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.engine.DiskCacheStrategy
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.SeriesEpisodeModel
import com.smarterspro.androidtv.data.playback.WatchProgressManager
import com.smarterspro.androidtv.databinding.FragmentSearchBinding
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.EpisodeAdapter
import com.smarterspro.androidtv.ui.adapters.SearchResultAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class SearchFragment : Fragment(), MainActivity.BackPressHandler, MainActivity.RefreshableScreen {

    private var _binding: FragmentSearchBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var resultAdapter: SearchResultAdapter
    private lateinit var episodeAdapter: EpisodeAdapter

    private val loadedResults = ArrayList<MediaItemEntity>()
    private var activeFilter: String? = null // null = all, "live", "vod", "series"
    private var currentQuery: String = ""
    private var currentPage: Int = 0
    private var totalMatches: Int = 0
    private var isLoadingPage: Boolean = false
    private var isIndexingRemote: Boolean = false

    private var selectedMovie: MediaItemEntity? = null
    private var selectedSeries: MediaItemEntity? = null
    private var currentEpisodes: List<SeriesEpisodeModel> = emptyList()

    private var typingSearchJob: Job? = null
    private var pageLoadJob: Job? = null
    private var indexJob: Job? = null
    private var detailJob: Job? = null

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentSearchBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        setupRecyclerViews()
        setupSearchControls()
        setupDetailOverlays()
        updateFilterTabSelection()

        // Focus search box cleanly on TV open
        binding.etSearchQuery.requestFocus()
        // Warm up background index lazily on IO thread without blocking UI
        ensureCatalogIndexedInBackground(forceRefresh = false)
    }

    private fun setupRecyclerViews() {
        resultAdapter = SearchResultAdapter(
            onClick = { item, _ -> handleResultClick(item) },
            onFocused = { pos ->
                if (pos >= loadedResults.size - 12) {
                    loadNextSearchPage()
                }
            }
        )
        binding.rvSearchResults.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = resultAdapter
            itemAnimator = null // Zero fade/scale animation for instant TV navigation
            setHasFixedSize(true)
            setItemViewCacheSize(28)
            addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                    if (dy <= 0) return
                    val lm = rv.layoutManager as LinearLayoutManager
                    if (lm.findLastVisibleItemPosition() >= loadedResults.size - 12) {
                        loadNextSearchPage()
                    }
                }
            })
        }

        episodeAdapter = EpisodeAdapter { ep ->
            val series = selectedSeries
            val seriesName = series?.name.orEmpty()
            val seriesId = series?.streamId.orEmpty()
            mainActivity.playVodWithResumePrompt(
                mediaKey = WatchProgressManager.episodeKey(seriesId, ep.id, ep.streamUrl),
                title = "$seriesName - S${ep.seasonNum} B${ep.episodeNum}",
                subtitle = ep.title,
                streamUrl = ep.streamUrl,
                onExit = {
                    if (_binding != null && selectedSeries?.streamId == seriesId) {
                        refreshEpisodeProgressBadges(seriesId, currentEpisodes)
                    }
                }
            )
        }
        binding.rvSearchEpisodes.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = episodeAdapter
            itemAnimator = null
            setHasFixedSize(true)
        }
    }

    private fun setupSearchControls() {
        binding.etSearchQuery.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val text = s?.toString()?.trim().orEmpty()
                typingSearchJob?.cancel()
                typingSearchJob = viewLifecycleOwner.lifecycleScope.launch {
                    delay(180L)
                    executeSearch(text)
                }
            }
        })

        binding.etSearchQuery.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                typingSearchJob?.cancel()
                hideKeyboard()
                executeSearch(binding.etSearchQuery.text?.toString()?.trim().orEmpty())
                binding.rvSearchResults.requestFocus()
                true
            } else {
                false
            }
        }

        binding.btnSearchAction.setOnClickListener {
            typingSearchJob?.cancel()
            hideKeyboard()
            executeSearch(binding.etSearchQuery.text?.toString()?.trim().orEmpty())
            if (loadedResults.isNotEmpty()) {
                binding.rvSearchResults.requestFocus()
            }
        }

        binding.btnClearSearch.setOnClickListener {
            typingSearchJob?.cancel()
            binding.etSearchQuery.setText("")
            executeSearch("")
            binding.etSearchQuery.requestFocus()
        }

        binding.filterAll.setOnClickListener { switchFilter(null) }
        binding.filterLive.setOnClickListener { switchFilter("live") }
        binding.filterVod.setOnClickListener { switchFilter("vod") }
        binding.filterSeries.setOnClickListener { switchFilter("series") }
    }

    private fun setupDetailOverlays() {
        binding.btnPlayMovie.setOnClickListener {
            val movie = selectedMovie ?: return@setOnClickListener
            mainActivity.playVodWithResumePrompt(
                mediaKey = WatchProgressManager.movieKey(movie.streamId),
                title = movie.name,
                subtitle = binding.tvDetailMeta.text?.toString().orEmpty(),
                streamUrl = movie.streamUrl,
                onExit = {
                    if (_binding != null && selectedMovie?.streamId == movie.streamId) {
                        refreshMoviePlayButtonLabel(movie)
                    }
                }
            )
        }
        binding.btnCloseMovieDetail.setOnClickListener { closeMovieOverlay() }
        binding.btnCloseSeriesDetail.setOnClickListener { closeSeriesOverlay() }
    }

    private fun refreshMoviePlayButtonLabel(movie: MediaItemEntity) {
        val pid = mainActivity.activeProfile?.id
        val saved = if (!pid.isNullOrBlank()) {
            mainActivity.app.watchProgressManager.getProgress(pid, WatchProgressManager.movieKey(movie.streamId))
        } else {
            null
        }
        binding.btnPlayMovie.text = if (saved != null) {
            "▶ Devam Et (${WatchProgressManager.formatTime(saved.positionMs)})"
        } else {
            "▶ Filmi Oynat"
        }
    }

    private fun switchFilter(newFilter: String?) {
        if (activeFilter == newFilter) return
        activeFilter = newFilter
        updateFilterTabSelection()
        if (currentQuery.isNotEmpty()) {
            executeSearch(currentQuery)
        }
        ensureCatalogIndexedInBackground(forceRefresh = false)
    }

    private fun updateFilterTabSelection() {
        binding.filterAll.isSelected = activeFilter == null
        binding.filterLive.isSelected = activeFilter == "live"
        binding.filterVod.isSelected = activeFilter == "vod"
        binding.filterSeries.isSelected = activeFilter == "series"
    }

    private fun executeSearch(query: String) {
        currentQuery = query
        pageLoadJob?.cancel()
        loadedResults.clear()
        currentPage = 0
        totalMatches = 0
        isLoadingPage = false
        resultAdapter.submitList(emptyList())

        if (query.isEmpty()) {
            binding.tvSearchEmpty.visibility = View.VISIBLE
            binding.tvSearchEmpty.text = "Canlı TV kanalı, film veya dizi aramak için yukarıya yazın."
            updateStatusText()
            return
        }

        binding.tvSearchEmpty.visibility = View.GONE
        loadNextSearchPage(reset = true)
    }

    private fun loadNextSearchPage(reset: Boolean = false) {
        val profile = mainActivity.activeProfile ?: return
        if (currentQuery.isEmpty() || isLoadingPage) return
        if (!reset && loadedResults.size >= totalMatches && totalMatches > 0) return

        isLoadingPage = true
        val querySnapshot = currentQuery
        val filterSnapshot = activeFilter
        val page = currentPage

        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (items, total) = mainActivity.app.repository.searchMediaPage(
                    profileId = profile.id,
                    query = querySnapshot,
                    mediaTypeFilter = filterSnapshot,
                    pageIndex = page
                )
                if (_binding == null || querySnapshot != currentQuery || filterSnapshot != activeFilter) {
                    return@launch
                }

                totalMatches = total
                if (items.isNotEmpty()) {
                    currentPage = page + 1
                    loadedResults.addAll(items)
                    resultAdapter.submitList(ArrayList(loadedResults))
                }

                if (loadedResults.isEmpty()) {
                    binding.tvSearchEmpty.visibility = View.VISIBLE
                    binding.tvSearchEmpty.text = if (isIndexingRemote) {
                        "Tüm kanallar, filmler ve diziler taranıyor..."
                    } else {
                        "\"$querySnapshot\" için sonuç bulunamadı."
                    }
                } else {
                    binding.tvSearchEmpty.visibility = View.GONE
                }
                updateStatusText()
            } finally {
                isLoadingPage = false
            }
        }
    }

    /**
     * Lazily indexes Xtream catalogs into Room SQLite on IO thread ONLY when Search is opened,
     * so startup stays instant while Search still finds every channel, movie, and series.
     */
    private fun ensureCatalogIndexedInBackground(forceRefresh: Boolean) {
        val profile = mainActivity.activeProfile ?: return
        if (profile.type != "xtream") return

        indexJob?.cancel()
        indexJob = viewLifecycleOwner.lifecycleScope.launch {
            val typesToIndex = when (activeFilter) {
                "live" -> listOf("live")
                "vod" -> listOf("vod")
                "series" -> listOf("series")
                else -> listOf("live", "vod", "series")
            }

            isIndexingRemote = true
            updateStatusText()
            try {
                for (type in typesToIndex) {
                    val updated = mainActivity.app.repository.ensureSearchIndexForType(
                        profile = profile,
                        mediaType = type,
                        forceRefresh = forceRefresh
                    )
                    if (_binding == null) return@launch
                    if (updated && currentQuery.isNotEmpty()) {
                        executeSearch(currentQuery)
                    }
                }
            } finally {
                isIndexingRemote = false
                if (_binding != null) {
                    updateStatusText()
                    if (currentQuery.isNotEmpty() && loadedResults.isEmpty()) {
                        binding.tvSearchEmpty.text = "\"$currentQuery\" için sonuç bulunamadı."
                    }
                }
            }
        }
    }

    private fun updateStatusText() {
        val b = _binding ?: return
        b.pbSearchLoading.visibility = if (isIndexingRemote) View.VISIBLE else View.GONE
        b.tvSearchStatus.text = when {
            isIndexingRemote && currentQuery.isEmpty() -> "Arama listesi hazırlanıyor..."
            isIndexingRemote -> "$totalMatches sonuç • Katalog taranıyor..."
            currentQuery.isEmpty() -> "Kanal, Film ve Dizi Ara"
            else -> "${loadedResults.size} / $totalMatches sonuç"
        }
    }

    private fun handleResultClick(item: MediaItemEntity) {
        hideKeyboard()
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val lockedItems = mainActivity.app.repository.getLockedIds(profile.id, "item", item.mediaType)
            val lockedCats = mainActivity.app.repository.getLockedIds(profile.id, "category", item.mediaType)
            if (_binding == null) return@launch
            val isLocked = lockedItems.contains(item.streamId) || lockedCats.contains(item.categoryId)
            if (isLocked) {
                mainActivity.app.parentalManager.promptVerifyPin(
                    context = requireContext(),
                    title = "Kilitli İçerik",
                    subtitle = "\"${item.name}\" içeriğini açmak için şifreyi girin:"
                ) {
                    openResultItem(item)
                }
            } else {
                openResultItem(item)
            }
        }
    }

    private fun openResultItem(item: MediaItemEntity) {
        when (item.mediaType) {
            "live" -> {
                val liveMatches = loadedResults.filter { it.mediaType == "live" }
                val idx = liveMatches.indexOfFirst { it.streamId == item.streamId }.coerceAtLeast(0)
                mainActivity.openFullscreenPlayer(
                    title = "${item.num}. ${item.name}",
                    subtitle = "CANLI YAYIN",
                    streamUrl = item.streamUrl,
                    isLive = true,
                    channelList = liveMatches,
                    channelIndex = idx
                )
            }

            "vod" -> openMovieDetail(item)
            else -> openSeriesDetail(item)
        }
    }

    private fun openMovieDetail(movie: MediaItemEntity) {
        selectedMovie = movie
        binding.tvDetailTitle.text = movie.name
        binding.tvDetailMeta.text = if (movie.rating.isNotBlank()) "★ ${movie.rating}" else ""
        binding.tvDetailPlot.text = movie.plot.ifBlank { "Film bilgileri yükleniyor..." }
        refreshMoviePlayButtonLabel(movie)
        binding.movieDetailOverlay.visibility = View.VISIBLE
        binding.btnPlayMovie.requestFocus()

        Glide.with(binding.ivDetailPoster)
            .load(movie.logoUrl.ifBlank { null })
            .placeholder(R.drawable.ic_channel_placeholder)
            .error(R.drawable.ic_channel_placeholder)
            .diskCacheStrategy(DiskCacheStrategy.AUTOMATIC)
            .dontAnimate()
            .into(binding.ivDetailPoster)

        val profile = mainActivity.activeProfile ?: return
        detailJob?.cancel()
        detailJob = viewLifecycleOwner.lifecycleScope.launch {
            val detail = try {
                mainActivity.app.repository.getVodDetail(profile, movie.streamId)
            } catch (_: Exception) {
                null
            }
            if (_binding == null || selectedMovie?.streamId != movie.streamId) return@launch
            if (detail != null) {
                val meta = listOfNotNull(
                    detail.year.takeIf { it.isNotBlank() },
                    detail.duration.takeIf { it.isNotBlank() },
                    detail.genre.takeIf { it.isNotBlank() },
                    detail.rating.takeIf { it.isNotBlank() && it != "0" }?.let { "★ $it" }
                ).joinToString("  •  ")
                binding.tvDetailMeta.text = meta
                binding.tvDetailPlot.text = detail.plot.ifBlank { "Özet bulunmuyor." }
            } else {
                binding.tvDetailPlot.text = movie.plot.ifBlank { "İzlemeye hazır." }
            }
        }
    }

    private fun closeMovieOverlay() {
        detailJob?.cancel()
        binding.movieDetailOverlay.visibility = View.GONE
        binding.rvSearchResults.requestFocus()
    }

    private fun openSeriesDetail(series: MediaItemEntity) {
        selectedSeries = series
        binding.tvSeriesDetailTitle.text = series.name
        binding.tvSeriesDetailPlot.text = series.plot.ifBlank { "Bölümler yükleniyor..." }
        episodeAdapter.submitList(emptyList())
        binding.pbEpisodesLoading.visibility = View.VISIBLE
        binding.seriesDetailOverlay.visibility = View.VISIBLE
        binding.btnCloseSeriesDetail.requestFocus()

        val profile = mainActivity.activeProfile ?: return
        detailJob?.cancel()
        detailJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val detail = mainActivity.app.repository.getSeriesDetail(profile, series.streamId)
                if (_binding == null || selectedSeries?.streamId != series.streamId) return@launch
                binding.tvSeriesDetailPlot.text = detail.plot.ifBlank { series.plot }
                currentEpisodes = detail.episodes
                refreshEpisodeProgressBadges(series.streamId, detail.episodes)
                episodeAdapter.submitList(detail.episodes) {
                    if (_binding != null && detail.episodes.isNotEmpty()) {
                        binding.rvSearchEpisodes.requestFocus()
                    }
                }
            } catch (_: Exception) {
                if (_binding != null) {
                    binding.tvSeriesDetailPlot.text = "Bölümler alınamadı."
                }
            } finally {
                _binding?.pbEpisodesLoading?.visibility = View.GONE
            }
        }
    }

    private fun refreshEpisodeProgressBadges(seriesId: String, episodes: List<SeriesEpisodeModel>) {
        val pid = mainActivity.activeProfile?.id ?: return
        val map = HashMap<String, Long>()
        for (ep in episodes) {
            val saved = mainActivity.app.watchProgressManager.getProgress(
                pid,
                WatchProgressManager.episodeKey(seriesId, ep.id, ep.streamUrl)
            )
            if (saved != null) {
                map[ep.id] = saved.positionMs
            }
        }
        episodeAdapter.setProgressMap(map)
    }

    private fun closeSeriesOverlay() {
        detailJob?.cancel()
        binding.seriesDetailOverlay.visibility = View.GONE
        binding.rvSearchResults.requestFocus()
    }

    private fun hideKeyboard() {
        val imm = context?.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(binding.etSearchQuery.windowToken, 0)
    }

    override suspend fun refreshFromServer() {
        val profile = mainActivity.activeProfile ?: return
        if (profile.type == "xtream") {
            isIndexingRemote = true
            updateStatusText()
            try {
                for (type in listOf("live", "vod", "series")) {
                    mainActivity.app.repository.ensureSearchIndexForType(
                        profile = profile,
                        mediaType = type,
                        forceRefresh = true
                    )
                }
            } finally {
                isIndexingRemote = false
            }
        }
        if (_binding != null) {
            if (currentQuery.isNotEmpty()) {
                executeSearch(currentQuery)
            } else {
                updateStatusText()
            }
        }
    }

    override fun onTvBackPressed(): Boolean {
        if (_binding == null) return false
        if (binding.movieDetailOverlay.visibility == View.VISIBLE) {
            closeMovieOverlay()
            return true
        }
        if (binding.seriesDetailOverlay.visibility == View.VISIBLE) {
            closeSeriesOverlay()
            return true
        }
        return false
    }

    override fun onDestroyView() {
        typingSearchJob?.cancel()
        pageLoadJob?.cancel()
        indexJob?.cancel()
        detailJob?.cancel()
        _binding = null
        super.onDestroyView()
    }
}
