import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Columns2,
  Heart,
  History,
  LayoutGrid,
  Lock,
  Maximize2,
  Menu,
  MoreVertical,
  Play,
  Search,
  Tv,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import type {LiveChannel} from '../types/iptv';
import {HlsVideoPlayer} from './HlsVideoPlayer';
import {MediaPoster} from './MediaPoster';
import {SmartersLogo} from './SmartersLogo';
import {TvSafeInput} from './TvSafeInput';

type LiveViewMode = 'grid' | 'split';
type LiveSort = 'default' | 'az' | 'za';

function ChannelWhiteTile({
  channel,
  isFav,
  onToggleFav,
  onPlay,
}: {
  channel: LiveChannel;
  isFav: boolean;
  onToggleFav: () => void;
  onPlay: () => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const initials = channel.name
    .replace(/^[^a-zA-Z0-9]+/, '')
    .split(/[\s:|_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.slice(0, 3).toUpperCase())
    .join(' ');

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onPlay}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay();
        }
      }}
      className="tv-focus group relative aspect-square rounded-2xl bg-white overflow-hidden shadow-md border border-white/10 hover:ring-2 hover:ring-[#D4B47C] transition-colors duration-150 cursor-pointer select-none"
    >
      {/* Centered Channel Logo or Clean Emblem on Crisp White Tile */}
      <div className="w-full h-full flex items-center justify-center p-3 pb-8">
        {channel.logo && !imgFailed ? (
          <img
            src={channel.logo}
            alt={channel.name}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="max-w-[82%] max-h-[82%] object-contain"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 text-slate-900">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#1B4957] via-[#286575] to-[#347888] flex items-center justify-center shadow-sm">
              <Tv className="w-4.5 h-4.5 text-[#E5CDA0]" />
            </div>
            <span className="font-display text-xs font-extrabold tracking-tight text-slate-800 text-center px-1">
              {initials || `CH ${channel.num}`}
            </span>
          </div>
        )}
      </div>

      {/* Favorite Heart Button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFav();
        }}
        aria-label="Favori"
        className={`absolute top-2 right-2 p-1 rounded-full transition-opacity cursor-pointer ${
          isFav
            ? 'bg-rose-500 text-white opacity-100 shadow'
            : 'bg-slate-900/60 text-white opacity-0 group-hover:opacity-100 hover:bg-slate-900'
        }`}
      >
        <Heart className={`w-3 h-3 ${isFav ? 'fill-current' : ''}`} />
      </button>

      {/* Hover Play Indicator */}
      <div className="pointer-events-none absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
        <span className="w-9 h-9 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/50 text-[#FAF6EE] flex items-center justify-center shadow-xl">
          <Play className="w-4 h-4 fill-current ml-0.5" />
        </span>
      </div>

      {/* Bottom Dark Scrim Channel Label */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-2 pt-4 pb-2 text-center">
        <div className="text-[11px] sm:text-xs font-semibold text-white leading-tight line-clamp-2 drop-shadow">
          {channel.name}
        </div>
      </div>
    </div>
  );
}

export function LiveTvScreen() {
  const {
    activeProfile,
    catalog,
    settings,
    updateSettings,
    favorites,
    history,
    toggleFavorite,
    isFavorite,
    recordWatchHistory,
    openPlayer,
    setScreen,
    unlockedCategories,
    unlockCategory,
    loadShortEpgForChannel,
    getNowAndNext,
    t,
  } = useSmarters();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const splitPlayerBoxRef = useRef<HTMLDivElement | null>(null);
  const lastChannelTapRef = useRef<{id: string; time: number}>({id: '', time: 0});
  const lastFullscreenTriggerRef = useRef<number>(0);
  const [viewMode, setViewMode] = useState<LiveViewMode>('grid');
  const [sortBy, setSortBy] = useState<LiveSort>('default');
  const [menuOpen, setMenuOpen] = useState(false);

  const [categorySearch, setCategorySearch] = useState('');
  const [channelSearchOpen, setChannelSearchOpen] = useState(false);
  const [channelSearch, setChannelSearch] = useState('');

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() =>
    catalog.liveCategories.length > 0 ? catalog.liveCategories[0].categoryId : 'ALL'
  );
  const [visibleChannelCount, setVisibleChannelCount] = useState<number>(80);
  const loadMoreChannelsRef = useRef<HTMLDivElement | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<LiveChannel | null>(() =>
    settings.autoPlayLive && catalog.liveChannels.length > 0
      ? catalog.liveChannels[0]
      : null
  );

  const [pinPromptCategory, setPinPromptCategory] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);

  useTvBackHandler(() => {
    if (pinPromptCategory) {
      setPinPromptCategory(null);
      return true;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return true;
    }
    if (channelSearchOpen) {
      setChannelSearch('');
      setChannelSearchOpen(false);
      return true;
    }
    return false;
  }, Boolean(pinPromptCategory || menuOpen || channelSearchOpen));

  // O(1) lookup map so 6,000+ channels never re-filter per category on every render
  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of catalog.liveChannels) {
      map.set(ch.categoryId, (map.get(ch.categoryId) || 0) + 1);
    }
    return map;
  }, [catalog.liveChannels]);

  const recentLiveCount = useMemo(
    () => history.filter((h) => h.kind === 'live').length,
    [history]
  );

  // Keep selectedChannel synced when user toggles .ts / .m3u8 format
  const activeChannel = useMemo(() => {
    if (!selectedChannel) return null;
    return catalog.liveChannels.find((c) => c.id === selectedChannel.id) || selectedChannel;
  }, [catalog.liveChannels, selectedChannel]);

  // Brief 90ms zap debounce so rapid remote channel skipping never chokes on intermediate streams
  const [streamChannel, setStreamChannel] = useState<LiveChannel | null>(() => activeChannel);
  useEffect(() => {
    if (!activeChannel) {
      setStreamChannel(null);
      return;
    }
    if (!streamChannel || streamChannel.id === activeChannel.id) {
      setStreamChannel(activeChannel);
      return;
    }
    const timer = setTimeout(() => {
      setStreamChannel(activeChannel);
    }, 50);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannel?.id, activeChannel?.streamUrl]);

  const filteredCategories = useMemo(() => {
    if (!categorySearch.trim()) return catalog.liveCategories;
    const q = categorySearch.toLowerCase();
    return catalog.liveCategories.filter((c) =>
      c.categoryName.toLowerCase().includes(q)
    );
  }, [catalog.liveCategories, categorySearch]);

  const activeCategoryTitle = useMemo(() => {
    if (selectedCategoryId === 'ALL') return t('allCategories');
    if (selectedCategoryId === 'FAV') return t('favorites');
    if (selectedCategoryId === 'RECENT') return t('recentHistory');
    const found = catalog.liveCategories.find((c) => c.categoryId === selectedCategoryId);
    return found ? found.categoryName : t('liveTv');
  }, [selectedCategoryId, catalog.liveCategories, t]);

  const visibleChannels = useMemo(() => {
    let base: LiveChannel[];
    if (selectedCategoryId === 'FAV') {
      const favSet = new Set(favorites.live);
      base = catalog.liveChannels.filter((ch) => favSet.has(ch.id));
    } else if (selectedCategoryId === 'RECENT') {
      const byId = new Map<string, LiveChannel>();
      for (const ch of catalog.liveChannels) byId.set(ch.id, ch);
      base = history
        .filter((h) => h.kind === 'live')
        .map((h) => byId.get(h.id))
        .filter((ch): ch is LiveChannel => Boolean(ch));
    } else if (selectedCategoryId !== 'ALL') {
      base = catalog.liveChannels.filter((ch) => ch.categoryId === selectedCategoryId);
    } else {
      base = catalog.liveChannels;
    }

    if (channelSearch.trim()) {
      const q = channelSearch.toLowerCase();
      base = base.filter(
        (ch) => ch.name.toLowerCase().includes(q) || String(ch.num).includes(q)
      );
    }

    if (sortBy === 'az') {
      return [...base].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (sortBy === 'za') {
      return [...base].sort((a, b) => b.name.localeCompare(a.name));
    }

    return base;
  }, [
    catalog.liveChannels,
    selectedCategoryId,
    favorites.live,
    history,
    channelSearch,
    sortBy,
  ]);

  useEffect(() => {
    setVisibleChannelCount(80);
  }, [selectedCategoryId, channelSearch, sortBy, viewMode]);

  const renderedChannels = useMemo(
    () => visibleChannels.slice(0, visibleChannelCount),
    [visibleChannels, visibleChannelCount]
  );
  const hasMoreChannels = visibleChannelCount < visibleChannels.length;

  useEffect(() => {
    if (!hasMoreChannels || !loadMoreChannelsRef.current) return;
    const node = loadMoreChannelsRef.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleChannelCount((prev) => Math.min(prev + 80, visibleChannels.length));
        }
      },
      {rootMargin: '400px'}
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreChannels, visibleChannels.length, viewMode]);

  const loadEpgRef = useRef(loadShortEpgForChannel);
  loadEpgRef.current = loadShortEpgForChannel;
  const recordHistoryRef = useRef(recordWatchHistory);
  recordHistoryRef.current = recordWatchHistory;
  const activeChannelRef = useRef(activeChannel);
  activeChannelRef.current = activeChannel;

  const activeChannelId = activeChannel?.id;

  useEffect(() => {
    if (!activeChannelId || viewMode !== 'split') return;
    // Defer watch history & EPG network call once per channel selection without re-triggering on EPG updates
    const timer = setTimeout(() => {
      const ch = activeChannelRef.current;
      if (!ch || ch.id !== activeChannelId) return;
      recordHistoryRef.current({
        id: ch.id,
        kind: 'live',
        title: ch.name,
        subtitle: ch.categoryName,
        poster: ch.logo,
        streamUrl: ch.streamUrl,
      });
      void loadEpgRef.current(ch);
    }, 1500);
    return () => clearTimeout(timer);
  }, [activeChannelId, viewMode]);

  const handleSelectCategory = (catId: string, isAdult?: boolean) => {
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

  const handlePlayChannel = (ch: LiveChannel) => {
    setSelectedChannel(ch);

    if (viewMode === 'grid') {
      openPlayer({
        kind: 'live',
        id: ch.id,
        title: ch.name,
        subtitle: ch.categoryName,
        streamUrl: ch.streamUrl,
        poster: ch.logo,
        channelList: visibleChannels,
      });
    }
  };

  const triggerSplitFullscreen = () => {
    const now = Date.now();
    if (now - lastFullscreenTriggerRef.current < 450) return;
    if (document.fullscreenElement) return;
    lastFullscreenTriggerRef.current = now;

    const attempt = () => {
      if (document.fullscreenElement) return;
      const btn = splitPlayerBoxRef.current?.querySelector<HTMLButtonElement>(
        `button[aria-label="${t('fullscreen')}"]`
      );
      if (btn) {
        btn.click();
      } else {
        splitPlayerBoxRef.current?.requestFullscreen?.().catch(() => {});
      }
    };
    if (splitPlayerBoxRef.current) {
      attempt();
    } else {
      requestAnimationFrame(attempt);
    }
  };

  const handleSplitChannelClick = (ch: LiveChannel) => {
    const now = Date.now();
    const isQuickSecondTap =
      lastChannelTapRef.current.id === ch.id &&
      now - lastChannelTapRef.current.time < 650;
    lastChannelTapRef.current = {id: ch.id, time: now};

    setSelectedChannel(ch);

    if (isQuickSecondTap) {
      lastChannelTapRef.current = {id: '', time: 0};
      triggerSplitFullscreen();
    }
  };

  const handleSplitChannelDoubleClick = (ch: LiveChannel) => {
    lastChannelTapRef.current = {id: '', time: 0};
    setSelectedChannel(ch);
    triggerSplitFullscreen();
  };

  const zapChannel = (delta: number) => {
    if (visibleChannels.length === 0) return;
    const idx = activeChannel
      ? visibleChannels.findIndex((c) => c.id === activeChannel.id)
      : 0;
    const nextIdx =
      idx === -1 ? 0 : (idx + delta + visibleChannels.length) % visibleChannels.length;
    setSelectedChannel(visibleChannels[nextIdx]);
  };

  const {now: currentNow, next: currentNext} = activeChannel
    ? getNowAndNext(activeChannel)
    : {now: null, next: null};

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit'});

  return (
    <div className="h-screen flex bg-black text-white overflow-hidden">
      {/* LEFT AUTHENTIC SMARTERS PRO CATEGORY SIDEBAR */}
      {sidebarOpen && (
        <aside className="w-56 lg:w-64 xl:w-72 shrink-0 bg-black border-r border-white/10 flex flex-col h-full">
          {/* Sidebar Top Bar: Back + Logo + Close */}
          <div className="h-13 px-3 flex items-center justify-between gap-1.5 shrink-0 border-b border-white/10">
            <button
              type="button"
              onClick={() => setScreen('dashboard')}
              aria-label={t('backHome')}
              className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <SmartersLogo compact />

            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Kenar çubuğunu gizle"
              className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Search in Categories Bar (keyboard opens only on click/OK) */}
          <div className="bg-[#0D0D0D] px-3 py-2 flex items-center gap-2 border-b border-white/10 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <TvSafeInput
              type="text"
              activeInputMode="search"
              blurOnEnter
              value={categorySearch}
              onChange={(e) => setCategorySearch(e.target.value)}
              placeholder={t('searchCategories')}
              className="w-full bg-transparent text-xs text-white placeholder-slate-400 focus:outline-none"
            />
          </div>

          {/* Category Rows */}
          <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-0.5">
            <button
              type="button"
              onClick={() => setSelectedCategoryId('ALL')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                selectedCategoryId === 'ALL'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_4px_14px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('allCategories')}</span>
              <span className="font-mono tabular-nums text-xs opacity-90 shrink-0 ml-2">
                {catalog.liveChannels.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedCategoryId('FAV')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                selectedCategoryId === 'FAV'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_4px_14px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('favorites')}</span>
              <span className="font-mono tabular-nums text-xs opacity-90 shrink-0 ml-2">
                {favorites.live.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedCategoryId('RECENT')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                selectedCategoryId === 'RECENT'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_4px_14px_-6px_rgba(40,101,117,0.75)]'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <span className="truncate">{t('recentHistory')}</span>
              <span className="font-mono tabular-nums text-xs opacity-90 shrink-0 ml-2">
                {recentLiveCount}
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
                  onClick={() => handleSelectCategory(cat.categoryId, cat.isAdult)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                    selectedCategoryId === cat.categoryId
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_4px_14px_-6px_rgba(40,101,117,0.75)]'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="truncate flex items-center gap-1.5 uppercase tracking-wide text-left">
                    {locked && <Lock className="w-3 h-3 text-[#D4B47C] shrink-0" />}
                    {cat.categoryName}
                  </span>
                  <span className="font-mono tabular-nums text-xs opacity-90 shrink-0">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* RIGHT CONTENT PANE */}
      <div className="flex-1 flex flex-col min-w-0 bg-black">
        {/* Top Bar with Centered Category Name + Search + View Mode + Menu */}
        <header className="h-13 px-3.5 sm:px-5 border-b border-white/10 bg-black flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            {!sidebarOpen && (
              <>
                <button
                  type="button"
                  onClick={() => setScreen('dashboard')}
                  className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
                  aria-label={t('backHome')}
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="p-2 rounded-lg hover:bg-white/10 text-white cursor-pointer"
                  aria-label="Kategorileri aç"
                >
                  <Menu className="w-5 h-5" />
                </button>
              </>
            )}

            {/* Toggle Grid (Screenshot 2) vs Split Preview Player */}
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0D0D0D] border border-white/10">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title="Kanal Izgarası"
                className={`p-1.5 rounded-md transition-all cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('split')}
                title="Canlı Önizleme Modu"
                className={`p-1.5 rounded-md transition-all cursor-pointer ${
                  viewMode === 'split'
                    ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Columns2 className="w-4 h-4" />
              </button>
            </div>

            {activeProfile?.type === 'xtream' && (
              <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0D0D0D] border border-white/10">
                <button
                  type="button"
                  onClick={() => updateSettings({streamFormat: 'ts'})}
                  title="Hızlı MPEG-TS (.ts) kanal geçişi"
                  className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    settings.streamFormat === 'ts'
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  TS Hızlı
                </button>
                <button
                  type="button"
                  onClick={() => updateSettings({streamFormat: 'm3u8'})}
                  title="Adaptif HLS (.m3u8) akış"
                  className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    settings.streamFormat === 'm3u8'
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  HLS
                </button>
              </div>
            )}
          </div>

          {/* Center: Category Name or Inline Search Box */}
          <div className="flex-1 flex justify-center min-w-0">
            {channelSearchOpen ? (
              <div className="w-full max-w-md flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0D0D0D] border border-white/15">
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
                <TvSafeInput
                  type="text"
                  activeInputMode="search"
                  blurOnEnter
                  value={channelSearch}
                  onChange={(e) => setChannelSearch(e.target.value)}
                  placeholder="Kanal ara..."
                  className="flex-1 bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setChannelSearch('');
                    setChannelSearchOpen(false);
                  }}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <h1 className="font-display text-sm sm:text-base font-bold tracking-wide text-white uppercase truncate">
                {activeCategoryTitle}
              </h1>
            )}
          </div>

          {/* Right: Search Icon + 3-Dot Sort Menu */}
          <div className="flex items-center gap-1.5 shrink-0 relative">
            <button
              type="button"
              onClick={() => setChannelSearchOpen((o) => !o)}
              aria-label="Kanal Ara"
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
                <div className="absolute right-0 top-12 w-44 rounded-xl bg-[#0D0D0D] border border-white/15 shadow-2xl py-1.5 z-40 text-sm">
                  {(
                    [
                      ['default', t('sortDefault')],
                      ['az', 'A → Z'],
                      ['za', 'Z → A'],
                    ] as Array<[LiveSort, string]>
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

        {/* MAIN AREA: GRID VIEW OR SPLIT PLAYER VIEW */}
        {viewMode === 'grid' ? (
          <main className="flex-1 overflow-y-auto p-3.5 sm:p-4">
            {visibleChannels.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-slate-500 gap-2">
                <Tv className="w-9 h-9 text-slate-700" />
                <p className="text-xs">{t('emptyCategory')}</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-8 gap-3">
                  {renderedChannels.map((ch) => (
                    <ChannelWhiteTile
                      key={ch.id}
                      channel={ch}
                      isFav={isFavorite('live', ch.id)}
                      onToggleFav={() => toggleFavorite('live', ch.id)}
                      onPlay={() => handlePlayChannel(ch)}
                    />
                  ))}
                </div>
                {hasMoreChannels && (
                  <div ref={loadMoreChannelsRef} className="flex justify-center pt-5 pb-3">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleChannelCount((prev) => Math.min(prev + 80, visibleChannels.length))
                      }
                      className="tv-focus px-5 py-2 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/40 text-white text-xs font-semibold shadow-lg cursor-pointer"
                    >
                      Daha Fazla Kanal Göster ({renderedChannels.length} / {visibleChannels.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </main>
        ) : (
          <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden bg-black">
            {/* Symmetrical Channel List Column (slightly zoomed-out for TV ergonomics) */}
            <div className="w-full md:w-60 lg:w-64 xl:w-72 shrink-0 border-b md:border-b-0 md:border-r border-white/10 overflow-y-auto p-2 space-y-0.5 max-h-52 md:max-h-full bg-black">
              {renderedChannels.map((ch) => {
                const active = activeChannel?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => handleSplitChannelClick(ch)}
                    onDoubleClick={() => handleSplitChannelDoubleClick(ch)}
                    title="Tam ekran için çift tıklayın"
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-full text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/35 text-white font-semibold shadow-[0_4px_14px_-6px_rgba(40,101,117,0.75)]'
                        : 'hover:bg-white/10 text-slate-200'
                    }`}
                  >
                    <span className="w-6 text-[11px] font-mono tabular-nums opacity-75 text-right shrink-0">
                      {ch.num}
                    </span>
                    <div className="w-7 h-7 rounded-full bg-white p-0.5 shrink-0 overflow-hidden flex items-center justify-center">
                      <MediaPoster
                        src={ch.logo}
                        alt={ch.name}
                        variant="channel"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <span className="text-xs font-medium truncate flex-1">{ch.name}</span>
                    {ch.tvArchive && <History className="w-3 h-3 text-amber-400 shrink-0" />}
                  </button>
                );
              })}
              {hasMoreChannels && (
                <div ref={loadMoreChannelsRef} className="pt-2 pb-2 flex justify-center">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleChannelCount((prev) => Math.min(prev + 80, visibleChannels.length))
                    }
                    className="tv-focus w-full px-3 py-1.5 rounded-full bg-[#161616] hover:bg-white/10 border border-white/15 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    Daha Fazla ({renderedChannels.length} / {visibleChannels.length})
                  </button>
                </div>
              )}
            </div>

            {/* Cleanly Framed Inline Live Video Preview & Now/Next EPG */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-black">
              {activeChannel ? (
                <>
                  <div
                    ref={splitPlayerBoxRef}
                    className="relative w-full flex-1 min-h-[220px] bg-black border-b border-white/10 overflow-hidden"
                  >
                    <HlsVideoPlayer
                      streamUrl={(streamChannel || activeChannel).streamUrl}
                      title={activeChannel.name}
                      subtitle={activeChannel.categoryName}
                      poster={activeChannel.logo}
                      isLive={true}
                      aspectMode="fill"
                      onPrevChannel={() => zapChannel(-1)}
                      onNextChannel={() => zapChannel(1)}
                      className="w-full h-full"
                    />
                  </div>

                  <div className="shrink-0 px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2.5 bg-black">
                    <div
                      className="min-w-0 cursor-pointer select-none"
                      onDoubleClick={triggerSplitFullscreen}
                      title="Tam ekran için çift tıklayın"
                    >
                      <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                        {activeChannel.name}
                      </h2>
                      <p className="text-[11px] text-slate-400">{activeChannel.categoryName}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => zapChannel(-1)}
                        className="p-1.5 rounded-lg bg-[#141414] hover:bg-white/15 border border-white/10 text-white cursor-pointer"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => zapChannel(1)}
                        className="p-1.5 rounded-lg bg-[#141414] hover:bg-white/15 border border-white/10 text-white cursor-pointer"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={triggerSplitFullscreen}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/40 text-white text-xs font-semibold shadow-[0_4px_14px_-6px_rgba(40,101,117,0.75)] transition-all cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5 text-[#E5CDA0]" />
                        {t('fullscreen')}
                      </button>
                    </div>
                  </div>

                  <div className="shrink-0 p-3 grid grid-cols-1 md:grid-cols-2 gap-3 bg-black">
                    <div className="rounded-xl bg-[#0A0A0A] border border-white/10 p-3">
                      <div className="text-[11px] font-semibold text-[#D4B47C] mb-0.5">
                        {t('nowPlaying')}
                      </div>
                      {currentNow ? (
                        <>
                          <div className="text-xs sm:text-sm font-semibold text-white truncate">
                            {currentNow.title}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                            {formatTime(currentNow.start)} – {formatTime(currentNow.end)}
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500">{t('noEpgData')}</p>
                      )}
                    </div>

                    <div className="rounded-xl bg-[#0A0A0A] border border-white/10 p-3">
                      <div className="text-[11px] font-semibold text-slate-400 mb-0.5">
                        {t('nextProgram')}
                      </div>
                      {currentNext ? (
                        <>
                          <div className="text-xs sm:text-sm font-semibold text-white truncate">
                            {currentNext.title}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                            {formatTime(currentNext.start)} – {formatTime(currentNext.end)}
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500">{t('noEpgData')}</p>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">
                  İzlemek için bir kanal seçin.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Parental Control PIN Modal */}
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
