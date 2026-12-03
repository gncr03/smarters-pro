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
  const waitingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTimeRef = useRef<number>(0);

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
    const canTryAltHls = isLive && isRawTsUrl && /\.ts(\?.*)?$/i.test(streamUrl);

    let effectiveUrl = '';
    let engine: 'hls' | 'mpegts' | 'native' = 'native';

    if (!nativeApp && (stage === 'remux' || stage === 'transcode')) {
      const startParam = !isLive && initialTimeSec > 0 ? `&start=${Math.floor(initialTimeSec)}` : '';
      const ckParam = channelKey ? `&ck=${encodeURIComponent(channelKey)}` : '';
      effectiveUrl = `/api/transcode?mode=${stage}&url=${encodeURIComponent(streamUrl)}${startParam}${ckParam}`;
      engine = 'native';
    } else if (stage === 'alt_hls' && canTryAltHls) {
      const hlsAltUrl = streamUrl.replace(/\.ts(\?.*)?$/i, '.m3u8$1');
      effectiveUrl = resolvePlayableUrl(hlsAltUrl, shouldStartWithProxy, channelKey);
      engine = Hls.isSupported() ? 'hls' : 'native';
    } else if (isRawTsUrl && isLive && mpegts.isSupported()) {
      // Sub-second raw MPEG-TS live streaming directly in browser MSE (zero HLS segment delay)
      effectiveUrl = resolvePlayableUrl(streamUrl, shouldStartWithProxy, channelKey);
      engine = 'mpegts';
    } else if (!nativeApp && isRawTsUrl && isLive) {
      const ckParam = channelKey ? `&ck=${encodeURIComponent(channelKey)}` : '';
      effectiveUrl = `/api/transcode?mode=remux&url=${encodeURIComponent(streamUrl)}${ckParam}`;
      engine = 'native';
    } else {
      effectiveUrl = resolvePlayableUrl(streamUrl, shouldStartWithProxy, channelKey);
      engine = isHlsUrl && Hls.isSupported() ? 'hls' : 'native';
    }

    const advanceFallbackStage = () => {
      if (cancelled) return;
      if (nativeApp) {
        if (stage === 'auto' && canTryAltHls) {
          setStageForCurrent('alt_hls');
          return;
        }
        setIsBuffering(false);
        setErrorMsg(t('playerError'));
        return;
      }

      const alreadyProxied = effectiveUrl.startsWith('/api/stream');
      if (stage === 'auto' && !alreadyProxied) {
        if (origin) proxyOriginCache.add(origin);
        setStageForCurrent('proxy');
        return;
      }

      if ((stage === 'auto' || stage === 'proxy') && canTryAltHls) {
        setStageForCurrent('alt_hls');
        return;
      }

      if (stage === 'auto' || stage === 'proxy' || stage === 'alt_hls') {
        setStageForCurrent('remux');
        return;
      }

      if (stage === 'remux') {
        setStageForCurrent('transcode');
        return;
      }

      setIsBuffering(false);
      setStatusNotice(null);
      setErrorMsg(t('playerError'));
    };

    const tryPlay = () => {
      if (cancelled || !autoPlay) return;
      video.play().catch(() => {
        if (!cancelled) setIsPlaying(false);
      });
    };

    let mediaRecoveryAttempts = 0;
    let networkRecoveryAttempts = 0;

    if (engine === 'mpegts') {
      const player = mpegts.createPlayer(
        {
          type: 'mpegts',
          isLive: true,
          url: effectiveUrl,
        },
        {
          enableWorker: false,
          // Keep stash buffer enabled and disable aggressive latency-chasing seeks to prevent 2-3s freeze loops
          enableStashBuffer: true,
          stashInitialSize: 128,
          liveBufferLatencyChasing: false,
          lazyLoad: false,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 18,
          autoCleanupMinBackwardDuration: 10,
          fixAudioTimestampGap: true,
          accurateSeek: false,
        }
      );
      mpegtsRef.current = player;
      player.attachMediaElement(video);
      player.load();
      tryPlay();

      const onFirstFrame = () => {
        if (cancelled) return;
        clearWaitingTimer();
        setHasStarted(true);
        setIsBuffering(false);
        setStatusNotice(null);
        tryPlay();
      };
      video.addEventListener('loadeddata', onFirstFrame, {once: true});

      player.on(mpegts.Events.ERROR, () => {
        if (cancelled) return;
        teardownPlayers();
        advanceFallbackStage();
      });

      return () => {
        cancelled = true;
        clearWaitingTimer();
        video.removeEventListener('loadeddata', onFirstFrame);
        teardownPlayers();
        video.pause();
        video.removeAttribute('src');
      };
    }

    if (engine === 'hls') {
      const hls = new Hls({
        enableWorker: true,
        // Progressive Fetch starts decoding immediately while maintaining a 2-segment edge buffer for stutter-free playback
        progressive: true,
        lowLatencyMode: false,
        startLevel: -1,
        startFragPrefetch: true,
        initialLiveManifestSize: 1,
        liveSyncDurationCount: 2,
        liveMaxLatencyDurationCount: 6,
        maxBufferLength: isLive ? 12 : 30,
        maxMaxBufferLength: isLive ? 24 : 60,
        backBufferLength: isLive ? 10 : 20,
        highBufferWatchdogPeriod: 2,
        nudgeMaxRetry: 5,
        manifestLoadingTimeOut: 7000,
        manifestLoadingMaxRetry: 2,
        levelLoadingTimeOut: 7000,
        fragLoadingTimeOut: 10000,
        fragLoadingMaxRetry: 3,
      });

      hlsRef.current = hls;
      hls.loadSource(effectiveUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        if (initialTimeSec > 0 && !isLive) {
          video.currentTime = initialTimeSec;
        }
        tryPlay();
      });

      hls.on(Hls.Events.BUFFER_APPENDED, () => {
        if (!cancelled) {
          setIsBuffering(false);
          setStatusNotice(null);
        }
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (networkRecoveryAttempts < 1 && effectiveUrl.startsWith('/api/stream')) {
            networkRecoveryAttempts++;
            hls.startLoad();
            return;
          }
          teardownPlayers();
          advanceFallbackStage();
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (mediaRecoveryAttempts < 2) {
            mediaRecoveryAttempts++;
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
        teardownPlayers();
        video.pause();
        video.removeAttribute('src');
      };
    }

    // Native HTML5 video playback (MP4, MKV, WebM, Safari HLS, or ffmpeg fragmented MP4)
    video.pause();
    video.src = effectiveUrl;
    video.load();

    const onCanPlay = () => {
      if (cancelled) return;
      setIsBuffering(false);
      setStatusNotice(null);
      if (initialTimeSec > 0 && !isLive && stage !== 'remux' && stage !== 'transcode') {
        try {
          video.currentTime = initialTimeSec;
        } catch {
          // Ignore seek before ready
        }
      }
      tryPlay();
    };

    const onError = () => {
      if (cancelled) return;
      advanceFallbackStage();
    };

    video.addEventListener('canplay', onCanPlay, {once: true});
    video.addEventListener('error', onError, {once: true});

    return () => {
      cancelled = true;
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    streamUrl,
    stage,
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

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setIsPlaying(true);
    } else {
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
            setIsBuffering(true);
          }, hasStarted ? 650 : 0);
        }}
        onCanPlay={() => {
          clearWaitingTimer();
          setIsBuffering(false);
          setStatusNotice(null);
        }}
        onPlaying={() => {
          clearWaitingTimer();
          setHasStarted(true);
          setIsBuffering(false);
          setStatusNotice(null);
          setIsPlaying(true);
        }}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={() => {
          const v = videoRef.current;
          if (!v) return;
          if (v.currentTime !== lastTimeRef.current && v.currentTime > 0) {
            lastTimeRef.current = v.currentTime;
            clearWaitingTimer();
            if (!hasStarted) setHasStarted(true);
            if (isBuffering) {
              setIsBuffering(false);
              setStatusNotice(null);
            }
          }
          setCurrentTime(v.currentTime);
          setDuration(Number.isFinite(v.duration) ? v.duration : 0);
          if (onProgressRef.current && v.currentTime > 0) {
            onProgressRef.current(v.currentTime, Number.isFinite(v.duration) ? v.duration : 0);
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
              <div className="w-7 h-7 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin" />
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
            <div className="w-8 h-8 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin" />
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
              onClick={() => setStageForCurrent('proxy')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t('retryProxy')}
            </button>
            {!isAndroidTvNative() && (
              <>
                <button
                  type="button"
                  onClick={() => setStageForCurrent('remux')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Hızlı Remux
                </button>
                <button
                  type="button"
                  onClick={() => setStageForCurrent('transcode')}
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
              className="flex-1 h-1.5 accent-sky-400 cursor-pointer"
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
                className="w-20 h-1 accent-sky-400 hidden sm:block cursor-pointer"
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
