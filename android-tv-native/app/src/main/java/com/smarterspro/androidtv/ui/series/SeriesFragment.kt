package com.smarterspro.androidtv.ui.series

import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.db.SeriesEpisodeModel
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.playback.WatchProgressManager
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.data.search.TurkishSearchNormalizer
import com.smarterspro.androidtv.databinding.FragmentSeriesBinding
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.CategoryAdapter
import com.smarterspro.androidtv.ui.adapters.EpisodeAdapter
import com.smarterspro.androidtv.ui.adapters.PosterAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

class SeriesFragment : Fragment(), MainActivity.BackPressHandler, MainActivity.RefreshableScreen {

    private var _binding: FragmentSeriesBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var categoryAdapter: CategoryAdapter
    private lateinit var posterAdapter: PosterAdapter
    private lateinit var episodeAdapter: EpisodeAdapter

    private val allDisplayCategories = ArrayList<CategoryEntity>()
    private val loadedSeries = ArrayList<MediaItemEntity>()
    private val favoriteIds = HashSet<String>()
    private val lockedSeriesIds = HashSet<String>()
    private val lockedCategoryIds = HashSet<String>()
    private var selectedCategoryId: String = ""
    private var categoryFilterQuery: String = ""
    private var categorySearchQuery: String = ""
    private var suppressSearchWatcher: Boolean = false
    private var currentPage: Int = 0
    private var totalInCategory: Int = 0
    private var isLoadingPage: Boolean = false
    private var selectedSeries: MediaItemEntity? = null
    private var currentEpisodes: List<SeriesEpisodeModel> = emptyList()

    private var pageLoadJob: Job? = null
    private var searchDebounceJob: Job? = null
    private var detailJob: Job? = null
    private val trLocale = Locale("tr", "TR")

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentSeriesBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        setupRecyclerViews()
        setupCategorySearch()
        binding.btnCloseSeriesDetail.setOnClickListener { closeSeriesOverlay() }
        loadCategoriesFirst()
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter(
            onClick = { cat -> handleCategoryClicked(cat) },
            onLongClick = { cat -> handleCategoryLongPressed(cat) }
        )
        binding.rvSeriesCategories.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(20)
        }

        posterAdapter = PosterAdapter(
            onClick = { series -> handleSeriesClicked(series) },
            onLongClick = { series -> handleSeriesLongPressed(series) },
            onFocused = { pos ->
                if (pos >= loadedSeries.size - 15) {
                    loadNextSeriesPage()
                }
            }
        )
        binding.rvSeriesGrid.apply {
            layoutManager = GridLayoutManager(requireContext(), 5)
            adapter = posterAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(30)
            addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                    if (dy <= 0) return
                    val lm = rv.layoutManager as GridLayoutManager
                    if (lm.findLastVisibleItemPosition() >= loadedSeries.size - 15) {
                        loadNextSeriesPage()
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
        binding.rvEpisodes.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = episodeAdapter
            itemAnimator = null
            setHasFixedSize(true)
        }
    }

    private fun setupCategorySearch() {
        binding.etSeriesCategoryFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val q = s?.toString()?.trim().orEmpty()
                if (q == categoryFilterQuery) return
                categoryFilterQuery = q
                applyCategoryFilter()
            }
        })

        binding.etSeriesCategoryFilter.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                categoryFilterQuery = binding.etSeriesCategoryFilter.text?.toString()?.trim().orEmpty()
                applyCategoryFilter()
                binding.rvSeriesCategories.requestFocus()
                true
            } else {
                false
            }
        }

        binding.etSeriesCategorySearch.addTextChangedListener(object : TextWatcher {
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
                    reloadCurrentCategorySeries(forceRefresh = false)
                }
            }
        })

        binding.etSeriesCategorySearch.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                searchDebounceJob?.cancel()
                categorySearchQuery = binding.etSeriesCategorySearch.text?.toString()?.trim().orEmpty()
                reloadCurrentCategorySeries(forceRefresh = false)
                binding.rvSeriesGrid.requestFocus()
                true
            } else {
                false
            }
        }
    }

    private fun loadCategoriesFirst() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            syncFavAndLockState(profile.id)
            val cats = mainActivity.app.repository.getCategories(profile, "series")
            if (_binding == null) return@launch
            val display = buildDisplayCategories(profile.id, cats)
            allDisplayCategories.clear()
            allDisplayCategories.addAll(display)
            categoryAdapter.submitList(filterCategories(categoryFilterQuery)) {
                if (_binding != null && display.isNotEmpty()) {
                    val firstUnlocked = cats.firstOrNull { !lockedCategoryIds.contains(it.categoryId) }
                        ?: display.first()
                    selectCategory(firstUnlocked)
                }
            }
        }
    }

    override suspend fun refreshFromServer() {
        val profile = mainActivity.activeProfile ?: return
        syncFavAndLockState(profile.id)
        val cats = mainActivity.app.repository.getCategories(profile, "series", forceRefresh = true)
        if (_binding == null) return
        val display = buildDisplayCategories(profile.id, cats)
        allDisplayCategories.clear()
        allDisplayCategories.addAll(display)
        val target = display.firstOrNull { it.categoryId == selectedCategoryId }
            ?: cats.firstOrNull { !lockedCategoryIds.contains(it.categoryId) }
            ?: display.first()
        categoryAdapter.submitList(filterCategories(categoryFilterQuery)) {
            if (_binding != null) {
                selectCategory(target, forceRefresh = true)
            }
        }
    }

    private suspend fun syncFavAndLockState(profileId: String) {
        val favs = mainActivity.app.repository.getFavoriteIds(profileId, "series")
        val lockedItems = mainActivity.app.repository.getLockedIds(profileId, "item", "series")
        val lockedCats = mainActivity.app.repository.getLockedIds(profileId, "category", "series")
        favoriteIds.clear()
        favoriteIds.addAll(favs)
        lockedSeriesIds.clear()
        lockedSeriesIds.addAll(lockedItems)
        lockedCategoryIds.clear()
        lockedCategoryIds.addAll(lockedCats)
        posterAdapter.setFavoriteIds(favoriteIds)
        posterAdapter.setLockedIds(lockedSeriesIds)
        categoryAdapter.setLockedCategoryIds(lockedCategoryIds)
    }

    private fun buildDisplayCategories(profileId: String, cats: List<CategoryEntity>): List<CategoryEntity> {
        val allCat = CategoryEntity(
            profileId = profileId,
            mediaType = "series",
            categoryId = XtreamApiClient.ALL_CATEGORY_ID,
            categoryName = "TÜMÜ",
            sortOrder = -2
        )
        val favCat = CategoryEntity(
            profileId = profileId,
            mediaType = "series",
            categoryId = IptvRepository.FAVORITES_CATEGORY_ID,
            categoryName = "★ FAVORİLER",
            sortOrder = -1
        )
        return ArrayList<CategoryEntity>(cats.size + 2).apply {
            add(allCat)
            add(favCat)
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

    private fun handleCategoryClicked(cat: CategoryEntity) {
        if (lockedCategoryIds.contains(cat.categoryId)) {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Kilitli Kategori",
                subtitle = "\"${cat.categoryName}\" kategorisini açmak için şifreyi girin:"
            ) {
                selectCategory(cat)
            }
        } else {
            selectCategory(cat)
        }
    }

    private fun handleCategoryLongPressed(cat: CategoryEntity) {
        if (cat.categoryId == IptvRepository.FAVORITES_CATEGORY_ID ||
            cat.categoryId == XtreamApiClient.ALL_CATEGORY_ID
        ) {
            Toast.makeText(requireContext(), "Bu bölüm kilitlenemez.", Toast.LENGTH_SHORT).show()
            return
        }
        val isLocked = lockedCategoryIds.contains(cat.categoryId)
        mainActivity.app.parentalManager.showCategoryActionDialog(
            context = requireContext(),
            categoryTitle = cat.categoryName,
            isLocked = isLocked
        ) {
            val profile = mainActivity.activeProfile ?: return@showCategoryActionDialog
            viewLifecycleOwner.lifecycleScope.launch {
                val nowLocked = mainActivity.app.repository.toggleLock(
                    profileId = profile.id,
                    targetType = "category",
                    mediaType = "series",
                    targetId = cat.categoryId
                )
                if (_binding == null) return@launch
                if (nowLocked) lockedCategoryIds.add(cat.categoryId) else lockedCategoryIds.remove(cat.categoryId)
                categoryAdapter.updateSingleLock(cat.categoryId, nowLocked)
                Toast.makeText(
                    requireContext(),
                    if (nowLocked) "\"${cat.categoryName}\" kilitlendi." else "\"${cat.categoryName}\" kilidi kaldırıldı.",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun handleSeriesClicked(series: MediaItemEntity) {
        if (lockedSeriesIds.contains(series.streamId)) {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Kilitli Dizi",
                subtitle = "\"${series.name}\" dizisini açmak için şifreyi girin:"
            ) {
                openSeriesDetail(series)
            }
        } else {
            openSeriesDetail(series)
        }
    }

    private fun handleSeriesLongPressed(series: MediaItemEntity) {
        val isFav = favoriteIds.contains(series.streamId)
        val isLocked = lockedSeriesIds.contains(series.streamId)
        mainActivity.app.parentalManager.showItemActionDialog(
            context = requireContext(),
            itemTitle = series.name,
            isFavorite = isFav,
            isLocked = isLocked,
            onToggleFavorite = {
                val profile = mainActivity.activeProfile ?: return@showItemActionDialog
                viewLifecycleOwner.lifecycleScope.launch {
                    val nowFav = mainActivity.app.repository.toggleFavorite(profile.id, "series", series.streamId)
                    if (_binding == null) return@launch
                    if (nowFav) favoriteIds.add(series.streamId) else favoriteIds.remove(series.streamId)
                    posterAdapter.updateSingleFavorite(series.streamId, nowFav)
                    Toast.makeText(
                        requireContext(),
                        if (nowFav) "Favorilere eklendi: ${series.name}" else "Favorilerden çıkarıldı: ${series.name}",
                        Toast.LENGTH_SHORT
                    ).show()
                    if (selectedCategoryId == IptvRepository.FAVORITES_CATEGORY_ID) {
                        reloadCurrentCategorySeries(forceRefresh = false)
                    }
                }
            },
            onToggleLock = {
                val profile = mainActivity.activeProfile ?: return@showItemActionDialog
                viewLifecycleOwner.lifecycleScope.launch {
                    val nowLocked = mainActivity.app.repository.toggleLock(profile.id, "item", "series", series.streamId)
                    if (_binding == null) return@launch
                    if (nowLocked) lockedSeriesIds.add(series.streamId) else lockedSeriesIds.remove(series.streamId)
                    posterAdapter.updateSingleLock(series.streamId, nowLocked)
                    Toast.makeText(
                        requireContext(),
                        if (nowLocked) "\"${series.name}\" kilitlendi." else "\"${series.name}\" kilidi kaldırıldı.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        )
    }

    private fun selectCategory(category: CategoryEntity, forceRefresh: Boolean = false) {
        if (!forceRefresh && selectedCategoryId == category.categoryId && loadedSeries.isNotEmpty()) return
        selectedCategoryId = category.categoryId
        categoryAdapter.selectedCategoryId = category.categoryId
        binding.tvSeriesHeader.text = category.categoryName

        if (categorySearchQuery.isNotEmpty()) {
            suppressSearchWatcher = true
            categorySearchQuery = ""
            binding.etSeriesCategorySearch.setText("")
            suppressSearchWatcher = false
        }

        reloadCurrentCategorySeries(forceRefresh = forceRefresh)
    }

    private fun reloadCurrentCategorySeries(forceRefresh: Boolean) {
        pageLoadJob?.cancel()
        loadedSeries.clear()
        currentPage = 0
        totalInCategory = 0
        isLoadingPage = false
        posterAdapter.submitList(emptyList())
        loadNextSeriesPage(reset = true, forceRefresh = forceRefresh)
    }

    private fun loadNextSeriesPage(reset: Boolean = false, forceRefresh: Boolean = false) {
        val profile = mainActivity.activeProfile ?: return
        if (isLoadingPage) return
        if (!reset && loadedSeries.size >= totalInCategory && totalInCategory > 0) return

        isLoadingPage = true
        if (reset) binding.pbSeriesLoading.visibility = View.VISIBLE

        val page = currentPage
        val catId = selectedCategoryId
        val querySnapshot = categorySearchQuery
        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (items, total) = mainActivity.app.repository.loadCategoryPage(
                    profile = profile,
                    mediaType = "series",
                    categoryId = catId,
                    pageIndex = page,
                    forceRefresh = forceRefresh,
                    searchQuery = querySnapshot
                )
                if (_binding == null || catId != selectedCategoryId || querySnapshot != categorySearchQuery) {
                    return@launch
                }
                totalInCategory = total
                if (items.isNotEmpty()) {
                    currentPage = page + 1
                    loadedSeries.addAll(items)
                    posterAdapter.submitList(ArrayList(loadedSeries))
                }
                binding.tvSeriesCount.text = "${loadedSeries.size} / $totalInCategory"
            } finally {
                isLoadingPage = false
                _binding?.pbSeriesLoading?.visibility = View.GONE
            }
        }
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
                        binding.rvEpisodes.requestFocus()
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
        binding.rvSeriesGrid.requestFocus()
    }

    override fun onTvBackPressed(): Boolean {
        if (_binding != null && binding.seriesDetailOverlay.visibility == View.VISIBLE) {
            closeSeriesOverlay()
            return true
        }
        return false
    }

    override fun onDestroyView() {
        searchDebounceJob?.cancel()
        pageLoadJob?.cancel()
        detailJob?.cancel()
        _binding = null
        super.onDestroyView()
    }
}
