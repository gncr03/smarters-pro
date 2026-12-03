import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileUp,
  FolderOpen,
  Globe,
  Link2,
  Lock,
  Monitor,
  Play,
  Server,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import React, {useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {TvSafeInput} from './TvSafeInput';

type LoginTab = 'xtream' | 'm3u_url' | 'm3u_file';

const XTREAM_ACCESS_PIN = '2189';

export function LoginScreen() {
  const {
    profiles,
    isLoading,
    errorMsg,
    clearError,
    connectXtream,
    connectM3uUrl,
    connectM3uFile,
    openSavedProfile,
    deleteProfile,
    settings,
    updateSettings,
    deviceIdentity,
    macDevice,
    macRevokedNotice,
    clearMacRevokedNotice,
    connectMacPlaylist,
    t,
  } = useSmarters();

  const [tab, setTab] = useState<LoginTab>('xtream');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [copiedMac, setCopiedMac] = useState(false);
  const [xtreamUnlocked, setXtreamUnlocked] = useState(false);
  const [xtreamPinInput, setXtreamPinInput] = useState('');
  const [xtreamPinError, setXtreamPinError] = useState(false);

  const handleUnlockXtream = (e: React.FormEvent) => {
    e.preventDefault();
    if (xtreamPinInput.trim() === XTREAM_ACCESS_PIN) {
      setXtreamUnlocked(true);
      setXtreamPinError(false);
      setXtreamPinInput('');
    } else {
      setXtreamPinError(true);
    }
  };

  const handleCopyMac = () => {
    navigator.clipboard?.writeText(deviceIdentity.macAddress).catch(() => {});
    setCopiedMac(true);
    setTimeout(() => setCopiedMac(false), 1800);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    clearError();
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    if (!name.trim()) {
      setName(file.name.replace(/\.(m3u8?|txt)$/i, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFileContent(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    try {
      if (tab === 'xtream') {
        await connectXtream(name, serverUrl, username, password);
      } else if (tab === 'm3u_url') {
        await connectM3uUrl(name, m3uUrl);
      } else if (tab === 'm3u_file') {
        if (!fileContent) return;
        await connectM3uFile(name || fileName, fileContent);
      }
    } catch {
      // Handled in context errorMsg
    }
  };

  const profileTypeLabel = (type: string) => {
    if (type === 'xtream') return 'Xtream Codes API';
    if (type === 'm3u_url') return 'M3U URL';
    if (type === 'm3u_file') return 'M3U Dosyası';
    return 'IPTV Listesi';
  };

  return (
    <div className="relative min-h-[calc(100vh-4rem)] flex items-center justify-center p-6 lg:p-10 bg-black overflow-hidden">
      <div className="relative z-10 w-full max-w-6xl space-y-8">
        {/* Top Intro + Language Switch */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white tracking-tight">
              {t('loginTitle')}
            </h1>
            <p className="mt-1.5 text-sm sm:text-base text-slate-400">
              {t('loginSubtitle')}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0B0B] border border-white/10 self-start">
            <Globe className="w-4 h-4 text-slate-400 ml-2 mr-1" />
            <button
              type="button"
              onClick={() => updateSettings({language: 'tr'})}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                settings.language === 'tr'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Türkçe
            </button>
            <button
              type="button"
              onClick={() => updateSettings({language: 'en'})}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                settings.language === 'en'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              English
            </button>
          </div>
        </div>

        {macRevokedNotice && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/45 px-4 py-3 flex items-center justify-between gap-3 text-sm text-rose-100">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{macRevokedNotice}</span>
            </div>
            <button
              type="button"
              onClick={clearMacRevokedNotice}
              className="p-1 rounded hover:bg-white/10 text-rose-200 cursor-pointer shrink-0"
              aria-label="Kapat"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Column: Saved Profiles */}
          <div className="lg:col-span-5 flex flex-col">
            <div className="flex-1 rounded-xl bg-[#0A0A0A] border border-white/10 p-6 flex flex-col">
              <h2 className="font-display text-lg font-semibold text-white mb-4">
                {t('savedProfiles')}
              </h2>

              {profiles.length === 0 ? (
                <div className="flex-1 flex items-center justify-center rounded-lg border border-dashed border-white/15 bg-black p-6 text-center">
                  <p className="text-sm text-slate-400">{t('noProfiles')}</p>
                </div>
              ) : (
                <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                  {profiles.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-black border border-white/10 hover:border-sky-500/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {p.name}
                        </div>
                        <div className="text-xs text-slate-400 flex items-center gap-1.5 mt-0.5 truncate">
                          <span>{profileTypeLabel(p.type)}</span>
                          {p.username && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{p.username}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => void openSavedProfile(p)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          {t('loadProfile')}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProfile(p.id)}
                          aria-label={t('deleteProfile')}
                          className="p-1.5 rounded-md bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Add New Connection Form */}
          <div className="lg:col-span-7 rounded-xl bg-[#0A0A0A] border border-white/10 p-6 sm:p-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <div className="flex items-center gap-2.5">
                <UserPlus className="w-5 h-5 text-sky-400" />
                <h2 className="font-display text-lg font-semibold text-white">
                  {t('addNewUser')}
                </h2>
              </div>

              {/* Mode Segmented Tabs */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-black border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setTab('xtream');
                    clearError();
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'xtream'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('tabXtream')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('m3u_url');
                    clearError();
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'm3u_url'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('tabM3uUrl')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('m3u_file');
                    clearError();
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'm3u_file'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('tabM3uFile')}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="mb-5 rounded-lg bg-rose-500/15 border border-rose-500/40 px-4 py-3 text-sm text-rose-200">
                {errorMsg}
              </div>
            )}

            {tab === 'xtream' && !xtreamUnlocked ? (
              <form onSubmit={handleUnlockXtream} className="space-y-4 py-4">
                <div className="rounded-xl bg-black border border-white/10 p-5 space-y-4">
                  <div className="flex items-center gap-2.5 text-amber-400">
                    <Lock className="w-5 h-5 shrink-0" />
                    <h3 className="font-display text-base font-semibold text-white">
                      Xtream Giriş Şifresi Gerekli
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-400">
                    Xtream Codes ile giriş yapabilmek için giriş şifresini girin.
                  </p>
                  <div>
                    <TvSafeInput
                      type="password"
                      activeInputMode="numeric"
                      required
                      maxLength={10}
                      value={xtreamPinInput}
                      onChange={(e) => {
                        setXtreamPinInput(e.target.value);
                        setXtreamPinError(false);
                      }}
                      placeholder="Şifre girin..."
                      className="w-full px-4 py-3 rounded-lg bg-[#0A0A0A] border border-white/15 text-center font-mono tracking-[0.35em] text-base text-white placeholder:tracking-normal placeholder:font-sans placeholder-slate-500 focus:outline-none focus:border-sky-500"
                    />
                    {xtreamPinError && (
                      <p className="mt-2 text-xs text-rose-400">
                        Hatalı şifre. Lütfen geçerli şifreyi girin.
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="w-full py-3 px-6 rounded-lg bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-sm transition-all cursor-pointer"
                  >
                    Kilidi Aç ve Xtream Girişini Göster
                  </button>
                </div>
              </form>
            ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {t('playlistName')}
                </label>
                <TvSafeInput
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('playlistNamePlaceholder')}
                  className="w-full px-4 py-2.5 rounded-lg bg-black border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              {tab === 'xtream' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        {t('username')}
                      </label>
                      <TvSafeInput
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="user123"
                        className="w-full px-4 py-2.5 rounded-lg bg-black border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        {t('password')}
                      </label>
                      <div className="relative">
                        <TvSafeInput
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-4 py-2.5 pr-10 rounded-lg bg-black border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      {t('serverUrl')}
                    </label>
                    <div className="relative">
                      <Server className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <TvSafeInput
                        type="text"
                        activeInputMode="url"
                        required
                        value={serverUrl}
                        onChange={(e) => setServerUrl(e.target.value)}
                        placeholder={t('serverUrlPlaceholder')}
                        className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-black border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                </>
              )}

              {tab === 'm3u_url' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {t('m3uUrlLabel')}
                  </label>
                  <div className="relative">
                    <Link2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <TvSafeInput
                      type="url"
                      activeInputMode="url"
                      required
                      value={m3uUrl}
                      onChange={(e) => setM3uUrl(e.target.value)}
                      placeholder={t('m3uUrlPlaceholder')}
                      className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-black border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              )}

              {tab === 'm3u_file' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {t('m3uFileLabel')}
                  </label>
                  <label className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-black p-6 cursor-pointer hover:border-sky-500/70 transition-colors">
                    <FileUp className="w-7 h-7 text-sky-400" />
                    <span className="text-sm font-medium text-slate-200">
                      {fileName || '.m3u / .m3u8 dosyası seçmek için tıklayın'}
                    </span>
                    <input
                      type="file"
                      accept=".m3u,.m3u8,.txt"
                      onChange={handleFileChange}
                      className="sr-only"
                    />
                  </label>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isLoading || (tab === 'm3u_file' && !fileContent)}
                  className="w-full py-3 px-6 rounded-lg bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-semibold text-sm shadow-lg shadow-sky-950/40 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isLoading ? t('connecting') : t('connectBtn')}
                </button>
              </div>
            </form>
            )}
          </div>
        </div>

        {/* Subtle Bottom Device MAC Address Strip (loads playlist automatically when assigned in panel) */}
        <div className="rounded-xl bg-[#0A0A0A] border border-white/10 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <Monitor className="w-4 h-4 text-teal-400 shrink-0" />
            <span className="text-slate-400">Cihaz MAC Adresi:</span>
            <span className="font-mono font-bold text-sky-300 tracking-wide">
              {deviceIdentity.macAddress}
            </span>
            <button
              type="button"
              onClick={handleCopyMac}
              title="MAC Adresini Kopyala"
              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            >
              {copiedMac ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {macDevice?.status === 'suspended' ? (
              <span className="text-xs font-medium text-rose-400">MAC Askıda</span>
            ) : macDevice?.activePlaylist ? (
              <button
                type="button"
                disabled={isLoading}
                onClick={() => void connectMacPlaylist(macDevice.activePlaylist!)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                {isLoading ? 'Yükleniyor...' : `MAC: ${macDevice.activePlaylist.name}`}
              </button>
            ) : (
              <span className="text-xs text-slate-400">
                Panelden bu MAC adresine liste yüklendiğinde otomatik açılır
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
