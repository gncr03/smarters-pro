import {
  BookOpen,
  Clapperboard,
  Download,
  History,
  LayoutGrid,
  MoreVertical,
  Play,
  RefreshCw,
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

  const loginDisplay = activeProfile?.name || 'GncrTv';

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
            className="tv-focus inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/45 text-[#F6ECDA] text-xs sm:text-sm font-semibold shadow-[0_6px_18px_-8px_rgba(40,101,117,0.75)] transition-all cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-[#D4B47C] shrink-0" />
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
                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-[#E7D0A7] hover:bg-white/10 text-left cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-[#D4B47C]" />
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
                    <RefreshCw className={`w-4 h-4 text-[#6EA9B8] ${isLoading ? 'animate-spin' : ''}`} />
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
                    <User className="w-4 h-4 text-[#D4B47C]" />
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
          {/* LEFT TALL CARD: CANLI TV (GncrTv Satin Deep Slate-Teal) */}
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
            className="tv-focus col-span-4 group relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#143A45] via-[#1F5362] to-[#0E2932] border border-[#5C9BA9]/30 shadow-[0_14px_38px_-14px_rgba(31,83,98,0.55)] flex flex-col justify-between min-h-[300px] lg:min-h-[430px] transition-transform duration-200 hover:scale-[1.01] hover:border-[#D4B47C]/50 cursor-pointer"
          >
            <div className="flex-1 flex flex-col items-center justify-center p-5 lg:p-8 text-center">
              {/* Sleek TV icon with warm champagne accent */}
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
                  stroke="#E5CDA0"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                />
                <circle cx="31" cy="15" r="3.5" fill="#E5CDA0" />
                <circle cx="65" cy="15" r="3.5" fill="#E5CDA0" />
                <rect
                  x="14"
                  y="32"
                  width="68"
                  height="48"
                  rx="11"
                  stroke="#F5EFE3"
                  strokeWidth="5"
                />
                <rect
                  x="22"
                  y="40"
                  width="38"
                  height="32"
                  rx="4"
                  stroke="#F5EFE3"
                  strokeWidth="3.5"
                />
                <path d="M36 49L49 56L36 63V49Z" fill="#D4B47C" />
                <circle cx="70" cy="46" r="3" fill="#E5CDA0" />
                <path
                  d="M66 56H74M66 62H74M66 68H74"
                  stroke="#F5EFE3"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>

              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-wide text-[#FAF6EE] drop-shadow-sm">
                {t('liveTv')}
              </h2>
              <p className="mt-1.5 text-xs font-mono tabular-nums text-[#C9DFE5]">
                {catalog.liveChannels.length} {t('channelsCount')}
              </p>
            </div>
          </div>

          {/* RIGHT 8 COLUMNS: TOP 2 CARDS (SEÇ İZLE & SERİLER) + BOTTOM 3 UTILITY TILES */}
          <div className="col-span-8 flex flex-col gap-4 lg:gap-5">
            {/* Top Row: SEÇ İZLE + SERİLER */}
            <div className="grid grid-cols-2 gap-4 lg:gap-5 flex-1">
              {/* SEÇ İZLE / FİLMLER (GncrTv Warm Smoked Bronze & Champagne Gold) */}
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
                className="tv-focus group relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#3B2F1C] via-[#524024] to-[#271F12] border border-[#D4B47C]/35 shadow-[0_14px_38px_-14px_rgba(212,180,124,0.32)] flex flex-col justify-between min-h-[210px] lg:min-h-[250px] transition-transform duration-200 hover:scale-[1.01] hover:border-[#D4B47C]/65 cursor-pointer"
              >
                <div className="flex-1 flex flex-col items-center justify-center p-5 text-center">
                  <div className="w-16 h-16 lg:w-20 lg:h-20 rounded-full border-[4px] lg:border-[5px] border-[#E5CDA0] flex items-center justify-center mb-3 transition-transform duration-200 group-hover:scale-105">
                    <Play className="w-7 h-7 lg:w-9 lg:h-9 text-[#FAF6EE] fill-[#FAF6EE] ml-1" />
                  </div>
                  <h2 className="font-display text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-wide text-[#FAF6EE]">
                    {t('movies')}
                  </h2>
                  <p className="mt-1 text-xs font-mono tabular-nums text-[#E5D3B3]">
                    {catalog.vodItems.length} {t('moviesCount')}
                  </p>
                </div>
              </div>

              {/* SERİLER (GncrTv Midnight Steel Petrol) */}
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
                className="tv-focus group relative rounded-2xl overflow-hidden bg-gradient-to-br from-[#162634] via-[#22394C] to-[#0F1B25] border border-[#6E99AE]/30 shadow-[0_14px_38px_-14px_rgba(34,57,76,0.55)] flex flex-col justify-between min-h-[210px] lg:min-h-[250px] transition-transform duration-200 hover:scale-[1.01] hover:border-[#D4B47C]/50 cursor-pointer"
              >
                <div className="flex-1 flex flex-col items-center justify-center p-5 text-center">
                  <Clapperboard className="w-16 h-16 lg:w-20 lg:h-20 text-[#E5CDA0] stroke-[1.75] mb-3 transition-transform duration-200 group-hover:scale-105" />
                  <h2 className="font-display text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-wide text-[#FAF6EE]">
                    {t('series')}
                  </h2>
                  <p className="mt-1 text-xs font-mono tabular-nums text-[#C4D7E2]">
                    {catalog.seriesItems.length} {t('seriesCount')}
                  </p>
                </div>
              </div>
            </div>

            {/* Bottom Row: 3 Low-Glare GncrTv Utility Tiles */}
            <div className="grid grid-cols-3 gap-4 lg:gap-5">
              <button
                type="button"
                onClick={() => setScreen('epg')}
                className="tv-focus rounded-xl bg-gradient-to-r from-[#0F232A] to-[#173540] hover:from-[#15313B] hover:to-[#1F4755] border border-[#4E8898]/35 hover:border-[#D4B47C]/55 px-3 lg:px-5 py-5 lg:py-7 flex items-center justify-center gap-2.5 lg:gap-3.5 text-[#F6F1E7] shadow-[0_10px_24px_-12px_rgba(23,53,64,0.65)] transition-all duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <BookOpen className="w-5 h-5 lg:w-7 lg:h-7 text-[#D4B47C] shrink-0" />
                <span className="font-display text-xs sm:text-sm lg:text-base font-bold tracking-wide whitespace-nowrap truncate">
                  {t('epgGuide')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setScreen('multiscreen')}
                className="tv-focus rounded-xl bg-gradient-to-r from-[#1F1A11] to-[#2F2618] hover:from-[#2B2317] hover:to-[#3E311E] border border-[#D4B47C]/35 hover:border-[#D4B47C]/65 px-3 lg:px-5 py-5 lg:py-7 flex items-center justify-center gap-2.5 lg:gap-3.5 text-[#F6F1E7] shadow-[0_10px_24px_-12px_rgba(212,180,124,0.28)] transition-all duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <LayoutGrid className="w-5 h-5 lg:w-7 lg:h-7 text-[#D4B47C] shrink-0" />
                <span className="font-display text-xs sm:text-sm lg:text-base font-bold tracking-wide whitespace-nowrap truncate">
                  {t('multiScreen')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setScreen('catchup')}
                className="tv-focus rounded-xl bg-gradient-to-r from-[#101D27] to-[#192C3B] hover:from-[#172836] hover:to-[#223C50] border border-[#628DA3]/35 hover:border-[#D4B47C]/55 px-3 lg:px-5 py-5 lg:py-7 flex items-center justify-center gap-2.5 lg:gap-3.5 text-[#F6F1E7] shadow-[0_10px_24px_-12px_rgba(25,44,59,0.65)] transition-all duration-200 hover:scale-[1.01] cursor-pointer"
              >
                <History className="w-5 h-5 lg:w-7 lg:h-7 text-[#D4B47C] shrink-0" />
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
