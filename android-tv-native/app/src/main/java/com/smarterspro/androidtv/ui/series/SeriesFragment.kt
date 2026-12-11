package com.smarterspro.androidtv.ui.series

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.databinding.FragmentSeriesBinding
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.CategoryAdapter
import com.smarterspro.androidtv.ui.adapters.EpisodeAdapter
import com.smarterspro.androidtv.ui.adapters.PosterAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class SeriesFragment : Fragment(), MainActivity.BackPressHandler, MainActivity.RefreshableScreen {

    private var _binding: FragmentSeriesBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var categoryAdapter: CategoryAdapter
    private lateinit var posterAdapter: PosterAdapter
    private lateinit var episodeAdapter: EpisodeAdapter

    private val loadedSeries = ArrayList<MediaItemEntity>()
    private var selectedCategoryId: String = ""
    private var currentPage: Int = 0
    private var totalInCategory: Int = 0
    private var isLoadingPage: Boolean = false
    private var selectedSeries: MediaItemEntity? = null

    private var pageLoadJob: Job? = null
    private var detailJob: Job? = null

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
        binding.btnCloseSeriesDetail.setOnClickListener { closeSeriesOverlay() }
        loadCategoriesFirst()
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter { cat -> selectCategory(cat) }
        binding.rvSeriesCategories.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(20)
        }

        posterAdapter = PosterAdapter(
            onClick = { series -> openSeriesDetail(series) },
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
            val seriesName = selectedSeries?.name.orEmpty()
            mainActivity.openFullscreenPlayer(
                title = "$seriesName - S${ep.seasonNum} B${ep.episodeNum}",
                subtitle = ep.title,
                streamUrl = ep.streamUrl,
                isLive = false
            )
        }
        binding.rvEpisodes.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = episodeAdapter
            itemAnimator = null
            setHasFixedSize(true)
        }
    }

    private fun loadCategoriesFirst() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val cats = mainActivity.app.repository.getCategories(profile, "series")
            if (_binding == null) return@launch
            val display = if (cats.isNotEmpty()) {
                cats
            } else {
                listOf(
                    CategoryEntity(
                        profileId = profile.id,
                        mediaType = "series",
                        categoryId = XtreamApiClient.ALL_CATEGORY_ID,
                        categoryName = "Tüm Diziler",
                        sortOrder = 0
                    )
                )
            }
            categoryAdapter.submitList(display) {
                if (_binding != null && display.isNotEmpty()) {
                    selectCategory(display.first())
                }
            }
        }
    }

    override suspend fun refreshFromServer() {
        val profile = mainActivity.activeProfile ?: return
        val cats = mainActivity.app.repository.getCategories(profile, "series", forceRefresh = true)
        if (_binding == null) return
        val display = if (cats.isNotEmpty()) {
            cats
        } else {
            listOf(
                CategoryEntity(
                    profileId = profile.id,
                    mediaType = "series",
                    categoryId = XtreamApiClient.ALL_CATEGORY_ID,
                    categoryName = "Tüm Diziler",
                    sortOrder = 0
                )
            )
        }
        val target = display.firstOrNull { it.categoryId == selectedCategoryId } ?: display.first()
        categoryAdapter.submitList(display) {
            if (_binding != null) {
                selectCategory(target, forceRefresh = true)
            }
        }
    }

    private fun selectCategory(category: CategoryEntity, forceRefresh: Boolean = false) {
        if (!forceRefresh && selectedCategoryId == category.categoryId && loadedSeries.isNotEmpty()) return
        selectedCategoryId = category.categoryId
        categoryAdapter.selectedCategoryId = category.categoryId
        binding.tvSeriesHeader.text = category.categoryName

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
        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (items, total) = mainActivity.app.repository.loadCategoryPage(
                    profile = profile,
                    mediaType = "series",
                    categoryId = catId,
                    pageIndex = page,
                    forceRefresh = forceRefresh
                )
                if (_binding == null || catId != selectedCategoryId) return@launch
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
        pageLoadJob?.cancel()
        detailJob?.cancel()
        _binding = null
        super.onDestroyView()
    }
}
