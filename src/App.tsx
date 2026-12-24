import {AlertTriangle, RefreshCw, RotateCw} from 'lucide-react';
import {lazy, Suspense, useCallback, useRef, useState} from 'react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {MacPanelScreen} from './components/MacPanelScreen';
import {SmartersProvider, useSmarters} from './context/SmartersContext';
import {useTvRemoteNavigation} from './hooks/useTvRemoteNavigation';
import {formatExpiryDateTime} from './services/macService';

const AccountInfoScreen = lazy(() =>
  import('./components/AccountSettingsScreens').then((m) => ({default: m.AccountInfoScreen}))
);
const SettingsScreen = lazy(() =>
  import('./components/AccountSettingsScreens').then((m) => ({default: m.SettingsScreen}))
);
const CatchUpScreen = lazy(() =>
  import('./components/CatchUpScreen').then((m) => ({default: m.CatchUpScreen}))
);
const DashboardScreen = lazy(() =>
  import('./components/DashboardScreen').then((m) => ({default: m.DashboardScreen}))
);
const EpgScreen = lazy(() =>
  import('./components/EpgScreen').then((m) => ({default: m.EpgScreen}))
);
const CinemaOverlayPlayer = lazy(() =>
  import('./components/HlsVideoPlayer').then((m) => ({default: m.CinemaOverlayPlayer}))
);
const LiveTvScreen = lazy(() =>
  import('./components/LiveTvScreen').then((m) => ({default: m.LiveTvScreen}))
);
const LoginScreen = lazy(() =>
  import('./components/LoginScreen').then((m) => ({default: m.LoginScreen}))
);
const MoviesScreen = lazy(() =>
  import('./components/MoviesScreen').then((m) => ({default: m.MoviesScreen}))
);
const MultiScreenView = lazy(() =>
  import('./components/MultiScreenView').then((m) => ({default: m.MultiScreenView}))
);
const OtaUpdateModal = lazy(() =>
  import('./components/OtaUpdateModal').then((m) => ({default: m.OtaUpdateModal}))
);
const SeriesScreen = lazy(() =>
  import('./components/SeriesScreen').then((m) => ({default: m.SeriesScreen}))
);
const SplashIntro = lazy(() =>
  import('./components/SplashIntro').then((m) => ({default: m.SplashIntro}))
);
const TopBar = lazy(() =>
  import('./components/TopBar').then((m) => ({default: m.TopBar}))
);

function ScreenFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center bg-black">
      <div className="w-8 h-8 rounded-full border-2 border-[#D4B47C]/25 border-t-[#D4B47C] animate-spin" />
    </div>
  );
}

function SmartersShell() {
  const {
    screen,
    setScreen,
    activeProfile,
    activePlayer,
    closePlayer,
    deviceIdentity,
    macExpired,
    macExpiresAt,
  } = useSmarters();
  const [dismissPortraitBanner, setDismissPortraitBanner] = useState(false);
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [showSplash, setShowSplash] = useState(() => screen !== 'mac_panel');
  const lastExitAttemptRef = useRef<number>(0);
  const exitToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleTvBack = useCallback((): boolean => {
    if (activePlayer) {
      closePlayer();
      return true;
    }
    if (screen === 'mac_panel') {
      window.history.replaceState(null, '', '/');
      setScreen(activeProfile ? 'dashboard' : 'login');
      return true;
    }
    if (activeProfile && screen !== 'dashboard' && screen !== 'login') {
      setScreen('dashboard');
      return true;
    }

    // Root screen (dashboard / login): require double Back within 2.2s to exit Android TV APK
    const now = Date.now();
    if (now - lastExitAttemptRef.current < 2200) {
      setExitToastVisible(false);
      return false;
    }
    lastExitAttemptRef.current = now;
    setExitToastVisible(true);
    if (exitToastTimerRef.current) clearTimeout(exitToastTimerRef.current);
    exitToastTimerRef.current = setTimeout(() => setExitToastVisible(false), 2200);
    return true;
  }, [activePlayer, closePlayer, activeProfile, screen, setScreen]);

  useTvRemoteNavigation({onBack: handleTvBack});

  const isCustomHeaderScreen =
    screen === 'mac_panel' ||
    (Boolean(activeProfile) &&
      (screen === 'dashboard' ||
        screen === 'live' ||
        screen === 'movies' ||
        screen === 'series'));

  const requestLandscapeLock = () => {
    const docEl = document.documentElement;
    if (docEl.requestFullscreen) {
      docEl.requestFullscreen().catch(() => {});
    }
    const orientation = window.screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      orientation.lock('landscape').catch(() => {});
    }
    setDismissPortraitBanner(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-black text-slate-100">
      {showSplash && (
        <Suspense fallback={null}>
          <SplashIntro onComplete={() => setShowSplash(false)} />
        </Suspense>
      )}

      {/* Portrait-only compact prompt on phones so Android TV / landscape screens stay untouched */}
      {!dismissPortraitBanner && screen !== 'mac_panel' && (
        <div className="hidden max-sm:portrait:flex items-center justify-between gap-3 px-4 py-2 bg-[#006B7D] text-white text-xs shrink-0 z-30">
          <span className="flex items-center gap-2 font-medium">
            <RotateCw className="w-4 h-4 shrink-0" />
            En iyi Android TV deneyimi için ekranı yan çevirin.
          </span>
          <button
            type="button"
            onClick={requestLandscapeLock}
            className="px-2.5 py-1 rounded bg-white text-slate-950 font-semibold shrink-0 cursor-pointer"
          >
            Yan Çevir
          </button>
        </div>
      )}

      {!isCustomHeaderScreen && (
        <Suspense fallback={null}>
          <TopBar />
        </Suspense>
      )}

      <div className="flex-1 min-h-0 bg-black">
        {screen === 'mac_panel' ? (
          <MacPanelScreen />
        ) : (
          <Suspense fallback={<ScreenFallback />}>
            {!activeProfile || screen === 'login' ? (
              <LoginScreen />
            ) : screen === 'dashboard' ? (
              <DashboardScreen />
            ) : screen === 'live' ? (
              <LiveTvScreen />
            ) : screen === 'movies' ? (
              <MoviesScreen />
            ) : screen === 'series' ? (
              <SeriesScreen />
            ) : screen === 'epg' ? (
              <EpgScreen />
            ) : screen === 'multiscreen' ? (
              <MultiScreenView />
            ) : screen === 'catchup' ? (
              <CatchUpScreen />
            ) : screen === 'account' ? (
              <AccountInfoScreen />
            ) : (
              <SettingsScreen />
            )}
          </Suspense>
        )}
      </div>

      {macExpired && screen !== 'mac_panel' && (
        <div className="fixed inset-0 z-[80] bg-black/95 backdrop-blur-md flex items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-2xl bg-[#0C0F14] border border-rose-500/45 p-8 text-center space-y-6 shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h1 className="font-display text-2xl font-bold text-white tracking-tight">
                UYGULAMA SÜRESİ DOLDU
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                Bu cihaza tanımlı kullanım süresi sona erdiği için uygulama kilitlendi.
                Süre uzatmak için aşağıdaki MAC adresini yöneticinize iletin.
              </p>
            </div>

            <div className="rounded-xl bg-black/80 border border-amber-500/35 p-4 space-y-1.5">
              <div className="text-[11px] uppercase tracking-widest text-slate-400 font-semibold">
                CİHAZ MAC ADRESİ
              </div>
              <div className="font-mono text-2xl font-bold text-amber-300 tracking-wider">
                {deviceIdentity.macAddress}
              </div>
              {macExpiresAt && (
                <div className="text-xs text-rose-300 pt-1">
                  Süre Bitiş Tarihi: {formatExpiryDateTime(macExpiresAt)}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-6 rounded-xl bg-[#006B7D] hover:bg-[#008299] text-white font-semibold text-sm transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Süreyi Yeniden Kontrol Et
            </button>
          </div>
        </div>
      )}

      {activePlayer && !(macExpired && screen !== 'mac_panel') && (
        <Suspense fallback={null}>
          <CinemaOverlayPlayer media={activePlayer} onClose={closePlayer} />
        </Suspense>
      )}

      {exitToastVisible && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] px-5 py-2.5 rounded-lg bg-[#141414] border border-white/15 text-sm font-medium text-white shadow-2xl">
          Çıkmak için Geri tuşuna tekrar basın
        </div>
      )}

      {screen !== 'mac_panel' && (
        <Suspense fallback={null}>
          <OtaUpdateModal enabled readyToDisplay={!showSplash} />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SmartersProvider>
        <SmartersShell />
      </SmartersProvider>
    </ErrorBoundary>
  );
}
