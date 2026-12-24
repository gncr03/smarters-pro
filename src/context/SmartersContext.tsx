import {onAuthStateChanged, type User} from 'firebase/auth';
import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {TRANSLATIONS} from '../i18n/translations';
import {
  deleteCachedCatalog,
  loadCachedCatalog,
  saveCachedCatalog,
} from '../services/catalogCache';
import {auth, signInWithGoogle, signOutFirebase} from '../services/firebase';
import {parseM3uPlaylist} from '../services/m3uParser';
import {
  getOrCreateDeviceIdentity,
  isMacDeviceExpired,
  subscribeToMacDevice,
  type ActiveMacPlaylistSnapshot,
  type DeviceIdentity,
  type MacDeviceRecord,
} from '../services/macService';
import {getOpenSourceStarterCatalog} from '../services/sampleOpenStreams';
import {
  authenticateAndLoadXtream,
  fetchM3uFromUrl,
  fetchXtreamShortEpg,
} from '../services/xtreamClient';
import type {
  ActivePlayerMedia,
  AppScreen,
  AppSettings,
  EpgProgram,
  LiveChannel,
  LoadedCatalog,
  PlaylistProfile,
  WatchHistoryItem,
} from '../types/iptv';

const STORAGE_PROFILES = 'smarters_profiles_v1';
const STORAGE_ACTIVE_PROFILE_ID = 'smarters_active_profile_v1';
const STORAGE_FAVORITES = 'smarters_favorites_v1';
const STORAGE_HISTORY = 'smarters_history_v1';
const STORAGE_SETTINGS = 'smarters_settings_v1';

interface FavoritesState {
  live: string[];
  vod: string[];
  series: string[];
}

const DEFAULT_SETTINGS: AppSettings = {
  language: 'tr',
  streamFormat: 'ts',
  useProxyForStreams: false,
  autoPlayLive: true,
  defaultAspectRatio: 'fill',
  parentalPin: '0000',
  parentalEnabled: false,
};

const EMPTY_CATALOG: LoadedCatalog = {
  liveCategories: [],
  liveChannels: [],
  vodCategories: [],
  vodItems: [],
  seriesCategories: [],
  seriesItems: [],
  epgByChannel: {},
};

interface SmartersContextValue {
  screen: AppScreen;
  setScreen: (s: AppScreen) => void;
  profiles: PlaylistProfile[];
  activeProfile: PlaylistProfile | null;
  catalog: LoadedCatalog;
  isLoading: boolean;
  errorMsg: string | null;
  clearError: () => void;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  favorites: FavoritesState;
  toggleFavorite: (kind: 'live' | 'vod' | 'series', id: string) => void;
  isFavorite: (kind: 'live' | 'vod' | 'series', id: string) => boolean;
  history: WatchHistoryItem[];
  recordWatchHistory: (item: Omit<WatchHistoryItem, 'updatedAt'>) => void;
  clearHistory: () => void;
  unlockedCategories: Set<string>;
  unlockCategory: (categoryId: string) => void;
  activePlayer: ActivePlayerMedia | null;
  openPlayer: (media: ActivePlayerMedia) => void;
  closePlayer: () => void;
  connectXtream: (name: string, serverUrl: string, username: string, password: string) => Promise<void>;
  connectM3uUrl: (name: string, url: string) => Promise<void>;
  connectM3uFile: (name: string, content: string) => Promise<void>;
  loadOpenTestPlaylist: () => void;
  openSavedProfile: (profile: PlaylistProfile) => Promise<void>;
  refreshCurrentProfile: () => Promise<void>;
  deleteProfile: (id: string) => void;
  logoutToProfiles: () => void;
  loadShortEpgForChannel: (channel: LiveChannel) => Promise<EpgProgram[]>;
  getNowAndNext: (channel: LiveChannel) => {now: EpgProgram | null; next: EpgProgram | null};
  deviceIdentity: DeviceIdentity;
  firebaseUser: User | null;
  authReady: boolean;
  macDevice: MacDeviceRecord | null;
  macSnapshotReady: boolean;
  macExpired: boolean;
  macExpiresAt: number | null;
  macRevokedNotice: string | null;
  clearMacRevokedNotice: () => void;
  signInPanel: () => Promise<void>;
  signOutPanel: () => Promise<void>;
  connectMacPlaylist: (pl: ActiveMacPlaylistSnapshot, macId?: string) => Promise<void>;
  t: (key: string) => string;
}

const SmartersContext = createContext<SmartersContextValue | null>(null);

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function SmartersProvider({children}: {children: React.ReactNode}) {
  const [deviceIdentity] = useState<DeviceIdentity>(() => getOrCreateDeviceIdentity());
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [macDevice, setMacDevice] = useState<MacDeviceRecord | null>(null);
  const [macDeviceLoaded, setMacDeviceLoaded] = useState(false);
  const [macRevokedNotice, setMacRevokedNotice] = useState<string | null>(null);
  const [expiryNowMs, setExpiryNowMs] = useState(() => Date.now());
  const autoTriedMacPlaylistSigRef = useRef<string | null>(null);
  const manualLogoutMacPlaylistSigRef = useRef<string | null>(null);

  const getMacSnapshotSignature = (pl: ActiveMacPlaylistSnapshot) =>
    `${pl.id}|${pl.name}|${pl.type}|${pl.serverUrl}|${pl.username}|${pl.password}|${pl.m3uUrl}`;

  const getProfileMacSignature = (p: PlaylistProfile) =>
    `${p.macPlaylistId || ''}|${p.name}|${p.type}|${p.serverUrl || ''}|${p.username || ''}|${p.password || ''}|${p.m3uUrl || ''}`;

  const [profiles, setProfiles] = useState<PlaylistProfile[]>(() =>
    safeJsonParse<PlaylistProfile[]>(localStorage.getItem(STORAGE_PROFILES), [])
  );
  const [activeProfile, setActiveProfile] = useState<PlaylistProfile | null>(null);
  const [catalog, setCatalog] = useState<LoadedCatalog>(EMPTY_CATALOG);
  const [screen, setScreen] = useState<AppScreen>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (
        p === '/mac-panel' ||
        window.location.hash === '#mac-panel' ||
        new URLSearchParams(window.location.search).get('panel') === 'mac'
      ) {
        return 'mac_panel';
      }
    }
    return 'login';
  });
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const screenRef = useRef<AppScreen>(screen);
  screenRef.current = screen;

  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = safeJsonParse<Partial<AppSettings>>(localStorage.getItem(STORAGE_SETTINGS), {});
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...saved,
    };
    if (!localStorage.getItem('smarters_fast_v2_migrated')) {
      merged.streamFormat = 'ts';
      merged.defaultAspectRatio = 'fill';
      localStorage.setItem('smarters_fast_v2_migrated', '1');
    }
    return merged;
  });

  const [favorites, setFavorites] = useState<FavoritesState>(() =>
    safeJsonParse<FavoritesState>(localStorage.getItem(STORAGE_FAVORITES), {
      live: [],
      vod: [],
      series: [],
    })
  );

  const [history, setHistory] = useState<WatchHistoryItem[]>(() =>
    safeJsonParse<WatchHistoryItem[]>(localStorage.getItem(STORAGE_HISTORY), [])
  );

  const [unlockedCategories, setUnlockedCategories] = useState<Set<string>>(new Set());
  const [activePlayer, setActivePlayer] = useState<ActivePlayerMedia | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_PROFILES, JSON.stringify(profiles));
  }, [profiles]);

  useEffect(() => {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    localStorage.setItem(STORAGE_FAVORITES, JSON.stringify(favorites));
  }, [favorites]);

  useEffect(() => {
    localStorage.setItem(STORAGE_HISTORY, JSON.stringify(history));
  }, [history]);

  // Listen to Firebase Auth state (used for MAC Panel admin auth)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Subscribe directly to THIS device's MAC record in real time (skip while on admin MAC Panel for faster boot)
  useEffect(() => {
    if (screen === 'mac_panel') return;
    setMacDeviceLoaded(false);
    const unsubDevice = subscribeToMacDevice(
      deviceIdentity.macId,
      (dev) => {
        setMacDevice(dev);
        setMacDeviceLoaded(true);
      },
      () => {
        setMacDeviceLoaded(true);
      }
    );
    return () => unsubDevice();
  }, [deviceIdentity.macId, screen]);

  const macSnapshotReady = macDeviceLoaded;
  const macExpiresAt = macDevice?.expiresAt ?? null;
  const macExpired = isMacDeviceExpired(macDevice, expiryNowMs);

  // Live ticker so expiration triggers the instant the deadline passes even during playback
  useEffect(() => {
    if (!macExpiresAt) return;
    setExpiryNowMs(Date.now());
    const id = window.setInterval(() => {
      setExpiryNowMs(Date.now());
    }, 10000);
    return () => window.clearInterval(id);
  }, [macExpiresAt]);

  // Immediately stop any active video player the moment MAC expiration hits
  useEffect(() => {
    if (macExpired && screen !== 'mac_panel') {
      setActivePlayer(null);
    }
  }, [macExpired, screen]);

  // INSTANT STREAM REVOCATION: when playlist is deleted or MAC device is suspended/removed in the panel
  useEffect(() => {
    if (!macSnapshotReady) return;

    const activeMacPl = macDevice?.activePlaylist || null;
    const deviceSuspended = macDevice !== null && macDevice.status === 'suspended';
    const deviceRemoved = macDevice === null;

    // Reset auto-try marker when playlist is cleared so a re-upload auto-loads cleanly
    if (!activeMacPl || deviceSuspended || deviceRemoved || macExpired) {
      autoTriedMacPlaylistSigRef.current = null;
      manualLogoutMacPlaylistSigRef.current = null;
    }

    // Prune deleted/revoked MAC profiles and sync edited credentials into local saved cache
    setProfiles((prev) => {
      let changed = false;
      const next: PlaylistProfile[] = [];
      for (const p of prev) {
        if (p.source !== 'mac' || p.macId !== deviceIdentity.macId) {
          next.push(p);
          continue;
        }
        if (deviceRemoved || deviceSuspended || !activeMacPl || p.macPlaylistId !== activeMacPl.id) {
          changed = true;
          continue;
        }
        if (getProfileMacSignature(p) !== getMacSnapshotSignature(activeMacPl)) {
          changed = true;
          next.push({
            ...p,
            name: activeMacPl.name,
            type: activeMacPl.type,
            serverUrl: activeMacPl.type === 'xtream' ? activeMacPl.serverUrl : undefined,
            username: activeMacPl.type === 'xtream' ? activeMacPl.username : undefined,
            password: activeMacPl.type === 'xtream' ? activeMacPl.password : undefined,
            m3uUrl: activeMacPl.type === 'm3u_url' ? activeMacPl.m3uUrl : undefined,
          });
        } else {
          next.push(p);
        }
      }
      return changed ? next : prev;
    });

    if (activeProfile?.source === 'mac' && activeProfile.macId === deviceIdentity.macId) {
      const playlistRemoved = !activeMacPl || activeMacPl.id !== activeProfile.macPlaylistId;
      if (deviceRemoved || deviceSuspended || playlistRemoved) {
        setActivePlayer(null);
        setActiveProfile(null);
        setCatalog(EMPTY_CATALOG);
        localStorage.removeItem(STORAGE_ACTIVE_PROFILE_ID);
        if (screenRef.current !== 'mac_panel') {
          setScreen('login');
        }
        // Only show revocation notice if playlist was deleted/suspended (not replaced by another active playlist)
        if (deviceRemoved || deviceSuspended || !activeMacPl) {
          setMacRevokedNotice(
            deviceSuspended
              ? 'Bu MAC adresi yönetim panelinden askıya alındığı için yayın kapatıldı.'
              : 'MAC adresine tanımlı çalma listesi panelden silindiği için yayın kapatıldı.'
          );
        }
      }
    }
  }, [macSnapshotReady, macDevice, activeProfile, deviceIdentity.macId]);

  const t = useCallback(
    (key: string) => {
      const dict = TRANSLATIONS[settings.language] || TRANSLATIONS.tr;
      return dict[key] || key;
    },
    [settings.language]
  );

  const saveAndActivateProfile = useCallback(
    (profile: PlaylistProfile, loaded: LoadedCatalog, persistCache = true) => {
      setProfiles((prev) => {
        const exists = prev.some((p) => p.id === profile.id);
        if (exists) {
          return prev.map((p) => (p.id === profile.id ? profile : p));
        }
        return [profile, ...prev];
      });
      setActiveProfile(profile);
      localStorage.setItem(STORAGE_ACTIVE_PROFILE_ID, profile.id);
      setCatalog(loaded);
      setScreen('dashboard');
      if (persistCache && profile.type !== 'open_test') {
        void saveCachedCatalog(profile, loaded);
      }
    },
    []
  );

  const connectXtream = useCallback(
    async (name: string, serverUrl: string, username: string, password: string) => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const {accountInfo, catalog: loaded} = await authenticateAndLoadXtream(
          serverUrl,
          username,
          password,
          settings.streamFormat
        );
        const profile: PlaylistProfile = {
          id: `xt_${Date.now()}`,
          name: name.trim() || `${username} (Xtream)`,
          type: 'xtream',
          serverUrl: serverUrl.trim(),
          username: username.trim(),
          password,
          accountInfo,
          lastSyncedAt: Date.now(),
        };
        saveAndActivateProfile(profile, loaded);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Xtream sunucusuna bağlanılamadı.');
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [saveAndActivateProfile, settings.streamFormat]
  );

  const connectM3uUrl = useCallback(
    async (name: string, url: string) => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const content = await fetchM3uFromUrl(url);
        const loaded = parseM3uPlaylist(content);
        if (
          loaded.liveChannels.length === 0 &&
          loaded.vodItems.length === 0 &&
          loaded.seriesItems.length === 0
        ) {
          throw new Error('M3U listesinde oynatılabilir kanal veya medya bulunamadı.');
        }
        const profile: PlaylistProfile = {
          id: `m3u_${Date.now()}`,
          name: name.trim() || 'M3U Listesi',
          type: 'm3u_url',
          m3uUrl: url.trim(),
          lastSyncedAt: Date.now(),
        };
        saveAndActivateProfile(profile, loaded);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'M3U listesi yüklenemedi.');
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [saveAndActivateProfile]
  );

  const connectM3uFile = useCallback(
    async (name: string, content: string) => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const loaded = parseM3uPlaylist(content);
        if (
          loaded.liveChannels.length === 0 &&
          loaded.vodItems.length === 0 &&
          loaded.seriesItems.length === 0
        ) {
          throw new Error('Seçilen dosyada geçerli M3U kaydı bulunamadı.');
        }
        const profile: PlaylistProfile = {
          id: `file_${Date.now()}`,
          name: name.trim() || 'Yerel M3U Listesi',
          type: 'm3u_file',
          m3uContent: content.length < 3_500_000 ? content : undefined,
          lastSyncedAt: Date.now(),
        };
        saveAndActivateProfile(profile, loaded);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'M3U dosyası okunamadı.');
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [saveAndActivateProfile]
  );

  const loadOpenTestPlaylist = useCallback(() => {
    setErrorMsg(null);
    const loaded = getOpenSourceStarterCatalog();
    const profile: PlaylistProfile = {
      id: 'open_starter_tv',
      name: 'Açık Kaynak TV & Sinema',
      type: 'open_test',
      accountInfo: {
        username: 'acik_yayin',
        status: 'Active',
        expDate: null,
        isTrial: '0',
        activeCons: '1',
        maxConnections: '10',
        createdAt: String(Math.floor(Date.now() / 1000)),
        allowedOutputFormats: ['m3u8', 'mp4'],
      },
      lastSyncedAt: Date.now(),
    };
    saveAndActivateProfile(profile, loaded);
  }, [saveAndActivateProfile]);

  const signInPanel = useCallback(async () => {
    setErrorMsg(null);
    await signInWithGoogle();
  }, []);

  const signOutPanel = useCallback(async () => {
    await signOutFirebase();
  }, []);

  const connectMacPlaylist = useCallback(
    async (pl: ActiveMacPlaylistSnapshot, macIdOverride?: string, forceRefresh = false) => {
      const targetMacId = macIdOverride || deviceIdentity.macId;
      const profileId = `mac_${targetMacId}_${pl.id}`;
      const existingSaved = profiles.find((p) => p.id === profileId);
      const candidateProfile: PlaylistProfile =
        pl.type === 'xtream'
          ? {
              id: profileId,
              name: pl.name,
              type: 'xtream',
              serverUrl: pl.serverUrl,
              username: pl.username,
              password: pl.password,
              accountInfo: existingSaved?.accountInfo,
              lastSyncedAt: existingSaved?.lastSyncedAt || Date.now(),
              source: 'mac',
              macId: targetMacId,
              macPlaylistId: pl.id,
            }
          : {
              id: profileId,
              name: pl.name,
              type: 'm3u_url',
              m3uUrl: pl.m3uUrl,
              lastSyncedAt: existingSaved?.lastSyncedAt || Date.now(),
              source: 'mac',
              macId: targetMacId,
              macPlaylistId: pl.id,
            };

      setErrorMsg(null);
      setMacRevokedNotice(null);

      // Instant startup from local cache: never auto-re-download channels unless credentials changed or user clicks Refresh
      if (!forceRefresh) {
        const cached = await loadCachedCatalog(candidateProfile, settings.streamFormat);
        if (cached) {
          saveAndActivateProfile(candidateProfile, cached, false);
          return;
        }
      }

      setIsLoading(true);
      try {
        if (pl.type === 'xtream') {
          const {accountInfo, catalog: loaded} = await authenticateAndLoadXtream(
            pl.serverUrl,
            pl.username,
            pl.password,
            settings.streamFormat
          );
          const profile: PlaylistProfile = {
            ...candidateProfile,
            accountInfo,
            lastSyncedAt: Date.now(),
          };
          saveAndActivateProfile(profile, loaded, true);
        } else {
          const content = await fetchM3uFromUrl(pl.m3uUrl);
          const loaded = parseM3uPlaylist(content);
          if (
            loaded.liveChannels.length === 0 &&
            loaded.vodItems.length === 0 &&
            loaded.seriesItems.length === 0
          ) {
            throw new Error('MAC M3U listesinde oynatılabilir kanal veya medya bulunamadı.');
          }
          const profile: PlaylistProfile = {
            ...candidateProfile,
            lastSyncedAt: Date.now(),
          };
          saveAndActivateProfile(profile, loaded, true);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'MAC çalma listesi yüklenemedi.');
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [saveAndActivateProfile, settings.streamFormat, deviceIdentity.macId, profiles]
  );

  // AUTOMATICALLY load/reload playlist directly from MAC Panel whenever assigned or edited on this MAC
  useEffect(() => {
    if (!macSnapshotReady || isLoading) return;
    if (screen === 'mac_panel') return;
    if (macExpired) return;
    if (!macDevice || macDevice.status !== 'active' || !macDevice.activePlaylist) return;

    const assignedPl = macDevice.activePlaylist;
    const assignedSig = getMacSnapshotSignature(assignedPl);

    if (
      activeProfile?.source === 'mac' &&
      activeProfile.macPlaylistId === assignedPl.id &&
      getProfileMacSignature(activeProfile) === assignedSig
    ) {
      return;
    }
    // Don't hijack an active non-MAC manual session
    if (activeProfile && activeProfile.source !== 'mac') return;
    if (manualLogoutMacPlaylistSigRef.current === assignedSig) return;
    if (autoTriedMacPlaylistSigRef.current === assignedSig) return;

    autoTriedMacPlaylistSigRef.current = assignedSig;
    if (activeProfile?.source === 'mac') {
      setActivePlayer(null);
    }
    void connectMacPlaylist(assignedPl, deviceIdentity.macId).catch(() => {
      // Error surfaced via errorMsg on LoginScreen
    });
  }, [
    macSnapshotReady,
    macDevice,
    activeProfile,
    isLoading,
    screen,
    connectMacPlaylist,
    deviceIdentity.macId,
    macExpired,
  ]);

  const openSavedProfile = useCallback(
    async (profile: PlaylistProfile, forceRefresh = false) => {
      if (profile.source === 'mac' && profile.macId === deviceIdentity.macId && macSnapshotReady) {
        const stillValid =
          macDevice !== null &&
          macDevice.status === 'active' &&
          Boolean(macDevice.activePlaylist) &&
          macDevice.activePlaylist?.id === profile.macPlaylistId;
        if (!stillValid) {
          setProfiles((prev) => prev.filter((p) => p.id !== profile.id));
          void deleteCachedCatalog(profile.id);
          setMacRevokedNotice(
            'MAC adresine tanımlı çalma listesi panelden silindiği için yayın kapatıldı.'
          );
          return;
        }
      }

      setErrorMsg(null);
      setMacRevokedNotice(null);

      // Load saved catalog immediately from IndexedDB without auto-downloading channel updates
      if (!forceRefresh && profile.type !== 'open_test') {
        const cached = await loadCachedCatalog(profile, settings.streamFormat);
        if (cached) {
          saveAndActivateProfile(profile, cached, false);
          return;
        }
      }

      setIsLoading(true);
      try {
        if (profile.type === 'open_test') {
          const loaded = getOpenSourceStarterCatalog();
          saveAndActivateProfile({...profile, lastSyncedAt: Date.now()}, loaded, false);
          return;
        }
        if (profile.type === 'xtream' && profile.serverUrl && profile.username && profile.password) {
          const {accountInfo, catalog: loaded} = await authenticateAndLoadXtream(
            profile.serverUrl,
            profile.username,
            profile.password,
            settings.streamFormat
          );
          saveAndActivateProfile(
            {...profile, accountInfo, lastSyncedAt: Date.now()},
            loaded,
            true
          );
          return;
        }
        if (profile.type === 'm3u_url' && profile.m3uUrl) {
          const content = await fetchM3uFromUrl(profile.m3uUrl);
          const loaded = parseM3uPlaylist(content);
          saveAndActivateProfile({...profile, lastSyncedAt: Date.now()}, loaded, true);
          return;
        }
        if (profile.type === 'm3u_file' && profile.m3uContent) {
          const loaded = parseM3uPlaylist(profile.m3uContent);
          saveAndActivateProfile({...profile, lastSyncedAt: Date.now()}, loaded, true);
          return;
        }
        throw new Error('Bu profilin bağlantı bilgileri eksik.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Profil yüklenemedi.');
      } finally {
        setIsLoading(false);
      }
    },
    [
      saveAndActivateProfile,
      settings.streamFormat,
      deviceIdentity.macId,
      macSnapshotReady,
      macDevice,
    ]
  );

  // Auto-resume last active profile from local cache unless user opened /mac-panel directly
  useEffect(() => {
    if (screenRef.current === 'mac_panel') return;
    const lastId = localStorage.getItem(STORAGE_ACTIVE_PROFILE_ID);
    if (!lastId) return;
    const found = profiles.find((p) => p.id === lastId);
    if (found && !activeProfile) {
      void openSavedProfile(found, false);
    }
    // Run only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshCurrentProfile = useCallback(async () => {
    if (!activeProfile) return;
    await openSavedProfile(activeProfile, true);
  }, [activeProfile, openSavedProfile]);

  const deleteProfile = useCallback(
    (id: string) => {
      setProfiles((prev) => prev.filter((p) => p.id !== id));
      void deleteCachedCatalog(id);
      if (activeProfile?.id === id) {
        setActiveProfile(null);
        setCatalog(EMPTY_CATALOG);
        localStorage.removeItem(STORAGE_ACTIVE_PROFILE_ID);
        setScreen('login');
      }
    },
    [activeProfile]
  );

  const logoutToProfiles = useCallback(() => {
    if (activeProfile?.source === 'mac' && activeProfile.macPlaylistId) {
      manualLogoutMacPlaylistSigRef.current = getProfileMacSignature(activeProfile);
    }
    setActiveProfile(null);
    setActivePlayer(null);
    localStorage.removeItem(STORAGE_ACTIVE_PROFILE_ID);
    setScreen('login');
  }, [activeProfile]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => ({...prev, ...patch}));
      if (patch.streamFormat && activeProfile?.type === 'xtream') {
        const nextExt = patch.streamFormat === 'ts' ? '.ts' : '.m3u8';
        setCatalog((prev) => ({
          ...prev,
          liveChannels: prev.liveChannels.map((ch) => ({
            ...ch,
            streamUrl: ch.streamUrl.replace(/\.(m3u8|ts)(\?.*)?$/i, `${nextExt}$2`),
          })),
        }));
      }
    },
    [activeProfile]
  );

  const toggleFavorite = useCallback((kind: 'live' | 'vod' | 'series', id: string) => {
    setFavorites((prev) => {
      const list = prev[kind];
      const nextList = list.includes(id) ? list.filter((x) => x !== id) : [id, ...list];
      return {...prev, [kind]: nextList};
    });
  }, []);

  const isFavorite = useCallback(
    (kind: 'live' | 'vod' | 'series', id: string) => favorites[kind].includes(id),
    [favorites]
  );

  const recordWatchHistory = useCallback((item: Omit<WatchHistoryItem, 'updatedAt'>) => {
    setHistory((prev) => {
      const filtered = prev.filter((h) => h.id !== item.id);
      return [{...item, updatedAt: Date.now()}, ...filtered].slice(0, 30);
    });
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
  }, []);

  const unlockCategory = useCallback((categoryId: string) => {
    setUnlockedCategories((prev) => {
      const next = new Set(prev);
      next.add(categoryId);
      return next;
    });
  }, []);

  const openPlayer = useCallback((media: ActivePlayerMedia) => {
    setActivePlayer(media);
  }, []);

  const closePlayer = useCallback(() => {
    setActivePlayer(null);
  }, []);

  const loadShortEpgForChannel = useCallback(
    async (channel: LiveChannel): Promise<EpgProgram[]> => {
      const existing = catalog.epgByChannel[channel.id];
      if (existing && existing.length > 0) return existing;
      if (!activeProfile || activeProfile.type !== 'xtream') return [];
      const programs = await fetchXtreamShortEpg(activeProfile, channel.id).catch(() => []);
      if (programs.length > 0) {
        setCatalog((prev) => ({
          ...prev,
          epgByChannel: {...prev.epgByChannel, [channel.id]: programs},
        }));
      }
      return programs;
    },
    [activeProfile, catalog.epgByChannel]
  );

  const getNowAndNext = useCallback(
    (channel: LiveChannel): {now: EpgProgram | null; next: EpgProgram | null} => {
      const list = catalog.epgByChannel[channel.id] || catalog.epgByChannel[channel.epgChannelId || ''] || [];
      if (list.length === 0) return {now: null, next: null};
      const ts = Date.now();
      const nowIdx = list.findIndex((p) => p.start <= ts && p.end >= ts);
      if (nowIdx !== -1) {
        return {
          now: list[nowIdx],
          next: list[nowIdx + 1] || null,
        };
      }
      const upcoming = list.find((p) => p.start > ts);
      return {now: null, next: upcoming || null};
    },
    [catalog.epgByChannel]
  );

  return (
    <SmartersContext.Provider
      value={{
        screen,
        setScreen,
        profiles,
        activeProfile,
        catalog,
        isLoading,
        errorMsg,
        clearError: () => setErrorMsg(null),
        settings,
        updateSettings,
        favorites,
        toggleFavorite,
        isFavorite,
        history,
        recordWatchHistory,
        clearHistory,
        unlockedCategories,
        unlockCategory,
        activePlayer,
        openPlayer,
        closePlayer,
        connectXtream,
        connectM3uUrl,
        connectM3uFile,
        loadOpenTestPlaylist,
        openSavedProfile,
        refreshCurrentProfile,
        deleteProfile,
        logoutToProfiles,
        loadShortEpgForChannel,
        getNowAndNext,
        deviceIdentity,
        firebaseUser,
        authReady,
        macDevice,
        macSnapshotReady,
        macExpired,
        macExpiresAt,
        macRevokedNotice,
        clearMacRevokedNotice: () => setMacRevokedNotice(null),
        signInPanel,
        signOutPanel,
        connectMacPlaylist,
        t,
      }}
    >
      {children}
    </SmartersContext.Provider>
  );
}

export function useSmarters() {
  const ctx = useContext(SmartersContext);
  if (!ctx) {
    throw new Error('useSmarters must be used inside SmartersProvider');
  }
  return ctx;
}
