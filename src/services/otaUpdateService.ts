export const OTA_VERSION_URL =
  'https://raw.githubusercontent.com/gncr03/smarters-pro/main/version.json';

export interface OtaRemoteManifest {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  releaseNotes?: string;
  forceUpdate?: boolean;
}

export interface OtaUpdateCheckResult {
  currentVersionCode: number;
  currentVersionName: string;
  remote: OtaRemoteManifest;
}

export type OtaDownloadStatus =
  | 'idle'
  | 'downloading'
  | 'downloaded'
  | 'permission_required'
  | 'installing'
  | 'error';

export interface OtaProgressEvent {
  status: OtaDownloadStatus;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
  message: string;
}

interface NativeSmartersOtaBridge {
  getAppVersionCode: () => number;
  getAppVersionName: () => string;
  canInstallPackages: () => boolean;
  downloadAndInstallApk: (apkUrl: string) => void;
}

declare global {
  interface Window {
    SmartersOta?: NativeSmartersOtaBridge;
    __SMARTERS_OTA_PROGRESS__?: (event: OtaProgressEvent) => void;
  }
}

export function isNativeOtaAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.SmartersOta?.downloadAndInstallApk === 'function'
  );
}

export function getInstalledAppVersion(): {
  versionCode: number;
  versionName: string;
} {
  if (
    typeof window !== 'undefined' &&
    typeof window.SmartersOta?.getAppVersionCode === 'function'
  ) {
    try {
      const code = Number(window.SmartersOta.getAppVersionCode());
      const name = String(window.SmartersOta.getAppVersionName?.() || '1.0.0');
      if (Number.isFinite(code) && code > 0) {
        return {versionCode: Math.floor(code), versionName: name};
      }
    } catch {
      // Fallback to build-time constants
    }
  }

  const envCode = Number(import.meta.env.VITE_APP_VERSION_CODE || 1);
  const envName = String(import.meta.env.VITE_APP_VERSION_NAME || '1.0.0');
  return {
    versionCode: Number.isFinite(envCode) && envCode > 0 ? Math.floor(envCode) : 1,
    versionName: envName,
  };
}

function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^https?:\/\/.+/i.test(trimmed);
}

function parseRemoteManifest(raw: unknown): OtaRemoteManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const versionCode = Number(obj.versionCode ?? obj.version_code);
  if (!Number.isFinite(versionCode) || versionCode <= 0) return null;

  const apkUrlRaw = obj.apkUrl ?? obj.apk_url ?? obj.downloadUrl ?? obj.url;
  if (!isValidHttpUrl(apkUrlRaw)) return null;

  const versionNameRaw = obj.versionName ?? obj.version_name ?? obj.version;
  const versionName =
    typeof versionNameRaw === 'string' && versionNameRaw.trim()
      ? versionNameRaw.trim()
      : `${Math.floor(versionCode)}.0`;

  const notesRaw = obj.releaseNotes ?? obj.release_notes ?? obj.changelog ?? obj.notes;
  const releaseNotes =
    typeof notesRaw === 'string' && notesRaw.trim() ? notesRaw.trim() : undefined;

  const forceUpdate = Boolean(obj.forceUpdate ?? obj.force_update ?? obj.mandatory);

  return {
    versionCode: Math.floor(versionCode),
    versionName,
    apkUrl: apkUrlRaw.trim(),
    releaseNotes,
    forceUpdate,
  };
}

async function fetchVersionJsonRaw(): Promise<unknown> {
  const urlWithCacheBust = `${OTA_VERSION_URL}?t=${Date.now()}`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(urlWithCacheBust, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      return await res.json();
    }
  } catch {
    // Fallback to CapacitorHttp on native Android if WebView fetch was blocked
  }

  const capHttp = (
    window as unknown as {
      Capacitor?: {
        Plugins?: {
          CapacitorHttp?: {
            get: (opts: {
              url: string;
              connectTimeout?: number;
              readTimeout?: number;
            }) => Promise<{status: number; data: unknown}>;
          };
        };
      };
    }
  ).Capacitor?.Plugins?.CapacitorHttp;

  if (capHttp?.get) {
    const res = await capHttp.get({
      url: urlWithCacheBust,
      connectTimeout: 8000,
      readTimeout: 8000,
    });
    if (res.status >= 200 && res.status < 300) {
      if (typeof res.data === 'string') {
        return JSON.parse(res.data);
      }
      return res.data;
    }
  }

  return null;
}

export async function fetchRemoteOtaManifest(): Promise<OtaRemoteManifest | null> {
  try {
    const raw = await fetchVersionJsonRaw();
    return parseRemoteManifest(raw);
  } catch {
    return null;
  }
}

export async function checkForOtaUpdate(): Promise<OtaUpdateCheckResult | null> {
  try {
    const installed = getInstalledAppVersion();
    const remote = await fetchRemoteOtaManifest();
    if (!remote) return null;

    if (remote.versionCode > installed.versionCode) {
      return {
        currentVersionCode: installed.versionCode,
        currentVersionName: installed.versionName,
        remote,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function startOtaDownloadAndInstall(
  apkUrl: string,
  onProgress: (event: OtaProgressEvent) => void
): () => void {
  if (!isValidHttpUrl(apkUrl)) {
    onProgress({
      status: 'error',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      message: 'Geçersiz APK indirme adresi.',
    });
    return () => {};
  }

  if (isNativeOtaAvailable() && window.SmartersOta) {
    window.__SMARTERS_OTA_PROGRESS__ = (event: OtaProgressEvent) => {
      onProgress(event);
    };
    window.SmartersOta.downloadAndInstallApk(apkUrl);
    return () => {
      if (window.__SMARTERS_OTA_PROGRESS__) {
        delete window.__SMARTERS_OTA_PROGRESS__;
      }
    };
  }

  // Browser preview fallback: trigger direct APK file download via anchor
  onProgress({
    status: 'installing',
    progress: 100,
    downloadedBytes: 0,
    totalBytes: 0,
    message: 'APK indirme başlatıldı. İndirilen dosyayı açarak kurulumu tamamlayın.',
  });
  const anchor = document.createElement('a');
  anchor.href = apkUrl;
  anchor.download = 'SmartersPro-AndroidTV-Landscape.apk';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  return () => {};
}
