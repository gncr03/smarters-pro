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
    <div className="relative min-h-[calc(100vh-4rem)] flex items-center justify-center px-5 py-4 sm:px-8 bg-black overflow-y-auto">
      <div className="relative z-10 w-full max-w-4xl mx-auto space-y-4">
        {/* Top Intro + Language Switch */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight">
              {t('loginTitle')}
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-400">
              {t('loginSubtitle')}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0B0B] border border-white/10 self-start sm:self-auto shrink-0">
            <Globe className="w-3.5 h-3.5 text-slate-400 ml-2 mr-1" />
            <button
              type="button"
              onClick={() => updateSettings({language: 'tr'})}
              className={`tv-focus px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                settings.language === 'tr'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Türkçe
            </button>
            <button
              type="button"
              onClick={() => updateSettings({language: 'en'})}
              className={`tv-focus px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                settings.language === 'en'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              English
            </button>
          </div>
        </div>

        {macRevokedNotice && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/45 px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-rose-100">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{macRevokedNotice}</span>
            </div>
            <button
              type="button"
              onClick={clearMacRevokedNotice}
              className="tv-focus p-1 rounded hover:bg-white/10 text-rose-200 cursor-pointer shrink-0"
              aria-label="Kapat"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
          {/* Left Column: Saved Profiles */}
          <div className="md:col-span-5 flex flex-col">
            <div className="flex-1 rounded-xl bg-[#0A0A0A] border border-white/10 p-4 sm:p-5 flex flex-col">
              <h2 className="font-display text-base font-semibold text-white mb-3">
                {t('savedProfiles')}
              </h2>

              {profiles.length === 0 ? (
                <div className="flex-1 min-h-[150px] flex items-center justify-center rounded-lg border border-dashed border-white/15 bg-black p-4 text-center">
                  <p className="text-xs sm:text-sm text-slate-400">{t('noProfiles')}</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[250px] overflow-y-auto pr-1">
                  {profiles.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2.5 p-3 rounded-lg bg-black border border-white/10 hover:border-[#D4B47C]/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-semibold text-white truncate">
                          {p.name}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5 truncate">
                          <span>{profileTypeLabel(p.type)}</span>
                          {p.username && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{p.username}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => void openSavedProfile(p)}
                          className="tv-focus inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/35 text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-[#E5CDA0]" />
                          {t('loadProfile')}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProfile(p.id)}
                          aria-label={t('deleteProfile')}
                          className="tv-focus p-1.5 rounded-md bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white transition-colors cursor-pointer"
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
          <div className="md:col-span-7 rounded-xl bg-[#0A0A0A] border border-white/10 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#D4B47C]" />
                <h2 className="font-display text-base font-semibold text-white">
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
                  className={`tv-focus px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'xtream'
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white'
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
                  className={`tv-focus px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'm3u_url'
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white'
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
                  className={`tv-focus px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    tab === 'm3u_file'
                      ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t('tabM3uFile')}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="mb-3.5 rounded-lg bg-rose-500/15 border border-rose-500/40 px-3.5 py-2.5 text-xs sm:text-sm text-rose-200">
                {errorMsg}
              </div>
            )}

            {tab === 'xtream' && !xtreamUnlocked ? (
              <form onSubmit={handleUnlockXtream} className="space-y-3 py-1">
                <div className="rounded-xl bg-black border border-white/10 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-amber-400">
                    <Lock className="w-4 h-4 shrink-0" />
                    <h3 className="font-display text-sm sm:text-base font-semibold text-white">
                      Xtream Giriş Şifresi Gerekli
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400">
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
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#0A0A0A] border border-white/15 text-center font-mono tracking-[0.35em] text-sm text-white placeholder:tracking-normal placeholder:font-sans placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                    />
                    {xtreamPinError && (
                      <p className="mt-1.5 text-xs text-rose-400">
                        Hatalı şifre. Lütfen geçerli şifreyi girin.
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="tv-focus w-full py-2.5 px-5 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/40 text-white font-semibold text-xs sm:text-sm transition-all cursor-pointer"
                  >
                    Kilidi Aç ve Xtream Girişini Göster
                  </button>
                </div>
              </form>
            ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  {t('playlistName')}
                </label>
                <TvSafeInput
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('playlistNamePlaceholder')}
                  className="w-full px-3.5 py-2 rounded-lg bg-black border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                />
              </div>

              {tab === 'xtream' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        {t('username')}
                      </label>
                      <TvSafeInput
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="user123"
                        className="w-full px-3.5 py-2 rounded-lg bg-black border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        {t('password')}
                      </label>
                      <div className="relative">
                        <TvSafeInput
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-3.5 py-2 pr-9 rounded-lg bg-black border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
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
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      {t('serverUrl')}
                    </label>
                    <div className="relative">
                      <Server className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <TvSafeInput
                        type="text"
                        activeInputMode="url"
                        required
                        value={serverUrl}
                        onChange={(e) => setServerUrl(e.target.value)}
                        placeholder={t('serverUrlPlaceholder')}
                        className="w-full pl-9 pr-3.5 py-2 rounded-lg bg-black border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                      />
                    </div>
                  </div>
                </>
              )}

              {tab === 'm3u_url' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    {t('m3uUrlLabel')}
                  </label>
                  <div className="relative">
                    <Link2 className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <TvSafeInput
                      type="url"
                      activeInputMode="url"
                      required
                      value={m3uUrl}
                      onChange={(e) => setM3uUrl(e.target.value)}
                      placeholder={t('m3uUrlPlaceholder')}
                      className="w-full pl-9 pr-3.5 py-2 rounded-lg bg-black border border-white/15 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                    />
                  </div>
                </div>
              )}

              {tab === 'm3u_file' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    {t('m3uFileLabel')}
                  </label>
                  <label className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/15 bg-black p-4 cursor-pointer hover:border-[#D4B47C]/70 transition-colors">
                    <FileUp className="w-6 h-6 text-[#D4B47C]" />
                    <span className="text-xs sm:text-sm font-medium text-slate-200">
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

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={isLoading || (tab === 'm3u_file' && !fileContent)}
                  className="tv-focus w-full py-2.5 px-5 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/40 text-white font-semibold text-xs sm:text-sm shadow-lg transition-all cursor-pointer disabled:opacity-50"
                >
                  {isLoading ? t('connecting') : t('connectBtn')}
                </button>
              </div>
            </form>
            )}
          </div>
        </div>

        {/* Compact Centered Device MAC Address Strip */}
        <div className="rounded-xl bg-[#0A0A0A] border border-white/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs">
            <Monitor className="w-4 h-4 text-[#D4B47C] shrink-0" />
            <span className="text-slate-400">Cihaz MAC Adresi:</span>
            <span className="font-mono font-bold text-[#E5CDA0] tracking-wide">
              {deviceIdentity.macAddress}
            </span>
            <button
              type="button"
              onClick={handleCopyMac}
              title="MAC Adresini Kopyala"
              className="tv-focus p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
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
                className="tv-focus inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/40 text-white text-xs font-semibold transition-all cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 text-[#E5CDA0] fill-current" />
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
