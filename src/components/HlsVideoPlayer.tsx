import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {isAndroidTvNative, resolvePlayableUrl} from '../services/xtreamClient';
import type {ActivePlayerMedia, LiveChannel} from '../types/iptv';

type PlaybackStage = 'auto' | 'proxy' | 'alt_hls' | 'remux' | 'transcode';
type AspectMode = 'fill' | 'contain' | 'cover' | '16:9' | '4:3';

const ASPECT_LABELS: Record<AspectMode, string> = {
  fill: 'TAM DOLDUR',
  contain: 'ORİJİNAL',
  cover: 'KIRP',
  '16:9': '16:9',
  '4:3': '4:3',
};

// Remember IPTV origins that require server proxy so subsequent channel zaps skip failed CORS attempts
const proxyOriginCache = new Set<string>();
// Remember IPTV origins whose raw .ts streams timed out/failed so subsequent channel zaps open directly in fast HLS
const hlsPreferredOriginCache = new Set<string>();

function getOriginSafe(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function makeChannelKey(url: string): string {
  let hash = 0;
  for (let i = 0; i < url.length; i++) {
    hash = (hash * 31 + url.charCodeAt(i)) | 0;
  }
  return `ch_${Math.abs(hash)}`;
}

function isMixedContentUrl(url: string): boolean {
  return (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    /^http:\/\//i.test(url)
  );
}

interface HlsVideoPlayerProps {
  streamUrl: string;
  title: string;
  subtitle?: string;
  poster?: string;
  isLive?: boolean;
  muted?: boolean;
  autoPlay?: boolean;
  initialTimeSec?: number;
  aspectMode?: AspectMode;
  onProgress?: (currentTime: number, duration: number) => void;
  compact?: boolean;
  onPrevChannel?: () => void;
  onNextChannel?: () => void;
  className?: string;
}

export function HlsVideoPlayer({
  streamUrl,
  title,
  subtitle,
  poster,
  isLive = true,
  muted = false,
  autoPlay = true,
  initialTimeSec = 0,
  aspectMode: propAspectMode,
  onProgress,
  compact = false,
  onPrevChannel,
  onNextChannel,
  className = '',
}: HlsVideoPlayerProps) {
  const {settings, t} = useSmarters();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;

  // Bind stage explicitly to streamUrl so changing channels never triggers a stale-stage double load
  const [stageState, setStageState] = useState<{url: string; stage: PlaybackStage}>(() => ({
    url: streamUrl,
    stage: 'auto',
  }));
  const stage: PlaybackStage = stageState.url === streamUrl ? stageState.stage : 'auto';

  const setStageForCurrent = useCallback(
    (nextStage: PlaybackStage) => {
      setStageState({url: streamUrl, stage: nextStage});
    },
    [streamUrl]
  );

  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [isMuted, setIsMuted] = useState(muted);
  const [volume, setVolume] = useState(0.85);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [aspectMode, setAspectMode] = useState<AspectMode>(
    propAspectMode || (isLive ? 'fill' : settings.defaultAspectRatio)
  );
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const waitingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTimeRef = useRef<number>(0);
  const lastUiTimeUpdateRef = useRef<number>(0);
  const hasStartedRef = useRef<boolean>(false);
  const isBufferingRef = useRef<boolean>(true);
  const resumeOffsetRef = useRef<number>(initialTimeSec);
  const transcodeBaseStartRef = useRef<number>(0);
  const userPausedRef = useRef<boolean>(!autoPlay);
  const nativeRetryRef = useRef<{url: string; count: number}>({url: '', count: 0});
  const tsStallHistoryRef = useRef<{url: string; timestamps: number[]}>({
    url: '',
    timestamps: [],
  });

  useEffect(() => {
    resumeOffsetRef.current = initialTimeSec;
    transcodeBaseStartRef.current = 0;
    userPausedRef.current = !autoPlay;
    nativeRetryRef.current = {url: streamUrl, count: 0};
  }, [streamUrl, initialTimeSec, autoPlay]);

  const clearWaitingTimer = useCallback(() => {
    if (waitingTimerRef.current) {
      clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
  }, []);

  const isFullscreen = isNativeFullscreen || isCssFullscreen;

  useEffect(() => {
    setPosterFailed(false);
  }, [poster]);

  useEffect(() => {
    setIsMuted(muted);
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamUrl) return;

    let cancelled = false;
    clearWaitingTimer();
    lastTimeRef.current = 0;
    lastUiTimeUpdateRef.current = 0;
    hasStartedRef.current = false;
    isBufferingRef.current = true;
    setHasStarted(false);
    setIsBuffering(true);
    setErrorMsg(null);
    setStatusNotice(
      stage === 'remux'
        ? 'Ses/konteyner uyumluluğu hazırlanıyor...'
        : stage === 'transcode'
          ? 'Tarayıcı uyumlu H.264 akışına dönüştürülüyor...'
          : null
    );

    const teardownPlayers = () => {
      if (hlsRef.current) {
        hlsRef.current.stopLoad();
        hlsRef.current.detachMedia();
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.pause();
          mpegtsRef.current.unload();
          mpegtsRef.current.detachMediaElement();
          mpegtsRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        mpegtsRef.current = null;
      }
    };

    teardownPlayers();

    const nativeApp = isAndroidTvNative();
    const origin = getOriginSafe(streamUrl);
    const channelKey = !compact ? makeChannelKey(streamUrl) : undefined;
    // Skip doomed HTTP-inside-HTTPS direct attempts immediately so first channel zap is instant
    const mustUseProxy = !nativeApp && isMixedContentUrl(streamUrl);
    const shouldStartWithProxy =
      !nativeApp &&
      (mustUseProxy ||
        settings.useProxyForStreams ||
        stage === 'proxy' ||
        stage === 'alt_hls' ||
        (origin !== null && proxyOriginCache.has(origin)));

    const cleanLower = streamUrl.split('?')[0].toLowerCase();
    const isHlsUrl = cleanLower.endsWith('.m3u8') || cleanLower.includes('.m3u8');
    const isRawTsUrl = cleanLower.endsWith('.ts') || cleanLower.endsWith('.m2ts');
    const isAudioUrl = /\.(mp3|aac|ogg|oga|opus|m4a|flac|wav|weba)(\?.*)?$/i.test(streamUrl);
    const isUnsupportedWebVodContainer =
      !nativeApp &&
      !isLive &&
      /\.(avi|flv|wmv|vob|mpg|mpeg|m2ts|ts)(\?.*)?$/i.test(streamUrl);
    const canTryAltHls = isLive && isRawTsUrl && /\.ts(\?.*)?$/i.test(streamUrl);
    const preferFastHlsForOrigin =
      canTryAltHls && origin !== null && hlsPreferredOriginCache.has(origin);

    const activeStage: PlaybackStage =
      stage === 'auto' && isUnsupportedWebVodContainer ? 'remux' : stage;

    let effectiveUrl = '';
    let engine: 'hls' | 'mpegts' | 'native' = 'native';

    if (!nativeApp && (activeStage === 'remux' || activeStage === 'transcode')) {
      const startSec = !isLive ? Math.max(0, Math.floor(resumeOffsetRef.current || 0)) : 0;
      transcodeBaseStartRef.current = startSec;
      const startParam = startSec > 0 ? `&start=${startSec}` : '';
      const ckParam = channelKey ? `&ck=${encodeURIComponent(channelKey)}` : '';
      const liveParam = `&live=${isLive ? '1' : '0'}`;
      effectiveUrl = `/api/transcode?mode=${activeStage}&url=${encodeURIComponent(streamUrl)}${liveParam}${startParam}${ckParam}`;
      engine = 'native';
      if (activeStage === 'remux' && stage === 'auto') {
        setStatusNotice('Ses/konteyner uyumluluğu hazırlanıyor...');
      }
    } else if (isAudioUrl) {
      transcodeBaseStartRef.current = 0;
      effectiveUrl = resolvePlayableUrl(streamUrl, shouldStartWithProxy, channelKey);
      engine = 'native';
    } else if ((activeStage === 'alt_hls' || preferFastHlsForOrigin) && canTryAltHls) {
      transcodeBaseStartRef.current = 0;
      const hlsAltUrl = streamUrl.replace(/\.ts(\?.*)?$/i, '.m3u8$1');
      effectiveUrl = resolvePlayableUrl(hlsAltUrl, shouldStartWithProxy, channelKey);
      engine = Hls.isSupported() ? 'hls' : 'native';
    } else if (isRawTsUrl && isLive && mpegts.isSupported()) {
      transcodeBaseStartRef.current = 0;
      effectiveUrl = resolvePlayableUrl(streamUrl, shouldStartWithProxy, channelKey);
      engine = 'mpegts';
    } else if (!nativeApp && isRawTsUrl && isLive) {
      transcodeBaseStartRef.current = 0;
      const ckParam = channelKey ? `&ck=${encodeURIComponent(channelKey)}` : '';
      effectiveUrl = `/api/transcode?mode=remux&live=1&url=${encodeURIComponent(streamUrl)}${ckParam}`;
      engine = 'native';
    } else {
      transcodeBaseStartRef.current = 0;
      effectiveUrl = resolvePlayableUrl(streamUrl, shouldStartWithProxy, channelKey);
      engine = isHlsUrl && Hls.isSupported() ? 'hls' : 'native';
    }

    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReconnect = (delayMs = 500, resetStage = false) => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (!cancelled && !userPausedRef.current) {
          if (resetStage) {
            setStageForCurrent('auto');
          }
          setReloadNonce((n) => n + 1);
        }
      }, delayMs);
    };

    const advanceFallbackStage = () => {
      if (cancelled) return;
      if (nativeApp) {
        if (activeStage === 'auto' && canTryAltHls) {
          setStageForCurrent('alt_hls');
          return;
        }
        setIsBuffering(true);
        setStatusNotice('Yayın kesildi, otomatik yeniden bağlanıyor...');
        scheduleReconnect(2500, true);
        return;
      }

      const alreadyProxied = effectiveUrl.startsWith('/api/stream');
      if (activeStage === 'auto' && !alreadyProxied) {
        if (origin) proxyOriginCache.add(origin);
        setStageForCurrent('proxy');
        return;
      }

      if ((activeStage === 'auto' || activeStage === 'proxy') && canTryAltHls) {
        setStageForCurrent('alt_hls');
        return;
      }

      if (activeStage === 'auto' || activeStage === 'proxy' || activeStage === 'alt_hls') {
        setStageForCurrent('remux');
        return;
      }

      if (activeStage === 'remux') {
        setStageForCurrent('transcode');
        return;
      }

      // Never leave the screen dead: keep retrying gently in the background until stream/network recovers
      setIsBuffering(true);
      setStatusNotice('Bağlantı koptu, otomatik yeniden bağlanıyor...');
      setErrorMsg(null);
      scheduleReconnect(3000, true);
    };

    const tryPlay = () => {
      if (cancelled || !autoPlay) return;
      video.play().catch(() => {
        if (!cancelled) setIsPlaying(false);
      });
    };

    let mediaRecoveryAttempts = 0;
    let networkRecoveryAttempts = 0;
    let lastCheckedTime = -1;
    let lastBufferedEnd = -1;
    let seekGraceUntilMs = 0;
    let stalledMs = 0;
    let watchdogRecoveries = 0;

    // Unified fast anti-freeze watchdog: bridges dropped-packet buffer holes & recovers silent stalls automatically
    const watchdogTimer = window.setInterval(() => {
      if (cancelled || userPausedRef.current) {
        stalledMs = 0;
        lastCheckedTime = video.currentTime;
        return;
      }

      // Give VOD resume/timeline seeks time to fetch remote keyframe ranges without false "frozen" resets
      if (!isLive && (video.seeking || Date.now() < seekGraceUntilMs)) {
        stalledMs = 0;
        lastCheckedTime = video.currentTime;
        return;
      }

      // Auto-resume unexpected pauses (e.g. transient browser focus/audio interruption) while app is visible
      if (video.paused && hasStartedRef.current) {
        if (document.visibilityState === 'visible') {
          video.play().catch(() => {});
        }
        stalledMs += 800;
        if (stalledMs >= 4000) {
          stalledMs = 0;
          if (!isLive && video.currentTime > 1) {
            resumeOffsetRef.current = Math.floor(transcodeBaseStartRef.current + video.currentTime);
          }
          teardownPlayers();
          scheduleReconnect(400);
        }
        return;
      }

      if (!hasStartedRef.current) {
        stalledMs = 0;
        lastCheckedTime = video.currentTime;
        return;
      }

      const ct = video.currentTime;
      const buffered = video.buffered;

      // 1. Keep a generous live buffer cushion without runaway memory drift on MPEG-TS
      if (engine === 'mpegts' && isLive && buffered.length > 0) {
        const bufEnd = buffered.end(buffered.length - 1);
        if (bufEnd - ct > 34) {
          try {
            video.currentTime = Math.max(ct, bufEnd - 7);
          } catch {
            // Ignore seek failure
          }
          stalledMs = 0;
          lastCheckedTime = video.currentTime;
          return;
        }
      }

      // 2. Check if playback is advancing normally
      if (ct > lastCheckedTime + 0.05) {
        lastCheckedTime = ct;
        stalledMs = 0;
        if (buffered.length > 0) {
          lastBufferedEnd = buffered.end(buffered.length - 1);
        }
        return;
      }

      // 2b. Never falsely kill VOD movies/series while the browser is actively downloading new buffer data
      if (!isLive && buffered.length > 0) {
        const currentBufEnd = buffered.end(buffered.length - 1);
        if (currentBufEnd > lastBufferedEnd + 0.35) {
          lastBufferedEnd = currentBufEnd;
          stalledMs = 0;
          return;
        }
      }

      stalledMs += 800;

      // 3. Micro-gap auto-jump: if a dropped packet left a small hole in video.buffered, hop right over it
      if (stalledMs >= 1600 && buffered.length > 0) {
        for (let i = 0; i < buffered.length; i++) {
          const bStart = buffered.start(i);
          const bEnd = buffered.end(i);
          if (bStart > ct + 0.04 && bStart - ct < 10 && bEnd > bStart + 0.2) {
            try {
              video.currentTime = bStart + 0.08;
              video.play().catch(() => {});
              stalledMs = 0;
              lastCheckedTime = video.currentTime;
              return;
            } catch {
              // Fall through to deeper recovery
            }
          }
        }
      }

      // 4. Mid-stall gentle recovery (3.2s frozen)
      if (stalledMs >= 3200 && stalledMs < 5600) {
        if (engine === 'hls' && hlsRef.current && watchdogRecoveries < 2) {
          watchdogRecoveries++;
          if (watchdogRecoveries === 1) {
            hlsRef.current.startLoad();
          } else {
            hlsRef.current.recoverMediaError();
          }
          video.play().catch(() => {});
          return;
        }

        if (engine === 'mpegts' && buffered.length > 0) {
          const bufEnd = buffered.end(buffered.length - 1);
          if (bufEnd - ct > 0.8) {
            try {
              video.currentTime = Math.max(ct + 0.2, bufEnd - 2.0);
              video.play().catch(() => {});
              stalledMs = 1600;
              return;
            } catch {
              // Fall through to full reconnect
            }
          }
        }
      }

      // 5. Hard stall recovery (6.4s on live MPEG-TS, 8s on live HLS/native, 15s on VOD movies/series)
      const hardThreshold = !isLive ? 15000 : engine === 'mpegts' ? 6400 : 8000;
      if (stalledMs >= hardThreshold) {
        stalledMs = 0;
        setStatusNotice('Yayın dondu, otomatik devam ediliyor...');

        if (engine === 'mpegts') {
          const now = Date.now();
          const prev =
            tsStallHistoryRef.current.url === streamUrl
              ? tsStallHistoryRef.current.timestamps.filter((ts) => now - ts < 90000)
              : [];
          prev.push(now);
          tsStallHistoryRef.current = {url: streamUrl, timestamps: prev};

          // If raw TS keeps stalling twice in 90s, auto-upgrade to buffered HLS for stutter-free viewing
          if (prev.length >= 2 && canTryAltHls) {
            teardownPlayers();
            setStageForCurrent('alt_hls');
            return;
          }

          teardownPlayers();
          scheduleReconnect(400);
          return;
        }

        if (engine === 'hls' && hlsRef.current) {
          if (watchdogRecoveries < 3) {
            watchdogRecoveries++;
            hlsRef.current.stopLoad();
            hlsRef.current.startLoad(-1);
            video.play().catch(() => {});
          } else {
            teardownPlayers();
            scheduleReconnect(450);
          }
          return;
        }

        if (engine === 'native') {
          if (isLive) {
            scheduleReconnect(450);
          } else if (buffered.length > 0 && buffered.end(buffered.length - 1) > ct + 0.4) {
            try {
              video.currentTime = ct + 0.25;
              video.play().catch(() => {});
            } catch {
              // Ignore seek failure
            }
          } else {
            resumeOffsetRef.current = Math.floor(transcodeBaseStartRef.current + ct);
            scheduleReconnect(500);
          }
        }
      }
    }, 800);

    // Startup booster: jump past IPTV PTS-0 offsets and gracefully fail over stuck initial loads
    const startTsMs = Date.now();
    const startupPollTimer = window.setInterval(() => {
      if (cancelled || hasStartedRef.current) {
        window.clearInterval(startupPollTimer);
        return;
      }

      const buffered = video.buffered;
      if (buffered.length > 0) {
        const bStart = buffered.start(0);
        const bEnd = buffered.end(0);
        if (bEnd > bStart + 0.05) {
          if (video.currentTime < bStart - 0.02 || video.currentTime === 0) {
            try {
              video.currentTime = bStart + 0.04;
            } catch {
              // Ignore seek before metadata ready
            }
          }
          tryPlay();
        }
      }

      const elapsedMs = Date.now() - startTsMs;

      // Only fail over stuck raw .ts if zero data has arrived after 7.5s
      if (
        isLive &&
        engine === 'mpegts' &&
        canTryAltHls &&
        elapsedMs >= 7500 &&
        buffered.length === 0 &&
        video.readyState < 2
      ) {
        window.clearInterval(startupPollTimer);
        if (origin) hlsPreferredOriginCache.add(origin);
        teardownPlayers();
        setStageForCurrent('alt_hls');
        return;
      }

      // Escalate hung Web VOD native/remux streams automatically so movies never spin forever
      if (
        !nativeApp &&
        !isLive &&
        engine === 'native' &&
        activeStage !== 'transcode' &&
        buffered.length === 0 &&
        video.readyState < 2
      ) {
        const vodTimeout = activeStage === 'remux' ? 18000 : 10000;
        if (elapsedMs >= vodTimeout) {
          window.clearInterval(startupPollTimer);
          advanceFallbackStage();
        }
      }
    }, 220);

    if (engine === 'mpegts') {
      const player = mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive: true,
          url: effectiveUrl,
        },
        {
          enableWorker: false,
          // Smooth 256 KB stash buffer absorbs live IPTV & sports network jitter smoothly
          enableStashBuffer: true,
          stashInitialSize: 256 * 1024,
          liveBufferLatencyChasing: false,
          lazyLoad: false,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 30,
          autoCleanupMinBackwardDuration: 15,
          fixAudioTimestampGap: true,
          accurateSeek: false,
          reuseRedirectedURL: true,
        }
      );
      mpegtsRef.current = player;
      player.attachMediaElement(video);
      player.load();
      tryPlay();

      const onFirstFrame = () => {
        if (cancelled) return;
        window.clearInterval(startupPollTimer);
        clearWaitingTimer();
        hasStartedRef.current = true;
        isBufferingRef.current = false;
        setHasStarted(true);
        setIsBuffering(false);
        setStatusNotice(null);
        tryPlay();
      };
      video.addEventListener('loadeddata', onFirstFrame, {once: true});
      video.addEventListener('canplay', onFirstFrame, {once: true});
      video.addEventListener('playing', onFirstFrame, {once: true});

      player.on(mpegts.Events.ERROR, () => {
        if (cancelled) return;
        window.clearInterval(startupPollTimer);
        // If stream already started and dropped mid-playback, retry with gentle backoff or upgrade to buffered HLS
        if (hasStartedRef.current) {
          const now = Date.now();
          const prev =
            tsStallHistoryRef.current.url === streamUrl
              ? tsStallHistoryRef.current.timestamps.filter((ts) => now - ts < 90000)
              : [];
          prev.push(now);
          tsStallHistoryRef.current = {url: streamUrl, timestamps: prev};

          if (prev.length >= 2 && canTryAltHls) {
            teardownPlayers();
            setStageForCurrent('alt_hls');
            return;
          }
          if (prev.length <= 2) {
            teardownPlayers();
            scheduleReconnect(650);
            return;
          }
        } else if (canTryAltHls && origin) {
          hlsPreferredOriginCache.add(origin);
        }
        teardownPlayers();
        advanceFallbackStage();
      });

      return () => {
        cancelled = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        window.clearInterval(startupPollTimer);
        window.clearInterval(watchdogTimer);
        clearWaitingTimer();
        video.removeEventListener('loadeddata', onFirstFrame);
        video.removeEventListener('canplay', onFirstFrame);
        video.removeEventListener('playing', onFirstFrame);
        teardownPlayers();
        video.pause();
        video.removeAttribute('src');
        video.load();
      };
    }

    if (engine === 'hls') {
      const hls = new Hls({
        enableWorker: true,
        // Resilient multi-segment cushion eliminates IPTV jitter & rebuffering loops on Web & Android TV
        progressive: true,
        lowLatencyMode: false,
        startLevel: -1,
        testBandwidth: false,
        abrEwmaDefaultEstimate: 5000000,
        startFragPrefetch: true,
        initialLiveManifestSize: 1,
        liveSyncDurationCount: 4,
        liveMaxLatencyDurationCount: 12,
        maxBufferLength: isLive ? 30 : 60,
        maxMaxBufferLength: isLive ? 60 : 120,
        backBufferLength: isLive ? 20 : 35,
        maxBufferHole: 1.5,
        maxStarvationDelay: 4.0,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.25,
        nudgeMaxRetry: 10,
        manifestLoadingTimeOut: 14000,
        manifestLoadingMaxRetry: 6,
        manifestLoadingRetryDelay: 500,
        levelLoadingTimeOut: 14000,
        levelLoadingMaxRetry: 6,
        levelLoadingRetryDelay: 500,
        fragLoadingTimeOut: 22000,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 500,
      });

      hlsRef.current = hls;
      hls.loadSource(effectiveUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        const seekTarget = resumeOffsetRef.current || initialTimeSec;
        if (seekTarget > 0 && !isLive) {
          seekGraceUntilMs = Date.now() + 12000;
          video.currentTime = seekTarget;
        }
        tryPlay();
      });

      hls.on(Hls.Events.BUFFER_APPENDED, () => {
        if (!cancelled) {
          isBufferingRef.current = false;
          setIsBuffering(false);
          setStatusNotice(null);
          if (!hasStartedRef.current) {
            tryPlay();
          }
        }
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          const maxNetRetries = hasStartedRef.current ? 6 : 3;
          if (networkRecoveryAttempts < maxNetRetries) {
            networkRecoveryAttempts++;
            const delay = Math.min(2500, 450 * networkRecoveryAttempts);
            window.setTimeout(() => {
              if (!cancelled && hlsRef.current === hls) {
                hls.startLoad();
              }
            }, delay);
            return;
          }
          teardownPlayers();
          advanceFallbackStage();
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (mediaRecoveryAttempts < 4) {
            mediaRecoveryAttempts++;
            if (mediaRecoveryAttempts === 2) {
              hls.swapAudioCodec();
            }
            hls.recoverMediaError();
            return;
          }
          teardownPlayers();
          advanceFallbackStage();
          return;
        }

        teardownPlayers();
        advanceFallbackStage();
      });

      return () => {
        cancelled = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        window.clearInterval(startupPollTimer);
        window.clearInterval(watchdogTimer);
        teardownPlayers();
        video.pause();
        video.removeAttribute('src');
        video.load();
      };
    }

    // Native HTML5 playback (MP4, MKV, WebM, Radio audio streams, Safari HLS, or ffmpeg fragmented MP4)
    video.pause();
    video.src = effectiveUrl;
    video.load();

    const onCanPlay = () => {
      if (cancelled) return;
      window.clearInterval(startupPollTimer);
      isBufferingRef.current = false;
      setIsBuffering(false);
      setStatusNotice(null);
      const seekTarget = resumeOffsetRef.current || initialTimeSec;
      if (seekTarget > 0 && !isLive && activeStage !== 'remux' && activeStage !== 'transcode') {
        try {
          const safeTarget =
            Number.isFinite(video.duration) && video.duration > 10
              ? Math.min(seekTarget, video.duration - 5)
              : seekTarget;
          if (safeTarget > 1) {
            seekGraceUntilMs = Date.now() + 12000;
            video.currentTime = safeTarget;
          }
        } catch {
          // Ignore seek before ready
        }
      }
      tryPlay();
    };

    const onError = () => {
      if (cancelled) return;
      window.clearInterval(startupPollTimer);

      // If resuming a VOD movie failed before starting (e.g. server rejected byte-range seek), open cleanly from 00:00
      if (!isLive && !hasStartedRef.current && resumeOffsetRef.current > 0) {
        const currentCount =
          nativeRetryRef.current.url === streamUrl ? nativeRetryRef.current.count : 0;
        if (currentCount === 0) {
          nativeRetryRef.current = {url: streamUrl, count: 1};
          resumeOffsetRef.current = 0;
          scheduleReconnect(400);
          return;
        }
      }

      // Mid-stream drop recovery for Movies and Radio: seamlessly resume instead of showing error screen
      if (hasStartedRef.current) {
        const currentCount =
          nativeRetryRef.current.url === streamUrl ? nativeRetryRef.current.count : 0;
        if (currentCount < 2) {
          nativeRetryRef.current = {url: streamUrl, count: currentCount + 1};
          if (!isLive && video.currentTime > 1) {
            resumeOffsetRef.current = Math.floor(transcodeBaseStartRef.current + video.currentTime);
          }
          scheduleReconnect(800);
          return;
        }
      }

      advanceFallbackStage();
    };

    video.addEventListener('canplay', onCanPlay, {once: true});
    video.addEventListener('error', onError, {once: true});

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      window.clearInterval(startupPollTimer);
      window.clearInterval(watchdogTimer);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    streamUrl,
    stage,
    reloadNonce,
    compact,
    settings.useProxyForStreams,
    autoPlay,
    isLive,
    initialTimeSec,
    setStageForCurrent,
    clearWaitingTimer,
    t,
  ]);

  useEffect(() => {
    const onFsChange = () => {
      setIsNativeFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useTvBackHandler(() => {
    setIsCssFullscreen(false);
    return true;
  }, isCssFullscreen);

  // Instant auto-resume when network returns or browser tab/window returns to foreground
  useEffect(() => {
    const handleOnline = () => {
      if (userPausedRef.current) return;
      const v = videoRef.current;
      if (!v || v.paused || isBufferingRef.current || errorMsg) {
        if (v && !isLive && v.currentTime > 1) {
          resumeOffsetRef.current = Math.floor(transcodeBaseStartRef.current + v.currentTime);
        }
        setStageForCurrent('auto');
        setReloadNonce((n) => n + 1);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible' || userPausedRef.current) return;
      const v = videoRef.current;
      if (!v) return;
      if (errorMsg) {
        setStageForCurrent('auto');
        setReloadNonce((n) => n + 1);
      } else if (v.paused) {
        v.play().catch(() => {
          setReloadNonce((n) => n + 1);
        });
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [errorMsg, isLive, setStageForCurrent]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      userPausedRef.current = false;
      v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      userPausedRef.current = true;
      v.pause();
      setIsPlaying(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const next = !isMuted;
    v.muted = next;
    setIsMuted(next);
  }, [isMuted]);

  const handleVolumeChange = (val: number) => {
    setVolume(val);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
      setIsMuted(val === 0);
    }
  };

  const skipSeconds = (delta: number) => {
    const v = videoRef.current;
    if (!v || isLive) return;
    if (Number.isFinite(v.duration) && v.duration > 0) {
      v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
    }
  };

  const cycleAspect = () => {
    const order: AspectMode[] = ['fill', 'cover', 'contain', '16:9', '4:3'];
    const idx = order.indexOf(aspectMode);
    setAspectMode(order[(idx + 1) % order.length]);
  };

  const cycleSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2, 0.75];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  // Zero-pause instant fullscreen: keeps the exact same <video> element playing without remounting!
  const toggleContainerFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;

    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {});
      setIsCssFullscreen(false);
      return;
    }

    if (isCssFullscreen) {
      setIsCssFullscreen(false);
      return;
    }

    if (typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        setIsCssFullscreen(true);
      });
    } else {
      setIsCssFullscreen(true);
    }
  }, [isCssFullscreen]);

  const formatTime = (sec: number) => {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };

  const videoObjectClass =
    aspectMode === 'fill'
      ? 'object-fill w-full h-full'
      : aspectMode === 'cover'
        ? 'object-cover w-full h-full'
        : aspectMode === '16:9'
          ? 'object-fill aspect-video max-h-full max-w-full'
          : aspectMode === '4:3'
            ? 'object-fill aspect-[4/3] max-h-full max-w-full'
            : 'object-contain w-full h-full';

  return (
    <div
      ref={containerRef}
      className={`group bg-black overflow-hidden flex items-center justify-center select-none ${
        isCssFullscreen ? 'fixed inset-0 z-50 w-screen h-screen' : `relative ${className}`
      }`}
    >
      <video
        ref={videoRef}
        poster={isLive ? undefined : poster}
        playsInline
        preload="auto"
        muted={isMuted}
        onClick={togglePlay}
        onDoubleClick={toggleContainerFullscreen}
        onWaiting={() => {
          clearWaitingTimer();
          // Debounce mid-stream waiting events so brief network jitters never flash an overlay
          waitingTimerRef.current = setTimeout(() => {
            isBufferingRef.current = true;
            setIsBuffering(true);
          }, hasStartedRef.current ? 900 : 0);
        }}
        onCanPlay={() => {
          clearWaitingTimer();
          isBufferingRef.current = false;
          setIsBuffering(false);
          setStatusNotice(null);
        }}
        onPlaying={() => {
          clearWaitingTimer();
          hasStartedRef.current = true;
          isBufferingRef.current = false;
          setHasStarted(true);
          setIsBuffering(false);
          setStatusNotice(null);
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          if (userPausedRef.current) return;
          const v = videoRef.current;
          if (isLive) {
            setStatusNotice('Yayın kesildi, otomatik devam ediliyor...');
            setReloadNonce((n) => n + 1);
          } else if (v && Number.isFinite(v.duration) && v.duration > 30 && v.currentTime < v.duration - 12) {
            resumeOffsetRef.current = Math.floor(transcodeBaseStartRef.current + v.currentTime);
            setStatusNotice('Yayın kesildi, kaldığı yerden devam ediliyor...');
            setReloadNonce((n) => n + 1);
          }
        }}
        onTimeUpdate={() => {
          const v = videoRef.current;
          if (!v) return;
          if (v.currentTime !== lastTimeRef.current && v.currentTime > 0) {
            lastTimeRef.current = v.currentTime;
            clearWaitingTimer();
            if (!hasStartedRef.current) {
              hasStartedRef.current = true;
              setHasStarted(true);
            }
            if (isBufferingRef.current) {
              isBufferingRef.current = false;
              setIsBuffering(false);
              setStatusNotice(null);
            }
          }
          // Skip frequent React re-renders during Live TV; throttle VOD timeline updates to 500ms
          if (!isLive) {
            if (v.currentTime > 1) {
              resumeOffsetRef.current = Math.floor(transcodeBaseStartRef.current + v.currentTime);
            }
            const now = Date.now();
            if (now - lastUiTimeUpdateRef.current >= 500) {
              lastUiTimeUpdateRef.current = now;
              setCurrentTime(v.currentTime);
              setDuration(Number.isFinite(v.duration) ? v.duration : 0);
            }
          }
          if (onProgressRef.current && v.currentTime > 0) {
            onProgressRef.current(
              transcodeBaseStartRef.current + v.currentTime,
              Number.isFinite(v.duration) ? v.duration : 0
            );
          }
        }}
        className={`cursor-pointer ${videoObjectClass}`}
      />

      {/* Top Gradient Title Overlay */}
      {(!compact || isFullscreen) && (
        <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/80 via-black/30 to-transparent p-4 flex items-start justify-between gap-4 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">{title}</div>
            {subtitle && <div className="text-xs text-slate-300 truncate">{subtitle}</div>}
          </div>
          {isCssFullscreen && (
            <button
              type="button"
              onClick={() => setIsCssFullscreen(false)}
              className="pointer-events-auto p-2 rounded-lg bg-black/70 hover:bg-rose-600 text-white cursor-pointer"
              aria-label="Tam Ekrandan Çık"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Initial Channel Load Overlay vs Subtle Mid-Stream Rebuffer Spinner */}
      {isBuffering && !errorMsg && (
        hasStarted ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="p-3 rounded-full bg-black/55 backdrop-blur-sm">
              <div className="w-7 h-7 rounded-full border-2 border-[#D4B47C]/25 border-t-[#D4B47C] animate-spin" />
            </div>
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/85 gap-3 px-4 text-center">
            {isLive && poster && !posterFailed && (
              <div className="w-16 h-16 rounded-2xl bg-white/95 p-2 shadow-xl flex items-center justify-center">
                <img
                  src={poster}
                  alt={title}
                  referrerPolicy="no-referrer"
                  onError={() => setPosterFailed(true)}
                  className="max-w-full max-h-full object-contain"
                />
              </div>
            )}
            <div className="w-8 h-8 rounded-full border-2 border-[#D4B47C]/25 border-t-[#D4B47C] animate-spin" />
            {statusNotice && (
              <span className="text-xs font-medium text-slate-200 bg-black/80 px-3 py-1.5 rounded-lg border border-white/10">
                {statusNotice}
              </span>
            )}
          </div>
        )
      )}

      {/* Error State with Multi-Mode Recovery */}
      {errorMsg && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 p-6 text-center gap-3">
          <p className="text-sm text-slate-200 max-w-md">{errorMsg}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (isAndroidTvNative()) {
                  setStageForCurrent('auto');
                  setReloadNonce((n) => n + 1);
                } else {
                  setStageForCurrent('proxy');
                  setReloadNonce((n) => n + 1);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/40 text-white text-xs font-semibold transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#E5CDA0]" />
              {t('retryProxy')}
            </button>
            {!isAndroidTvNative() && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setStageForCurrent('remux');
                    setReloadNonce((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Hızlı Remux
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStageForCurrent('transcode');
                    setReloadNonce((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  H.264 Uyumlu Mod
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom Controls Bar */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pt-8 pb-3 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
        {!isLive && duration > 0 && (
          <div className="mb-2.5 flex items-center gap-3">
            <span className="text-xs font-mono tabular-nums text-slate-300">
              {formatTime(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration}
              value={currentTime}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (videoRef.current) videoRef.current.currentTime = val;
                setCurrentTime(val);
              }}
              className="flex-1 h-1.5 accent-[#D4B47C] cursor-pointer"
            />
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {formatTime(duration)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>

            {onPrevChannel && onNextChannel && (
              <>
                <button
                  type="button"
                  onClick={onPrevChannel}
                  aria-label="Önceki Kanal"
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
                >
                  <ChevronUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onNextChannel}
                  aria-label="Sonraki Kanal"
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </>
            )}

            {!isLive && !compact && (
              <>
                <button
                  type="button"
                  onClick={() => skipSeconds(-10)}
                  aria-label="-10s"
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => skipSeconds(10)}
                  aria-label="+10s"
                  className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? t('unmute') : t('mute')}
              className="p-2 rounded-lg hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {!compact && (
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className="w-20 h-1 accent-[#D4B47C] hidden sm:block cursor-pointer"
              />
            )}

            {isLive && (
              <span className="ml-1 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                CANLI
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isLive && !compact && (
              <button
                type="button"
                onClick={cycleSpeed}
                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-xs font-mono tabular-nums text-white cursor-pointer"
              >
                {playbackRate}x
              </button>
            )}
            {!compact && (
              <button
                type="button"
                onClick={cycleAspect}
                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
              >
                {ASPECT_LABELS[aspectMode]}
              </button>
            )}
            <button
              type="button"
              onClick={toggleContainerFullscreen}
              aria-label={t('fullscreen')}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CinemaOverlayPlayer({
  media,
  onClose,
}: {
  media: ActivePlayerMedia;
  onClose: () => void;
}) {
  const {recordWatchHistory, openPlayer} = useSmarters();
  const lastSavedRef = useRef(0);

  const channelList = media.channelList || [];
  const currentIdx = channelList.findIndex((c) => c.id === media.id);

  const switchChannel = useCallback(
    (delta: number) => {
      if (channelList.length === 0 || currentIdx === -1) return;
      const nextIdx = (currentIdx + delta + channelList.length) % channelList.length;
      const nextCh: LiveChannel = channelList[nextIdx];
      openPlayer({
        kind: 'live',
        id: nextCh.id,
        title: nextCh.name,
        subtitle: nextCh.categoryName,
        streamUrl: nextCh.streamUrl,
        poster: nextCh.logo,
        channelList,
      });
    },
    [channelList, currentIdx, openPlayer]
  );

  useTvBackHandler(() => {
    onClose();
    return true;
  }, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (channelList.length > 1 && (e.key === 'ChannelUp' || e.key === 'PageUp')) {
        e.preventDefault();
        switchChannel(-1);
      } else if (channelList.length > 1 && (e.key === 'ChannelDown' || e.key === 'PageDown')) {
        e.preventDefault();
        switchChannel(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [channelList.length, switchChannel]);

  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col">
      <div className="flex items-center justify-between px-6 py-3 bg-gradient-to-b from-black/90 to-transparent z-10">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white truncate">{media.title}</h2>
          {media.subtitle && (
            <p className="text-xs text-slate-400 truncate">{media.subtitle}</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {channelList.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => switchChannel(-1)}
                className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-white cursor-pointer"
                title="Önceki Kanal"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => switchChannel(1)}
                className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-white cursor-pointer"
                title="Sonraki Kanal"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-slate-800/80 hover:bg-rose-600 text-white transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        <HlsVideoPlayer
          streamUrl={media.streamUrl}
          title={media.title}
          subtitle={media.subtitle}
          poster={media.poster}
          isLive={media.kind === 'live'}
          initialTimeSec={media.initialTimeSec}
          onPrevChannel={channelList.length > 1 ? () => switchChannel(-1) : undefined}
          onNextChannel={channelList.length > 1 ? () => switchChannel(1) : undefined}
          className="w-full h-full"
          onProgress={(pos, dur) => {
            if (Date.now() - lastSavedRef.current > 5000) {
              lastSavedRef.current = Date.now();
              recordWatchHistory({
                id: media.id,
                kind: media.kind === 'catchup' ? 'live' : media.kind,
                title: media.title,
                subtitle: media.subtitle,
                poster: media.poster,
                streamUrl: media.streamUrl,
                positionSec: Math.floor(pos),
                durationSec: Math.floor(dur),
              });
            }
          }}
        />
      </div>
    </div>
  );
}
