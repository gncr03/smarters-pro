import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {
  checkForOtaUpdate,
  startOtaDownloadAndInstall,
  type OtaProgressEvent,
  type OtaUpdateCheckResult,
} from '../services/otaUpdateService';

function formatMegabytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function OtaUpdateModal({
  enabled,
  readyToDisplay,
}: {
  enabled: boolean;
  readyToDisplay: boolean;
}) {
  const [updateInfo, setUpdateInfo] = useState<OtaUpdateCheckResult | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [progressEvent, setProgressEvent] = useState<OtaProgressEvent>({
    status: 'idle',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    message: '',
  });

  const cleanupRef = useRef<(() => void) | null>(null);
  const updateButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const runCheck = async (forceReopen = false) => {
      const result = await checkForOtaUpdate();
      if (!active) return;
      if (result) {
        setUpdateInfo(result);
        if (forceReopen) {
          setDismissed(false);
        }
      }
    };

    void runCheck(false).then(() => {
      // Retry once after 6s in case Android TV Wi-Fi was still connecting at cold boot
      retryTimer = setTimeout(() => {
        if (active) void runCheck(false);
      }, 6000);
    });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runCheck(false);
      }
    };

    const handleManualTrigger = () => {
      void runCheck(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('smarters:check-ota', handleManualTrigger);

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('smarters:check-ota', handleManualTrigger);
    };
  }, [enabled]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const visible = Boolean(enabled && readyToDisplay && updateInfo && !dismissed);
  const isDownloading = progressEvent.status === 'downloading';
  const canDismiss = Boolean(updateInfo && !updateInfo.remote.forceUpdate && !isDownloading);

  useEffect(() => {
    if (visible) {
      const timer = setTimeout(() => {
        updateButtonRef.current?.focus();
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [visible]);

  useTvBackHandler(() => {
    if (canDismiss) {
      setDismissed(true);
    }
    return true;
  }, visible);

  if (!visible || !updateInfo) {
    return null;
  }

  const handleStartUpdate = () => {
    if (isDownloading) return;
    cleanupRef.current?.();
    setProgressEvent({
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: 'Güncelleme indiriliyor...',
    });
    cleanupRef.current = startOtaDownloadAndInstall(updateInfo.remote.apkUrl, (evt) => {
      setProgressEvent(evt);
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ota-update-title"
      className="fixed inset-0 z-[90] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
    >
      <div className="relative w-full max-w-md rounded-2xl bg-[#0A0A0A] border border-white/15 shadow-[0_24px_70px_-15px_rgba(124,58,237,0.55)] overflow-hidden">
        {/* Top Logo-Matched Neon Accent Bar */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#00B4FF] via-[#7C3AED] to-[#F43F9E]" />

        {canDismiss && (
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Kapat"
            className="tv-focus absolute right-4 top-5 p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="p-6 sm:p-7 space-y-5">
          {/* Header */}
          <div className="flex items-start gap-3.5 pr-6">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#2563EB] via-[#7C3AED] to-[#D926B8] flex items-center justify-center shadow-lg shrink-0">
              <Sparkles className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2
                id="ota-update-title"
                className="font-display text-xl font-bold text-white tracking-tight"
              >
                Yeni Güncelleme Var
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Uygulamanın daha yeni bir sürümü yayınlandı.
              </p>
            </div>
          </div>

          {/* Version Comparison Strip */}
          <div className="grid grid-cols-2 gap-3 rounded-xl bg-black border border-white/10 p-3.5">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Mevcut Sürüm
              </div>
              <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-slate-300">
                v{updateInfo.currentVersionName}{' '}
                <span className="text-slate-500">({updateInfo.currentVersionCode})</span>
              </div>
            </div>
            <div className="border-l border-white/10 pl-3">
              <div className="text-[11px] uppercase tracking-wider text-fuchsia-400">
                Yeni Sürüm
              </div>
              <div className="mt-0.5 font-mono tabular-nums text-sm font-bold text-white">
                v{updateInfo.remote.versionName}{' '}
                <span className="text-fuchsia-300">({updateInfo.remote.versionCode})</span>
              </div>
            </div>
          </div>

          {/* Optional Release Notes */}
          {updateInfo.remote.releaseNotes && (
            <div className="rounded-xl bg-[#111111] border border-white/10 px-4 py-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
              {updateInfo.remote.releaseNotes}
            </div>
          )}

          {/* Live Download Progress */}
          {(progressEvent.status === 'downloading' || progressEvent.status === 'downloaded') && (
            <div className="space-y-2 rounded-xl bg-black border border-violet-500/30 p-4">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="inline-flex items-center gap-2 text-violet-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {progressEvent.message || 'Güncelleme indiriliyor...'}
                </span>
                <span className="font-mono tabular-nums text-white font-semibold">
                  %{progressEvent.progress}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#00B4FF] via-[#7C3AED] to-[#F43F9E] transition-all duration-200"
                  style={{width: `${Math.max(4, progressEvent.progress)}%`}}
                />
              </div>
              {progressEvent.downloadedBytes > 0 && (
                <div className="text-[11px] font-mono tabular-nums text-slate-400 text-right">
                  {formatMegabytes(progressEvent.downloadedBytes)}
                  {progressEvent.totalBytes > 0
                    ? ` / ${formatMegabytes(progressEvent.totalBytes)}`
                    : ''}
                </div>
              )}
            </div>
          )}

          {/* Permission Required Notice */}
          {progressEvent.status === 'permission_required' && (
            <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                {progressEvent.message ||
                  'Kurulum için açılan ayarlar ekranından bu uygulama için bilinmeyen kaynaklardan yükleme iznini açın.'}
              </span>
            </div>
          )}

          {/* Installer Launched Notice */}
          {progressEvent.status === 'installing' && (
            <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-200 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{progressEvent.message || 'APK kurulum ekranı açılıyor...'}</span>
            </div>
          )}

          {/* Error Notice */}
          {progressEvent.status === 'error' && (
            <div className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{progressEvent.message || 'Güncelleme indirilirken bir hata oluştu.'}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-1">
            {canDismiss && (
              <button
                type="button"
                onClick={() => setDismissed(true)}
                className="tv-focus px-4 py-2.5 rounded-xl bg-[#161616] hover:bg-white/10 border border-white/10 text-sm font-medium text-slate-300 transition-colors cursor-pointer"
              >
                Daha Sonra
              </button>
            )}

            <button
              ref={updateButtonRef}
              type="button"
              disabled={isDownloading}
              onClick={handleStartUpdate}
              className="tv-focus inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] via-[#7C3AED] to-[#D926B8] hover:brightness-110 disabled:opacity-60 text-white text-sm font-semibold shadow-[0_10px_28px_-8px_rgba(124,58,237,0.8)] transition-all cursor-pointer"
            >
              {isDownloading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  İndiriliyor...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  {progressEvent.status === 'error' ? 'Tekrar Dene' : 'Şimdi Güncelle'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
