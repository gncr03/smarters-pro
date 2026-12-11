package com.smarterspro.androidtv.ui.movies

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.engine.DiskCacheStrategy
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.databinding.FragmentMoviesBinding
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.CategoryAdapter
import com.smarterspro.androidtv.ui.adapters.PosterAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class MoviesFragment : Fragment(), MainActivity.BackPressHandler, MainActivity.RefreshableScreen {

    private var _binding: FragmentMoviesBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var categoryAdapter: CategoryAdapter
    private lateinit var posterAdapter: PosterAdapter

    private val loadedMovies = ArrayList<MediaItemEntity>()
    private var selectedCategoryId: String = ""
    private var currentPage: Int = 0
    private var totalInCategory: Int = 0
    private var isLoadingPage: Boolean = false
    private var selectedMovie: MediaItemEntity? = null

    private var pageLoadJob: Job? = null
    private var detailJob: Job? = null

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentMoviesBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        setupRecyclerViews()
        setupDetailActions()
        loadCategoriesFirst()
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter { cat -> selectCategory(cat) }
        binding.rvMovieCategories.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(20)
        }

        posterAdapter = PosterAdapter(
            onClick = { movie -> openMovieDetail(movie) },
            onFocused = { pos ->
                if (pos >= loadedMovies.size - 15) {
                    loadNextMoviePage()
                }
            }
        )
        binding.rvMoviesGrid.apply {
            layoutManager = GridLayoutManager(requireContext(), 5)
            adapter = posterAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(30)
            addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                    if (dy <= 0) return
                    val lm = rv.layoutManager as GridLayoutManager
                    if (lm.findLastVisibleItemPosition() >= loadedMovies.size - 15) {
                        loadNextMoviePage()
                    }
                }
            })
        }
    }

    private fun setupDetailActions() {
        binding.btnPlayMovie.setOnClickListener {
            val movie = selectedMovie ?: return@setOnClickListener
            mainActivity.openFullscreenPlayer(
                title = movie.name,
                subtitle = binding.tvDetailMeta.text?.toString().orEmpty(),
                streamUrl = movie.streamUrl,
                isLive = false
            )
        }
        binding.btnCloseDetail.setOnClickListener {
            closeDetailOverlay()
        }
    }

    private fun loadCategoriesFirst() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            val cats = mainActivity.app.repository.getCategories(profile, "vod")
            if (_binding == null) return@launch
            val display = if (cats.isNotEmpty()) {
                cats
            } else {
                listOf(
                    CategoryEntity(
                        profileId = profile.id,
                        mediaType = "vod",
                        categoryId = XtreamApiClient.ALL_CATEGORY_ID,
                        categoryName = "Tüm Filmler",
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
        val cats = mainActivity.app.repository.getCategories(profile, "vod", forceRefresh = true)
        if (_binding == null) return
        val display = if (cats.isNotEmpty()) {
            cats
        } else {
            listOf(
                CategoryEntity(
                    profileId = profile.id,
                    mediaType = "vod",
                    categoryId = XtreamApiClient.ALL_CATEGORY_ID,
                    categoryName = "Tüm Filmler",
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
        if (!forceRefresh && selectedCategoryId == category.categoryId && loadedMovies.isNotEmpty()) return
        selectedCategoryId = category.categoryId
        categoryAdapter.selectedCategoryId = category.categoryId
        binding.tvMovieHeader.text = category.categoryName

        pageLoadJob?.cancel()
        loadedMovies.clear()
        currentPage = 0
        totalInCategory = 0
        isLoadingPage = false
        posterAdapter.submitList(emptyList())
        loadNextMoviePage(reset = true, forceRefresh = forceRefresh)
    }

    private fun loadNextMoviePage(reset: Boolean = false, forceRefresh: Boolean = false) {
        val profile = mainActivity.activeProfile ?: return
        if (isLoadingPage) return
        if (!reset && loadedMovies.size >= totalInCategory && totalInCategory > 0) return

        isLoadingPage = true
        if (reset) binding.pbMoviesLoading.visibility = View.VISIBLE

        val page = currentPage
        val catId = selectedCategoryId
        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (items, total) = mainActivity.app.repository.loadCategoryPage(
                    profile = profile,
                    mediaType = "vod",
                    categoryId = catId,
                    pageIndex = page,
                    forceRefresh = forceRefresh
                )
                if (_binding == null || catId != selectedCategoryId) return@launch
                totalInCategory = total
                if (items.isNotEmpty()) {
                    currentPage = page + 1
                    loadedMovies.addAll(items)
                    posterAdapter.submitList(ArrayList(loadedMovies))
                }
                binding.tvMovieCount.text = "${loadedMovies.size} / $totalInCategory"
            } finally {
                isLoadingPage = false
                _binding?.pbMoviesLoading?.visibility = View.GONE
            }
        }
    }

    private fun openMovieDetail(movie: MediaItemEntity) {
        selectedMovie = movie
        binding.tvDetailTitle.text = movie.name
        binding.tvDetailMeta.text = if (movie.rating.isNotBlank()) "★ ${movie.rating}" else ""
        binding.tvDetailPlot.text = movie.plot.ifBlank { "Film bilgileri yükleniyor..." }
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

    private fun closeDetailOverlay() {
        detailJob?.cancel()
        binding.movieDetailOverlay.visibility = View.GONE
        binding.rvMoviesGrid.requestFocus()
    }

    override fun onTvBackPressed(): Boolean {
        if (_binding != null && binding.movieDetailOverlay.visibility == View.VISIBLE) {
            closeDetailOverlay()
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
