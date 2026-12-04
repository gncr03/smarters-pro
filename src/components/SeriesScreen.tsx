import {
  ArrowLeft,
  Heart,
  Layers,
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
import {fetchXtreamSeriesDetail} from '../services/xtreamClient';
import type {SeriesItem} from '../types/iptv';
import {MediaPoster} from './MediaPoster';
import {SmartersLogo} from './SmartersLogo';
import {TvSafeInput} from './TvSafeInput';

type SortOption = 'default' | 'az' | 'year' | 'rating';

export function SeriesScreen() {
  const {
    activeProfile,
    catalog,
    favorites,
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
    catalog.seriesCategories.length > 0 ? catalog.seriesCategories[0].categoryId : 'ALL'
  );
  const [visibleCount, setVisibleCount] = useState<number>(60);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const [activeSeries, setActiveSeries] = useState<SeriesItem | null>(null);
  const [activeSeason, setActiveSeason] = useState<string>('1');
  const [loadingDetail, setLoadingDetail] = useState(false);

  useTvBackHandler(() => {
    if (activeSeries) {
      setActiveSeries(null);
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
  }, Boolean(activeSeries || menuOpen || searchOpen));

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of catalog.seriesItems) {
      map.set(s.categoryId, (map.get(s.categoryId) || 0) + 1);
    }
    return map;
  }, [catalog.seriesItems]);

  const filteredCategories = useMemo(() => {
    if (!categorySearch.trim()) return catalog.seriesCategories;
    const q = categorySearch.toLowerCase();
    return catalog.seriesCategories.filter((c) =>
      c.categoryName.toLowerCase().includes(q)
    );
  }, [catalog.seriesCategories, categorySearch]);

  const activeCategoryTitle = useMemo(() => {
    if (selectedCategoryId === 'ALL') return t('allCategories');
    if (selectedCategoryId === 'FAV') return t('favorites');
    if (selectedCategoryId === 'ADDED') return t('recentlyAdded');
    const found = catalog.seriesCategories.find((c) => c.categoryId === selectedCategoryId);
    return found ? found.categoryName : t('series');
  }, [selectedCategoryId, catalog.seriesCategories, t]);

  const visibleSeries = useMemo(() => {
    let base = [...catalog.seriesItems];
    if (selectedCategoryId === 'FAV') {
      base = base.filter((s) => favorites.series.includes(s.id));
    } else if (selectedCategoryId === 'ADDED') {
      base = base.slice(0, 30);
    } else if (selectedCategoryId !== 'ALL') {
      base = base.filter((s) => s.categoryId === selectedCategoryId);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      base = base.filter((s) => s.name.toLowerCase().includes(q));
    }
    if (sortBy === 'az') {
      base.sort((a, b) => a.name.localeCompare(b.name));
    } else if (sortBy === 'year') {
      base.sort((a, b) => Number(b.year || 0) - Number(a.year || 0));
    } else if (sortBy === 'rating') {
      base.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
    }
    return base;
  }, [catalog.seriesItems, selectedCategoryId, favorites.series, searchQuery, sortBy]);

  useEffect(() => {
    setVisibleCount(60);
  }, [selectedCategoryId, searchQuery, sortBy]);

  const renderedSeries = useMemo(
    () => visibleSeries.slice(0, visibleCount),
    [visibleSeries, visibleCount]
  );
  const hasMoreSeries = visibleCount < visibleSeries.length;

  useEffect(() => {
    if (!hasMoreSeries || !loadMoreRef.current) return;
    const node = loadMoreRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(prev + 60, visibleSeries.length));
        }
      },
      {rootMargin: '400px'}
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreSeries, visibleSeries.length]);

  const handleOpenSeries = async (series: SeriesItem) => {
    setActiveSeries(series);
    if (series.seasons && Object.keys(series.seasons).length > 0) {
      const firstSeason = Object.keys(series.seasons).sort(
        (a, b) => Number(a) - Number(b)
      )[0];
      setActiveSeason(firstSeason);
      return;
    }

    if (activeProfile?.type === 'xtream') {
      setLoadingDetail(true);
      try {
        const detailed = await fetchXtreamSeriesDetail(activeProfile, series);
        setActiveSeries(detailed);
        const seasonKeys = Object.keys(detailed.seasons || {}).sort(
          (a, b) => Number(a) - Number(b)
        );
        if (seasonKeys.length > 0) setActiveSeason(seasonKeys[0]);
      } finally {
        setLoadingDetail(false);
      }
    }
  };

  const formatShortRating = (rating?: string) => {
    if (!rating) return null;
    const num = Number(rating);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Number.isInteger(num) ? String(num) : num.toFixed(1);
  };

  if (activeSeries) {
    const seasonKeys = Object.keys(activeSeries.seasons || {}).sort(
      (a, b) => Number(a) - Number(b)
    );
    const episodes = activeSeries.seasons?.[activeSeason] || [];

    return (
      <div className="min-h-screen bg-black text-white p-6 lg:p-10">
        <div className="max-w-6xl mx-auto space-y-8">
          <div className="flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setActiveSeries(null)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0D0D0D] hover:bg-white/10 border border-white/15 text-sm font-medium text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              {t('back')}
            </button>
            <SmartersLogo compact />
          </div>

          <div className="flex flex-col md:flex-row gap-8 bg-[#0A0A0A] border border-white/10 rounded-2xl p-6 sm:p-8">
            <div className="w-48 sm:w-56 aspect-[2/3] rounded-xl overflow-hidden bg-slate-950 border border-slate-800 shrink-0 mx-auto md:mx-0">
              <MediaPoster
                src={activeSeries.poster}
                alt={activeSeries.name}
                variant="poster"
                className="w-full h-full object-cover"
              />
            </div>

            <div className="flex-1 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
                    {activeSeries.name}
                  </h1>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{activeSeries.categoryName}</span>
                    {activeSeries.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{activeSeries.year}</span>
                      </>
                    )}
                    {activeSeries.rating && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-amber-400 font-mono tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-current" />
                          {activeSeries.rating}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => toggleFavorite('series', activeSeries.id)}
                  className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                    isFavorite('series', activeSeries.id)
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  <Heart
                    className={`w-4 h-4 ${
                      isFavorite('series', activeSeries.id) ? 'fill-current' : ''
                    }`}
                  />
                  {isFavorite('series', activeSeries.id)
                    ? t('removeFromFav')
                    : t('addToFav')}
                </button>
              </div>

              {activeSeries.genre && (
                <p className="text-xs text-[#D4B47C] font-medium">{activeSeries.genre}</p>
              )}

              {activeSeries.plot && (
                <p className="text-sm text-slate-300 leading-relaxed">{activeSeries.plot}</p>
              )}

              {activeSeries.cast && (
                <p className="text-xs text-slate-400">
                  Oyuncular: <span className="text-slate-200">{activeSeries.cast}</span>
                </p>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {seasonKeys.map((sKey) => (
                <button
                  key={sKey}
                  type="button"
                  onClick={() => setActiveSeason(sKey)}
                  className={`px-4 py-2 rounded-full text-sm font-semibold transition-all cursor-pointer ${
                    activeSeason === sKey
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/40 text-white shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                      : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {t('season')} {sKey}
                </button>
              ))}
            </div>

            {loadingDetail ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Bölümler yükleniyor...
              </div>
            ) : episodes.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 rounded-xl border border-slate-800 bg-slate-900/50">
                Bu sezon için bölüm bulunamadı.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {episodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() =>
                      openPlayer({
                        kind: 'series',
                        id: ep.id,
                        title: `${activeSeries.name} — ${ep.title}`,
                        subtitle: `${t('season')} ${ep.seasonNum} · ${t('episode')} ${ep.episodeNum}`,
                        streamUrl: ep.streamUrl,
                        poster: ep.stillUrl || activeSeries.poster,
                      })
                    }
                    className="group flex items-center gap-4 p-3.5 rounded-xl bg-slate-900/80 hover:bg-slate-800/90 border border-slate-800 hover:border-[#D4B47C]/60 text-left transition-colors cursor-pointer"
                  >
                    <div className="relative w-32 aspect-video rounded-lg overflow-hidden bg-slate-950 shrink-0">
                      <MediaPoster
                        src={ep.stillUrl || activeSeries.poster}
                        alt={ep.title}
                        variant="channel"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <span className="w-8 h-8 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/50 text-[#FAF6EE] flex items-center justify-center">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-mono tabular-nums text-[#D4B47C]">
                        {t('episode')} {ep.episodeNum}
                        {ep.duration ? ` · ${ep.duration}` : ''}
                      </div>
                      <h4 className="text-sm font-semibold text-white truncate mt-0.5">
                        {ep.title}
                      </h4>
                      {ep.overview && (
                        <p className="text-xs text-slate-400 line-clamp-2 mt-1">
                          {ep.overview}
                        </p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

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
                {catalog.seriesItems.length}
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
                {favorites.series.length}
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
                {Math.min(30, catalog.seriesItems.length)}
              </span>
            </button>

            {filteredCategories.map((cat) => {
              const count = categoryCounts.get(cat.categoryId) || 0;
              return (
                <button
                  key={cat.categoryId}
                  type="button"
                  onClick={() => setSelectedCategoryId(cat.categoryId)}
                  className={`w-full flex items-center justify-between gap-2 px-4 py-3 rounded-full text-sm font-medium transition-all cursor-pointer ${
                    selectedCategoryId === cat.categoryId
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_6px_18px_-6px_rgba(40,101,117,0.75)]'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="truncate uppercase tracking-wide text-left">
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

      {/* RIGHT SERIES POSTER GRID */}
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
                  placeholder="Dizi ara..."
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
              aria-label="Dizi Ara"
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

        <main className="flex-1 overflow-y-auto p-4 sm:p-5">
          {visibleSeries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-sm text-slate-500 gap-2">
              <Layers className="w-10 h-10 text-slate-700" />
              <span>{t('emptyCategory')}</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3.5">
                {renderedSeries.map((series) => {
                  const badgeScore = formatShortRating(series.rating);
                  const titleWithYear =
                    series.year && !series.name.includes(series.year)
                      ? `${series.name} - ${series.year}`
                      : series.name;

                  return (
                    <button
                      key={series.id}
                      type="button"
                      onClick={() => void handleOpenSeries(series)}
                      className="tv-focus group relative aspect-[2/3] w-full rounded-md overflow-hidden bg-slate-950 border border-white/10 hover:ring-2 hover:ring-[#D4B47C] transition-transform duration-200 hover:scale-[1.02] cursor-pointer text-left"
                    >
                      <MediaPoster
                        src={series.poster}
                        alt={series.name}
                        variant="poster"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />

                      {badgeScore && (
                        <span className="absolute top-1.5 left-1.5 min-w-[24px] text-center px-1.5 py-0.5 rounded-[4px] bg-[#163640]/95 border border-[#D4B47C]/50 text-[#F4E6C8] font-mono tabular-nums text-xs font-bold shadow-md">
                          {badgeScore}
                        </span>
                      )}

                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/80 to-transparent px-2.5 pt-10 pb-2.5 text-center">
                        <div className="text-xs sm:text-[13px] font-medium text-white leading-snug line-clamp-2 drop-shadow">
                          {titleWithYear}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {hasMoreSeries && (
                <div ref={loadMoreRef} className="flex justify-center pt-6 pb-4">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) => Math.min(prev + 60, visibleSeries.length))
                    }
                    className="tv-focus px-6 py-2.5 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/40 text-white text-sm font-semibold shadow-lg cursor-pointer"
                  >
                    Daha Fazla Dizi Göster ({renderedSeries.length} / {visibleSeries.length})
                  </button>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
