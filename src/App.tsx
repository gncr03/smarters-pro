import {RotateCw} from 'lucide-react';
import {useCallback, useRef, useState} from 'react';
import {
  AccountInfoScreen,
  SettingsScreen,
} from './components/AccountSettingsScreens';
import {CatchUpScreen} from './components/CatchUpScreen';
import {DashboardScreen} from './components/DashboardScreen';
import {EpgScreen} from './components/EpgScreen';
import {ErrorBoundary} from './components/ErrorBoundary';
import {CinemaOverlayPlayer} from './components/HlsVideoPlayer';
import {LiveTvScreen} from './components/LiveTvScreen';
import {LoginScreen} from './components/LoginScreen';
import {MacPanelScreen} from './components/MacPanelScreen';
import {MoviesScreen} from './components/MoviesScreen';
import {MultiScreenView} from './components/MultiScreenView';
import {OtaUpdateModal} from './components/OtaUpdateModal';
import {SeriesScreen} from './components/SeriesScreen';
import {SplashIntro} from './components/SplashIntro';
import {TopBar} from './components/TopBar';
import {SmartersProvider, useSmarters} from './context/SmartersContext';
import {useTvRemoteNavigation} from './hooks/useTvRemoteNavigation';

function SmartersShell() {
  const {screen, setScreen, activeProfile, activePlayer, closePlayer} = useSmarters();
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
      {showSplash && <SplashIntro onComplete={() => setShowSplash(false)} />}

      {/* Portrait-only compact prompt on phones so Android TV / landscape screens stay untouched */}
      {!dismissPortraitBanner && (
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

      {!isCustomHeaderScreen && <TopBar />}

      <div className="flex-1 min-h-0 bg-black">
        {screen === 'mac_panel' ? (
          <MacPanelScreen />
        ) : !activeProfile || screen === 'login' ? (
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
      </div>

      {activePlayer && (
        <CinemaOverlayPlayer media={activePlayer} onClose={closePlayer} />
      )}

      {exitToastVisible && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] px-5 py-2.5 rounded-lg bg-[#141414] border border-white/15 text-sm font-medium text-white shadow-2xl">
          Çıkmak için Geri tuşuna tekrar basın
        </div>
      )}

      <OtaUpdateModal
        enabled={screen !== 'mac_panel'}
        readyToDisplay={!showSplash}
      />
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
