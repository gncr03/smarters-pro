import type {
  CategoryItem,
  EpgProgram,
  LiveChannel,
  LoadedCatalog,
  PlaylistProfile,
  SeriesEpisode,
  SeriesItem,
  StreamFormat,
  VodItem,
  XtreamAccountInfo,
} from '../types/iptv';
import {parseM3uPlaylist} from './m3uParser';

interface CapacitorHttpResponse {
  status: number;
  data: unknown;
}

interface CapacitorHttpPlugin {
  get: (options: {
    url: string;
    headers?: Record<string, string>;
    responseType?: 'text' | 'json';
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<CapacitorHttpResponse>;
}

declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: {
        CapacitorHttp?: CapacitorHttpPlugin;
      };
    };
  }
}

export function isAndroidTvNative(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

// Remember Xtream origins that block cloud server IPs (HTTP 403) so subsequent API calls go straight from browser IP
const directXtreamOriginCache = new Map<string, string>();

function normalizeServerBase(serverUrl: string): string {
  const trimmed = serverUrl
    .trim()
    .replace(/\/(player_api|panel_api|get)\.php.*$/i, '')
    .replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function getSafeOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function getDirectBrowserCandidates(baseUrl: string): string[] {
  if (typeof window === 'undefined') return [];
  if (window.location.protocol !== 'https:') return [baseUrl];
  if (/^https:\/\//i.test(baseUrl)) return [baseUrl];
  // On HTTPS pages, browsers block mixed-content http://; safely probe https:// counterpart if default port
  try {
    const parsed = new URL(baseUrl);
    if (!parsed.port || parsed.port === '80' || parsed.port === '443') {
      const upgraded = `https://${parsed.hostname}${parsed.pathname.replace(/\/+$/, '')}`;
      return [upgraded];
    }
  } catch {
    return [];
  }
  return [];
}

async function nativeHttpGetRaw(url: string): Promise<{status: number; data: unknown}> {
  const nativeHttp = window.Capacitor?.Plugins?.CapacitorHttp;
  if (nativeHttp && typeof nativeHttp.get === 'function') {
    try {
      const resp = await nativeHttp.get({
        url,
        headers: {
          'User-Agent': 'IPTVSmartersPro/4.0 (Android TV)',
          Accept: 'application/json, text/plain, */*',
        },
        responseType: 'text',
        connectTimeout: 20000,
        readTimeout: 60000,
      });
      return {status: resp.status, data: resp.data};
    } catch {
      // Fall back to WebView fetch if native plugin call fails
    }
  }
  const res = await fetch(url);
  const text = await res.text();
  return {status: res.status, data: text};
}

async function callXtreamDirect<T>(
  serverUrl: string,
  username: string,
  password: string,
  action?: string,
  extraParams?: Record<string, string | number>
): Promise<T> {
  const base = normalizeServerBase(serverUrl);
  const endpoint = new URL(`${base}/player_api.php`);
  endpoint.searchParams.set('username', username.trim());
  endpoint.searchParams.set('password', password.trim());
  if (action) endpoint.searchParams.set('action', action);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      endpoint.searchParams.set(k, String(v));
    }
  }
  const {status, data} = await nativeHttpGetRaw(endpoint.toString());
  if (status < 200 || status >= 300) {
    throw new Error(`Sunucu yanıt hatası (${status})`);
  }
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) {
      throw new Error('Xtream sunucusu boş yanıt döndürdü.');
    }
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      throw new Error('Xtream sunucusu geçersiz JSON yanıtı döndürdü.');
    }
  }
  return data as T;
}

async function callXtreamBrowserDirect<T>(
  baseUrl: string,
  username: string,
  password: string,
  action?: string,
  extraParams?: Record<string, string | number>,
  timeoutMs = 10000
): Promise<T> {
  const endpoint = new URL(`${baseUrl}/player_api.php`);
  endpoint.searchParams.set('username', username.trim());
  endpoint.searchParams.set('password', password.trim());
  if (action) endpoint.searchParams.set('action', action);
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      endpoint.searchParams.set(k, String(v));
    }
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint.toString(), {
      method: 'GET',
      mode: 'cors',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Sunucu yanıt hatası: HTTP ${res.status}`);
    }
    const text = (await res.text()).trim();
    if (!text) {
      throw new Error('Xtream sunucusu boş yanıt döndürdü.');
    }
    return JSON.parse(text) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

async function callXtreamApi<T>(
  serverUrl: string,
  username: string,
  password: string,
  action?: string,
  extraParams?: Record<string, string | number>
): Promise<T> {
  if (isAndroidTvNative()) {
    return callXtreamDirect<T>(serverUrl, username, password, action, extraParams);
  }

  const base = normalizeServerBase(serverUrl);
  const origin = getSafeOrigin(base);
  const cachedDirectBase = origin ? directXtreamOriginCache.get(origin) : undefined;

  // If this Xtream origin previously worked directly from browser IP (e.g. cloud IP was 403), prefer direct first
  if (origin && cachedDirectBase) {
    try {
      return await callXtreamBrowserDirect<T>(
        cachedDirectBase,
        username,
        password,
        action,
        extraParams,
        12000
      );
    } catch {
      directXtreamOriginCache.delete(origin);
    }
  }

  const res = await fetch('/api/xtream', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      serverUrl: base,
      username: username.trim(),
      password: password.trim(),
      action,
      extraParams,
    }),
  });

  const rawText = await res.text();
  let json: {error?: string} & Record<string, unknown> = {};
  try {
    json = rawText ? (JSON.parse(rawText) as {error?: string} & Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    // If IPTV server blocked our cloud proxy IP with 403/502/503, transparently try user's browser IP
    if (res.status === 403 || res.status === 502 || res.status === 503) {
      const candidates = getDirectBrowserCandidates(base);
      for (const directBase of candidates) {
        try {
          const directData = await callXtreamBrowserDirect<T>(
            directBase,
            username,
            password,
            action,
            extraParams,
            5500
          );
          if (origin) {
            directXtreamOriginCache.set(origin, directBase);
          }
          return directData;
        } catch {
          // Keep trying next candidate or fall through to server error message
        }
      }
    }
    throw new Error(json?.error || `Sunucu yanıt hatası: HTTP ${res.status}`);
  }

  return json as unknown as T;
}

function isAdultCategoryName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes('adult') ||
    lower.includes('xxx') ||
    lower.includes('+18') ||
    lower.includes('18+') ||
    lower.includes('yetişkin')
  );
}

interface RawXtreamAuth {
  user_info?: {
    username?: string;
    status?: string;
    exp_date?: string | null;
    is_trial?: string;
    active_cons?: string;
    max_connections?: string;
    created_at?: string | null;
    allowed_output_formats?: string[];
    auth?: number;
  };
}

interface RawXtreamCategory {
  category_id: string;
  category_name: string;
}

interface RawXtreamLive {
  num?: number;
  name?: string;
  stream_id: number | string;
  stream_icon?: string;
  epg_channel_id?: string;
  category_id?: string;
  tv_archive?: number;
  tv_archive_duration?: number | string;
}

interface RawXtreamVod {
  stream_id: number | string;
  name?: string;
  stream_icon?: string;
  category_id?: string;
  rating?: string | number;
  added?: string;
  container_extension?: string;
}

interface RawXtreamSeries {
  series_id: number | string;
  name?: string;
  cover?: string;
  plot?: string;
  cast?: string;
  genre?: string;
  releaseDate?: string;
  rating?: string | number;
  category_id?: string;
  backdrop_path?: string[];
}

export async function authenticateAndLoadXtream(
  serverUrl: string,
  username: string,
  password: string,
  streamFormat: StreamFormat
): Promise<{accountInfo: XtreamAccountInfo; catalog: LoadedCatalog}> {
  const base = normalizeServerBase(serverUrl);
  let authRes: RawXtreamAuth;
  try {
    authRes = await callXtreamApi<RawXtreamAuth>(base, username, password);
  } catch (apiErr) {
    const msg = apiErr instanceof Error ? apiErr.message : '';
    // Fallback to Xtream M3U endpoint (get.php) if only player_api.php is blocked by WAF (HTTP 403)
    if (msg.includes('403')) {
      const out = streamFormat === 'ts' ? 'ts' : 'm3u8';
      const m3uUrl = `${base}/get.php?username=${encodeURIComponent(username.trim())}&password=${encodeURIComponent(password.trim())}&type=m3u_plus&output=${out}`;
      try {
        const m3uText = await fetchM3uFromUrl(m3uUrl);
        const parsed = parseM3uPlaylist(m3uText);
        if (
          parsed.liveChannels.length > 0 ||
          parsed.vodItems.length > 0 ||
          parsed.seriesItems.length > 0
        ) {
          return {
            accountInfo: {
              username: username.trim(),
              status: 'Active',
              expDate: null,
              isTrial: '0',
              activeCons: '0',
              maxConnections: '1',
              createdAt: null,
              allowedOutputFormats: ['m3u8', 'ts'],
            },
            catalog: parsed,
          };
        }
      } catch {
        // Re-throw the clear original HTTP 403 message below
      }
    }
    throw apiErr;
  }

  if (!authRes?.user_info || authRes.user_info.auth === 0) {
    throw new Error('Kullanıcı adı veya şifre doğrulanamadı.');
  }

  const u = authRes.user_info;
  const accountInfo: XtreamAccountInfo = {
    username: u.username || username,
    status: u.status || 'Active',
    expDate: u.exp_date || null,
    isTrial: u.is_trial || '0',
    activeCons: String(u.active_cons ?? '0'),
    maxConnections: String(u.max_connections ?? '1'),
    createdAt: u.created_at || null,
    allowedOutputFormats: Array.isArray(u.allowed_output_formats) ? u.allowed_output_formats : ['m3u8', 'ts'],
  };

  const [
    rawLiveCats,
    rawLiveStreams,
    rawVodCats,
    rawVodStreams,
    rawSeriesCats,
    rawSeriesList,
  ] = await Promise.all([
    callXtreamApi<RawXtreamCategory[]>(base, username, password, 'get_live_categories').catch(() => []),
    callXtreamApi<RawXtreamLive[]>(base, username, password, 'get_live_streams').catch(() => []),
    callXtreamApi<RawXtreamCategory[]>(base, username, password, 'get_vod_categories').catch(() => []),
    callXtreamApi<RawXtreamVod[]>(base, username, password, 'get_vod_streams').catch(() => []),
    callXtreamApi<RawXtreamCategory[]>(base, username, password, 'get_series_categories').catch(() => []),
    callXtreamApi<RawXtreamSeries[]>(base, username, password, 'get_series').catch(() => []),
  ]);

  const liveCatLookup = new Map<string, string>();
  const liveCategories: CategoryItem[] = (Array.isArray(rawLiveCats) ? rawLiveCats : []).map((c) => {
    liveCatLookup.set(String(c.category_id), c.category_name);
    return {
      categoryId: String(c.category_id),
      categoryName: c.category_name,
      isAdult: isAdultCategoryName(c.category_name),
    };
  });

  const ext = streamFormat === 'ts' ? 'ts' : 'm3u8';
  const liveChannels: LiveChannel[] = (Array.isArray(rawLiveStreams) ? rawLiveStreams : []).map((ch, idx) => {
    const catId = String(ch.category_id || '');
    return {
      id: String(ch.stream_id),
      num: Number(ch.num) || idx + 1,
      name: ch.name || `Kanal ${idx + 1}`,
      streamUrl: `${base}/live/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${ch.stream_id}.${ext}`,
      logo: ch.stream_icon || undefined,
      categoryId: catId,
      categoryName: liveCatLookup.get(catId) || 'Genel',
      epgChannelId: ch.epg_channel_id || undefined,
      tvArchive: Number(ch.tv_archive) === 1,
      tvArchiveDuration: Number(ch.tv_archive_duration) || 0,
    };
  });

  const vodCatLookup = new Map<string, string>();
  const vodCategories: CategoryItem[] = (Array.isArray(rawVodCats) ? rawVodCats : []).map((c) => {
    vodCatLookup.set(String(c.category_id), c.category_name);
    return {
      categoryId: String(c.category_id),
      categoryName: c.category_name,
      isAdult: isAdultCategoryName(c.category_name),
    };
  });

  const vodItems: VodItem[] = (Array.isArray(rawVodStreams) ? rawVodStreams : []).map((v) => {
    const catId = String(v.category_id || '');
    const container = v.container_extension || 'mp4';
    return {
      id: String(v.stream_id),
      name: v.name || 'Film',
      streamUrl: `${base}/movie/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${v.stream_id}.${container}`,
      poster: v.stream_icon || undefined,
      categoryId: catId,
      categoryName: vodCatLookup.get(catId) || 'Filmler',
      rating: v.rating ? String(v.rating) : undefined,
      containerExtension: container,
    };
  });

  const seriesCatLookup = new Map<string, string>();
  const seriesCategories: CategoryItem[] = (Array.isArray(rawSeriesCats) ? rawSeriesCats : []).map((c) => {
    seriesCatLookup.set(String(c.category_id), c.category_name);
    return {
      categoryId: String(c.category_id),
      categoryName: c.category_name,
      isAdult: isAdultCategoryName(c.category_name),
    };
  });

  const seriesItems: SeriesItem[] = (Array.isArray(rawSeriesList) ? rawSeriesList : []).map((s) => {
    const catId = String(s.category_id || '');
    return {
      id: String(s.series_id),
      name: s.name || 'Dizi',
      poster: s.cover || undefined,
      backdrop: Array.isArray(s.backdrop_path) && s.backdrop_path[0] ? s.backdrop_path[0] : undefined,
      categoryId: catId,
      categoryName: seriesCatLookup.get(catId) || 'Diziler',
      rating: s.rating ? String(s.rating) : undefined,
      year: s.releaseDate ? s.releaseDate.slice(0, 4) : undefined,
      genre: s.genre || undefined,
      plot: s.plot || undefined,
      cast: s.cast || undefined,
    };
  });

  return {
    accountInfo,
    catalog: {
      liveCategories,
      liveChannels,
      vodCategories,
      vodItems,
      seriesCategories,
      seriesItems,
      epgByChannel: {},
    },
  };
}

interface RawVodInfo {
  info?: {
    movie_image?: string;
    backdrop_path?: string[];
    plot?: string;
    cast?: string;
    director?: string;
    genre?: string;
    releasedate?: string;
    duration?: string;
    rating?: string | number;
  };
}

export async function fetchXtreamVodDetail(
  profile: PlaylistProfile,
  vod: VodItem
): Promise<Partial<VodItem>> {
  if (profile.type !== 'xtream' || !profile.serverUrl || !profile.username || !profile.password) {
    return {};
  }
  const base = normalizeServerBase(profile.serverUrl);
  const data = await callXtreamApi<RawVodInfo>(
    base,
    profile.username,
    profile.password,
    'get_vod_info',
    {vod_id: vod.id}
  );
  const info = data?.info;
  if (!info) return {};
  return {
    plot: info.plot || vod.plot,
    cast: info.cast || vod.cast,
    director: info.director || vod.director,
    genre: info.genre || vod.genre,
    duration: info.duration || vod.duration,
    year: info.releasedate ? info.releasedate.slice(0, 4) : vod.year,
    rating: info.rating ? String(info.rating) : vod.rating,
    backdrop: Array.isArray(info.backdrop_path) && info.backdrop_path[0] ? info.backdrop_path[0] : vod.backdrop,
  };
}

interface RawSeriesInfo {
  info?: {
    cover?: string;
    plot?: string;
    cast?: string;
    genre?: string;
    releaseDate?: string;
    rating?: string | number;
    backdrop_path?: string[];
  };
  episodes?: Record<
    string,
    Array<{
      id: string | number;
      episode_num: string | number;
      title?: string;
      container_extension?: string;
      info?: {
        duration?: string;
        plot?: string;
        movie_image?: string;
      };
    }>
  >;
}

export async function fetchXtreamSeriesDetail(
  profile: PlaylistProfile,
  series: SeriesItem
): Promise<SeriesItem> {
  if (profile.type !== 'xtream' || !profile.serverUrl || !profile.username || !profile.password) {
    return series;
  }
  const base = normalizeServerBase(profile.serverUrl);
  const data = await callXtreamApi<RawSeriesInfo>(
    base,
    profile.username,
    profile.password,
    'get_series_info',
    {series_id: series.id}
  );

  const seasons: Record<string, SeriesEpisode[]> = {};
  if (data?.episodes && typeof data.episodes === 'object') {
    for (const [seasonKey, epList] of Object.entries(data.episodes)) {
      if (!Array.isArray(epList)) continue;
      seasons[seasonKey] = epList.map((ep, idx) => {
        const ext = ep.container_extension || 'mp4';
        return {
          id: String(ep.id),
          episodeNum: Number(ep.episode_num) || idx + 1,
          seasonNum: Number(seasonKey) || 1,
          title: ep.title || `Bölüm ${ep.episode_num || idx + 1}`,
          streamUrl: `${base}/series/${encodeURIComponent(profile.username!)}/${encodeURIComponent(profile.password!)}/${ep.id}.${ext}`,
          duration: ep.info?.duration,
          overview: ep.info?.plot,
          stillUrl: ep.info?.movie_image,
        };
      });
    }
  }

  return {
    ...series,
    plot: data?.info?.plot || series.plot,
    cast: data?.info?.cast || series.cast,
    genre: data?.info?.genre || series.genre,
    year: data?.info?.releaseDate ? data.info.releaseDate.slice(0, 4) : series.year,
    rating: data?.info?.rating ? String(data.info.rating) : series.rating,
    backdrop:
      (Array.isArray(data?.info?.backdrop_path) && data.info.backdrop_path[0]) || series.backdrop,
    seasons,
  };
}

interface RawEpgListing {
  id?: string;
  title?: string;
  description?: string;
  start_timestamp?: string | number;
  stop_timestamp?: string | number;
  start?: string;
  end?: string;
  has_archive?: number;
}

function decodeBase64Safe(val: string): string {
  try {
    const bytes = Uint8Array.from(atob(val), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return val;
  }
}

export async function fetchXtreamShortEpg(
  profile: PlaylistProfile,
  streamId: string
): Promise<EpgProgram[]> {
  if (profile.type !== 'xtream' || !profile.serverUrl || !profile.username || !profile.password) {
    return [];
  }
  const base = normalizeServerBase(profile.serverUrl);
  const data = await callXtreamApi<{epg_listings?: RawEpgListing[]}>(
    base,
    profile.username,
    profile.password,
    'get_short_epg',
    {stream_id: streamId, limit: 12}
  );
  const listings = Array.isArray(data?.epg_listings) ? data.epg_listings : [];
  return listings.map((item, idx) => {
    const startMs = item.start_timestamp
      ? Number(item.start_timestamp) * 1000
      : item.start
        ? Date.parse(item.start)
        : Date.now();
    const endMs = item.stop_timestamp
      ? Number(item.stop_timestamp) * 1000
      : item.end
        ? Date.parse(item.end)
        : startMs + 3600000;
    return {
      id: item.id || `${streamId}_${idx}`,
      channelId: streamId,
      title: item.title ? decodeBase64Safe(item.title) : 'Program',
      description: item.description ? decodeBase64Safe(item.description) : '',
      start: startMs,
      end: endMs,
      hasArchive: Number(item.has_archive) === 1,
    };
  });
}

export function buildCatchUpStreamUrl(
  profile: PlaylistProfile,
  channelId: string,
  startEpochMs: number,
  durationMin: number
): string {
  if (!profile.serverUrl || !profile.username || !profile.password) return '';
  const base = normalizeServerBase(profile.serverUrl);
  const d = new Date(startEpochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const startFormatted = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}:${pad(d.getHours())}-${pad(d.getMinutes())}`;
  return `${base}/timeshift/${encodeURIComponent(profile.username)}/${encodeURIComponent(profile.password)}/${durationMin}/${startFormatted}/${channelId}.m3u8`;
}

export async function fetchM3uFromUrl(url: string): Promise<string> {
  if (isAndroidTvNative()) {
    const {status, data} = await nativeHttpGetRaw(url);
    if (status < 200 || status >= 300) {
      throw new Error(`M3U listesi indirilemedi (HTTP ${status})`);
    }
    return typeof data === 'string' ? data : JSON.stringify(data);
  }
  const res = await fetch('/api/m3u', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({url}),
  });
  const rawText = await res.text();
  let json: {error?: string; content?: string} = {};
  try {
    json = rawText ? (JSON.parse(rawText) as {error?: string; content?: string}) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    if (res.status === 403 || res.status === 502 || res.status === 503) {
      const origin = getSafeOrigin(url);
      if (origin) {
        const candidates = getDirectBrowserCandidates(url);
        for (const candidateUrl of candidates) {
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 7000);
          try {
            const directRes = await fetch(candidateUrl, {
              method: 'GET',
              mode: 'cors',
              signal: controller.signal,
            });
            if (directRes.ok) {
              return await directRes.text();
            }
          } catch {
            // Fall through to error message
          } finally {
            window.clearTimeout(timer);
          }
        }
      }
    }
    throw new Error(json?.error || `M3U listesi yüklenemedi (HTTP ${res.status}).`);
  }
  return json.content || '';
}

export function resolvePlayableUrl(
  rawUrl: string,
  useProxy: boolean,
  channelKey?: string
): string {
  if (!rawUrl) return '';
  if (isAndroidTvNative()) return rawUrl;
  if (rawUrl.startsWith('/api/stream')) return rawUrl;
  const needsHttpsBridge =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    rawUrl.toLowerCase().startsWith('http://');
  if (useProxy || needsHttpsBridge) {
    const ckParam = channelKey ? `&ck=${encodeURIComponent(channelKey)}` : '';
    return `/api/stream?url=${encodeURIComponent(rawUrl)}${ckParam}`;
  }
  return rawUrl;
}
