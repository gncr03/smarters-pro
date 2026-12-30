import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {db, handleFirestoreError, OperationType} from './firebase';

const STORAGE_DEVICE_MAC = 'smarters_device_mac_v1';

export interface DeviceIdentity {
  macId: string; // Mixed letter+digit ID (e.g. GNCR2026A1) or legacy 12-hex MAC ID
  macAddress: string; // Plain mixed code (e.g. GNCR2026A1) or legacy AA:BB:CC:DD:EE:FF
}

export interface ActiveMacPlaylistSnapshot {
  id: string;
  name: string;
  type: 'xtream' | 'm3u_url';
  serverUrl: string;
  username: string;
  password: string;
  m3uUrl: string;
}

export interface MacDeviceRecord {
  macId: string;
  macAddress: string;
  label: string;
  status: 'active' | 'suspended';
  ownerId: string;
  activePlaylist: ActiveMacPlaylistSnapshot | null;
  expiresAt: number | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MacPlaylistRecord {
  id: string;
  macId: string;
  ownerId: string;
  name: string;
  type: 'xtream' | 'm3u_url';
  serverUrl: string;
  username: string;
  password: string;
  m3uUrl: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AssignMacPlaylistInput {
  name: string;
  type: 'xtream' | 'm3u_url';
  serverUrl?: string;
  username?: string;
  password?: string;
  m3uUrl?: string;
}

const HEX_CHARS = '0123456789ABCDEF';
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Excludes O/I to avoid confusion on TV remotes
const CODE_DIGITS = '23456789'; // Excludes 0/1 to avoid confusion on TV remotes
const CODE_MIXED = CODE_LETTERS + CODE_DIGITS;
const MAC_ID_REGEX = /^[0-9A-Z]{1,128}$/;
const LEGACY_HEX_MAC_REGEX = /^[0-9A-F]{12}$/;
const HAS_LETTER_REGEX = /[A-Z]/;
const HAS_DIGIT_REGEX = /[0-9]/;

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

export function normalizeMacId(raw: string): string {
  return raw
    .replace(/[ıİ]/g, 'I')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 128);
}

export function formatMacAddress(raw: string): string {
  const trimmed = raw.trim();
  const clean = trimmed
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/[^0-9A-Za-z]/g, '')
    .slice(0, 128);
  const upper = clean.toUpperCase();
  if (trimmed.includes(':') && clean.length === 12 && LEGACY_HEX_MAC_REGEX.test(upper)) {
    return upper.match(/.{1,2}/g)!.join(':');
  }
  return clean || trimmed;
}

export function isMixedLetterDigitCode(raw: string): boolean {
  const clean = normalizeMacId(raw);
  return (
    clean.length >= 2 &&
    clean.length <= 128 &&
    HAS_LETTER_REGEX.test(clean) &&
    HAS_DIGIT_REGEX.test(clean)
  );
}

export function isLegacyColonMac(raw: string): boolean {
  const trimmed = raw.trim().toUpperCase();
  const clean = normalizeMacId(trimmed);
  return trimmed.includes(':') && clean.length === 12 && LEGACY_HEX_MAC_REGEX.test(clean);
}

export function isNumericOnlyDeviceId(raw: string): boolean {
  const clean = normalizeMacId(raw);
  return clean.length > 0 && /^[0-9]+$/.test(clean);
}

export function isValidMacInput(raw: string): boolean {
  return MAC_ID_REGEX.test(normalizeMacId(raw));
}

export function generateRandomDeviceCode(length = 10): string {
  const safeLen = Math.max(6, Math.min(32, Math.floor(length)));
  const bytes = randomBytes(safeLen + 4);
  const chars: string[] = [];
  // Guarantee at least 2 letters and 2 digits for readability & strength
  chars.push(CODE_LETTERS[bytes[0] % CODE_LETTERS.length]);
  chars.push(CODE_DIGITS[bytes[1] % CODE_DIGITS.length]);
  for (let i = 2; i < safeLen; i++) {
    chars.push(CODE_MIXED[bytes[i] % CODE_MIXED.length]);
  }
  // Fisher-Yates shuffle so letters/digits are mixed naturally
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[(i + 2) % bytes.length] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function generateMacAddress(): string {
  const bytes = randomBytes(6);
  // Locally administered unicast MAC (bit 1 set, bit 0 clear)
  bytes[0] = (bytes[0] & 0xfe) | 0x02;
  return Array.from(bytes)
    .map((b) => HEX_CHARS[(b >> 4) & 0x0f] + HEX_CHARS[b & 0x0f])
    .join(':');
}

export function getOrCreateDeviceIdentity(): DeviceIdentity {
  let macAddress = localStorage.getItem(STORAGE_DEVICE_MAC) || '';
  if (!isValidMacInput(macAddress)) {
    macAddress = generateMacAddress();
    localStorage.setItem(STORAGE_DEVICE_MAC, macAddress);
  } else {
    macAddress = formatMacAddress(macAddress);
    localStorage.setItem(STORAGE_DEVICE_MAC, macAddress);
  }

  return {
    macId: normalizeMacId(macAddress),
    macAddress,
  };
}

function parseActivePlaylist(raw: unknown): ActiveMacPlaylistSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id) return null;
  return {
    id: obj.id,
    name: String(obj.name || 'MAC Listesi'),
    type: obj.type === 'm3u_url' ? 'm3u_url' : 'xtream',
    serverUrl: String(obj.serverUrl || ''),
    username: String(obj.username || ''),
    password: String(obj.password || ''),
    m3uUrl: String(obj.m3uUrl || ''),
  };
}

const MAX_EXPIRES_AT_MS = 4102444800000; // 2100-01-01T00:00:00Z

function sanitizeExpiresAt(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(Math.floor(num), MAX_EXPIRES_AT_MS);
}

export function isMacDeviceExpired(
  dev: Pick<MacDeviceRecord, 'expiresAt'> | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!dev || typeof dev.expiresAt !== 'number' || dev.expiresAt <= 0) return false;
  return nowMs >= dev.expiresAt;
}

export function formatExpiryDateTime(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || ms <= 0) return 'Sınırsız';
  return new Date(ms).toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRemainingDuration(ms: number | null | undefined, nowMs = Date.now()): string {
  if (typeof ms !== 'number' || ms <= 0) return 'Sınırsız';
  const diff = ms - nowMs;
  if (diff <= 0) return 'Süresi Doldu';
  const totalMinutes = Math.ceil(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) {
    return hours > 0 ? `${days} gün ${hours} sa kaldı` : `${days} gün kaldı`;
  }
  if (hours >= 1) {
    return mins > 0 ? `${hours} sa ${mins} dk kaldı` : `${hours} sa kaldı`;
  }
  return `${Math.max(1, mins)} dk kaldı`;
}

export async function registerOrUpdateMacDevice(params: {
  ownerId: string;
  macAddress: string;
  label: string;
  expiresAt?: number | null;
}): Promise<string> {
  const macId = normalizeMacId(params.macAddress);
  if (!isValidMacInput(params.macAddress)) {
    throw new Error('Geçerli bir harf, numara veya MAC adresi girin.');
  }
  const formattedMac = formatMacAddress(params.macAddress);
  const cleanLabel = (params.label.trim() || `Cihaz ${macId.slice(-4)}`).slice(0, 80);

  const docPath = `macDevices/${macId}`;
  const ref = doc(db, 'macDevices', macId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existingData = snap.data();
      const nextExpiresAt =
        params.expiresAt !== undefined
          ? sanitizeExpiresAt(params.expiresAt)
          : sanitizeExpiresAt(existingData.expiresAt);
      await updateDoc(ref, {
        label: cleanLabel,
        status: 'active',
        activePlaylist: parseActivePlaylist(existingData.activePlaylist),
        expiresAt: nextExpiresAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        macAddress: formattedMac,
        label: cleanLabel,
        status: 'active',
        ownerId: params.ownerId,
        activePlaylist: null,
        expiresAt: sanitizeExpiresAt(params.expiresAt),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return macId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function setMacDeviceExpiry(
  macId: string,
  expiresAt: number | null
): Promise<void> {
  const cleanMacId = normalizeMacId(macId);
  if (!MAC_ID_REGEX.test(cleanMacId)) {
    throw new Error('Geçerli bir numara veya MAC adresi bulunamadı.');
  }
  const docPath = `macDevices/${cleanMacId}`;
  try {
    await updateDoc(doc(db, 'macDevices', cleanMacId), {
      expiresAt: sanitizeExpiresAt(expiresAt),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function setMacDeviceStatus(
  macId: string,
  status: 'active' | 'suspended'
): Promise<void> {
  const cleanMacId = normalizeMacId(macId);
  const docPath = `macDevices/${cleanMacId}`;
  const ref = doc(db, 'macDevices', cleanMacId);
  try {
    const snap = await getDoc(ref);
    const existingActive = snap.exists() ? parseActivePlaylist(snap.data().activePlaylist) : null;
    await updateDoc(ref, {
      status,
      activePlaylist: existingActive,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function setActiveMacPlaylist(
  macId: string,
  playlist: ActiveMacPlaylistSnapshot | null
): Promise<void> {
  const cleanMacId = normalizeMacId(macId);
  const docPath = `macDevices/${cleanMacId}`;
  try {
    await updateDoc(doc(db, 'macDevices', cleanMacId), {
      activePlaylist: playlist,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function assignPlaylistToMac(params: {
  ownerId: string;
  macAddress: string;
  deviceLabel?: string;
  playlist: AssignMacPlaylistInput;
}): Promise<string> {
  const macId = await registerOrUpdateMacDevice({
    ownerId: params.ownerId,
    macAddress: params.macAddress,
    label: params.deviceLabel || `Cihaz ${normalizeMacId(params.macAddress).slice(-4)}`,
  });

  const cleanName = params.playlist.name.trim().slice(0, 100);
  if (!cleanName) {
    throw new Error('Çalma listesi adı gereklidir.');
  }

  const isXtream = params.playlist.type === 'xtream';
  const serverUrl = isXtream ? (params.playlist.serverUrl || '').trim().slice(0, 500) : '';
  const username = isXtream ? (params.playlist.username || '').trim().slice(0, 120) : '';
  const password = isXtream ? (params.playlist.password || '').trim().slice(0, 120) : '';
  const m3uUrl = !isXtream ? (params.playlist.m3uUrl || '').trim().slice(0, 1000) : '';

  if (isXtream && (!serverUrl || !username)) {
    throw new Error('Xtream için sunucu adresi ve kullanıcı adı gereklidir.');
  }
  if (!isXtream && !m3uUrl) {
    throw new Error('M3U URL adresi gereklidir.');
  }

  const playlistId = `pl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const docPath = `macDevices/${macId}/playlists/${playlistId}`;

  const snapshotPayload: ActiveMacPlaylistSnapshot = {
    id: playlistId,
    name: cleanName,
    type: params.playlist.type,
    serverUrl,
    username,
    password,
    m3uUrl,
  };

  try {
    await setDoc(doc(db, 'macDevices', macId, 'playlists', playlistId), {
      macId,
      ownerId: params.ownerId,
      name: cleanName,
      type: params.playlist.type,
      serverUrl,
      username,
      password,
      m3uUrl,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Mirror to parent MacDevice so player auto-loads immediately without needing panel login
    await updateDoc(doc(db, 'macDevices', macId), {
      status: 'active',
      activePlaylist: snapshotPayload,
      updatedAt: serverTimestamp(),
    });

    return playlistId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateMacPlaylist(params: {
  macId: string;
  playlistId: string;
  ownerId?: string;
  newMacAddress?: string;
  playlist: AssignMacPlaylistInput;
}): Promise<{macId: string; moved: boolean; displayMac: string}> {
  const cleanMacId = normalizeMacId(params.macId);
  if (!MAC_ID_REGEX.test(cleanMacId)) {
    throw new Error('Geçerli bir kod veya MAC adresi bulunamadı.');
  }

  const rawTarget = (params.newMacAddress || '').trim();
  const targetMacId = rawTarget ? normalizeMacId(rawTarget) : cleanMacId;
  const isMoving = targetMacId !== cleanMacId;

  if (isMoving) {
    if (!isValidMacInput(rawTarget)) {
      throw new Error('Geçerli bir harf, numara veya MAC adresi girin.');
    }
    if (!params.ownerId) {
      throw new Error('Kod/MAC değiştirmek için oturum bilgisi gereklidir.');
    }
  }

  const cleanName = params.playlist.name.trim().slice(0, 100);
  if (!cleanName) {
    throw new Error('Çalma listesi adı gereklidir.');
  }

  const isXtream = params.playlist.type === 'xtream';
  const serverUrl = isXtream ? (params.playlist.serverUrl || '').trim().slice(0, 500) : '';
  const username = isXtream ? (params.playlist.username || '').trim().slice(0, 120) : '';
  const password = isXtream ? (params.playlist.password || '').trim().slice(0, 120) : '';
  const m3uUrl = !isXtream ? (params.playlist.m3uUrl || '').trim().slice(0, 1000) : '';

  if (isXtream && (!serverUrl || !username)) {
    throw new Error('Xtream için sunucu/DNS adresi ve kullanıcı adı gereklidir.');
  }
  if (!isXtream && !m3uUrl) {
    throw new Error('M3U URL adresi gereklidir.');
  }

  const snapshotPayload: ActiveMacPlaylistSnapshot = {
    id: params.playlistId,
    name: cleanName,
    type: params.playlist.type,
    serverUrl,
    username,
    password,
    m3uUrl,
  };

  if (!isMoving) {
    const docPath = `macDevices/${cleanMacId}/playlists/${params.playlistId}`;
    const playlistRef = doc(db, 'macDevices', cleanMacId, 'playlists', params.playlistId);
    try {
      await updateDoc(playlistRef, {
        name: cleanName,
        type: params.playlist.type,
        serverUrl,
        username,
        password,
        m3uUrl,
        updatedAt: serverTimestamp(),
      });

      // Keep parent MacDevice activePlaylist in sync so the player picks up updated credentials immediately
      const deviceRef = doc(db, 'macDevices', cleanMacId);
      const deviceSnap = await getDoc(deviceRef);
      if (deviceSnap.exists()) {
        const currentActive = parseActivePlaylist(deviceSnap.data().activePlaylist);
        if (currentActive && currentActive.id === params.playlistId) {
          await updateDoc(deviceRef, {
            activePlaylist: snapshotPayload,
            updatedAt: serverTimestamp(),
          });
        }
      }
      return {
        macId: cleanMacId,
        moved: false,
        displayMac: formatMacAddress(rawTarget || cleanMacId),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  }

  const targetDisplayMac = formatMacAddress(rawTarget);
  const oldDeviceRef = doc(db, 'macDevices', cleanMacId);
  const targetDeviceRef = doc(db, 'macDevices', targetMacId);
  const oldPlaylistRef = doc(db, 'macDevices', cleanMacId, 'playlists', params.playlistId);
  const targetPlaylistRef = doc(db, 'macDevices', targetMacId, 'playlists', params.playlistId);
  const docPath = `macDevices/${targetMacId}/playlists/${params.playlistId}`;

  try {
    const [oldDeviceSnap, targetDeviceSnap] = await Promise.all([
      getDoc(oldDeviceRef),
      getDoc(targetDeviceRef),
    ]);

    const oldData = oldDeviceSnap.exists() ? oldDeviceSnap.data() : null;
    const oldActive = oldData ? parseActivePlaylist(oldData.activePlaylist) : null;
    const wasActiveOnOld = Boolean(oldActive && oldActive.id === params.playlistId);
    const inheritedLabel = oldData?.label ? String(oldData.label) : `Cihaz ${targetMacId.slice(-4)}`;
    const inheritedExpiresAt = oldData ? sanitizeExpiresAt(oldData.expiresAt) : null;

    if (!targetDeviceSnap.exists()) {
      await registerOrUpdateMacDevice({
        ownerId: params.ownerId!,
        macAddress: rawTarget,
        label: inheritedLabel,
        expiresAt: inheritedExpiresAt,
      });
    }

    const targetActive = targetDeviceSnap.exists()
      ? parseActivePlaylist(targetDeviceSnap.data().activePlaylist)
      : null;

    await setDoc(targetPlaylistRef, {
      macId: targetMacId,
      ownerId: params.ownerId!,
      name: cleanName,
      type: params.playlist.type,
      serverUrl,
      username,
      password,
      m3uUrl,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (wasActiveOnOld || !targetActive) {
      await updateDoc(targetDeviceRef, {
        status: 'active',
        activePlaylist: snapshotPayload,
        updatedAt: serverTimestamp(),
      });
    }

    await deleteDoc(oldPlaylistRef);
    if (wasActiveOnOld && oldDeviceSnap.exists()) {
      await updateDoc(oldDeviceRef, {
        activePlaylist: null,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      macId: targetMacId,
      moved: true,
      displayMac: targetDisplayMac,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteMacPlaylist(macId: string, playlistId: string): Promise<void> {
  const cleanMacId = normalizeMacId(macId);
  const docPath = `macDevices/${cleanMacId}/playlists/${playlistId}`;
  try {
    await deleteDoc(doc(db, 'macDevices', cleanMacId, 'playlists', playlistId));

    // If the deleted playlist was active on this MAC, clear activePlaylist immediately so player stops stream!
    const deviceRef = doc(db, 'macDevices', cleanMacId);
    const deviceSnap = await getDoc(deviceRef);
    if (deviceSnap.exists()) {
      const currentActive = parseActivePlaylist(deviceSnap.data().activePlaylist);
      if (!currentActive || currentActive.id === playlistId) {
        await updateDoc(deviceRef, {
          activePlaylist: null,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function deleteMacDeviceWithPlaylists(
  macId: string,
  ownerId: string
): Promise<void> {
  const cleanMacId = normalizeMacId(macId);
  const playlistsPath = `macDevices/${cleanMacId}/playlists`;
  try {
    const q = query(
      collection(db, 'macDevices', cleanMacId, 'playlists'),
      where('ownerId', '==', ownerId)
    );
    const snap = await getDocs(q);
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
    await deleteDoc(doc(db, 'macDevices', cleanMacId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, playlistsPath);
  }
}

function mapMacDeviceDoc(id: string, data: Record<string, unknown>): MacDeviceRecord {
  return {
    macId: id,
    macAddress: String(data.macAddress || formatMacAddress(id)),
    label: String(data.label || id),
    status: data.status === 'suspended' ? 'suspended' : 'active',
    ownerId: String(data.ownerId || ''),
    activePlaylist: parseActivePlaylist(data.activePlaylist),
    expiresAt: sanitizeExpiresAt(data.expiresAt),
    createdAt: data.createdAt as Timestamp | undefined,
    updatedAt: data.updatedAt as Timestamp | undefined,
  };
}

export async function fetchOwnerMacDevices(ownerId: string): Promise<MacDeviceRecord[]> {
  const path = 'macDevices';
  try {
    const q = query(collection(db, 'macDevices'), where('ownerId', '==', ownerId));
    const snapshot = await getDocs(q);
    return snapshot.docs.map((d) => mapMacDeviceDoc(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToOwnerMacDevices(
  ownerId: string,
  onData: (devices: MacDeviceRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'macDevices';
  const q = query(collection(db, 'macDevices'), where('ownerId', '==', ownerId));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => mapMacDeviceDoc(d.id, d.data()));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}

interface FirestoreRestValue {
  stringValue?: string;
  integerValue?: string | number;
  doubleValue?: number;
  nullValue?: null;
  mapValue?: {fields?: Record<string, FirestoreRestValue>};
}

function parseFirestoreRestMacDevice(
  macId: string,
  fields?: Record<string, FirestoreRestValue>
): MacDeviceRecord | null {
  if (!fields) return null;
  const str = (key: string) => fields[key]?.stringValue ?? '';
  const plFields = fields.activePlaylist?.mapValue?.fields;
  let activePlaylist: ActiveMacPlaylistSnapshot | null = null;
  if (plFields && plFields.id?.stringValue) {
    activePlaylist = {
      id: plFields.id.stringValue,
      name: plFields.name?.stringValue || 'MAC Listesi',
      type: plFields.type?.stringValue === 'm3u_url' ? 'm3u_url' : 'xtream',
      serverUrl: plFields.serverUrl?.stringValue || '',
      username: plFields.username?.stringValue || '',
      password: plFields.password?.stringValue || '',
      m3uUrl: plFields.m3uUrl?.stringValue || '',
    };
  }
  const rawExp = fields.expiresAt?.integerValue ?? fields.expiresAt?.doubleValue ?? null;
  return {
    macId,
    macAddress: str('macAddress') || formatMacAddress(macId),
    label: str('label') || macId,
    status: str('status') === 'suspended' ? 'suspended' : 'active',
    ownerId: str('ownerId'),
    activePlaylist,
    expiresAt: sanitizeExpiresAt(rawExp),
  };
}

async function fetchMacDeviceViaRest(macId: string): Promise<MacDeviceRecord | null | undefined> {
  const cleanMacId = normalizeMacId(macId);
  if (!MAC_ID_REGEX.test(cleanMacId)) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId
  )}/documents/macDevices/${encodeURIComponent(cleanMacId)}?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;

  try {
    let status = 0;
    let payload: {fields?: Record<string, FirestoreRestValue>} | null = null;

    const nativeHttp = (
      window as Window & {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          Plugins?: {
            CapacitorHttp?: {
              get: (opts: {
                url: string;
                responseType?: 'text' | 'json';
                connectTimeout?: number;
                readTimeout?: number;
              }) => Promise<{status: number; data: unknown}>;
            };
          };
        };
      }
    ).Capacitor?.Plugins?.CapacitorHttp;

    let usedNative = false;
    if (nativeHttp && typeof nativeHttp.get === 'function') {
      try {
        const resp = await nativeHttp.get({
          url,
          responseType: 'text',
          connectTimeout: 12000,
          readTimeout: 15000,
        });
        usedNative = true;
        status = resp.status;
        if (status === 200) {
          payload =
            typeof resp.data === 'string'
              ? (JSON.parse(resp.data) as {fields?: Record<string, FirestoreRestValue>})
              : (resp.data as {fields?: Record<string, FirestoreRestValue>});
        }
      } catch {
        usedNative = false;
      }
    }

    if (!usedNative) {
      const res = await fetch(url, {cache: 'no-store'});
      status = res.status;
      if (res.ok) {
        payload = (await res.json()) as {fields?: Record<string, FirestoreRestValue>};
      }
    }

    if (status === 404) return null;
    if (status !== 200 || !payload) return undefined;
    return parseFirestoreRestMacDevice(cleanMacId, payload.fields);
  } catch {
    return undefined;
  }
}

function getDeviceSignature(dev: MacDeviceRecord | null): string {
  if (!dev) return 'NULL';
  const pl = dev.activePlaylist;
  const exp = dev.expiresAt ?? 'INF';
  return `${dev.macId}|${dev.status}|${exp}|${pl ? `${pl.id}|${pl.name}|${pl.type}|${pl.serverUrl}|${pl.username}|${pl.password}|${pl.m3uUrl}` : 'NONE'}`;
}

export function subscribeToMacDevice(
  macId: string,
  onData: (device: MacDeviceRecord | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const cleanMacId = normalizeMacId(macId);
  const path = `macDevices/${cleanMacId}`;
  let disposed = false;
  let lastEmittedSig: string | null = null;
  let sdkHealthy = false;

  const emitIfChanged = (dev: MacDeviceRecord | null) => {
    if (disposed) return;
    const sig = getDeviceSignature(dev);
    if (sig === lastEmittedSig) return;
    lastEmittedSig = sig;
    onData(dev);
  };

  const syncFromRest = () => {
    void fetchMacDeviceViaRest(cleanMacId).then((dev) => {
      if (dev !== undefined) {
        emitIfChanged(dev);
      }
    });
  };

  // Immediate REST fetch so Android APK gets MAC playlist instantly on launch even before WebChannel connects
  syncFromRest();

  const unsubSnapshot = onSnapshot(
    doc(db, 'macDevices', cleanMacId),
    (snap) => {
      const fromServer = !snap.metadata.fromCache;
      if (fromServer) {
        sdkHealthy = true;
      } else if (!snap.exists()) {
        // Ignore stale empty cache snapshots while waiting for server or REST
        return;
      }
      if (!snap.exists()) {
        emitIfChanged(null);
        return;
      }
      const data = snap.data();
      emitIfChanged({
        macId: snap.id,
        macAddress: String(data.macAddress || formatMacAddress(snap.id)),
        label: String(data.label || snap.id),
        status: data.status === 'suspended' ? 'suspended' : 'active',
        ownerId: String(data.ownerId || ''),
        activePlaylist: parseActivePlaylist(data.activePlaylist),
        expiresAt: sanitizeExpiresAt(data.expiresAt),
        createdAt: data.createdAt as Timestamp | undefined,
        updatedAt: data.updatedAt as Timestamp | undefined,
      });
    },
    (error) => {
      sdkHealthy = false;
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );

  // Safety net poll for Android TV / restricted networks: keeps playlist additions, edits & deletions synced even if SDK stream drops
  const pollTimer = window.setInterval(() => {
    if (disposed || sdkHealthy) return;
    syncFromRest();
  }, 5000);

  const onVisibilityChange = () => {
    if (!disposed && document.visibilityState === 'visible') {
      syncFromRest();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    disposed = true;
    window.clearInterval(pollTimer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    unsubSnapshot();
  };
}

export function subscribeToMacPlaylists(
  macId: string,
  ownerId: string,
  onData: (playlists: MacPlaylistRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const cleanMacId = normalizeMacId(macId);
  const path = `macDevices/${cleanMacId}/playlists`;
  const q = query(
    collection(db, 'macDevices', cleanMacId, 'playlists'),
    where('ownerId', '==', ownerId)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: MacPlaylistRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          macId: String(data.macId || cleanMacId),
          ownerId: String(data.ownerId || ''),
          name: String(data.name || 'MAC Listesi'),
          type: data.type === 'm3u_url' ? 'm3u_url' : 'xtream',
          serverUrl: String(data.serverUrl || ''),
          username: String(data.username || ''),
          password: String(data.password || ''),
          m3uUrl: String(data.m3uUrl || ''),
          createdAt: data.createdAt as Timestamp | undefined,
          updatedAt: data.updatedAt as Timestamp | undefined,
        };
      });
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    }
  );
}
