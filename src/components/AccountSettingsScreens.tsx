import {Check, Download, RefreshCw, Settings, Shield, Trash2, UserCheck} from 'lucide-react';
import {useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {checkForOtaUpdate, getInstalledAppVersion} from '../services/otaUpdateService';
import type {AppLanguage, StreamFormat} from '../types/iptv';
import {TvSafeInput} from './TvSafeInput';

export function AccountInfoScreen() {
  const {
    activeProfile,
    catalog,
    deviceIdentity,
    refreshCurrentProfile,
    isLoading,
    logoutToProfiles,
    t,
  } = useSmarters();

  const info = activeProfile?.accountInfo;

  const formatTs = (val?: string | null) => {
    if (!val) return t('unlimited');
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return t('unlimited');
    return new Date(n * 1000).toLocaleDateString('tr-TR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] p-6 lg:p-10 bg-black">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <UserCheck className="w-6 h-6 text-violet-400" />
          <h1 className="font-display text-2xl font-bold text-white">
            {t('accountInfo')}
          </h1>
        </div>

        <div className="rounded-2xl bg-[#0A0A0A] border border-white/10 divide-y divide-white/10">
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">Cihaz MAC Adresi</span>
            <span className="font-mono font-bold text-sky-300">
              {deviceIdentity.macAddress}
            </span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">{t('playlistName')}</span>
            <span className="font-semibold text-white">{activeProfile?.name}</span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">{t('username')}</span>
            <span className="font-mono text-slate-200">
              {info?.username || activeProfile?.username || '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">{t('accountStatus')}</span>
            <span className="font-semibold text-emerald-400">
              {info?.status || t('active')}
            </span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">{t('accountExp')}</span>
            <span className="font-mono tabular-nums text-slate-200">
              {formatTs(info?.expDate)}
            </span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">{t('accountActiveCons')}</span>
            <span className="font-mono tabular-nums text-slate-200">
              {info?.activeCons || '1'} / {info?.maxConnections || '1'}
            </span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">{t('accountServer')}</span>
            <span className="font-mono text-xs text-slate-300 truncate max-w-xs">
              {activeProfile?.serverUrl || activeProfile?.m3uUrl || 'Açık Kaynak / Yerel'}
            </span>
          </div>
          <div className="flex items-center justify-between px-6 py-4 text-sm">
            <span className="text-slate-400">Yüklü İçerik</span>
            <span className="font-mono tabular-nums text-slate-200">
              {catalog.liveChannels.length} TV · {catalog.vodItems.length} Film ·{' '}
              {catalog.seriesItems.length} Dizi
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => void refreshCurrentProfile()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            {t('refreshPlaylist')}
          </button>

          <button
            type="button"
            onClick={logoutToProfiles}
            className="px-5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
          >
            {t('switchUser')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SettingsScreen() {
  const {settings, updateSettings, clearHistory, t} = useSmarters();
  const [savedNotice, setSavedNotice] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckMsg, setUpdateCheckMsg] = useState<string | null>(null);
  const installedVersion = getInstalledAppVersion();

  const triggerSaved = () => {
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleManualUpdateCheck = async () => {
    setCheckingUpdate(true);
    setUpdateCheckMsg(null);
    try {
      const res = await checkForOtaUpdate();
      if (res) {
        window.dispatchEvent(new CustomEvent('smarters:check-ota'));
        setUpdateCheckMsg(`Yeni sürüm bulundu: v${res.remote.versionName} (${res.remote.versionCode})`);
      } else {
        setUpdateCheckMsg(
          `Uygulamanız güncel (v${installedVersion.versionName} · Kod ${installedVersion.versionCode})`
        );
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] p-6 lg:p-10 bg-black">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Settings className="w-6 h-6 text-sky-400" />
            <h1 className="font-display text-2xl font-bold text-white">
              {t('settings')}
            </h1>
          </div>
          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <Check className="w-4 h-4" />
              {t('savedSuccess')}
            </span>
          )}
        </div>

        <div className="rounded-2xl bg-[#0A0A0A] border border-white/10 divide-y divide-white/10">
          {/* Language */}
          <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-white">
                {t('settingsLanguage')}
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 self-start">
              {(['tr', 'en'] as AppLanguage[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => {
                    updateSettings({language: lang});
                    triggerSaved();
                  }}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    settings.language === lang
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {lang === 'tr' ? 'Türkçe' : 'English'}
                </button>
              ))}
            </div>
          </div>

          {/* Stream Format */}
          <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-white">
                {t('settingsFormat')}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Anlık kanal geçişi için MPEG-TS (.ts), adaptif yayın için HLS (.m3u8) seçebilirsiniz.
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 self-start">
              {(['ts', 'm3u8'] as StreamFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    updateSettings({streamFormat: fmt});
                    triggerSaved();
                  }}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                    settings.streamFormat === fmt
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {fmt === 'ts' ? '.ts (Hızlı)' : '.m3u8 (HLS)'}
                </button>
              ))}
            </div>
          </div>

          {/* Proxy Bridge Toggle */}
          <div className="p-5 flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-white">
                {t('settingsProxy')}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                {t('settingsProxyDesc')}
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.useProxyForStreams}
              onChange={(e) => {
                updateSettings({useProxyForStreams: e.target.checked});
                triggerSaved();
              }}
              className="w-5 h-5 accent-sky-500 cursor-pointer shrink-0"
            />
          </div>

          {/* AutoPlay Toggle */}
          <div className="p-5 flex items-center justify-between gap-4">
            <div className="text-sm font-semibold text-white">
              {t('settingsAutoPlay')}
            </div>
            <input
              type="checkbox"
              checked={settings.autoPlayLive}
              onChange={(e) => {
                updateSettings({autoPlayLive: e.target.checked});
                triggerSaved();
              }}
              className="w-5 h-5 accent-sky-500 cursor-pointer shrink-0"
            />
          </div>

          {/* Parental Control */}
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-amber-400" />
                <span className="text-sm font-semibold text-white">
                  {t('settingsParental')}
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.parentalEnabled}
                onChange={(e) => {
                  updateSettings({parentalEnabled: e.target.checked});
                  triggerSaved();
                }}
                className="w-5 h-5 accent-amber-500 cursor-pointer"
              />
            </div>

            {settings.parentalEnabled && (
              <div className="flex items-center justify-between gap-4 pt-2">
                <label className="text-xs text-slate-300">
                  {t('settingsPinLabel')}
                </label>
                <TvSafeInput
                  type="text"
                  activeInputMode="numeric"
                  blurOnEnter
                  maxLength={4}
                  value={settings.parentalPin}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                    updateSettings({parentalPin: digits});
                    triggerSaved();
                  }}
                  className="w-28 text-center font-mono tracking-widest px-3 py-1.5 rounded-lg bg-black border border-white/15 text-sm text-white focus:outline-none focus:border-amber-500"
                />
              </div>
            )}
          </div>

          {/* App Version & Manual OTA Update Check */}
          <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-white">
                Uygulama Sürümü &amp; OTA Güncelleme
              </div>
              <div className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                Yüklü Sürüm: v{installedVersion.versionName} (versionCode: {installedVersion.versionCode})
              </div>
              {updateCheckMsg && (
                <div className="text-xs text-fuchsia-300 mt-1.5 font-medium">
                  {updateCheckMsg}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void handleManualUpdateCheck()}
              className="tv-focus inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-[#2563EB] via-[#7C3AED] to-[#D926B8] hover:brightness-110 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shrink-0"
            >
              <Download className={`w-4 h-4 ${checkingUpdate ? 'animate-bounce' : ''}`} />
              {checkingUpdate ? 'Kontrol Ediliyor...' : 'Güncellemeleri Kontrol Et'}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            clearHistory();
            triggerSaved();
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-rose-950/50 border border-slate-800 hover:border-rose-500/40 text-xs font-semibold text-rose-300 transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
          {t('clearHistory')}
        </button>
      </div>
    </div>
  );
}
