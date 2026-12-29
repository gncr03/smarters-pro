import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Infinity as InfinityIcon,
  Link2,
  LogOut,
  Monitor,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Shuffle,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {
  assignPlaylistToMac,
  deleteMacDeviceWithPlaylists,
  deleteMacPlaylist,
  fetchOwnerMacDevices,
  formatExpiryDateTime,
  formatMacAddress,
  formatRemainingDuration,
  generateRandomDeviceCode,
  isMacDeviceExpired,
  isNumericOnlyDeviceId,
  isValidMacInput,
  normalizeMacId,
  registerOrUpdateMacDevice,
  setActiveMacPlaylist,
  setMacDeviceExpiry,
  setMacDeviceStatus,
  subscribeToMacPlaylists,
  subscribeToOwnerMacDevices,
  updateMacPlaylist,
  type MacDeviceRecord,
  type MacPlaylistRecord,
} from '../services/macService';
import {SmartersLogo} from './SmartersLogo';

type AssignTab = 'xtream' | 'm3u_url';
type DurationPreset = 'unlimited' | '1d' | '7d' | '30d' | '90d' | '180d' | '365d' | 'custom';

const DAY_MS = 24 * 60 * 60 * 1000;

function toDateTimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function presetToExpiresAt(preset: DurationPreset, customValue: string): number | null {
  const now = Date.now();
  switch (preset) {
    case 'unlimited':
      return null;
    case '1d':
      return now + 1 * DAY_MS;
    case '7d':
      return now + 7 * DAY_MS;
    case '30d':
      return now + 30 * DAY_MS;
    case '90d':
      return now + 90 * DAY_MS;
    case '180d':
      return now + 180 * DAY_MS;
    case '365d':
      return now + 365 * DAY_MS;
    case 'custom': {
      const parsed = Date.parse(customValue);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
  }
}

export function MacPanelScreen() {
  const {
    deviceIdentity,
    firebaseUser,
    authReady,
    activeProfile,
    setScreen,
    signInPanel,
    signOutPanel,
    connectMacPlaylist,
    isLoading,
    errorMsg,
    clearError,
  } = useSmarters();

  const [devices, setDevices] = useState<MacDeviceRecord[]>([]);
  const [selectedMacId, setSelectedMacId] = useState<string>(deviceIdentity.macId);
  const [selectedPlaylists, setSelectedPlaylists] = useState<MacPlaylistRecord[]>([]);

  const [newMacInput, setNewMacInput] = useState(deviceIdentity.macAddress);
  const [assignMacInput, setAssignMacInput] = useState(deviceIdentity.macAddress);
  const [newLabelInput, setNewLabelInput] = useState('Bu Cihaz (Oynatıcı)');
  const [newDurationPreset, setNewDurationPreset] = useState<DurationPreset>('unlimited');
  const [newCustomExpiry, setNewCustomExpiry] = useState(() =>
    toDateTimeLocalValue(Date.now() + 30 * DAY_MS)
  );
  const [selectedCustomExpiry, setSelectedCustomExpiry] = useState(() =>
    toDateTimeLocalValue(Date.now() + 30 * DAY_MS)
  );
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [assignTab, setAssignTab] = useState<AssignTab>('xtream');
  const [plName, setPlName] = useState('');
  const [plServer, setPlServer] = useState('');
  const [plUser, setPlUser] = useState('');
  const [plPass, setPlPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [plM3uUrl, setPlM3uUrl] = useState('');

  const [deviceSearch, setDeviceSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [copiedMac, setCopiedMac] = useState(false);

  const [editingPlaylist, setEditingPlaylist] = useState<MacPlaylistRecord | null>(null);
  const [editMacInput, setEditMacInput] = useState('');
  const [editType, setEditType] = useState<AssignTab>('xtream');
  const [editName, setEditName] = useState('');
  const [editUser, setEditUser] = useState('');
  const [editPass, setEditPass] = useState('');
  const [editServer, setEditServer] = useState('');
  const [editM3uUrl, setEditM3uUrl] = useState('');
  const [showEditPass, setShowEditPass] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useTvBackHandler(() => {
    if (editingPlaylist) {
      setEditingPlaylist(null);
      return true;
    }
    return false;
  }, Boolean(editingPlaylist));

  const showNotice = (type: 'ok' | 'err', text: string) => {
    setFeedback({type, text});
  };

  const selectedMacIdRef = useRef(selectedMacId);
  selectedMacIdRef.current = selectedMacId;

  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) {
      setDevices([]);
      return;
    }

    const cacheKey = `gncrtv_mac_panel_devices_${firebaseUser.uid}`;
    try {
      const cachedRaw = localStorage.getItem(cacheKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as MacDeviceRecord[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setDevices(parsed);
          if (!parsed.some((d) => d.macId === selectedMacIdRef.current)) {
            const own = parsed.find((d) => d.macId === deviceIdentity.macId);
            setSelectedMacId(own ? own.macId : parsed[0].macId);
          }
        }
      }
    } catch {
      // Ignore corrupt cache
    }

    const unsub = subscribeToOwnerMacDevices(
      firebaseUser.uid,
      (list) => {
        setDevices(list);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(list));
        } catch {
          // Ignore quota errors
        }
        if (list.length > 0 && !list.some((d) => d.macId === selectedMacIdRef.current)) {
          const own = list.find((d) => d.macId === deviceIdentity.macId);
          setSelectedMacId(own ? own.macId : list[0].macId);
        }
      },
      (err) => showNotice('err', `MAC cihazları alınamadı: ${err.message}`)
    );
    return () => unsub();
  }, [authReady, firebaseUser, deviceIdentity.macId]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified || !selectedMacId) {
      setSelectedPlaylists([]);
      return;
    }
    const unsub = subscribeToMacPlaylists(
      selectedMacId,
      firebaseUser.uid,
      (list) => setSelectedPlaylists(list),
      () => setSelectedPlaylists([])
    );
    return () => unsub();
  }, [authReady, firebaseUser, selectedMacId]);

  const selectedDevice = devices.find((d) => d.macId === selectedMacId) || null;

  useEffect(() => {
    if (selectedDevice?.expiresAt && selectedDevice.expiresAt > 0) {
      setSelectedCustomExpiry(toDateTimeLocalValue(selectedDevice.expiresAt));
    } else {
      setSelectedCustomExpiry(toDateTimeLocalValue(Date.now() + 30 * DAY_MS));
    }
  }, [selectedDevice?.macId, selectedDevice?.expiresAt]);

  useEffect(() => {
    if (selectedDevice?.macAddress) {
      setAssignMacInput(selectedDevice.macAddress);
    } else if (selectedMacId) {
      setAssignMacInput(formatMacAddress(selectedMacId));
    }
  }, [selectedMacId, selectedDevice?.macAddress]);

  const handleCopyMac = () => {
    navigator.clipboard?.writeText(deviceIdentity.macAddress).catch(() => {});
    setCopiedMac(true);
    setTimeout(() => setCopiedMac(false), 1800);
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setFeedback(null);
    if (!isValidMacInput(newMacInput)) {
      showNotice(
        'err',
        'Güvenlik için hem harf hem rakam içeren bir kod girin (örn: GNCR2026A1).'
      );
      return;
    }
    const expiresAt = presetToExpiresAt(newDurationPreset, newCustomExpiry);
    if (newDurationPreset === 'custom' && expiresAt === null) {
      showNotice('err', 'Lütfen geçerli bir bitiş tarihi ve saati seçin.');
      return;
    }
    setBusy(true);
    try {
      const displayMac = formatMacAddress(newMacInput);
      const macId = await registerOrUpdateMacDevice({
        ownerId: firebaseUser.uid,
        macAddress: newMacInput,
        label: newLabelInput,
        expiresAt,
      });
      setSelectedMacId(macId);
      setAssignMacInput(displayMac);
      const expText = expiresAt ? ` (Bitiş: ${formatExpiryDateTime(expiresAt)})` : ' (Sınırsız)';
      showNotice('ok', `${displayMac} kodu panele kaydedildi${expText}.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Kod/MAC adresi kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateDeviceExpiry = async (
    dev: MacDeviceRecord,
    nextExpiresAt: number | null,
    summaryLabel: string
  ) => {
    setFeedback(null);
    setBusy(true);
    try {
      await setMacDeviceExpiry(dev.macId, nextExpiresAt);
      setNowTick(Date.now());
      showNotice(
        'ok',
        nextExpiresAt === null
          ? `${dev.macAddress} için süre kısıtlaması kaldırıldı (Sınırsız).`
          : nextExpiresAt <= Date.now()
            ? `${dev.macAddress} kullanım süresi sonlandırıldı; cihaz ekranı anında kilitlenir.`
            : `${dev.macAddress} süresi güncellendi (${summaryLabel} — Bitiş: ${formatExpiryDateTime(nextExpiresAt)}).`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Süre güncellenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAddCurrentDevice = async () => {
    if (!firebaseUser) return;
    setFeedback(null);
    setBusy(true);
    try {
      const macId = await registerOrUpdateMacDevice({
        ownerId: firebaseUser.uid,
        macAddress: deviceIdentity.macAddress,
        label: 'Bu Cihaz (Oynatıcı)',
      });
      setSelectedMacId(macId);
      showNotice('ok', 'Bu cihazın MAC adresi panele eklendi.');
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Cihaz eklenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleAssignPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setFeedback(null);

    const targetMac =
      assignMacInput.trim() || selectedDevice?.macAddress || newMacInput || deviceIdentity.macAddress;
    if (!isValidMacInput(targetMac)) {
      showNotice(
        'err',
        'Güvenlik için hem harf hem rakam içeren bir kod girin (örn: GNCR2026A1).'
      );
      return;
    }

    const displayTarget = formatMacAddress(targetMac);
    const macId = normalizeMacId(targetMac);
    const matchedDev = devices.find((d) => d.macId === macId);

    setBusy(true);
    try {
      await assignPlaylistToMac({
        ownerId: firebaseUser.uid,
        macAddress: targetMac,
        deviceLabel: matchedDev?.label || newLabelInput || `Cihaz ${macId.slice(-4)}`,
        playlist: {
          name: plName.trim() || (assignTab === 'xtream' ? `${plUser} Listesi` : 'M3U Listesi'),
          type: assignTab,
          serverUrl: plServer,
          username: plUser,
          password: plPass,
          m3uUrl: plM3uUrl,
        },
      });
      setSelectedMacId(macId);
      setAssignMacInput(displayTarget);
      setPlName('');
      setPlServer('');
      setPlUser('');
      setPlPass('');
      setPlM3uUrl('');
      showNotice(
        'ok',
        `${displayTarget} koduna çalma listesi yüklendi ve cihazda otomatik aktif edildi.`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Çalma listesi yüklenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleActivatePlaylist = async (pl: MacPlaylistRecord) => {
    setFeedback(null);
    setBusy(true);
    try {
      await setActiveMacPlaylist(pl.macId, {
        id: pl.id,
        name: pl.name,
        type: pl.type,
        serverUrl: pl.serverUrl,
        username: pl.username,
        password: pl.password,
        m3uUrl: pl.m3uUrl,
      });
      showNotice('ok', `"${pl.name}" bu MAC adresinde aktif çalma listesi yapıldı.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Liste aktifleştirilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const openEditPlaylistModal = (pl: MacPlaylistRecord) => {
    setFeedback(null);
    const currentDisplay =
      devices.find((d) => d.macId === pl.macId)?.macAddress || formatMacAddress(pl.macId);
    setEditingPlaylist(pl);
    setEditMacInput(currentDisplay);
    setEditType(pl.type);
    setEditName(pl.name);
    setEditUser(pl.username || '');
    setEditPass(pl.password || '');
    setEditServer(pl.serverUrl || '');
    setEditM3uUrl(pl.m3uUrl || '');
    setShowEditPass(false);
  };

  const handleSaveEditPlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlaylist || !firebaseUser) return;
    setFeedback(null);

    const oldDisplay =
      devices.find((d) => d.macId === editingPlaylist.macId)?.macAddress ||
      formatMacAddress(editingPlaylist.macId);
    const normalizedNewMac = normalizeMacId(editMacInput);
    const isMacChanged =
      normalizedNewMac.length > 0 && normalizedNewMac !== editingPlaylist.macId;

    if (!editMacInput.trim() || (isMacChanged && !isValidMacInput(editMacInput))) {
      showNotice(
        'err',
        'Güvenlik için hem harf hem rakam içeren geçerli bir kod girin (örn: GNCR2026A1).'
      );
      return;
    }

    setBusy(true);
    try {
      const nextName =
        editName.trim() ||
        (editType === 'xtream' ? `${editUser.trim()} Listesi` : 'M3U Listesi');
      const result = await updateMacPlaylist({
        macId: editingPlaylist.macId,
        playlistId: editingPlaylist.id,
        ownerId: firebaseUser.uid,
        newMacAddress: editMacInput,
        playlist: {
          name: nextName,
          type: editType,
          serverUrl: editServer,
          username: editUser,
          password: editPass,
          m3uUrl: editM3uUrl,
        },
      });
      setEditingPlaylist(null);
      if (result.moved) {
        setSelectedMacId(result.macId);
        setAssignMacInput(result.displayMac);
        showNotice(
          'ok',
          `"${nextName}" ${oldDisplay} adresinden ${result.displayMac} koduna taşındı ve güncellendi.`
        );
      } else {
        showNotice(
          'ok',
          `"${nextName}" bilgileri güncellendi. Cihaz yeni kullanıcı, şifre ve DNS bilgileriyle otomatik yenilenir.`
        );
      }
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Çalma listesi güncellenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePlaylist = async (macId: string, playlistId: string, name: string) => {
    setFeedback(null);
    setBusy(true);
    try {
      await deleteMacPlaylist(macId, playlistId);
      showNotice(
        'ok',
        `"${name}" silindi. Bu MAC adresinde açık olan yayın anında kapatıldı.`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Çalma listesi silinemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDeviceStatus = async (dev: MacDeviceRecord) => {
    setFeedback(null);
    setBusy(true);
    const nextStatus = dev.status === 'active' ? 'suspended' : 'active';
    try {
      await setMacDeviceStatus(dev.macId, nextStatus);
      showNotice(
        'ok',
        nextStatus === 'suspended'
          ? `${dev.macAddress} askıya alındı; cihazdaki aktif yayın kapatıldı.`
          : `${dev.macAddress} yeniden aktifleştirildi.`
      );
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Durum güncellenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDevice = async (dev: MacDeviceRecord) => {
    if (!firebaseUser) return;
    setFeedback(null);
    setBusy(true);
    try {
      await deleteMacDeviceWithPlaylists(dev.macId, firebaseUser.uid);
      showNotice('ok', `${dev.macAddress} ve tüm çalma listeleri silindi.`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'MAC cihazı silinemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleBack = () => {
    window.history.replaceState(null, '', '/');
    setScreen(activeProfile ? 'dashboard' : 'login');
  };

  const handleRefreshPanel = async () => {
    if (!firebaseUser || refreshing) return;
    setFeedback(null);
    setRefreshing(true);
    try {
      const list = await fetchOwnerMacDevices(firebaseUser.uid);
      setDevices(list);
      try {
        localStorage.setItem(
          `gncrtv_mac_panel_devices_${firebaseUser.uid}`,
          JSON.stringify(list)
        );
      } catch {
        // Ignore quota errors
      }
      if (list.length > 0 && !list.some((d) => d.macId === selectedMacIdRef.current)) {
        const own = list.find((d) => d.macId === deviceIdentity.macId);
        setSelectedMacId(own ? own.macId : list[0].macId);
      }
      showNotice('ok', `Panel güncellendi (${list.length} kayıt yüklendi).`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : 'Panel yenilenemedi.');
    } finally {
      setRefreshing(false);
    }
  };

  const filteredDevices = useMemo(() => {
    const rawQuery = deviceSearch.trim().toLowerCase();
    const compactQuery = rawQuery.replace(/[^a-z0-9]/g, '');

    const sorted = [...devices].sort((a, b) => {
      const aCurrent = a.macId === deviceIdentity.macId ? 1 : 0;
      const bCurrent = b.macId === deviceIdentity.macId ? 1 : 0;
      if (aCurrent !== bCurrent) return bCurrent - aCurrent;
      const aTime =
        typeof a.updatedAt?.toMillis === 'function' ? a.updatedAt.toMillis() : 0;
      const bTime =
        typeof b.updatedAt?.toMillis === 'function' ? b.updatedAt.toMillis() : 0;
      if (aTime !== bTime) return bTime - aTime;
      return a.macAddress.localeCompare(b.macAddress, 'tr');
    });

    if (!rawQuery) return sorted;

    return sorted.filter((dev) => {
      const addrLower = dev.macAddress.toLowerCase();
      const addrCompact = addrLower.replace(/[^a-z0-9]/g, '');
      const labelLower = dev.label.toLowerCase();
      const playlistLower = (dev.activePlaylist?.name || '').toLowerCase();
      return (
        addrLower.includes(rawQuery) ||
        (compactQuery.length > 0 && addrCompact.includes(compactQuery)) ||
        (compactQuery.length > 0 && dev.macId.toLowerCase().includes(compactQuery)) ||
        labelLower.includes(rawQuery) ||
        playlistLower.includes(rawQuery)
      );
    });
  }, [devices, deviceSearch, deviceIdentity.macId]);

  const playerUrl = typeof window !== 'undefined' ? `${window.location.origin}/` : '/';

  return (
    <div className="min-h-screen bg-black text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="h-16 px-4 sm:px-6 border-b border-white/10 bg-black flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            Oynatıcıya Dön
          </button>
          <SmartersLogo compact />
          <span className="hidden md:inline-block text-xs font-semibold text-teal-400 tracking-wide uppercase">
            Kod / MAC Paneli
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs">
            <span className="text-slate-400">Bu Cihaz MAC:</span>
            <span className="font-mono font-bold text-sky-300">{deviceIdentity.macAddress}</span>
            <button
              type="button"
              onClick={handleCopyMac}
              className="text-slate-400 hover:text-white cursor-pointer"
              title="MAC Adresini Kopyala"
            >
              {copiedMac ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {firebaseUser && (
            <button
              type="button"
              onClick={() => void signOutPanel()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/60 border border-slate-800 hover:border-rose-500/40 text-xs font-medium text-slate-300 hover:text-rose-200 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{firebaseUser.email}</span>
              <span className="sm:hidden">Çıkış</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
        {!authReady ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400 text-sm">
            <div className="w-8 h-8 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin" />
            <span>Panel bağlantısı hazırlanıyor...</span>
          </div>
        ) : !firebaseUser ? (
          <div className="max-w-xl mx-auto mt-10 rounded-2xl bg-[#0A0A0A] border border-white/10 p-8 text-center space-y-6 shadow-2xl">
            <div className="w-14 h-14 rounded-2xl bg-[#006B7D]/20 border border-[#00A8C6]/30 text-teal-400 flex items-center justify-center mx-auto">
              <ShieldCheck className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <h1 className="font-display text-2xl font-bold text-white">
                MAC Adresi Yönetim Paneli
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                Cihaz MAC adreslerinize uzaktan Xtream veya M3U çalma listesi yüklemek ve
                listeyi sildiğiniz anda cihazdaki yayını kapatmak için Google hesabınızla
                giriş yapın.
              </p>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-4 flex items-center justify-between gap-3 text-left">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Bu Cihazın MAC Adresi
                </div>
                <div className="font-mono text-lg font-bold text-sky-300 mt-0.5">
                  {deviceIdentity.macAddress}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyMac}
                className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 cursor-pointer"
                title="Kopyala"
              >
                {copiedMac ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void signInPanel()}
              className="w-full py-3 px-6 rounded-xl bg-gradient-to-r from-[#006B7D] to-sky-600 hover:from-[#008299] hover:to-sky-500 text-white font-semibold text-sm shadow-lg transition-all cursor-pointer"
            >
              Google ile MAC Panelini Aç
            </button>
          </div>
        ) : (
          <>
            {feedback && (
              <div
                className={`rounded-xl px-4 py-3 text-sm flex items-center gap-2.5 border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                }`}
              >
                {feedback.type === 'err' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <Check className="w-4 h-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-2.5 border bg-rose-500/15 border-rose-500/40 text-rose-200">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={clearError}
                  className="p-1 rounded hover:bg-white/10 text-rose-200 cursor-pointer"
                  aria-label="Kapat"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Quick Info Strip */}
            <div className="rounded-xl bg-[#0A0A0A] border border-white/10 px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs">
                <Monitor className="w-4 h-4 text-teal-400" />
                <span className="text-slate-400">Aktif Cihaz MAC:</span>
                <span className="font-mono font-bold text-white">
                  {deviceIdentity.macAddress}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {!devices.some((d) => d.macId === deviceIdentity.macId) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleQuickAddCurrentDevice()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#006B7D] hover:bg-[#008299] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Bu Cihazı Panele Ekle
                  </button>
                )}
                <a
                  href={playerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-200 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Oynatıcıyı Ayrı Sekmede Aç
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT: MAC Devices List + Add MAC Form */}
              <div className="lg:col-span-5 space-y-6">
                <section className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-bold text-white flex items-center gap-2 min-w-0">
                      <Tv className="w-4 h-4 text-teal-400 shrink-0" />
                      <span className="truncate">
                        Kayıtlı Kodlar / MAC (
                        {deviceSearch.trim()
                          ? `${filteredDevices.length} / ${devices.length}`
                          : devices.length}
                        )
                      </span>
                    </h2>
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={() => void handleRefreshPanel()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      title="Listeyi Yenile"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                      />
                      Yenile
                    </button>
                  </div>

                  {devices.length > 0 && (
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={deviceSearch}
                        onChange={(e) => setDeviceSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && filteredDevices.length > 0) {
                            e.preventDefault();
                            setSelectedMacId(filteredDevices[0].macId);
                          }
                        }}
                        placeholder="Kod, MAC, etiket veya liste ara..."
                        aria-label="Kod veya MAC ara"
                        className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                      {deviceSearch && (
                        <button
                          type="button"
                          onClick={() => setDeviceSearch('')}
                          aria-label="Aramayı temizle"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {devices.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-5 text-center text-xs text-slate-400">
                      Henüz kayıtlı kod veya MAC adresi yok. Yukarıdan bu cihazı ekleyin
                      veya aşağıdaki formdan harf ve rakam içeren yeni bir kod tanımlayın.
                    </div>
                  ) : filteredDevices.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-5 text-center space-y-2.5">
                      <div className="text-xs text-slate-400">
                        <span className="font-semibold text-white">"{deviceSearch.trim()}"</span>{' '}
                        ile eşleşen kod veya cihaz bulunamadı.
                      </div>
                      <button
                        type="button"
                        onClick={() => setDeviceSearch('')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                      >
                        Aramayı Temizle
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                      {filteredDevices.map((dev) => {
                        const isSelected = dev.macId === selectedMacId;
                        const isCurrent = dev.macId === deviceIdentity.macId;
                        const expired = isMacDeviceExpired(dev, nowTick);
                        const isWeakNumeric = isNumericOnlyDeviceId(dev.macId);
                        return (
                          <div
                            key={dev.macId}
                            onClick={() => setSelectedMacId(dev.macId)}
                            className={`p-3.5 rounded-xl border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[#006B7D]/20 border-[#00A8C6]'
                                : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-sm font-bold text-white break-all">
                                    {dev.macAddress}
                                  </span>
                                  {isCurrent && (
                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-teal-300 shrink-0">
                                      Bu Cihaz
                                    </span>
                                  )}
                                  {isWeakNumeric && (
                                    <span className="text-[10px] font-semibold text-amber-300 shrink-0">
                                      · Eski (sadece rakam)
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5 truncate">
                                  {dev.label}
                                  {dev.activePlaylist
                                    ? ` · Aktif: ${dev.activePlaylist.name}`
                                    : ' · Liste yok'}
                                </div>
                                <div
                                  className={`text-[11px] mt-1 flex items-center gap-1 ${
                                    expired
                                      ? 'text-rose-400 font-semibold'
                                      : dev.expiresAt
                                        ? 'text-amber-300'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  <Clock className="w-3 h-3 shrink-0" />
                                  {dev.expiresAt ? (
                                    <span>
                                      Bitiş: {formatExpiryDateTime(dev.expiresAt)} (
                                      {formatRemainingDuration(dev.expiresAt, nowTick)})
                                    </span>
                                  ) : (
                                    <span>Süre: Sınırsız</span>
                                  )}
                                </div>
                              </div>

                              <span
                                className={`text-[11px] font-semibold shrink-0 ${
                                  expired
                                    ? 'text-rose-400'
                                    : dev.status === 'active'
                                      ? 'text-emerald-400'
                                      : 'text-amber-400'
                                }`}
                              >
                                {expired
                                  ? 'Süresi Doldu'
                                  : dev.status === 'active'
                                    ? 'Aktif'
                                    : 'Askıda'}
                              </span>
                            </div>

                            <div className="mt-3 pt-2.5 border-t border-white/[0.06] flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleDeviceStatus(dev);
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                                  dev.status === 'active'
                                    ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300'
                                    : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300'
                                }`}
                              >
                                <Power className="w-3 h-3" />
                                {dev.status === 'active' ? 'Yayını Durdur' : 'Aktifleştir'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteDevice(dev);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                Sil
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Register / Add New MAC Address */}
                <section className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-5 space-y-4">
                  <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
                    <Plus className="w-4 h-4 text-sky-400" />
                    Yeni Kod / MAC Adresi Tanımla
                  </h3>
                  <form onSubmit={handleRegisterDevice} className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Harf ve Rakam İçeren Kod (veya MAC)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          value={newMacInput}
                          onChange={(e) => setNewMacInput(e.target.value.toUpperCase())}
                          placeholder="GNCR2026A1"
                          className="flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm font-mono text-white focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => setNewMacInput(generateRandomDeviceCode(10))}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-teal-300 cursor-pointer whitespace-nowrap shrink-0"
                          title="Rastgele güvenli kod üret"
                        >
                          <Shuffle className="w-3.5 h-3.5" />
                          Üret
                        </button>
                      </div>
                      {newMacInput.trim() && !isValidMacInput(newMacInput) && (
                        <p className="text-[11px] text-amber-400 mt-1">
                          Güvenlik için en az bir harf ve bir rakam kullanın (örn: GNCR2026A1).
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Cihaz Etiketi
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={newLabelInput}
                        onChange={(e) => setNewLabelInput(e.target.value)}
                        placeholder="Salon Android TV"
                        className="w-full px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Kullanım Süresi (Lisans)
                      </label>
                      <select
                        value={newDurationPreset}
                        onChange={(e) => setNewDurationPreset(e.target.value as DurationPreset)}
                        className="w-full px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
                      >
                        <option value="unlimited">Sınırsız</option>
                        <option value="1d">1 Gün (Test)</option>
                        <option value="7d">7 Gün (1 Hafta)</option>
                        <option value="30d">1 Ay (30 Gün)</option>
                        <option value="90d">3 Ay (90 Gün)</option>
                        <option value="180d">6 Ay (180 Gün)</option>
                        <option value="365d">1 Yıl (365 Gün)</option>
                        <option value="custom">Özel Bitiş Tarihi / Saati</option>
                      </select>
                    </div>
                    {newDurationPreset === 'custom' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1">
                          Bitiş Tarihi ve Saati
                        </label>
                        <input
                          type="datetime-local"
                          required
                          value={newCustomExpiry}
                          onChange={(e) => setNewCustomExpiry(e.target.value)}
                          className="w-full px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
                        />
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2.5 rounded-lg bg-slate-800 hover:bg-[#006B7D] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Numara / MAC Kaydet
                    </button>
                  </form>
                </section>
              </div>

              {/* RIGHT: MAC Expiry Manager + Assigned Playlists & Upload Playlist to Selected MAC */}
              <div className="lg:col-span-7 space-y-6">
                {/* MAC Usage Duration / License Manager */}
                {selectedDevice && (
                  <section className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
                          <CalendarClock className="w-4 h-4 text-amber-400" />
                          MAC Kullanım Süresi Tanımlama
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Seçili MAC:{' '}
                          <span className="font-mono font-semibold text-sky-300">
                            {selectedDevice.macAddress}
                          </span>{' '}
                          — Süre dolduğunda cihazda uygulama otomatik kilitlenir ve ekranda MAC adresi ile süre bitti uyarısı gösterilir.
                        </p>
                      </div>

                      <div
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                          isMacDeviceExpired(selectedDevice, nowTick)
                            ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                            : selectedDevice.expiresAt
                              ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        }`}
                      >
                        {selectedDevice.expiresAt
                          ? `${formatRemainingDuration(selectedDevice.expiresAt, nowTick)} · ${formatExpiryDateTime(selectedDevice.expiresAt)}`
                          : 'Sınırsız Kullanım'}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {[
                        {label: '1 Gün', days: 1},
                        {label: '7 Gün', days: 7},
                        {label: '1 Ay (30 Gün)', days: 30},
                        {label: '3 Ay', days: 90},
                        {label: '6 Ay', days: 180},
                        {label: '1 Yıl', days: 365},
                      ].map((opt) => (
                        <button
                          key={opt.days}
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleUpdateDeviceExpiry(
                              selectedDevice,
                              Date.now() + opt.days * DAY_MS,
                              opt.label
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-[#006B7D] border border-slate-700 hover:border-[#00A8C6] text-xs font-semibold text-slate-200 hover:text-white cursor-pointer disabled:opacity-50"
                        >
                          +{opt.label}
                        </button>
                      ))}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleUpdateDeviceExpiry(selectedDevice, null, 'Sınırsız')
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-xs font-semibold text-emerald-300 cursor-pointer disabled:opacity-50"
                      >
                        <InfinityIcon className="w-3.5 h-3.5" />
                        Sınırsız Yap
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleUpdateDeviceExpiry(
                            selectedDevice,
                            Date.now() - 1000,
                            'Süre Bitirildi'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/40 text-xs font-semibold text-rose-300 cursor-pointer disabled:opacity-50"
                      >
                        Süreyi Şimdi Bitir
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5 pt-1">
                      <div className="flex-1">
                        <label className="block text-[11px] font-medium text-slate-400 mb-1">
                          Özel Bitiş Tarihi ve Saati
                        </label>
                        <input
                          type="datetime-local"
                          value={selectedCustomExpiry}
                          onChange={(e) => setSelectedCustomExpiry(e.target.value)}
                          className="w-full px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white focus:outline-none focus:border-sky-500"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const parsed = Date.parse(selectedCustomExpiry);
                          if (!Number.isFinite(parsed) || parsed <= 0) {
                            showNotice('err', 'Geçerli bir bitiş tarihi ve saati seçin.');
                            return;
                          }
                          void handleUpdateDeviceExpiry(selectedDevice, parsed, 'Özel Tarih');
                        }}
                        className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        Bitiş Tarihini Kaydet
                      </button>
                    </div>
                  </section>
                )}

                {/* Active Playlists for Selected MAC */}
                <section className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-6 space-y-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-white">
                      Atanan Çalma Listeleri
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Seçili MAC:{' '}
                      <span className="font-mono font-semibold text-sky-300">
                        {selectedDevice?.macAddress || formatMacAddress(selectedMacId)}
                      </span>{' '}
                      — Yüklenen liste cihazda otomatik açılır, silindiğinde yayın anında kapanır.
                    </p>
                  </div>

                  {selectedPlaylists.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
                      Bu MAC adresine henüz çalma listesi yüklenmemiş. Aşağıdaki formdan
                      Xtream Codes veya M3U URL yükleyebilirsiniz.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {selectedPlaylists.map((pl) => {
                        const isThisDevice = pl.macId === deviceIdentity.macId;
                        const isActiveOnMac = selectedDevice?.activePlaylist?.id === pl.id;

                        return (
                          <div
                            key={pl.id}
                            className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-white truncate">
                                  {pl.name}
                                </span>
                                {isActiveOnMac && (
                                  <span className="text-[11px] font-semibold text-emerald-400">
                                    · Cihazda Aktif
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-400 mt-0.5 truncate">
                                {pl.type === 'xtream'
                                  ? `Xtream Codes · ${pl.username} @ ${pl.serverUrl}`
                                  : `M3U URL · ${pl.m3uUrl}`}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {!isActiveOnMac && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleActivatePlaylist(pl)}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-[#006B7D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  Aktif Yap
                                </button>
                              )}
                              {isThisDevice &&
                                selectedDevice?.status !== 'suspended' &&
                                !isMacDeviceExpired(selectedDevice, nowTick) && (
                                <button
                                  type="button"
                                  disabled={isLoading || busy}
                                  onClick={() => {
                                    setFeedback(null);
                                    clearError();
                                    void connectMacPlaylist(pl, pl.macId);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#006B7D] hover:bg-[#008299] text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                                >
                                  <Play className="w-3.5 h-3.5 fill-current" />
                                  Oynatıcıda Aç
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openEditPlaylistModal(pl)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Değiştir
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleDeletePlaylist(pl.macId, pl.id, pl.name)
                                }
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Sil (Yayını Kapat)
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Upload New Playlist to MAC */}
                <section className="rounded-2xl bg-[#0A0A0A] border border-white/10 p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Upload className="w-4 h-4 text-sky-400" />
                      <h2 className="font-display text-base font-bold text-white">
                        Kod / MAC Adresine Çalma Listesi Yükle
                      </h2>
                    </div>

                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 self-start">
                      <button
                        type="button"
                        onClick={() => setAssignTab('xtream')}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          assignTab === 'xtream'
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Xtream Codes API
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssignTab('m3u_url')}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          assignTab === 'm3u_url'
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        M3U URL
                      </button>
                    </div>
                  </div>

                  <form onSubmit={handleAssignPlaylist} className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Hedef Kod / MAC Adresi (harf ve rakam, çift nokta olmadan)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          required
                          value={assignMacInput}
                          onChange={(e) => setAssignMacInput(e.target.value.toUpperCase())}
                          placeholder="GNCR2026A1"
                          className="flex-1 min-w-0 px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => setAssignMacInput(generateRandomDeviceCode(10))}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-teal-300 cursor-pointer whitespace-nowrap shrink-0"
                          title="Rastgele güvenli kod üret"
                        >
                          <Shuffle className="w-3.5 h-3.5" />
                          Kod Üret
                        </button>
                      </div>
                      {assignMacInput.trim() && !isValidMacInput(assignMacInput) && (
                        <p className="text-[11px] text-amber-400 mt-1">
                          Güvenlik için en az bir harf ve bir rakam kullanın (örn: GNCR2026A1).
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Çalma Listesi Adı
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={plName}
                        onChange={(e) => setPlName(e.target.value)}
                        placeholder="Örn: Salon TV VIP Liste"
                        className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    {assignTab === 'xtream' ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-slate-300 mb-1.5">
                              Kullanıcı Adı
                            </label>
                            <input
                              type="text"
                              required
                              maxLength={120}
                              value={plUser}
                              onChange={(e) => setPlUser(e.target.value)}
                              placeholder="kullanici"
                              className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-300 mb-1.5">
                              Şifre
                            </label>
                            <div className="relative">
                              <input
                                type={showPass ? 'text' : 'password'}
                                required
                                maxLength={120}
                                value={plPass}
                                onChange={(e) => setPlPass(e.target.value)}
                                placeholder="••••••••"
                                className="w-full px-4 py-2.5 pr-10 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                              />
                              <button
                                type="button"
                                onClick={() => setShowPass((s) => !s)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                              >
                                {showPass ? (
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
                            Sunucu URL
                          </label>
                          <div className="relative">
                            <Server className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              required
                              maxLength={500}
                              value={plServer}
                              onChange={(e) => setPlServer(e.target.value)}
                              placeholder="http://sunucu.com:8080"
                              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                            />
                          </div>
                        </div>
                      </>
                    ) : (
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          M3U Playlist URL
                        </label>
                        <div className="relative">
                          <Link2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="url"
                            required
                            maxLength={1000}
                            value={plM3uUrl}
                            onChange={(e) => setPlM3uUrl(e.target.value)}
                            placeholder="http://sunucu.com/get.php?username=...&type=m3u_plus"
                            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-3 px-6 rounded-xl bg-gradient-to-r from-[#006B7D] to-sky-600 hover:from-[#008299] hover:to-sky-500 text-white font-semibold text-sm shadow-lg transition-all cursor-pointer disabled:opacity-50"
                    >
                      {busy
                        ? 'Yükleniyor...'
                        : `${assignMacInput.trim() ? formatMacAddress(assignMacInput) : selectedDevice?.macAddress || formatMacAddress(selectedMacId)} Adresine Yükle`}
                    </button>
                  </form>
                </section>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Edit Assigned Playlist Modal */}
      {editingPlaylist && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !busy && setEditingPlaylist(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[#0A0A0A] border border-white/15 shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-white flex items-center gap-2">
                  <Pencil className="w-4 h-4 text-amber-400" />
                  Çalma Listesini Değiştir
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Kod / MAC, kullanıcı adı, şifre ve DNS adresini güncelleyebilirsiniz.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditingPlaylist(null)}
                aria-label="Kapat"
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 w-fit">
              <button
                type="button"
                onClick={() => setEditType('xtream')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  editType === 'xtream'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Xtream Codes API
              </button>
              <button
                type="button"
                onClick={() => setEditType('m3u_url')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  editType === 'm3u_url'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                M3U URL
              </button>
            </div>

            <form onSubmit={handleSaveEditPlaylist} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Kod / MAC Adresi (harf ve rakam, çift nokta olmadan)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    value={editMacInput}
                    onChange={(e) => setEditMacInput(e.target.value.toUpperCase())}
                    placeholder="GNCR2026A1"
                    className="flex-1 min-w-0 px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="button"
                    onClick={() => setEditMacInput(generateRandomDeviceCode(10))}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-teal-300 cursor-pointer whitespace-nowrap shrink-0"
                    title="Rastgele güvenli kod üret"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Kod Üret
                  </button>
                </div>
                {normalizeMacId(editMacInput) !== editingPlaylist.macId &&
                  editMacInput.trim().length > 0 &&
                  (isValidMacInput(editMacInput) ? (
                    <p className="text-[11px] text-sky-300 mt-1">
                      Liste yeni koda ({formatMacAddress(editMacInput)}) taşınacak ve eski koddaki yayın kapatılacak.
                    </p>
                  ) : (
                    <p className="text-[11px] text-amber-400 mt-1">
                      Güvenlik için en az bir harf ve bir rakam kullanın (örn: GNCR2026A1).
                    </p>
                  ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Çalma Listesi Adı
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Örn: Salon TV VIP Liste"
                  className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              {editType === 'xtream' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Kullanıcı Adı
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={editUser}
                        onChange={(e) => setEditUser(e.target.value)}
                        placeholder="kullanici"
                        className="w-full px-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Şifre
                      </label>
                      <div className="relative">
                        <input
                          type={showEditPass ? 'text' : 'password'}
                          required
                          maxLength={120}
                          value={editPass}
                          onChange={(e) => setEditPass(e.target.value)}
                          placeholder="••••••••"
                          className="w-full px-4 py-2.5 pr-10 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditPass((s) => !s)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {showEditPass ? (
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
                      Sunucu / DNS Adresi
                    </label>
                    <div className="relative">
                      <Server className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        maxLength={500}
                        value={editServer}
                        onChange={(e) => setEditServer(e.target.value)}
                        placeholder="http://sunucu.com:8080"
                        className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    M3U Playlist URL
                  </label>
                  <div className="relative">
                    <Link2 className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="url"
                      required
                      maxLength={1000}
                      value={editM3uUrl}
                      onChange={(e) => setEditM3uUrl(e.target.value)}
                      placeholder="http://sunucu.com/get.php?username=...&type=m3u_plus"
                      className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditingPlaylist(null)}
                  className="px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
