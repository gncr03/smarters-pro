package com.smarterspro.androidtv.ui.movies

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
import com.bumptech.glide.Glide
import com.bumptech.glide.load.engine.DiskCacheStrategy
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.data.network.XtreamApiClient
import com.smarterspro.androidtv.data.playback.WatchProgressManager
import com.smarterspro.androidtv.data.repository.IptvRepository
import com.smarterspro.androidtv.data.search.TurkishSearchNormalizer
import com.smarterspro.androidtv.databinding.FragmentMoviesBinding
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.CategoryAdapter
import com.smarterspro.androidtv.ui.adapters.PosterAdapter
import com.smarterspro.androidtv.ui.common.TvVerticalLayoutManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

class MoviesFragment : Fragment(), MainActivity.BackPressHandler, MainActivity.RefreshableScreen {

    private var _binding: FragmentMoviesBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var categoryAdapter: CategoryAdapter
    private lateinit var posterAdapter: PosterAdapter

    private val allDisplayCategories = ArrayList<CategoryEntity>()
    private val loadedMovies = ArrayList<MediaItemEntity>()
    private val favoriteIds = HashSet<String>()
    private val lockedMovieIds = HashSet<String>()
    private val lockedCategoryIds = HashSet<String>()
    private var selectedCategoryId: String = ""
    private var categoryFilterQuery: String = ""
    private var categorySearchQuery: String = ""
    private var suppressSearchWatcher: Boolean = false
    private var currentPage: Int = 0
    private var totalInCategory: Int = 0
    private var isLoadingPage: Boolean = false
    private var selectedMovie: MediaItemEntity? = null

    private var pageLoadJob: Job? = null
    private var searchDebounceJob: Job? = null
    private var detailJob: Job? = null
    private val trLocale = Locale("tr", "TR")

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
        setupCategorySearch()
        setupDetailActions()
        loadCategoriesFirst()
    }

    private fun setupRecyclerViews() {
        categoryAdapter = CategoryAdapter(
            onClick = { cat -> handleCategoryClicked(cat) },
            onLongClick = { cat -> handleCategoryLongPressed(cat) }
        )
        binding.rvMovieCategories.apply {
            layoutManager = TvVerticalLayoutManager(requireContext())
            adapter = categoryAdapter
            itemAnimator = null
            setHasFixedSize(true)
            setItemViewCacheSize(20)
        }

        posterAdapter = PosterAdapter(
            onClick = { movie -> handleMovieClicked(movie) },
            onLongClick = { movie -> handleMovieLongPressed(movie) },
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

    private fun setupCategorySearch() {
        binding.etMovieCategoryFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val q = s?.toString()?.trim().orEmpty()
                if (q == categoryFilterQuery) return
                categoryFilterQuery = q
                applyCategoryFilter()
            }
        })

        binding.etMovieCategoryFilter.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                categoryFilterQuery = binding.etMovieCategoryFilter.text?.toString()?.trim().orEmpty()
                applyCategoryFilter()
                binding.rvMovieCategories.requestFocus()
                true
            } else {
                false
            }
        }

        binding.etMovieCategorySearch.addTextChangedListener(object : TextWatcher {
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
                    reloadCurrentCategoryMovies(forceRefresh = false)
                }
            }
        })

        binding.etMovieCategorySearch.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                searchDebounceJob?.cancel()
                categorySearchQuery = binding.etMovieCategorySearch.text?.toString()?.trim().orEmpty()
                reloadCurrentCategoryMovies(forceRefresh = false)
                binding.rvMoviesGrid.requestFocus()
                true
            } else {
                false
            }
        }
    }

    private fun setupDetailActions() {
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
        binding.btnCloseDetail.setOnClickListener {
            closeDetailOverlay()
        }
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

    private fun loadCategoriesFirst() {
        val profile = mainActivity.activeProfile ?: return
        viewLifecycleOwner.lifecycleScope.launch {
            syncFavAndLockState(profile.id)
            val cats = mainActivity.app.repository.getCategories(profile, "vod")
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
        val cats = mainActivity.app.repository.getCategories(profile, "vod", forceRefresh = true)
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
        val favs = mainActivity.app.repository.getFavoriteIds(profileId, "vod")
        val lockedItems = mainActivity.app.repository.getLockedIds(profileId, "item", "vod")
        val lockedCats = mainActivity.app.repository.getLockedIds(profileId, "category", "vod")
        favoriteIds.clear()
        favoriteIds.addAll(favs)
        lockedMovieIds.clear()
        lockedMovieIds.addAll(lockedItems)
        lockedCategoryIds.clear()
        lockedCategoryIds.addAll(lockedCats)
        posterAdapter.setFavoriteIds(favoriteIds)
        posterAdapter.setLockedIds(lockedMovieIds)
        categoryAdapter.setLockedCategoryIds(lockedCategoryIds)
    }

    private fun buildDisplayCategories(profileId: String, cats: List<CategoryEntity>): List<CategoryEntity> {
        val allCat = CategoryEntity(
            profileId = profileId,
            mediaType = "vod",
            categoryId = XtreamApiClient.ALL_CATEGORY_ID,
            categoryName = "TÜMÜ",
            sortOrder = -2
        )
        val favCat = CategoryEntity(
            profileId = profileId,
            mediaType = "vod",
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
                    mediaType = "vod",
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

    private fun handleMovieClicked(movie: MediaItemEntity) {
        if (lockedMovieIds.contains(movie.streamId)) {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Kilitli Film",
                subtitle = "\"${movie.name}\" filmini açmak için şifreyi girin:"
            ) {
                openMovieDetail(movie)
            }
        } else {
            openMovieDetail(movie)
        }
    }

    private fun handleMovieLongPressed(movie: MediaItemEntity) {
        val isFav = favoriteIds.contains(movie.streamId)
        val isLocked = lockedMovieIds.contains(movie.streamId)
        mainActivity.app.parentalManager.showItemActionDialog(
            context = requireContext(),
            itemTitle = movie.name,
            isFavorite = isFav,
            isLocked = isLocked,
            onToggleFavorite = {
                val profile = mainActivity.activeProfile ?: return@showItemActionDialog
                viewLifecycleOwner.lifecycleScope.launch {
                    val nowFav = mainActivity.app.repository.toggleFavorite(profile.id, "vod", movie.streamId)
                    if (_binding == null) return@launch
                    if (nowFav) favoriteIds.add(movie.streamId) else favoriteIds.remove(movie.streamId)
                    posterAdapter.updateSingleFavorite(movie.streamId, nowFav)
                    Toast.makeText(
                        requireContext(),
                        if (nowFav) "Favorilere eklendi: ${movie.name}" else "Favorilerden çıkarıldı: ${movie.name}",
                        Toast.LENGTH_SHORT
                    ).show()
                    if (selectedCategoryId == IptvRepository.FAVORITES_CATEGORY_ID) {
                        reloadCurrentCategoryMovies(forceRefresh = false)
                    }
                }
            },
            onToggleLock = {
                val profile = mainActivity.activeProfile ?: return@showItemActionDialog
                viewLifecycleOwner.lifecycleScope.launch {
                    val nowLocked = mainActivity.app.repository.toggleLock(profile.id, "item", "vod", movie.streamId)
                    if (_binding == null) return@launch
                    if (nowLocked) lockedMovieIds.add(movie.streamId) else lockedMovieIds.remove(movie.streamId)
                    posterAdapter.updateSingleLock(movie.streamId, nowLocked)
                    Toast.makeText(
                        requireContext(),
                        if (nowLocked) "\"${movie.name}\" kilitlendi." else "\"${movie.name}\" kilidi kaldırıldı.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        )
    }

    private fun selectCategory(category: CategoryEntity, forceRefresh: Boolean = false) {
        if (!forceRefresh && selectedCategoryId == category.categoryId && loadedMovies.isNotEmpty()) return
        selectedCategoryId = category.categoryId
        categoryAdapter.selectedCategoryId = category.categoryId
        binding.tvMovieHeader.text = category.categoryName

        if (categorySearchQuery.isNotEmpty()) {
            suppressSearchWatcher = true
            categorySearchQuery = ""
            binding.etMovieCategorySearch.setText("")
            suppressSearchWatcher = false
        }

        reloadCurrentCategoryMovies(forceRefresh = forceRefresh)
    }

    private fun reloadCurrentCategoryMovies(forceRefresh: Boolean) {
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
        val querySnapshot = categorySearchQuery
        pageLoadJob = viewLifecycleOwner.lifecycleScope.launch {
            try {
                val (items, total) = mainActivity.app.repository.loadCategoryPage(
                    profile = profile,
                    mediaType = "vod",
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
        searchDebounceJob?.cancel()
        pageLoadJob?.cancel()
        detailJob?.cancel()
        _binding = null
        super.onDestroyView()
    }
}
