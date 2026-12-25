import {spawn} from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';
import express from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Cache validated hostnames for 5 minutes to keep Live TV segment zapping instant
const dnsValidationCache = new Map<string, {valid: boolean; expiresAt: number}>();
const DNS_CACHE_TTL_MS = 5 * 60 * 1000;

// Remember which User-Agent each IPTV panel accepts so anti-bot WAF / HTTP 403 blocks are avoided
const originUserAgentCache = new Map<string, string>();
const XTREAM_USER_AGENTS = [
  'IPTVSmartersPlayer',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'VLC/3.0.20 LibVLC/3.0.20',
  'Dalvik/2.1.0 (Linux; U; Android 11; Shield Android TV Build/RQ1A.210105.003)',
  'IPTVSmartersPro/4.0',
];

// Track active upstream connections per channelKey so switching channels instantly frees 1-connection IPTV slots
const activeChannelAborters = new Map<string, Set<() => void>>();

function registerChannelConnection(
  channelKey: string,
  abortFn: () => void
): {unregister: () => void; preempted: boolean} {
  let preempted = false;
  // Preempt any OTHER channelKey's active upstream connections immediately
  for (const [existingKey, aborters] of activeChannelAborters.entries()) {
    if (existingKey !== channelKey) {
      for (const fn of aborters) {
        preempted = true;
        try {
          fn();
        } catch {
          // Ignore cleanup errors
        }
      }
      activeChannelAborters.delete(existingKey);
    }
  }

  let set = activeChannelAborters.get(channelKey);
  if (!set) {
    set = new Set();
    activeChannelAborters.set(channelKey, set);
  }
  set.add(abortFn);

  const unregister = () => {
    const current = activeChannelAborters.get(channelKey);
    if (current) {
      current.delete(abortFn);
      if (current.size === 0) {
        activeChannelAborters.delete(channelKey);
      }
    }
  };

  return {unregister, preempted};
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Client disconnected.'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Client disconnected.'));
    };
    signal.addEventListener('abort', onAbort, {once: true});
  });
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIp(normalized.slice(7));
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const parsed = new URL(withScheme);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames are not permitted.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private or loopback IP addresses are not permitted.');
    }
    return parsed;
  }

  const cached = dnsValidationCache.get(host);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    if (!cached.valid) {
      throw new Error('Resolved IP address is private or loopback.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, {all: true});
  if (!records || records.length === 0) {
    throw new Error('Could not resolve hostname.');
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      dnsValidationCache.set(host, {valid: false, expiresAt: now + DNS_CACHE_TTL_MS});
      throw new Error('Resolved IP address is private or loopback.');
    }
  }

  dnsValidationCache.set(host, {valid: true, expiresAt: now + DNS_CACHE_TTL_MS});
  return parsed;
}

async function fetchWithSafeRedirects(
  targetUrl: string,
  init: RequestInit & {timeoutMs?: number; externalSignal?: AbortSignal} = {},
  maxRedirects = 8
): Promise<{response: Response; finalUrl: string}> {
  let currentUrl = targetUrl;
  const timeoutMs = init.timeoutMs ?? 15000;

  for (let i = 0; i <= maxRedirects; i++) {
    const validated = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (init.externalSignal) {
      if (init.externalSignal.aborted) {
        clearTimeout(timer);
        throw new Error('Client disconnected.');
      }
      init.externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }

    try {
      const cachedUa = originUserAgentCache.get(validated.origin);
      const customHeaders = (init.headers || {}) as Record<string, string>;
      const hasExplicitUa = Object.keys(customHeaders).some((k) => k.toLowerCase() === 'user-agent');
      const response = await fetch(validated.toString(), {
        method: init.method || 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': cachedUa || XTREAM_USER_AGENTS[0],
          Accept: '*/*',
          'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
          Connection: 'keep-alive',
          ...customHeaders,
          ...(hasExplicitUa ? {} : {'User-Agent': cachedUa || XTREAM_USER_AGENTS[0]}),
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (response.body) {
          response.body.cancel().catch(() => {});
        }
        if (!location) {
          return {response, finalUrl: validated.toString()};
        }
        currentUrl = new URL(location, validated).toString();
        continue;
      }

      return {response, finalUrl: validated.toString()};
    } finally {
      clearTimeout(timer);
      if (init.externalSignal) {
        init.externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw new Error('Too many redirects.');
}

async function fetchWithUserAgentFallback(
  targetUrl: string,
  init: RequestInit & {timeoutMs?: number; externalSignal?: AbortSignal} = {},
  maxRedirects = 8
): Promise<{response: Response; finalUrl: string}> {
  let originKey = '';
  try {
    const u = new URL(/^https?:\/\//i.test(targetUrl.trim()) ? targetUrl.trim() : `http://${targetUrl.trim()}`);
    originKey = u.origin;
  } catch {
    originKey = '';
  }

  const cachedUa = originKey ? originUserAgentCache.get(originKey) : undefined;
  const candidates = cachedUa
    ? [cachedUa, ...XTREAM_USER_AGENTS.filter((ua) => ua !== cachedUa)]
    : XTREAM_USER_AGENTS;

  let lastResult: {response: Response; finalUrl: string} | null = null;
  const baseHeaders = (init.headers || {}) as Record<string, string>;

  for (let idx = 0; idx < candidates.length; idx++) {
    const ua = candidates[idx];
    const isBrowserUa = ua.startsWith('Mozilla/');
    const attemptHeaders: Record<string, string> = {
      ...baseHeaders,
      'User-Agent': ua,
      Accept: isBrowserUa ? 'application/json, text/plain, */*' : '*/*',
    };

    const result = await fetchWithSafeRedirects(
      targetUrl,
      {...init, headers: attemptHeaders},
      maxRedirects
    );
    lastResult = result;

    if (result.response.ok) {
      if (originKey) {
        originUserAgentCache.set(originKey, ua);
      }
      return result;
    }

    const status = result.response.status;
    // Retry with alternative User-Agents when WAF/panel rejects the current UA with 403/406/429
    if ((status === 403 || status === 406 || status === 429) && idx < candidates.length - 1) {
      if (result.response.body) {
        result.response.body.cancel().catch(() => {});
      }
      if (init.externalSignal?.aborted) {
        throw new Error('Client disconnected.');
      }
      continue;
    }

    return result;
  }

  return lastResult!;
}

async function resolveFinalSafeUrl(
  targetUrl: string,
  maxRedirects = 8,
  externalSignal?: AbortSignal
): Promise<string> {
  let currentUrl = targetUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const validated = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new Error('Client disconnected.');
      }
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
    try {
      const response = await fetch(validated.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'IPTVSmartersPro/4.0',
          Accept: '*/*',
          Range: 'bytes=0-0',
        },
      });
      if (response.body) {
        response.body.cancel().catch(() => {});
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return validated.toString();
        currentUrl = new URL(location, validated).toString();
        continue;
      }
      return validated.toString();
    } catch {
      if (externalSignal?.aborted) {
        throw new Error('Client disconnected.');
      }
      return validated.toString();
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
  throw new Error('Too many redirects.');
}

function inferMediaContentType(upstreamType: string, finalUrl: string): string {
  const lowerType = (upstreamType || '').toLowerCase();
  const cleanPath = finalUrl.split('?')[0].toLowerCase();

  const isGeneric =
    !lowerType ||
    lowerType.includes('octet-stream') ||
    lowerType.includes('force-download') ||
    lowerType === 'text/plain';

  if (!isGeneric) {
    if (lowerType.includes('x-matroska')) return 'video/webm';
    return upstreamType;
  }

  if (cleanPath.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl; charset=utf-8';
  if (cleanPath.endsWith('.ts') || cleanPath.endsWith('.m2ts')) return 'video/mp2t';
  if (cleanPath.endsWith('.mp4') || cleanPath.endsWith('.m4v')) return 'video/mp4';
  if (cleanPath.endsWith('.mkv')) return 'video/webm';
  if (cleanPath.endsWith('.webm')) return 'video/webm';
  if (cleanPath.endsWith('.mov')) return 'video/mp4';
  if (cleanPath.endsWith('.avi')) return 'video/x-msvideo';
  if (cleanPath.endsWith('.flv')) return 'video/x-flv';
  if (cleanPath.endsWith('.mp3')) return 'audio/mpeg';
  if (cleanPath.endsWith('.aac')) return 'audio/aac';
  if (cleanPath.endsWith('.ogg') || cleanPath.endsWith('.oga')) return 'audio/ogg';
  if (cleanPath.endsWith('.opus')) return 'audio/opus';
  if (cleanPath.endsWith('.m4a')) return 'audio/mp4';
  if (cleanPath.endsWith('.flac')) return 'audio/flac';
  if (cleanPath.endsWith('.wav')) return 'audio/wav';

  return upstreamType || 'video/mp4';
}

function rewriteM3u8Manifest(manifestText: string, baseUrl: string, channelKey?: string): string {
  const ckSuffix = channelKey ? `&ck=${encodeURIComponent(channelKey)}` : '';
  const resolveAndProxy = (uri: string) => {
    try {
      const absolute = new URL(uri, baseUrl).toString();
      return `/api/stream?url=${encodeURIComponent(absolute)}${ckSuffix}`;
    } catch {
      return uri;
    }
  };

  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          return `URI="${resolveAndProxy(uri)}"`;
        });
      }
      return resolveAndProxy(trimmed);
    })
    .join('\n');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit: '2mb'}));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ok: true});
  });

  app.post('/api/xtream', async (req, res) => {
    try {
      const {serverUrl, username, password, action, extraParams} = req.body ?? {};
      if (typeof serverUrl !== 'string' || typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({error: 'Sunucu adresi, kullanıcı adı ve şifre gereklidir.'});
        return;
      }

      const cleanBase = serverUrl
        .trim()
        .replace(/\/(player_api|panel_api|get)\.php.*$/i, '')
        .replace(/\/+$/, '');
      const baseValidated = await validateExternalUrl(cleanBase);
      const endpoint = new URL(`${baseValidated.origin}${baseValidated.pathname.replace(/\/+$/, '')}/player_api.php`);
      endpoint.searchParams.set('username', username.trim());
      endpoint.searchParams.set('password', password.trim());
      if (typeof action === 'string' && action.trim()) {
        endpoint.searchParams.set('action', action.trim());
      }
      if (extraParams && typeof extraParams === 'object') {
        for (const [k, v] of Object.entries(extraParams)) {
          if (typeof v === 'string' || typeof v === 'number') {
            endpoint.searchParams.set(k, String(v));
          }
        }
      }

      const {response} = await fetchWithUserAgentFallback(endpoint.toString(), {timeoutMs: 18000});
      if (!response.ok) {
        if (response.body) {
          response.body.cancel().catch(() => {});
        }
        const errMsg =
          response.status === 403
            ? 'Sunucu erişimi reddetti (HTTP 403). Bilgilerinizi kontrol edin veya IPTV sunucusu bulut/web erişimini engelliyor olabilir.'
            : `Sunucu yanıt hatası: HTTP ${response.status}`;
        res.status(response.status).json({error: errMsg, upstreamStatus: response.status});
        return;
      }

      const rawText = await response.text();
      const trimmed = rawText.trim();
      if (!trimmed) {
        res.status(502).json({error: 'Xtream sunucusu boş yanıt döndürdü.'});
        return;
      }
      try {
        const data = JSON.parse(trimmed);
        res.json(data);
      } catch {
        res.status(502).json({
          error: 'Xtream sunucusu geçerli JSON yerine beklenmeyen bir yanıt döndürdü (koruma sayfası veya hatalı adres).',
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Xtream sunucusuna bağlanılamadı.';
      res.status(400).json({error: message});
    }
  });

  app.post('/api/m3u', async (req, res) => {
    try {
      const {url} = req.body ?? {};
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({error: 'Geçerli bir M3U URL adresi giriniz.'});
        return;
      }

      const {response} = await fetchWithUserAgentFallback(url, {timeoutMs: 20000});
      if (!response.ok) {
        if (response.body) {
          response.body.cancel().catch(() => {});
        }
        res.status(response.status).json({error: `M3U listesi indirilemedi: HTTP ${response.status}`});
        return;
      }

      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > 25 * 1024 * 1024) {
        res.status(413).json({error: 'M3U dosyası 25 MB sınırını aşıyor.'});
        return;
      }

      const text = await response.text();
      if (text.length > 25 * 1024 * 1024) {
        res.status(413).json({error: 'M3U dosyası 25 MB sınırını aşıyor.'});
        return;
      }

      res.json({content: text});
    } catch (err) {
      const message = err instanceof Error ? err.message : 'M3U listesi alınamadı.';
      res.status(400).json({error: message});
    }
  });

  // Low-latency stream proxy with instant channel preemption and TCP_NODELAY flushing
  const handleStreamProxy = async (req: express.Request, res: express.Response) => {
    const rawUrl = req.query.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      res.status(400).json({error: 'Eksik akış URL parametresi.'});
      return;
    }

    const channelKey = typeof req.query.ck === 'string' && req.query.ck.trim() ? req.query.ck.trim() : undefined;
    const upstreamAbort = new AbortController();
    let activeNodeStream: Readable | null = null;

    const cleanupConnection = () => {
      upstreamAbort.abort();
      if (activeNodeStream) {
        activeNodeStream.destroy();
        activeNodeStream = null;
      }
      if (!res.writableEnded) {
        res.end();
      }
    };

    const registration = channelKey
      ? registerChannelConnection(channelKey, cleanupConnection)
      : {unregister: () => {}, preempted: false};
    const {unregister, preempted} = registration;

    res.on('close', () => {
      unregister();
      if (!res.writableEnded) {
        upstreamAbort.abort();
        if (activeNodeStream) {
          activeNodeStream.destroy();
          activeNodeStream = null;
        }
      }
    });

    try {
      const forwardHeaders: Record<string, string> = {};
      if (typeof req.headers.range === 'string') {
        forwardHeaders['Range'] = req.headers.range;
      }

      const fetchOpts = {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: forwardHeaders,
        timeoutMs: 25000,
        externalSignal: upstreamAbort.signal,
      };

      let {response, finalUrl} = await fetchWithSafeRedirects(rawUrl, fetchOpts);

      // Strict 1-connection IPTV panels, WAF User-Agent blocks (403), or transient upstream blips
      if (
        (response.status === 403 ||
          response.status === 429 ||
          response.status === 502 ||
          response.status === 503 ||
          response.status === 504) &&
        !upstreamAbort.signal.aborted
      ) {
        if (response.body) {
          response.body.cancel().catch(() => {});
        }
        await abortableDelay(preempted ? 350 : 450, upstreamAbort.signal);
        ({response, finalUrl} =
          response.status === 403
            ? await fetchWithUserAgentFallback(rawUrl, fetchOpts)
            : await fetchWithSafeRedirects(rawUrl, fetchOpts));
      }

      const rawContentType = response.headers.get('content-type') || '';
      const lowerUrl = finalUrl.split('?')[0].toLowerCase();
      const isPlaylist =
        rawContentType.toLowerCase().includes('mpegurl') ||
        rawContentType.toLowerCase().includes('m3u8') ||
        lowerUrl.endsWith('.m3u8');

      if (isPlaylist && response.ok && req.method !== 'HEAD') {
        const text = await response.text();
        const rewritten = rewriteM3u8Manifest(text, finalUrl, channelKey);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).send(rewritten);
        unregister();
        return;
      }

      res.status(response.status);
      const resolvedContentType = inferMediaContentType(rawContentType, finalUrl);
      res.setHeader('Content-Type', resolvedContentType);
      res.setHeader('Cache-Control', 'no-store');

      const copyHeaders = ['content-length', 'content-range', 'accept-ranges'];
      for (const h of copyHeaders) {
        const val = response.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!response.headers.get('accept-ranges') && !isPlaylist) {
        res.setHeader('Accept-Ranges', 'bytes');
      }

      // Disable Nagle's algorithm and flush headers immediately for sub-second progressive start
      res.socket?.setNoDelay(true);
      res.flushHeaders();

      if (req.method === 'HEAD' || !response.body) {
        res.end();
        unregister();
        return;
      }

      const nodeStream = Readable.fromWeb(
        response.body as unknown as import('node:stream/web').ReadableStream,
        {highWaterMark: 256 * 1024}
      );
      activeNodeStream = nodeStream;

      nodeStream.on('end', () => {
        unregister();
      });

      nodeStream.on('error', () => {
        unregister();
        if (!res.headersSent) {
          res.status(502).end();
        } else if (!res.writableEnded) {
          res.end();
        }
      });

      nodeStream.pipe(res);
    } catch (err) {
      unregister();
      if (upstreamAbort.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Akış proxy hatası.';
      if (!res.headersSent) {
        res.status(502).json({error: message});
      }
    }
  };

  app.get('/api/stream', handleStreamProxy);
  app.head('/api/stream', handleStreamProxy);

  // Resilient VOD / MKV / AC3 / HEVC / Radio remuxer & transcoder with safe ffmpeg pipe draining
  app.get('/api/transcode', async (req, res) => {
    const rawUrl = req.query.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      res.status(400).json({error: 'Eksik akış URL parametresi.'});
      return;
    }

    const channelKey = typeof req.query.ck === 'string' && req.query.ck.trim() ? req.query.ck.trim() : undefined;
    const mode = req.query.mode === 'transcode' ? 'transcode' : 'remux';
    const isLive = req.query.live === '1';
    const rawStart = Number(req.query.start || 0);
    const startSec = Number.isFinite(rawStart) && rawStart > 0 && rawStart <= 43200 ? Math.floor(rawStart) : 0;

    const reqAbort = new AbortController();
    let ffProcess: ReturnType<typeof spawn> | null = null;
    let startupTimer: ReturnType<typeof setTimeout> | null = null;

    const killFfmpeg = () => {
      reqAbort.abort();
      if (startupTimer) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (ffProcess && !ffProcess.killed) {
        ffProcess.kill('SIGKILL');
      }
      if (!res.writableEnded && res.headersSent) {
        res.end();
      }
    };

    const registration = channelKey
      ? registerChannelConnection(channelKey, killFfmpeg)
      : {unregister: () => {}, preempted: false};
    const {unregister, preempted} = registration;

    res.on('close', () => {
      unregister();
      reqAbort.abort();
      if (startupTimer) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (ffProcess && !ffProcess.killed) {
        ffProcess.kill('SIGKILL');
      }
    });

    try {
      // Allow 1-connection IPTV panels a brief window to release a preempted live slot
      if (preempted) {
        await abortableDelay(300, reqAbort.signal);
      }

      const finalUrl = await resolveFinalSafeUrl(rawUrl, 8, reqAbort.signal);
      if (reqAbort.signal.aborted) {
        unregister();
        return;
      }

      const args: string[] = [
        '-hide_banner',
        '-loglevel', 'error',
        '-protocol_whitelist', 'http,https,tcp,tls,crypto,pipe',
        '-ignore_unknown',
        '-fflags', '+genpts+discardcorrupt',
        '-probesize', isLive ? '1500000' : '5000000',
        '-analyzeduration', isLive ? '1500000' : '5000000',
        '-thread_queue_size', '1024',
        '-user_agent', 'IPTVSmartersPro/4.0',
        '-reconnect', '1',
        '-reconnect_on_network_error', '1',
        '-reconnect_delay_max', '4',
      ];

      if (isLive) {
        args.push('-reconnect_streamed', '1');
      }

      if (startSec > 0 && !isLive) {
        args.push('-ss', String(startSec));
      }

      args.push('-i', finalUrl);

      if (mode === 'remux') {
        args.push(
          '-map', '0:V:0?',
          '-map', '0:a:0?',
          '-sn',
          '-dn',
          '-max_muxing_queue_size', '2048',
          '-c:v', 'copy',
          '-c:a', 'aac',
          '-ac', '2',
          '-b:a', '160k'
        );
      } else {
        args.push(
          '-map', '0:V:0?',
          '-map', '0:a:0?',
          '-sn',
          '-dn',
          '-max_muxing_queue_size', '2048',
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-tune', 'zerolatency',
          '-crf', '24',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-ac', '2',
          '-b:a', '128k'
        );
      }

      args.push(
        '-f', 'mp4',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
        'pipe:1'
      );

      const ff = spawn('/usr/bin/ffmpeg', args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      ffProcess = ff;

      // Always drain stderr continuously so the 64 KB pipe buffer can NEVER fill and deadlock ffmpeg
      let stderrTail = '';
      ff.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderrTail = (stderrTail + text).slice(-1024);
      });

      let startedStreaming = false;

      // Abort stuck ffmpeg probes that fail to emit a single media byte within 22 seconds
      startupTimer = setTimeout(() => {
        if (!startedStreaming && !ff.killed) {
          ff.kill('SIGKILL');
          unregister();
          if (!res.headersSent) {
            res.status(502).json({error: 'Akış zaman aşımına uğradı.'});
          }
        }
      }, 22000);

      ff.stdout.once('data', (firstChunk: Buffer) => {
        if (reqAbort.signal.aborted || res.writableEnded) {
          if (!ff.killed) ff.kill('SIGKILL');
          return;
        }
        startedStreaming = true;
        if (startupTimer) {
          clearTimeout(startupTimer);
          startupTimer = null;
        }
        res.status(200);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Cache-Control', 'no-store');
        res.socket?.setNoDelay(true);
        res.flushHeaders();
        res.write(firstChunk);
        ff.stdout.pipe(res);
      });

      ff.on('exit', () => {
        unregister();
        if (startupTimer) {
          clearTimeout(startupTimer);
          startupTimer = null;
        }
        if (!startedStreaming && !res.headersSent && !reqAbort.signal.aborted) {
          const detail = stderrTail.trim() ? 'Video/ses akışı bu modda dönüştürülemedi.' : 'Video akışı başlatılamadı.';
          res.status(502).json({error: detail});
        } else if (startedStreaming && !res.writableEnded) {
          res.end();
        }
      });

      ff.on('error', () => {
        unregister();
        if (startupTimer) {
          clearTimeout(startupTimer);
          startupTimer = null;
        }
        if (!res.headersSent) {
          res.status(502).json({error: 'Video dönüştürme başlatılamadı.'});
        } else if (!res.writableEnded) {
          res.end();
        }
      });
    } catch (err) {
      unregister();
      if (reqAbort.signal.aborted) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Video akışı hazırlanamadı.';
      if (!res.headersSent) {
        res.status(502).json({error: message});
      }
    }
  });

  if (!IS_PROD) {
    let viteMiddleware: express.RequestHandler | null = null;
    const viteReady = (async () => {
      const {createServer: createViteServer} = await import('vite');
      const disableHmr = process.env.DISABLE_HMR === 'true';
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: !disableHmr,
          watch: disableHmr ? null : undefined,
        },
        appType: 'spa',
      });
      viteMiddleware = vite.middlewares;
      return vite.middlewares;
    })();

    app.use((req, res, next) => {
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      viteReady
        .then((mw) => mw(req, res, next))
        .catch(next);
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const assetsPath = path.join(distPath, 'assets');
    const indexPath = path.join(distPath, 'index.html');
    const cachedHtml = fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null;
    const cachedHtmlGzip = cachedHtml ? zlib.gzipSync(cachedHtml, {level: 6}) : null;

    // Lightweight built-in gzip compression for JS/CSS/JSON/SVG bundles in production
    const gzipCache = new Map<string, Buffer>();
    app.get('/assets/:file', (req, res, next) => {
      const acceptEnc = req.headers['accept-encoding'] || '';
      const file = req.params.file;
      if (!acceptEnc.includes('gzip') || !/\.(js|css|svg|json|map)$/i.test(file)) {
        next();
        return;
      }
      const fullPath = path.join(assetsPath, path.basename(file));
      if (!fs.existsSync(fullPath)) {
        next();
        return;
      }
      let gz = gzipCache.get(fullPath);
      if (!gz) {
        try {
          gz = zlib.gzipSync(fs.readFileSync(fullPath), {level: 6});
          if (gzipCache.size < 120) {
            gzipCache.set(fullPath, gz);
          }
        } catch {
          next();
          return;
        }
      }
      const ext = path.extname(file).toLowerCase();
      const mime =
        ext === '.js'
          ? 'application/javascript; charset=utf-8'
          : ext === '.css'
            ? 'text/css; charset=utf-8'
            : ext === '.svg'
              ? 'image/svg+xml'
              : 'application/json; charset=utf-8';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.status(200).send(gz);
    });

    app.use(
      '/assets',
      express.static(assetsPath, {
        maxAge: '1y',
        immutable: true,
        etag: true,
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: '1h',
        etag: true,
      })
    );
    app.get('*', (req, res) => {
      if (cachedHtml && cachedHtmlGzip) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        if ((req.headers['accept-encoding'] || '').includes('gzip')) {
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.status(200).send(cachedHtmlGzip);
          return;
        }
        res.status(200).send(cachedHtml);
        return;
      }
      res.sendFile(indexPath);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smarters Pro server listening on http://0.0.0.0:${PORT}`);
  });
  // Disable Node's default 5-minute request timeout so continuous live .ts streams and long movies never drop
  server.requestTimeout = 0;
  server.keepAliveTimeout = 65000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
