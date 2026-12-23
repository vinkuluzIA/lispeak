/**
 * LiSpeak Commercial Cloud Backend (v2.0.0)
 * Zero external dependencies — Node.js 20+ ESM
 *
 * Features:
 * - Official Azure AI Speech Neural TTS (SSML -> 24kHz MP3) + dev fallback
 * - Shared LRU Audio Cache (slash TTS costs on popular YouTube videos)
 * - Free Tier Daily Quota (~20 min/day) vs Unlimited Pro Plan
 * - License Key Generation & Activation (LSPK-XXXX-XXXX-XXXX) + Signed Tokens
 * - Payment Webhooks: Lemon Squeezy (Global USD), Stripe (Global/BR), Mercado Pago (Pix/BR)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

// Load simple .env if present (no dotenv dependency needed)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(k in process.env)) process.env[k] = v;
    }
  }
}

const PORT = Number(process.env.PORT || 8787);
const IS_PROD = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-lispeak-secret-change-in-production';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'dev-admin-secret-change-in-production';
const AZURE_SPEECH_KEY = (process.env.AZURE_SPEECH_KEY || '').trim();
const AZURE_SPEECH_REGION = (process.env.AZURE_SPEECH_REGION || 'brazilsouth').trim();
const LOCAL_EDGE_TTS_URL = (process.env.LOCAL_EDGE_TTS_URL || 'http://127.0.0.1:5055').trim();
const FREE_DAILY_CHARS = Math.max(1000, Number(process.env.FREE_DAILY_CHARS || 18000));
const CHECKOUT_URL_PRO_BRL = process.env.CHECKOUT_URL_PRO_BRL || 'https://lispeak.app/#pricing';
const CHECKOUT_URL_PRO_USD = process.env.CHECKOUT_URL_PRO_USD || 'https://lispeak.app/#pricing';
const LEMONSQUEEZY_WEBHOOK_SECRET = (process.env.LEMONSQUEEZY_WEBHOOK_SECRET || '').trim();
const STRIPE_WEBHOOK_SECRET = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();

// Fail-closed em produção: impede subir o servidor com segredos padrão inseguros
if (IS_PROD) {
  if (JWT_SECRET.startsWith('dev-') || JWT_SECRET.length < 24) {
    console.error('[FATAL] Configure JWT_SECRET forte (>= 24 chars) antes de rodar em NODE_ENV=production.');
    process.exit(1);
  }
  if (ADMIN_SECRET.startsWith('dev-') || ADMIN_SECRET.length < 16) {
    console.error('[FATAL] Configure ADMIN_SECRET forte (>= 16 chars) antes de rodar em NODE_ENV=production.');
    process.exit(1);
  }
}

const NEURAL_VOICES = [
  { id: 'pt-BR-AntonioNeural', label: '⭐ Antônio Neural (PT-BR • Masculina)', lang: 'pt' },
  { id: 'pt-BR-FranciscaNeural', label: '⭐ Francisca Neural (PT-BR • Feminina)', lang: 'pt' },
  { id: 'pt-BR-ThalitaMultilingualNeural', label: '⭐ Thalita Neural (PT-BR • Natural)', lang: 'pt' },
  { id: 'es-MX-DaliaNeural', label: '⭐ Dalia Neural (ES • Feminina)', lang: 'es' },
  { id: 'es-MX-JorgeNeural', label: '⭐ Jorge Neural (ES • Masculina)', lang: 'es' },
  { id: 'en-US-AndrewMultilingualNeural', label: '⭐ Andrew Neural (EN • Masculina)', lang: 'en' },
  { id: 'en-US-EmmaMultilingualNeural', label: '⭐ Emma Neural (EN • Feminina)', lang: 'en' },
  { id: 'fr-FR-DeniseNeural', label: '⭐ Denise Neural (FR • Feminina)', lang: 'fr' },
  { id: 'de-DE-KatjaNeural', label: '⭐ Katja Neural (DE • Feminina)', lang: 'de' },
  { id: 'it-IT-ElsaNeural', label: '⭐ Elsa Neural (IT • Feminina)', lang: 'it' }
];

const ALLOWED_VOICE_IDS = new Set(NEURAL_VOICES.map((v) => v.id));

// =========================================================================
// 1. Persistent Store (Licenses & Daily Free Quotas)
// =========================================================================

fs.mkdirSync(DATA_DIR, { recursive: true });

let store = {
  licenses: {}, // key -> { key, email, plan, status, provider, externalId, createdAt, expiresAt, activations: [] }
  quotas: {}    // `${dayUTC}::${clientId}` -> { charsUsed, updatedAt }
};

function loadStore() {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      store = {
        licenses: parsed.licenses || {},
        quotas: parsed.quotas || {}
      };
    }
  } catch (err) {
    console.error('[LiSpeak Store] Failed to load store:', err.message);
  }
}

let saveTimer = null;
function scheduleSaveStore() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmp, STORE_PATH);
    } catch (err) {
      console.error('[LiSpeak Store] Failed to save store:', err.message);
    }
  }, 400);
}

loadStore();

function todayKey() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function getQuotaUsage(clientId) {
  const k = `${todayKey()}::${clientId}`;
  return store.quotas[k]?.charsUsed || 0;
}

function addQuotaUsage(clientId, chars) {
  const day = todayKey();
  const k = `${day}::${clientId}`;
  const current = store.quotas[k]?.charsUsed || 0;
  store.quotas[k] = { charsUsed: current + chars, updatedAt: Date.now() };

  // Opportunistic cleanup of old day keys
  for (const existingKey of Object.keys(store.quotas)) {
    if (!existingKey.startsWith(day + '::')) {
      delete store.quotas[existingKey];
    }
  }
  scheduleSaveStore();
  return store.quotas[k].charsUsed;
}

function generateLicenseKey() {
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `LSPK-${seg()}-${seg()}-${seg()}`;
}

function createLicense({ email = '', plan = 'pro', provider = 'manual', externalId = '', expiresAt = null }) {
  const key = generateLicenseKey();
  const record = {
    key,
    email: String(email || '').trim().toLowerCase(),
    plan,
    status: 'active',
    provider,
    externalId: String(externalId || ''),
    createdAt: new Date().toISOString(),
    expiresAt,
    activations: []
  };
  store.licenses[key] = record;
  scheduleSaveStore();
  return record;
}

function isLicenseValid(record) {
  if (!record || record.status !== 'active') return false;
  if (record.expiresAt && new Date(record.expiresAt).getTime() < Date.now()) {
    return false;
  }
  return true;
}

// =========================================================================
// 2. Signed Token Helpers (HMAC-SHA256)
// =========================================================================

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
}

function resolveUserContext(req, ip = '') {
  const auth = req.headers['authorization'] || '';
  const rawClient = String(req.headers['x-lispeak-client'] || '').trim().slice(0, 64) || 'anon';
  const ipHash = crypto.createHash('sha256').update(String(ip || 'local')).digest('hex').slice(0, 12);
  // Anti-spoofing: combina clientId + hash do IP para cota gratuita
  const quotaKey = `${rawClient}:${ipHash}`;

  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    const payload = verifyToken(token);
    if (payload && payload.licenseKey) {
      const lic = store.licenses[payload.licenseKey];
      if (isLicenseValid(lic)) {
        return {
          clientId: rawClient,
          quotaKey,
          plan: 'pro',
          email: lic.email,
          licenseKey: lic.key,
          activationsCount: lic.activations.length,
          expiresAt: lic.expiresAt
        };
      }
    }
  }

  return {
    clientId: rawClient,
    quotaKey,
    plan: 'free',
    email: '',
    licenseKey: '',
    activationsCount: 0,
    expiresAt: null
  };
}

// =========================================================================
// 3. Shared Audio Cache + Official Azure Speech TTS
// =========================================================================

const audioCache = new Map(); // sha1 -> Buffer
const MAX_AUDIO_CACHE = 800;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatProsodyRate(rateVal) {
  const clamped = Math.max(0.65, Math.min(1.85, Number(rateVal) || 1.0));
  const pct = Math.round((clamped - 1.0) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

async function synthesizeWithAzure(text, voice, rateVal) {
  const langMatch = voice.match(/^([a-z]{2}-[A-Z]{2})-/);
  const xmlLang = langMatch ? langMatch[1] : 'pt-BR';
  const rateStr = formatProsodyRate(rateVal);

  const ssml = `<speak version='1.0' xml:lang='${xmlLang}'><voice name='${voice}'><prosody rate='${rateStr}'>${escapeXml(text)}</prosody></voice></speak>`;
  const endpoint = `https://${AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': AZURE_SPEECH_KEY,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
      'User-Agent': 'LiSpeakCloudAPI/2.0'
    },
    body: ssml
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Azure TTS HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }

  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

async function synthesizeWithLocalFallback(text, voice, rateVal) {
  const res = await fetch(`${LOCAL_EDGE_TTS_URL}/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, rate: rateVal })
  });
  if (!res.ok) {
    throw new Error(`Local Edge-TTS HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data.ok || !data.audioBase64) {
    throw new Error(data.error || 'EMPTY_LOCAL_AUDIO');
  }
  return Buffer.from(data.audioBase64, 'base64');
}

async function getNeuralMp3(text, voice, rateVal) {
  const key = crypto
    .createHash('sha1')
    .update(`${voice}|${Number(rateVal || 1).toFixed(2)}|${text}`)
    .digest('hex');

  if (audioCache.has(key)) {
    const cached = audioCache.get(key);
    audioCache.delete(key);
    audioCache.set(key, cached);
    return { buffer: cached, cacheHit: true };
  }

  const buffer = AZURE_SPEECH_KEY
    ? await synthesizeWithAzure(text, voice, rateVal)
    : await synthesizeWithLocalFallback(text, voice, rateVal);

  audioCache.set(key, buffer);
  if (audioCache.size > MAX_AUDIO_CACHE) {
    const oldest = audioCache.keys().next().value;
    audioCache.delete(oldest);
  }
  return { buffer, cacheHit: false };
}

// =========================================================================
// 4. Lightweight Rate Limiter & HTTP Helpers
// =========================================================================

const rateWindow = new Map(); // ip -> { count, resetAt }
function checkRateLimit(ip, maxPerMin = 120) {
  const now = Date.now();
  let rec = rateWindow.get(ip);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + 60_000 };
    rateWindow.set(ip, rec);
  }
  rec.count++;
  return rec.count <= maxPerMin;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-LiSpeak-Client, X-Admin-Secret'
  });
  res.end(body);
}

function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// =========================================================================
// 5. Payment Webhook Verification
// =========================================================================

function verifyHmacHex(rawBuf, secret, signatureHeader) {
  if (!secret || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBuf).digest('hex');
  const a = Buffer.from(signatureHeader.trim());
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyStripeSignature(rawBuf, secret, sigHeader) {
  if (!secret || !sigHeader) return false;
  const parts = Object.fromEntries(
    sigHeader.split(',').map((p) => {
      const [k, v] = p.split('=');
      return [k?.trim(), v?.trim()];
    })
  );
  if (!parts.t || !parts.v1) return false;
  const signedPayload = `${parts.t}.${rawBuf.toString('utf8')}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const a = Buffer.from(parts.v1);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// =========================================================================
// 6. HTTP Router
// =========================================================================

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-LiSpeak-Client, X-Admin-Secret'
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();

  if (!checkRateLimit(ip)) {
    sendJson(res, 429, { ok: false, error: 'RATE_LIMITED' });
    return;
  }

  try {
    // GET /health
    if (req.method === 'GET' && (pathname === '/health' || pathname === '/v1/health')) {
      sendJson(res, 200, {
        ok: true,
        service: 'lispeak-cloud-api',
        version: '2.0.0',
        ttsProvider: AZURE_SPEECH_KEY ? 'azure-official' : 'local-edge-fallback',
        voices: NEURAL_VOICES,
        cacheSize: audioCache.size,
        checkout: {
          brl: CHECKOUT_URL_PRO_BRL,
          usd: CHECKOUT_URL_PRO_USD
        }
      });
      return;
    }

    // GET /v1/me — Current user plan & quota
    if (req.method === 'GET' && pathname === '/v1/me') {
      const user = resolveUserContext(req, ip);
      const usedChars = user.plan === 'pro' ? 0 : getQuotaUsage(user.quotaKey);
      const remainingChars = user.plan === 'pro' ? -1 : Math.max(0, FREE_DAILY_CHARS - usedChars);
      const remainingMinutes =
        user.plan === 'pro' ? -1 : Math.max(0, Math.round(remainingChars / 900));

      sendJson(res, 200, {
        ok: true,
        plan: user.plan,
        email: user.email,
        expiresAt: user.expiresAt,
        activationsCount: user.activationsCount,
        maxDevices: 5,
        usedCharsToday: usedChars,
        dailyLimitChars: user.plan === 'pro' ? -1 : FREE_DAILY_CHARS,
        remainingChars,
        remainingMinutes,
        checkout: {
          brl: CHECKOUT_URL_PRO_BRL,
          usd: CHECKOUT_URL_PRO_USD
        }
      });
      return;
    }

    // POST /v1/license/activate — Activate Pro license key
    if (req.method === 'POST' && pathname === '/v1/license/activate') {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString('utf8') || '{}');
      const key = String(body.licenseKey || '').trim().toUpperCase();
      const email = String(body.email || '').trim().toLowerCase();
      const clientId = String(req.headers['x-lispeak-client'] || body.clientId || 'anon').slice(0, 64);

      const lic = store.licenses[key];
      if (!isLicenseValid(lic)) {
        sendJson(res, 403, { ok: false, error: 'INVALID_OR_EXPIRED_LICENSE' });
        return;
      }

      if (email && !lic.email) {
        lic.email = email;
      }
      if (!lic.activations.includes(clientId)) {
        if (lic.activations.length >= 5) {
          sendJson(res, 403, { ok: false, error: 'MAX_DEVICES_REACHED' });
          return;
        }
        lic.activations.push(clientId);
        scheduleSaveStore();
      }

      const token = signToken({ licenseKey: lic.key, plan: lic.plan, iat: Date.now() });
      sendJson(res, 200, {
        ok: true,
        token,
        plan: lic.plan,
        email: lic.email,
        activationsCount: lic.activations.length,
        maxDevices: 5,
        expiresAt: lic.expiresAt
      });
      return;
    }

    // POST /v1/tts (and /tts alias for compatibility)
    if (req.method === 'POST' && (pathname === '/v1/tts' || pathname === '/tts')) {
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString('utf8') || '{}');
      const text = String(body.text || '').replace(/\s+/g, ' ').trim();

      if (!text) {
        sendJson(res, 400, { ok: false, error: 'EMPTY_TEXT' });
        return;
      }
      if (text.length > 500) {
        sendJson(res, 400, { ok: false, error: 'TEXT_TOO_LONG' });
        return;
      }

      const voice = ALLOWED_VOICE_IDS.has(body.voice) ? body.voice : 'pt-BR-AntonioNeural';
      const rate = Number(body.rate || 1.0);
      const user = resolveUserContext(req, ip);

      if (user.plan !== 'pro') {
        const used = getQuotaUsage(user.quotaKey);
        if (used + text.length > FREE_DAILY_CHARS) {
          sendJson(res, 402, {
            ok: false,
            error: 'QUOTA_EXCEEDED',
            plan: 'free',
            usedCharsToday: used,
            dailyLimitChars: FREE_DAILY_CHARS,
            checkout: { brl: CHECKOUT_URL_PRO_BRL, usd: CHECKOUT_URL_PRO_USD }
          });
          return;
        }
      }

      const { buffer, cacheHit } = await getNeuralMp3(text, voice, rate);
      const newUsed = user.plan === 'pro' ? 0 : addQuotaUsage(user.quotaKey, text.length);

      sendJson(res, 200, {
        ok: true,
        mime: 'audio/mpeg',
        audioBase64: buffer.toString('base64'),
        voice,
        cacheHit,
        plan: user.plan,
        remainingChars: user.plan === 'pro' ? -1 : Math.max(0, FREE_DAILY_CHARS - newUsed)
      });
      return;
    }

    // POST /v1/admin/licenses — Generate a Pro license key manually (protected by X-Admin-Secret)
    if (req.method === 'POST' && pathname === '/v1/admin/licenses') {
      const provided = String(req.headers['x-admin-secret'] || '');
      const a = Buffer.from(provided);
      const b = Buffer.from(ADMIN_SECRET);
      if (!provided || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const raw = await readBody(req);
      const body = JSON.parse(raw.toString('utf8') || '{}');
      const lic = createLicense({
        email: body.email || '',
        plan: 'pro',
        provider: 'admin',
        expiresAt: body.expiresAt || null
      });
      sendJson(res, 201, { ok: true, license: lic });
      return;
    }

    // GET /v1/admin/backup — Exporta snapshot JSON de licenças para backup seguro (X-Admin-Secret)
    if (req.method === 'GET' && pathname === '/v1/admin/backup') {
      const provided = String(req.headers['x-admin-secret'] || '');
      const a = Buffer.from(provided);
      const b = Buffer.from(ADMIN_SECRET);
      if (!provided || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      sendJson(res, 200, { ok: true, exportedAt: new Date().toISOString(), licenses: store.licenses });
      return;
    }

    // POST /v1/webhooks/lemonsqueezy (FAIL-CLOSED: exige LEMONSQUEEZY_WEBHOOK_SECRET configurado)
    if (req.method === 'POST' && pathname === '/v1/webhooks/lemonsqueezy') {
      if (!LEMONSQUEEZY_WEBHOOK_SECRET) {
        sendJson(res, 503, { ok: false, error: 'WEBHOOK_NOT_CONFIGURED' });
        return;
      }
      const raw = await readBody(req);
      const sig = String(req.headers['x-signature'] || '');
      if (!verifyHmacHex(raw, LEMONSQUEEZY_WEBHOOK_SECRET, sig)) {
        sendJson(res, 401, { ok: false, error: 'INVALID_SIGNATURE' });
        return;
      }
      const event = JSON.parse(raw.toString('utf8') || '{}');
      const eventName = event?.meta?.event_name || '';
      const attrs = event?.data?.attributes || {};
      const externalId = String(event?.data?.id || '');

      if (eventName === 'order_created' || eventName === 'subscription_created') {
        const lic = createLicense({
          email: attrs.user_email || '',
          plan: 'pro',
          provider: 'lemonsqueezy',
          externalId
        });
        console.log(`[LemonSqueezy] License created for ${lic.email}: ${lic.key}`);
        sendJson(res, 200, { ok: true, licenseKey: lic.key });
        return;
      }

      if (eventName === 'subscription_expired' || eventName === 'subscription_cancelled') {
        for (const lic of Object.values(store.licenses)) {
          if (lic.provider === 'lemonsqueezy' && lic.externalId === externalId) {
            lic.status = 'revoked';
          }
        }
        scheduleSaveStore();
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // POST /v1/webhooks/stripe (FAIL-CLOSED: exige STRIPE_WEBHOOK_SECRET configurado)
    if (req.method === 'POST' && pathname === '/v1/webhooks/stripe') {
      if (!STRIPE_WEBHOOK_SECRET) {
        sendJson(res, 503, { ok: false, error: 'WEBHOOK_NOT_CONFIGURED' });
        return;
      }
      const raw = await readBody(req);
      const sig = String(req.headers['stripe-signature'] || '');
      if (!verifyStripeSignature(raw, STRIPE_WEBHOOK_SECRET, sig)) {
        sendJson(res, 401, { ok: false, error: 'INVALID_SIGNATURE' });
        return;
      }
      const event = JSON.parse(raw.toString('utf8') || '{}');
      const obj = event?.data?.object || {};

      if (event.type === 'checkout.session.completed' || event.type === 'invoice.paid') {
        const email = obj.customer_details?.email || obj.customer_email || '';
        const externalId = String(obj.subscription || obj.id || '');
        const lic = createLicense({
          email,
          plan: 'pro',
          provider: 'stripe',
          externalId
        });
        console.log(`[Stripe] License created for ${lic.email}: ${lic.key}`);
        sendJson(res, 200, { ok: true, licenseKey: lic.key });
        return;
      }

      if (event.type === 'customer.subscription.deleted') {
        const externalId = String(obj.id || '');
        for (const lic of Object.values(store.licenses)) {
          if (lic.provider === 'stripe' && lic.externalId === externalId) {
            lic.status = 'revoked';
          }
        }
        scheduleSaveStore();
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
  } catch (err) {
    console.error('[LiSpeak API Error]', err);
    sendJson(res, 500, { ok: false, error: String(err.message || err) });
  }
});

server.listen(PORT, () => {
  console.log(
    `[LiSpeak Cloud API v2.0] Listening on http://0.0.0.0:${PORT} | TTS=${AZURE_SPEECH_KEY ? 'Azure Official (' + AZURE_SPEECH_REGION + ')' : 'Local Edge Fallback (' + LOCAL_EDGE_TTS_URL + ')'}`
  );
});
