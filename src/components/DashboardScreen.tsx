import {
  BookOpen,
  Clapperboard,
  Download,
  History,
  LayoutGrid,
  MoreVertical,
  Play,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  User,
  Users,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {MasterSearchModal} from './MasterSearchModal';
import {triggerOtaUpdateModal} from './OtaUpdateModal';
import {SmartersLogo} from './SmartersLogo';

function formatRelativeTime(timestampMs?: number, lang: 'tr' | 'en' = 'tr'): string {
  if (!timestampMs) return lang === 'tr' ? 'Az önce' : 'Just now';
  const diffSec = Math.max(1, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) {
    return lang === 'tr' ? `${diffSec} sn önce` : `${diffSec} sec ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === 'tr' ? `${diffMin} dk önce` : `${diffMin} min ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return lang === 'tr' ? `${diffHr} sa önce` : `${diffHr} hr ago`;
  }
  const diffDays = Math.floor(diffHr / 24);
  return lang === 'tr' ? `${diffDays} gün önce` : `${diffDays} days ago`;
}

export function DashboardScreen() {
  const {
    activeProfile,
    catalog,
    isLoading,
    settings,
    setScreen,
    refreshCurrentProfile,
    logoutToProfiles,
    t,
  } = useSmarters();

  const [now, setNow] = useState(() => new Date());
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useTvBackHandler(() => {
    setMenuOpen(false);
    return true;
  }, menuOpen);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const locale = settings.language === 'tr' ? 'tr-TR' : 'en-US';
  const clockStr = now.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const dateStr = now.toLocaleDateString(locale, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });

  const formatExpDate = (exp?: string | null) => {
    if (!exp) return t('unlimited');
    const num = Number(exp);
    if (!Number.isFinite(num) || num <= 0) return t('unlimited');
    return new Date(num * 1000).toLocaleDateString(locale, {
      month: 'long',
      day: '2-digit',
      year: 'numeric',
    });
  };

  const handleSyncClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    void refreshCurrentProfile();
  };

  const relativeSynced = formatRelativeTime(activeProfile?.lastSyncedAt, settings.language);
  const loginDisplay = activeProfile?.name || 'Smarters Pro';

  return (
    <div className="relative min-h-screen flex flex-col justify-between bg-black text-white overflow-x-hidden">
      {/* Authentic Smarters Pro Top Header */}
      <header className="w-full max-w-[1440px] mx-auto px-5 sm:px-8 pt-5 pb-3 flex items-center justify-between gap-6 z-20">
        {/* Left: IPTV Smarters Pro SVG Logo + Live Clock */}
        <div className="flex items-center gap-6 min-w-0">
          <SmartersLogo />
          <div className="hidden md:flex items-center gap-2 text-sm text-slate-200 font-mono tabular-nums whitespace-nowrap">
            <span>{clockStr}</span>
            <span className="text-slate-300">{dateStr}</span>
          </div>
        </div>

        {/* Right: Ana Arama + Güncelle + Account + Settings + Overflow Menu */}
        <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="tv-focus inline-flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-white/10 text-white text-sm sm:text-base font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Search className="w-5 h-5 text-white" />
            <span>{t('masterSearch')}</span>
          </button>

          <button
            type="button"
            onClick={triggerOtaUpdateModal}
            aria-label="Güncelle"
            title="Uygulamayı Güncelle"
            className="tv-focus inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-gradient-to-r from-[#2563EB] via-[#7C3AED] to-[#D926B8] hover:brightness-110 text-white text-xs sm:text-sm font-semibold shadow-[0_6px_18px_-6px_rgba(124,58,237,0.85)] transition-all cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Güncelle</span>
          </button>

          <button
            type="button"
            onClick={() => setScreen('account')}
            aria-label={t('accountInfo')}
            title={t('accountInfo')}
            className="tv-focus p-2 rounded-lg hover:bg-white/10 text-white transition-colors cursor-pointer"
          >
            <User className="w-5 h-5 fill-white" />
          </button>

          <button
            type="button"
            onClick={() => setScreen('settings')}
            aria-label={t('settings')}
            title={t('settings')}
            className="tv-focus p-2 rounded-lg hover:bg-white/10 text-white transition-colors cursor-pointer"
          >
            <Settings className="w-5 h-5" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Menü"
              className="tv-focus p-2 rounded-lg hover:bg-white/10 text-white transition-colors cursor-pointer"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setMenuOpen(false)}
                />
                <div className="absolute right-0 mt-2 w-52 rounded-xl bg-[#0D0D0D] border border-white/15 shadow-2xl py-1.5 z-40">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      triggerOtaUpdateModal();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-fuchsia-300 hover:bg-white/10 text-left cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-fuchsia-400" />
                    Güncelle
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void refreshCurrentProfile();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/10 text-left cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 text-sky-400 ${isLoading ? 'animate-spin' : ''}`} />
                    {t('refreshPlaylist')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setScreen('account');
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/10 text-left cursor-pointer"
                  >
                    <User className="w-4 h-4 text-violet-400" />
                    {t('accountInfo')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      logoutToProfiles();
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-rose-300 hover:bg-white/10 text-left cursor-pointer"
                  >
                    <Users className="w-4 h-4" />
                    {t('switchUser')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Smarters Pro Landscape Android TV Bento Grid */}
      <main className="w-full max-w-[1440px] mx-auto flex-1 flex items-center px-5 sm:px-8 py-3">
        <div className="w-full grid grid-cols-12 gap-4 lg:gap-5 items-stretch">
          {/* LEFT TALL CARD: CANLI TV (Logo Electric Cyan-Blue -> Royal Indigo) */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setScreen('live')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setScreen('live');
              }
            }}
            className="tv-focus col-span-4 group relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#00B4FF] via-[#2B59FF] to-[#4A25D9] border border-white/15 shadow-[0_14px_38px_-10px_rgba(37,99,255,0.48)] flex flex-col justify-between min-h-[300px] lg:min-h-[430px] transition-transform duration-200 hover:scale-[1.01] cursor-pointer"
          >
            <div className="flex-1 flex flex-col items-center justify-center p-5 lg:p-8 text-center">
              {/* Classic Smarters TV with antenna & play triangle */}
              <svg
                width="88"
                height="88"
                viewBox="0 0 96 96"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="mb-4 drop-shadow-md transition-transform duration-200 group-hover:scale-105"
                aria-hidden="true"
              >
                <path
                  d="M32 16L48 31M64 16L48 31"
                  stroke="white"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                />
                <circle cx="31" cy="15" r="3.5" fill="white" />
                <circle cx="65" cy="15" r="3.5" fill="white" />
                <rect
                  x="14"
                  y="32"
                  width="68"
                  height="48"
                  rx="11"
                  stroke="white"
                  strokeWidth="5"
                />
                <rect
                  x="22"
                  y="40"
                  width="38"
                  height="32"
                  rx="4"
                  stroke="white"
                  strokeWidth="3.5"
                />
                <path d="M36 49L49 56L36 63V49Z" fill="white" />
                <circle cx="70" cy="46" r="3" fill="white" />
                <path
                  d="M66 56H74M66 62H74M66 68H74"
                  stroke="white"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>

              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-wide text-white drop-shadow-sm">
                {t('liveTv')}
              </h2>
              <p className="mt-1.5 text-xs font-mono tabular-nums text-white/85">
                {catalog.liveChannels.length} {t('channelsCount')}
              </p>
            </div>

            {/* Bottom Update Strip */}
            <div className="bg-[#0D0A30]/45 border-t border-white/15 backdrop-blur-[2px] px-4 lg:px-5 py-3 flex items-center justify-between gap-2">
              <span className="text-xs lg:text-sm text-white/95 truncate">
                {t('lastUpdated')}: {relativeSynced}
              </span>
              <button
                type="button"
                onClick={handleSyncClick}
                disabled={isLoading}
                aria-label={t('refreshPlaylist')}
                className="px-3.5 py-1.5 rounded-md bg-white/95 hover:bg-white text-[#1E1047] shadow-md transition-colors cursor-pointer shrink-0 disabled:opacity-60"
              >
                <Repeat className={`w-4 h-4 lg:w-5 lg:h-5 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* RIGHT 8 COLUMNS: TOP 2 CARDS (SEÇ İZLE & SERİLER) + BOTTOM 3 LOGO-MATCHED UTILITY TILES */}
          <div className="col-span-8 flex flex-col gap-4 lg:gap-5">
            {/* Top Row: SEÇ İZLE + SERİLER */}
            <div className="grid grid-cols-2 gap-4 lg:gap-5 flex-1">
              {/* SEÇ İZLE / FİLMLER (Logo Indigo-Violet -> Vivid Amethyst) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setScreen('movies')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setScreen('movies');
                  }
                }}
                className="tv-focus group relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#4C35FF] via-[#8B2EFF] to-[#C026D3] border border-white/15 shadow-[0_14px_38px_-10px_rgba(139,46,255,0.45)] flex flex-col justify-between min-h-[210px] lg:min-h-[250px] transition-transform duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <div className="flex-1 flex flex-col items-center justify-center p-5 text-center">
                  <div className="w-16 h-16 lg:w-20 lg:h-20 rounded-full border-[4px] lg:border-[5px] border-white flex items-center justify-center mb-3 transition-transform duration-200 group-hover:scale-105">
                    <Play className="w-7 h-7 lg:w-9 lg:h-9 text-white fill-white ml-1" />
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-wide text-white">
                    {t('movies')}
                  </h2>
                  <p className="mt-1 text-xs font-mono tabular-nums text-white/85">
                    {catalog.vodItems.length} {t('moviesCount')}
                  </p>
                </div>

                <div className="bg-[#1F083D]/45 border-t border-white/15 px-4 lg:px-5 py-3 flex items-center justify-between gap-2">
                  <span className="text-xs lg:text-sm text-white/95 truncate">
                    {t('lastUpdated')}: {relativeSynced}
                  </span>
                  <button
                    type="button"
                    onClick={handleSyncClick}
                    disabled={isLoading}
                    aria-label={t('refreshPlaylist')}
                    className="px-3.5 py-1.5 rounded-md bg-white/95 hover:bg-white text-[#1E1047] shadow-md transition-colors cursor-pointer shrink-0 disabled:opacity-60"
                  >
                    <Repeat className={`w-4 h-4 lg:w-5 lg:h-5 ${isLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* SERİLER (Logo Deep Orchid -> Electric Magenta-Pink) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setScreen('series')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setScreen('series');
                  }
                }}
                className="tv-focus group relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#9D24E0] via-[#D926B8] to-[#F43F9E] border border-white/15 shadow-[0_14px_38px_-10px_rgba(217,38,184,0.45)] flex flex-col justify-between min-h-[210px] lg:min-h-[250px] transition-transform duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <div className="flex-1 flex flex-col items-center justify-center p-5 text-center">
                  <Clapperboard className="w-16 h-16 lg:w-20 lg:h-20 text-white stroke-[1.8] mb-3 transition-transform duration-200 group-hover:scale-105" />
                  <h2 className="font-display text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-wide text-white">
                    {t('series')}
                  </h2>
                  <p className="mt-1 text-xs font-mono tabular-nums text-white/85">
                    {catalog.seriesItems.length} {t('seriesCount')}
                  </p>
                </div>

                <div className="bg-[#33082E]/45 border-t border-white/15 px-4 lg:px-5 py-3 flex items-center justify-between gap-2">
                  <span className="text-xs lg:text-sm text-white/95 truncate">
                    {t('lastUpdated')}: {relativeSynced}
                  </span>
                  <button
                    type="button"
                    onClick={handleSyncClick}
                    disabled={isLoading}
                    aria-label={t('refreshPlaylist')}
                    className="px-3.5 py-1.5 rounded-md bg-white/95 hover:bg-white text-[#1E1047] shadow-md transition-colors cursor-pointer shrink-0 disabled:opacity-60"
                  >
                    <Repeat className={`w-4 h-4 lg:w-5 lg:h-5 ${isLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom Row: 3 Logo-Palette Utility Tiles (Electric Blue -> Violet -> Magenta) */}
            <div className="grid grid-cols-3 gap-4 lg:gap-5">
              <button
                type="button"
                onClick={() => setScreen('epg')}
                className="tv-focus rounded-xl bg-gradient-to-r from-[#1A3499] via-[#2F46CC] to-[#4938D6] hover:from-[#2241B8] hover:via-[#3A54E0] hover:to-[#5A47EB] border border-[#60A5FA]/35 px-3 lg:px-5 py-5 lg:py-7 flex items-center justify-center gap-2.5 lg:gap-3.5 text-white shadow-[0_10px_26px_-10px_rgba(59,130,246,0.45)] transition-all duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <BookOpen className="w-5 h-5 lg:w-7 lg:h-7 text-white shrink-0" />
                <span className="font-display text-xs sm:text-sm lg:text-base font-bold tracking-wide whitespace-nowrap truncate">
                  {t('epgGuide')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setScreen('multiscreen')}
                className="tv-focus rounded-xl bg-gradient-to-r from-[#4527B8] via-[#6D28D9] to-[#9333EA] hover:from-[#5432D6] hover:via-[#7E35EE] hover:to-[#A845F7] border border-[#C084FC]/35 px-3 lg:px-5 py-5 lg:py-7 flex items-center justify-center gap-2.5 lg:gap-3.5 text-white shadow-[0_10px_26px_-10px_rgba(147,51,234,0.45)] transition-all duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <LayoutGrid className="w-5 h-5 lg:w-7 lg:h-7 text-white shrink-0" />
                <span className="font-display text-xs sm:text-sm lg:text-base font-bold tracking-wide whitespace-nowrap truncate">
                  {t('multiScreen')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setScreen('catchup')}
                className="tv-focus rounded-xl bg-gradient-to-r from-[#86198F] via-[#B81D99] to-[#DB2777] hover:from-[#9E20A8] hover:via-[#CF26AE] hover:to-[#EC3B8B] border border-[#F472B6]/35 px-3 lg:px-5 py-5 lg:py-7 flex items-center justify-center gap-2.5 lg:gap-3.5 text-white shadow-[0_10px_26px_-10px_rgba(219,39,119,0.45)] transition-all duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <History className="w-5 h-5 lg:w-7 lg:h-7 text-white shrink-0" />
                <span className="font-display text-xs sm:text-sm lg:text-base font-bold tracking-wide whitespace-nowrap truncate">
                  {t('catchUp')}
                </span>
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Authentic Smarters Pro Bottom Info Strip */}
      <footer className="w-full max-w-[1440px] mx-auto px-5 sm:px-8 py-5 flex flex-wrap items-center justify-around gap-4 text-sm sm:text-base text-slate-200">
        <div>
          <span className="text-slate-300">{t('accountExp')} : </span>
          <span className="font-medium text-white">
            {formatExpDate(activeProfile?.accountInfo?.expDate)}
          </span>
        </div>

        <div className="truncate max-w-md">
          <span className="text-slate-300">Giriş : </span>
          <span className="font-bold text-white">{loginDisplay}</span>
        </div>
      </footer>

      <MasterSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
