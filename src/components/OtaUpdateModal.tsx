import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {
  checkForOtaUpdate,
  fetchRemoteOtaManifestDetailed,
  getInstalledAppVersion,
  startOtaDownloadAndInstall,
  type OtaProgressEvent,
  type OtaRemoteManifest,
  type OtaUpdateCheckResult,
} from '../services/otaUpdateService';

function formatMegabytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function triggerOtaUpdateModal() {
  window.dispatchEvent(new CustomEvent('smarters:open-ota'));
}

export function OtaUpdateModal({
  enabled,
  readyToDisplay,
}: {
  enabled: boolean;
  readyToDisplay: boolean;
}) {
  const [updateInfo, setUpdateInfo] = useState<OtaUpdateCheckResult | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualChecking, setManualChecking] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [latestManifest, setLatestManifest] = useState<OtaRemoteManifest | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [progressEvent, setProgressEvent] = useState<OtaProgressEvent>({
    status: 'idle',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    message: '',
  });

  const cleanupRef = useRef<(() => void) | null>(null);
  const primaryButtonRef = useRef<HTMLButtonElement | null>(null);

  const runManualCheck = useCallback(async () => {
    setManualOpen(true);
    setDismissed(false);
    setManualChecking(true);
    setManualError(null);
    setProgressEvent({
      status: 'idle',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: '',
    });

    try {
      const installed = getInstalledAppVersion();
      const {manifest: remote, error} = await fetchRemoteOtaManifestDetailed();
      if (!remote) {
        setManualError(
          error || 'Güncelleme sunucusuna ulaşılamadı. İnternet bağlantınızı kontrol edin.'
        );
        setLatestManifest(null);
        return;
      }
      setLatestManifest(remote);
      if (remote.versionCode > installed.versionCode) {
        setUpdateInfo({
          currentVersionCode: installed.versionCode,
          currentVersionName: installed.versionName,
          remote,
        });
      } else {
        setUpdateInfo(null);
      }
    } catch {
      setManualError('Güncelleme kontrol edilirken bir hata oluştu.');
    } finally {
      setManualChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const runSilentCheck = async () => {
      const result = await checkForOtaUpdate();
      if (!active) return;
      if (result) {
        setUpdateInfo(result);
        setLatestManifest(result.remote);
      }
    };

    void runSilentCheck().then(() => {
      // Retry once after 6s in case Android TV Wi-Fi was still connecting at cold boot
      retryTimer = setTimeout(() => {
        if (active) void runSilentCheck();
      }, 6000);
    });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runSilentCheck();
      }
    };

    const handleManualOpen = () => {
      void runManualCheck();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('smarters:open-ota', handleManualOpen);
    window.addEventListener('smarters:check-ota', handleManualOpen);

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('smarters:open-ota', handleManualOpen);
      window.removeEventListener('smarters:check-ota', handleManualOpen);
    };
  }, [enabled, runManualCheck]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const visible = Boolean(
    enabled && readyToDisplay && (manualOpen || (updateInfo && !dismissed))
  );
  const isDownloading = progressEvent.status === 'downloading';
  const isForced = Boolean(updateInfo?.remote.forceUpdate);
  const canDismiss = !isForced && !isDownloading;

  const closeModal = useCallback(() => {
    if (!canDismiss) return;
    setManualOpen(false);
    setDismissed(true);
  }, [canDismiss]);

  useEffect(() => {
    if (visible && !manualChecking) {
      const timer = setTimeout(() => {
        primaryButtonRef.current?.focus();
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [visible, manualChecking]);

  useTvBackHandler(() => {
    if (canDismiss) {
      closeModal();
    }
    return true;
  }, visible);

  if (!visible) {
    return null;
  }

  const installed = getInstalledAppVersion();
  const activeRemote = updateInfo?.remote || latestManifest;
  const hasNewUpdate = Boolean(updateInfo);

  const handleStartUpdate = (apkUrl: string) => {
    if (isDownloading) return;
    cleanupRef.current?.();
    setProgressEvent({
      status: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: 'Güncelleme indiriliyor...',
    });
    cleanupRef.current = startOtaDownloadAndInstall(apkUrl, (evt) => {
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
      <div className="relative w-full max-w-md rounded-2xl bg-[#0A0C0E] border border-[#D4B47C]/25 shadow-[0_24px_70px_-15px_rgba(27,73,87,0.55)] overflow-hidden">
        {/* Top GncrTv Accent Bar */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#1F5362] via-[#5A97A6] to-[#D4B47C]" />

        {canDismiss && (
          <button
            type="button"
            onClick={closeModal}
            aria-label="Kapat"
            className="tv-focus absolute right-4 top-5 p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="p-6 sm:p-7 space-y-5">
          {/* Header */}
          <div className="flex items-start gap-3.5 pr-6">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/45 flex items-center justify-center shadow-lg shrink-0">
              {manualChecking ? (
                <Loader2 className="w-6 h-6 text-[#E5CDA0] animate-spin" />
              ) : hasNewUpdate ? (
                <Sparkles className="w-6 h-6 text-[#E5CDA0]" />
              ) : (
                <CheckCircle2 className="w-6 h-6 text-[#E5CDA0]" />
              )}
            </div>
            <div>
              <h2
                id="ota-update-title"
                className="font-display text-xl font-bold text-white tracking-tight"
              >
                {manualChecking
                  ? 'Güncelleme Kontrol Ediliyor'
                  : hasNewUpdate
                    ? 'Yeni Güncelleme Var'
                    : 'Uygulama Güncelleme'}
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                {manualChecking
                  ? 'GitHub sürüm bilgisi okunuyor...'
                  : hasNewUpdate
                    ? 'Uygulamanın daha yeni bir sürümü yayınlandı.'
                    : manualError
                      ? 'Sürüm bilgisi alınamadı.'
                      : 'Uygulamanız şu anda en güncel sürümde.'}
              </p>
            </div>
          </div>

          {/* Version Comparison Strip */}
          {!manualChecking && (
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-black border border-white/10 p-3.5">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Mevcut Sürüm
                </div>
                <div className="mt-0.5 font-mono tabular-nums text-sm font-semibold text-slate-300">
                  v{installed.versionName}{' '}
                  <span className="text-slate-500">({installed.versionCode})</span>
                </div>
              </div>
              <div className="border-l border-white/10 pl-3">
                <div className="text-[11px] uppercase tracking-wider text-[#D4B47C]">
                  {hasNewUpdate ? 'Yeni Sürüm' : 'Sunucu Sürümü'}
                </div>
                <div className="mt-0.5 font-mono tabular-nums text-sm font-bold text-white">
                  {activeRemote ? (
                    <>
                      v{activeRemote.versionName}{' '}
                      <span className="text-[#E5CDA0]">({activeRemote.versionCode})</span>
                    </>
                  ) : (
                    <span className="text-slate-500">—</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Optional Release Notes */}
          {!manualChecking && activeRemote?.releaseNotes && (
            <div className="rounded-xl bg-[#111111] border border-white/10 px-4 py-3 text-xs sm:text-sm text-slate-300 leading-relaxed">
              {activeRemote.releaseNotes}
            </div>
          )}

          {/* Manual Check Error */}
          {!manualChecking && manualError && (
            <div className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{manualError}</span>
            </div>
          )}

          {/* Live Download Progress */}
          {(progressEvent.status === 'downloading' || progressEvent.status === 'downloaded') && (
            <div className="space-y-2 rounded-xl bg-black border border-[#4E8898]/40 p-4">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="inline-flex items-center gap-2 text-[#E5CDA0]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {progressEvent.message || 'Güncelleme indiriliyor...'}
                </span>
                <span className="font-mono tabular-nums text-white font-semibold">
                  %{progressEvent.progress}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#286575] via-[#5A97A6] to-[#D4B47C] transition-all duration-200"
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

          {/* Download Error Notice */}
          {progressEvent.status === 'error' && (
            <div className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{progressEvent.message || 'Güncelleme indirilirken bir hata oluştu.'}</span>
            </div>
          )}

          {/* Actions */}
          {!manualChecking && (
            <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
              {canDismiss && (
                <button
                  type="button"
                  onClick={closeModal}
                  className="tv-focus px-4 py-2.5 rounded-xl bg-[#161616] hover:bg-white/10 border border-white/10 text-sm font-medium text-slate-300 transition-colors cursor-pointer"
                >
                  {hasNewUpdate ? 'Daha Sonra' : 'Kapat'}
                </button>
              )}

              {activeRemote ? (
                <button
                  ref={primaryButtonRef}
                  type="button"
                  disabled={isDownloading}
                  onClick={() => handleStartUpdate(activeRemote.apkUrl)}
                  className="tv-focus inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/45 disabled:opacity-60 text-white text-sm font-semibold shadow-[0_10px_28px_-10px_rgba(40,101,117,0.75)] transition-all cursor-pointer"
                >
                  {isDownloading ? (
                    <>
                      <Loader2 className="w-4 h-4 text-[#E5CDA0] animate-spin" />
                      İndiriliyor...
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4 text-[#E5CDA0]" />
                      {progressEvent.status === 'error'
                        ? 'Tekrar Dene'
                        : hasNewUpdate
                          ? 'Şimdi Güncelle'
                          : 'APK Yeniden İndir'}
                    </>
                  )}
                </button>
              ) : (
                <button
                  ref={primaryButtonRef}
                  type="button"
                  onClick={() => void runManualCheck()}
                  className="tv-focus inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/45 text-white text-sm font-semibold shadow-lg transition-all cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 text-[#E5CDA0]" />
                  Tekrar Kontrol Et
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
