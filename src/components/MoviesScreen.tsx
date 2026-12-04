import {
  ArrowLeft,
  Film,
  Heart,
  Lock,
  Menu,
  MoreVertical,
  Play,
  Search,
  Star,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {fetchXtreamVodDetail} from '../services/xtreamClient';
import type {VodItem} from '../types/iptv';
import {MediaPoster} from './MediaPoster';
import {SmartersLogo} from './SmartersLogo';
import {TvSafeInput} from './TvSafeInput';

type SortOption = 'default' | 'az' | 'year' | 'rating';

export function MoviesScreen() {
  const {
    activeProfile,
    catalog,
    favorites,
    history,
    settings,
    unlockedCategories,
    unlockCategory,
    toggleFavorite,
    isFavorite,
    openPlayer,
    setScreen,
    t,
  } = useSmarters();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [categorySearch, setCategorySearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [menuOpen, setMenuOpen] = useState(false);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() =>
    catalog.vodCategories.length > 0 ? catalog.vodCategories[0].categoryId : 'ALL'
  );
  const [visibleCount, setVisibleCount] = useState<number>(60);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [selectedMovie, setSelectedMovie] = useState<VodItem | null>(null);
  const [pinPromptCategory, setPinPromptCategory] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);

  useTvBackHandler(() => {
    if (pinPromptCategory) {
      setPinPromptCategory(null);
      return true;
    }
    if (selectedMovie) {
      setSelectedMovie(null);
      return true;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return true;
    }
    if (searchOpen) {
      setSearchQuery('');
      setSearchOpen(false);
      return true;
    }
    return false;
  }, Boolean(pinPromptCategory || selectedMovie || menuOpen || searchOpen));

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of catalog.vodItems) {
      map.set(m.categoryId, (map.get(m.categoryId) || 0) + 1);
    }
    return map;
  }, [catalog.vodItems]);

  const recentVodCount = useMemo(
    () => history.filter((h) => h.kind === 'vod').length,
    [history]
  );

  const filteredCategories = useMemo(() => {
    if (!categorySearch.trim()) return catalog.vodCategories;
    const q = categorySearch.toLowerCase();
    return catalog.vodCategories.filter((c) =>
      c.categoryName.toLowerCase().includes(q)
    );
  }, [catalog.vodCategories, categorySearch]);

  const recentlyAddedCount = Math.min(30, catalog.vodItems.length);

  const activeCategoryTitle = useMemo(() => {
    if (selectedCategoryId === 'ALL') return t('allCategories');
    if (selectedCategoryId === 'FAV') return t('favorites');
    if (selectedCategoryId === 'RECENT') return t('recentHistory');
    if (selectedCategoryId === 'ADDED') return t('recentlyAdded');
    const found = catalog.vodCategories.find((c) => c.categoryId === selectedCategoryId);
    return found ? found.categoryName : t('movies');
  }, [selectedCategoryId, catalog.vodCategories, t]);

  const visibleMovies = useMemo(() => {
    let base = [...catalog.vodItems];
    if (selectedCategoryId === 'FAV') {
      base = base.filter((m) => favorites.vod.includes(m.id));
    } else if (selectedCategoryId === 'RECENT') {
      const ids = history.filter((h) => h.kind === 'vod').map((h) => h.id);
      base = ids
        .map((id) => base.find((m) => m.id === id))
        .filter((m): m is VodItem => Boolean(m));
    } else if (selectedCategoryId === 'ADDED') {
      base = base.slice(0, 30);
    } else if (selectedCategoryId !== 'ALL') {
      base = base.filter((m) => m.categoryId === selectedCategoryId);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      base = base.filter((m) => m.name.toLowerCase().includes(q));
    }

    if (sortBy === 'az') {
      base.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === 'year') {
      base.sort((a, b) => Number(b.year || 0) - Number(a.year || 0));
    } else if (sortBy === 'rating') {
      base.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
    }

    return base;
  }, [catalog.vodItems, selectedCategoryId, favorites.vod, history, searchQuery, sortBy]);

  useEffect(() => {
    setVisibleCount(60);
  }, [selectedCategoryId, searchQuery, sortBy]);

  const renderedMovies = useMemo(
    () => visibleMovies.slice(0, visibleCount),
    [visibleMovies, visibleCount]
  );
  const hasMoreMovies = visibleCount < visibleMovies.length;

  useEffect(() => {
    if (!hasMoreMovies || !loadMoreRef.current) return;
    const node = loadMoreRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(prev + 60, visibleMovies.length));
        }
      },
      {rootMargin: '400px'}
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreMovies, visibleMovies.length]);

  const handleOpenMovie = async (movie: VodItem) => {
    setSelectedMovie(movie);
    if (activeProfile?.type === 'xtream' && !movie.plot) {
      try {
        const extra = await fetchXtreamVodDetail(activeProfile, movie);
        setSelectedMovie((prev) =>
          prev && prev.id === movie.id ? {...prev, ...extra} : prev
        );
      } catch {
        // Ignore detail fetch failures
      }
    }
  };

  const handleCategoryClick = (catId: string, isAdult?: boolean) => {
    if (settings.parentalEnabled && isAdult && !unlockedCategories.has(catId)) {
      setPinPromptCategory(catId);
      setPinInput('');
      setPinError(false);
      return;
    }
    setSelectedCategoryId(catId);
  };

  const handleUnlockPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput === settings.parentalPin && pinPromptCategory) {
      unlockCategory(pinPromptCategory);
      setSelectedCategoryId(pinPromptCategory);
      setPinPromptCategory(null);
    } else {
      setPinError(true);
    }
  };

  const formatShortRating = (rating?: string) => {
    if (!rating) return null;
    const num = Number(rating);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Number.isInteger(num) ? String(num) : num.toFixed(1);
  };

  return (
    <div className="h-screen flex bg-black text-white overflow-hidden">
      {/* LEFT AUTHENTIC SMARTERS PRO SIDEBAR */}
      {sidebarOpen && (
        <aside className="w-64 sm:w-72 shrink-0 bg-black border-r border-white/10 flex flex-col h-full">
          <div className="h-16 px-4 flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
            <button
              type="button"
              onClick={() => setScreen('dashboard')}
              aria-label={t('backHome')}
              className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <SmartersLogo compact />

            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Kenar çubuğunu gizle"
              className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="bg-[#0D0D0D] px-3.5 py-2.5 flex items-center gap-2.5 border-b border-white/10 shrink-0">
            <Search className="w-4 h-4 text-slate-300 shrink-0" />
            <TvSafeInput
              type="text"
              activeInputMode="search"
              blurOnEnter
              value={categorySearch}
              onChange={(e) => setCategorySearch(e.target.value)}
              placeholder={t('searchCategories')}
              className="w-full bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none"
            />
          </div>

          <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('ALL')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-sm font-medium transition-all cursor-pointer ${
                selectedCategoryId === 'ALL'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('allCategories')}</span>
              <span className="font-mono tabular-nums text-sm opacity-90 shrink-0 ml-2">
                {catalog.vodItems.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedCategoryId('FAV')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-sm font-medium transition-all cursor-pointer ${
                selectedCategoryId === 'FAV'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('favorites')}</span>
              <span className="font-mono tabular-nums text-sm opacity-90 shrink-0 ml-2">
                {favorites.vod.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedCategoryId('RECENT')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-sm font-medium transition-all cursor-pointer ${
                selectedCategoryId === 'RECENT'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('recentHistory')}</span>
              <span className="font-mono tabular-nums text-sm opacity-90 shrink-0 ml-2">
                {recentVodCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedCategoryId('ADDED')}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-full text-sm font-medium transition-all cursor-pointer ${
                selectedCategoryId === 'ADDED'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('recentlyAdded')}</span>
              <span className="font-mono tabular-nums text-sm opacity-90 shrink-0 ml-2">
                {recentlyAddedCount}
              </span>
            </button>

            {filteredCategories.map((cat) => {
              const count = categoryCounts.get(cat.categoryId) || 0;
              const locked =
                settings.parentalEnabled &&
                cat.isAdult &&
                !unlockedCategories.has(cat.categoryId);

              return (
                <button
                  key={cat.categoryId}
                  type="button"
                  onClick={() => handleCategoryClick(cat.categoryId, cat.isAdult)}
                  className={`w-full flex items-center justify-between gap-2 px-4 py-3 rounded-full text-sm font-medium transition-all cursor-pointer ${
                    selectedCategoryId === cat.categoryId
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="truncate flex items-center gap-2 uppercase tracking-wide text-left">
                    {locked && <Lock className="w-3.5 h-3.5 text-[#D4B47C] shrink-0" />}
                    {cat.categoryName}
                  </span>
                  <span className="font-mono tabular-nums text-sm opacity-90 shrink-0">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* RIGHT POSTER WALL */}
      <div className="flex-1 flex flex-col min-w-0 bg-black">
        <header className="h-16 px-4 sm:px-6 border-b border-white/10 bg-black flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            {!sidebarOpen && (
              <>
                <button
                  type="button"
                  onClick={() => setScreen('dashboard')}
                  className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
                >
                  <Menu className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          <div className="flex-1 flex justify-center min-w-0">
            {searchOpen ? (
              <div className="w-full max-w-md flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0D0D0D] border border-white/15">
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
                <TvSafeInput
                  type="text"
                  activeInputMode="search"
                  blurOnEnter
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Film ara..."
                  className="flex-1 bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <h1 className="font-display text-base sm:text-lg font-bold tracking-wide text-white uppercase truncate">
                {activeCategoryTitle}
              </h1>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => setSearchOpen((o) => !o)}
              aria-label="Film Ara"
              className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            >
              <Search className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Sıralama"
              className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-12 w-48 rounded-xl bg-[#0D0D0D] border border-white/15 shadow-2xl py-1.5 z-40 text-sm">
                  {(
                    [
                      ['default', t('sortDefault')],
                      ['az', t('sortAz')],
                      ['year', t('sortYear')],
                      ['rating', t('sortRating')],
                    ] as Array<[SortOption, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => {
                        setSortBy(val);
                        setMenuOpen(false);
                      }}
                      className={`w-full px-4 py-2 text-left hover:bg-white/10 cursor-pointer ${
                        sortBy === val ? 'text-[#D4B47C] font-semibold' : 'text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </header>

        {/* Full-Bleed Cinema Poster Grid (Exact Screenshot 3 Style) */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-5">
          {visibleMovies.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-2">
              <Film className="w-10 h-10 text-slate-700" />
              <p className="text-sm">{t('emptyCategory')}</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5">
                {renderedMovies.map((movie) => {
                  const badgeScore = formatShortRating(movie.rating);
                  const titleWithYear =
                    movie.year && !movie.name.includes(movie.year)
                      ? `${movie.name} - ${movie.year}`
                      : movie.name;

                  return (
                    <button
                      key={movie.id}
                      type="button"
                      onClick={() => void handleOpenMovie(movie)}
                      className="tv-focus group relative aspect-[2/3] w-full rounded-md overflow-hidden bg-slate-950 border border-white/10 hover:ring-2 hover:ring-[#D4B47C] transition-transform duration-200 hover:scale-[1.02] cursor-pointer text-left"
                    >
                      <MediaPoster
                        src={movie.poster}
                        alt={movie.name}
                        variant="poster"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />

                      {/* GncrTv Top-Left Rating Badge */}
                      {badgeScore && (
                        <span className="absolute top-1.5 left-1.5 min-w-[24px] text-center px-1.5 py-0.5 rounded-[4px] bg-[#163640]/95 border border-[#D4B47C]/50 text-[#F4E6C8] font-mono tabular-nums text-xs font-bold shadow-md">
                          {badgeScore}
                        </span>
                      )}

                      {/* Hover Play Button */}
                      <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-11 h-11 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/55 text-[#FAF6EE] flex items-center justify-center shadow-xl">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </span>
                      </div>

                      {/* Bottom Scrim Overlay Title */}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/80 to-transparent px-2.5 pt-10 pb-2.5 text-center">
                        <div className="text-xs sm:text-[13px] font-medium text-white leading-snug line-clamp-2 drop-shadow">
                          {titleWithYear}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {hasMoreMovies && (
                <div ref={loadMoreRef} className="flex justify-center pt-6 pb-4">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) => Math.min(prev + 60, visibleMovies.length))
                    }
                    className="tv-focus px-6 py-2.5 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/40 text-white text-sm font-semibold shadow-lg cursor-pointer"
                  >
                    Daha Fazla Film Göster ({renderedMovies.length} / {visibleMovies.length})
                  </button>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Movie Detail Modal */}
      {selectedMovie && (
        <div
          className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
          onClick={() => setSelectedMovie(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-3xl rounded-2xl overflow-hidden bg-[#0A0A0A] border border-white/15 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setSelectedMovie(null)}
              className="absolute right-4 top-4 z-10 p-2 rounded-lg bg-black/60 hover:bg-slate-800 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex flex-col sm:flex-row gap-6 p-6 sm:p-8">
              <div className="w-44 sm:w-52 aspect-[2/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shrink-0 mx-auto sm:mx-0">
                <MediaPoster
                  src={selectedMovie.poster}
                  alt={selectedMovie.name}
                  variant="poster"
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <h2 className="font-display text-2xl font-bold text-white pr-8">
                    {selectedMovie.name}
                  </h2>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{selectedMovie.categoryName}</span>
                    {selectedMovie.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{selectedMovie.year}</span>
                      </>
                    )}
                    {selectedMovie.duration && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{selectedMovie.duration}</span>
                      </>
                    )}
                    {selectedMovie.rating && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-amber-400 font-mono tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          {selectedMovie.rating}
                        </span>
                      </>
                    )}
                  </div>

                  {selectedMovie.genre && (
                    <p className="text-xs text-[#D4B47C] font-medium">{selectedMovie.genre}</p>
                  )}

                  {selectedMovie.plot && (
                    <p className="text-sm text-slate-300 leading-relaxed line-clamp-5">
                      {selectedMovie.plot}
                    </p>
                  )}

                  {selectedMovie.director && (
                    <p className="text-xs text-slate-400">
                      Yönetmen: <span className="text-slate-200">{selectedMovie.director}</span>
                    </p>
                  )}
                  {selectedMovie.cast && (
                    <p className="text-xs text-slate-400 line-clamp-2">
                      Oyuncular: <span className="text-slate-200">{selectedMovie.cast}</span>
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      const savedPos = history.find((h) => h.id === selectedMovie.id)?.positionSec;
                      openPlayer({
                        kind: 'vod',
                        id: selectedMovie.id,
                        title: selectedMovie.name,
                        subtitle: selectedMovie.categoryName,
                        streamUrl: selectedMovie.streamUrl,
                        poster: selectedMovie.poster,
                        initialTimeSec: savedPos,
                      });
                    }}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/45 text-white font-semibold text-sm shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)] transition-all cursor-pointer"
                  >
                    <Play className="w-4 h-4 text-[#E5CDA0] fill-current" />
                    {t('watchNow')}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleFavorite('vod', selectedMovie.id)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                      isFavorite('vod', selectedMovie.id)
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                        : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    <Heart
                      className={`w-4 h-4 ${
                        isFavorite('vod', selectedMovie.id) ? 'fill-current' : ''
                      }`}
                    />
                    {isFavorite('vod', selectedMovie.id)
                      ? t('removeFromFav')
                      : t('addToFav')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Parental PIN Prompt */}
      {pinPromptCategory && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4">
          <form
            onSubmit={handleUnlockPin}
            className="w-full max-w-sm rounded-xl bg-[#0D0D0D] border border-white/15 p-6 space-y-4"
          >
            <div className="flex items-center gap-2.5 text-amber-400">
              <Lock className="w-5 h-5" />
              <h3 className="font-display text-lg font-semibold text-white">
                {t('parentalLocked')}
              </h3>
            </div>
            <p className="text-sm text-slate-400">{t('enterPinPrompt')}</p>
            <TvSafeInput
              type="password"
              activeInputMode="numeric"
              maxLength={4}
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value);
                setPinError(false);
              }}
              placeholder="••••"
              className="w-full text-center tracking-[0.5em] font-mono text-xl px-4 py-3 rounded-lg bg-black border border-white/15 text-white focus:outline-none focus:border-[#D4B47C]"
            />
            {pinError && <p className="text-xs text-rose-400">{t('wrongPin')}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPinPromptCategory(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                {t('close')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/40 text-white text-xs font-semibold cursor-pointer"
              >
                {t('unlock')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
