/**
 * LiSpeak Commercial Cloud Backend (v2.2.0)
 * Node.js 22.5+ ESM + built-in node:sqlite (zero external dependencies)
 *
 * Arquitetura de Pagamentos & Planos (Padrão Kiwify + Liberação Automática):
 * - 3 planos: 'free' (Starter) | 'pro' (Mensal) | 'founder' (Vitalício)
 * - SQLite idempotente: users + paid_emails + funnel_events + licenses + quotas
 * - Auth: POST /api/auth/register, POST /api/auth/login, GET /api/auth/me (com checagem automática de paid_emails e OWNER_EMAILS)
 * - Checkout: GET/POST /api/billing/checkout (Modo Sandbox/Owner + URL Kiwify com ?email=&ref=)
 * - Webhook Universal: POST /api/billing/webhook (?secret= ou x-webhook-secret, Kiwify/Hotmart/MP/Stripe, revogação -> free, telemetria purchase_confirmed)
 * - Neural TTS: POST /v1/tts (Azure AI Speech oficial + cache LRU + cota free 20 min/dia)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

// Carrega .env ou .env.local se existir
for (const envFile of ['.env.local', '.env']) {
  const envPath = path.join(__dirname, envFile);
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
}

const PORT = Number(process.env.PORT || 8787);
const IS_PROD = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-lispeak-secret-change-in-production';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'dev-admin-secret-change-in-production';
const AZURE_SPEECH_KEY = (process.env.AZURE_SPEECH_KEY || '').trim();
const AZURE_SPEECH_REGION = (process.env.AZURE_SPEECH_REGION || 'brazilsouth').trim();
const LOCAL_EDGE_TTS_URL = (process.env.LOCAL_EDGE_TTS_URL || 'http://127.0.0.1:5055').trim();
const FREE_DAILY_CHARS = Math.max(1000, Number(process.env.FREE_DAILY_CHARS || 18000));

// Billing / Kiwify env vars
const CHECKOUT_PRO_URL = (
  process.env.NEXT_PUBLIC_CHECKOUT_PRO_URL ||
  process.env.CHECKOUT_URL_PRO_BRL ||
  'https://lispeak-landing.vercel.app/pricing'
).trim();
const CHECKOUT_FOUNDER_URL = (
  process.env.NEXT_PUBLIC_CHECKOUT_FOUNDER_URL ||
  'https://lispeak-landing.vercel.app/pricing?highlight=lifetime'
).trim();
const BILLING_WEBHOOK_SECRET = (process.env.BILLING_WEBHOOK_SECRET || '').trim();
const LEMONSQUEEZY_WEBHOOK_SECRET = (process.env.LEMONSQUEEZY_WEBHOOK_SECRET || '').trim();
const STRIPE_WEBHOOK_SECRET = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();

const OWNER_EMAIL_SET = new Set(
  String(process.env.OWNER_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);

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

export function isOwnerEmail(email) {
  const norm = String(email || '').trim().toLowerCase();
  return Boolean(norm && OWNER_EMAIL_SET.has(norm));
}

const db = initDatabase(DATA_DIR);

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
// 1. Helpers de Senha, Token (HMAC-SHA256) e Banco SQLite
// =========================================================================

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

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

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function getQuotaUsage(quotaKey) {
  const day = todayKey();
  const row = db.prepare('SELECT chars_used FROM quotas WHERE quota_key = ? AND day_utc = ?').get(quotaKey, day);
  return row ? Number(row.chars_used) : 0;
}

function addQuotaUsage(quotaKey, chars) {
  const day = todayKey();
  const now = Date.now();
  db.prepare(`
    INSERT INTO quotas (quota_key, day_utc, chars_used, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(quota_key) DO UPDATE SET
      chars_used = CASE WHEN day_utc = excluded.day_utc THEN chars_used + excluded.chars_used ELSE excluded.chars_used END,
      day_utc = excluded.day_utc,
      updated_at = excluded.updated_at
  `).run(quotaKey, day, chars, now);
  return getQuotaUsage(quotaKey);
}

function getPaidPlanForEmail(email) {
  const norm = String(email || '').trim().toLowerCase();
  if (!norm) return null;
  const row = db.prepare('SELECT plan FROM paid_emails WHERE lower(email) = ?').get(norm);
  return row ? row.plan : null;
}

function resolveEffectivePlan(email, dbPlan = 'free') {
  if (isOwnerEmail(email)) return dbPlan === 'free' ? 'founder' : dbPlan;
  return dbPlan || 'free';
}

function isPaidPlan(plan) {
  return plan === 'pro' || plan === 'founder';
}

function getUserById(userId) {
  return db.prepare('SELECT id, email, name, plan, plan_updated_at, created_at FROM users WHERE id = ?').get(userId);
}

function getUserByEmail(email) {
  const norm = String(email || '').trim().toLowerCase();
  return db.prepare('SELECT id, email, name, password_hash, plan, plan_updated_at, created_at FROM users WHERE lower(email) = ?').get(norm);
}

function generateLicenseKey() {
  const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `LSPK-${seg()}-${seg()}-${seg()}`;
}

function createLicense({ email = '', plan = 'pro', provider = 'manual', externalId = '', expiresAt = null }) {
  const key = generateLicenseKey();
  const now = new Date().toISOString();
  const normEmail = String(email || '').trim().toLowerCase();
  db.prepare(`
    INSERT INTO licenses (key, email, plan, status, provider, external_id, activations, created_at, expires_at)
    VALUES (?, ?, ?, 'active', ?, ?, '[]', ?, ?)
  `).run(key, normEmail, plan, provider, String(externalId || ''), now, expiresAt);
  return { key, email: normEmail, plan, status: 'active', provider, externalId, createdAt: now, expiresAt, activations: [] };
}

function getLicense(key) {
  const row = db.prepare('SELECT * FROM licenses WHERE key = ?').get(key);
  if (!row) return null;
  return {
    ...row,
    activations: JSON.parse(row.activations || '[]')
  };
}

function isLicenseValid(lic) {
  if (!lic || lic.status !== 'active') return false;
  if (lic.expires_at && new Date(lic.expires_at).getTime() < Date.now()) return false;
  return true;
}

function resolveUserContext(req, ip = '') {
  const auth = req.headers['authorization'] || '';
  const rawClient = String(req.headers['x-lispeak-client'] || '').trim().slice(0, 64) || 'anon';
  const ipHash = crypto.createHash('sha256').update(String(ip || 'local')).digest('hex').slice(0, 12);
  const quotaKey = `${rawClient}:${ipHash}`;

  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    const payload = verifyToken(token);
    if (payload) {
      // 1. Token de conta de usuário (cadastro/login)
      if (payload.userId) {
        const u = getUserById(payload.userId);
        if (u) {
          const effPlan = resolveEffectivePlan(u.email, u.plan);
          return {
            authenticated: true,
            userId: u.id,
            clientId: rawClient,
            quotaKey,
            plan: effPlan,
            email: u.email,
            name: u.name,
            isOwner: isOwnerEmail(u.email),
            licenseKey: '',
            activationsCount: 1,
            expiresAt: null
          };
        }
      }
      // 2. Token de chave LSPK-XXXX (retrocompatibilidade)
      if (payload.licenseKey) {
        const lic = getLicense(payload.licenseKey);
        if (isLicenseValid(lic)) {
          return {
            authenticated: true,
            userId: '',
            clientId: rawClient,
            quotaKey,
            plan: lic.plan || 'pro',
            email: lic.email,
            name: '',
            isOwner: isOwnerEmail(lic.email),
            licenseKey: lic.key,
            activationsCount: lic.activations.length,
            expiresAt: lic.expires_at
          };
        }
      }
    }
  }

  return {
    authenticated: false,
    userId: '',
    clientId: rawClient,
    quotaKey,
    plan: 'free',
    email: '',
    name: '',
    isOwner: false,
    licenseKey: '',
    activationsCount: 0,
    expiresAt: null
  };
}

// =========================================================================
// 2. Shared Audio Cache + Official Azure Speech TTS
// =========================================================================

const audioCache = new Map();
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
      'User-Agent': 'LiSpeakCloudAPI/2.2'
    },
    body: ssml
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Azure TTS HTTP ${res.status}: ${errText.slice(0, 140)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function synthesizeWithLocalFallback(text, voice, rateVal) {
  const res = await fetch(`${LOCAL_EDGE_TTS_URL}/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, rate: rateVal })
  });
  if (!res.ok) throw new Error(`Local Edge-TTS HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok || !data.audioBase64) throw new Error(data.error || 'EMPTY_LOCAL_AUDIO');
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
    audioCache.delete(audioCache.keys().next().value);
  }
  return { buffer, cacheHit: false };
}

// =========================================================================
// 3. HTTP Utilities & Rate Limiter
// =========================================================================

const rateWindow = new Map();
function checkRateLimit(ip, maxPerMin = 140) {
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
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-LiSpeak-Client, X-Admin-Secret, X-Webhook-Secret'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, maxBytes = 128 * 1024) {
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

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function verifyHmacHex(rawBuf, secret, sigHeader) {
  if (!secret || !sigHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBuf).digest('hex');
  return safeEqualStr(sigHeader.trim(), expected);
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
  const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${rawBuf.toString('utf8')}`).digest('hex');
  return safeEqualStr(parts.v1, expected);
}

// =========================================================================
// 4. Router Principal
// =========================================================================

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-LiSpeak-Client, X-Admin-Secret, X-Webhook-Secret'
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
    // ---------------------------------------------------------------------
    // HEALTH
    // ---------------------------------------------------------------------
    if (req.method === 'GET' && (pathname === '/health' || pathname === '/v1/health')) {
      sendJson(res, 200, {
        ok: true,
        service: 'lispeak-cloud-api',
        version: '2.2.0',
        db: 'sqlite',
        ttsProvider: AZURE_SPEECH_KEY ? 'azure-official' : 'local-edge-fallback',
        voices: NEURAL_VOICES,
        cacheSize: audioCache.size,
        checkout: {
          pro: CHECKOUT_PRO_URL,
          founder: CHECKOUT_FOUNDER_URL
        }
      });
      return;
    }

    // ---------------------------------------------------------------------
    // AUTH: POST /api/auth/register (com liberação automática via paid_emails)
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/auth/register') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const name = String(body.name || '').trim().slice(0, 80);

      if (!email || !email.includes('@')) {
        sendJson(res, 400, { ok: false, error: 'INVALID_EMAIL' });
        return;
      }
      if (password.length < 6) {
        sendJson(res, 400, { ok: false, error: 'PASSWORD_TOO_SHORT' });
        return;
      }

      if (getUserByEmail(email)) {
        sendJson(res, 409, { ok: false, error: 'EMAIL_ALREADY_EXISTS' });
        return;
      }

      // Consulta obrigatória em paid_emails (quem pagou ANTES de criar conta!)
      const prePaidPlan = getPaidPlanForEmail(email);
      const initialPlan = prePaidPlan || (isOwnerEmail(email) ? 'founder' : 'free');
      const now = new Date().toISOString();
      const id = `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

      db.prepare(`
        INSERT INTO users (id, email, name, password_hash, plan, plan_updated_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, email, name, hashPassword(password), initialPlan, prePaidPlan ? now : null, now);

      const token = signToken({ userId: id, email, plan: initialPlan, iat: Date.now() });
      sendJson(res, 201, {
        ok: true,
        token,
        user: { id, email, name, plan: initialPlan, isOwner: isOwnerEmail(email) }
      });
      return;
    }

    // ---------------------------------------------------------------------
    // AUTH: POST /api/auth/login
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const user = getUserByEmail(email);
      if (!user || !verifyPassword(password, user.password_hash)) {
        sendJson(res, 401, { ok: false, error: 'INVALID_CREDENTIALS' });
        return;
      }

      // Sincroniza caso exista pagamento prévio em paid_emails
      const prePaid = getPaidPlanForEmail(email);
      let currentPlan = user.plan;
      if (prePaid && prePaid !== user.plan && !isOwnerEmail(email)) {
        currentPlan = prePaid;
        db.prepare('UPDATE users SET plan = ?, plan_updated_at = ? WHERE id = ?').run(
          currentPlan,
          new Date().toISOString(),
          user.id
        );
      }
      const effPlan = resolveEffectivePlan(user.email, currentPlan);
      const token = signToken({ userId: user.id, email: user.email, plan: effPlan, iat: Date.now() });

      sendJson(res, 200, {
        ok: true,
        token,
        user: { id: user.id, email: user.email, name: user.name, plan: effPlan, isOwner: isOwnerEmail(user.email) }
      });
      return;
    }

    // ---------------------------------------------------------------------
    // AUTH / ACCOUNT STATUS: GET /api/auth/me & GET /v1/me
    // ---------------------------------------------------------------------
    if (req.method === 'GET' && (pathname === '/api/auth/me' || pathname === '/v1/me')) {
      const user = resolveUserContext(req, ip);
      const paid = isPaidPlan(user.plan);
      const usedChars = paid ? 0 : getQuotaUsage(user.quotaKey);
      const remainingChars = paid ? -1 : Math.max(0, FREE_DAILY_CHARS - usedChars);
      const remainingMinutes = paid ? -1 : Math.max(0, Math.round(remainingChars / 900));

      sendJson(res, 200, {
        ok: true,
        authenticated: user.authenticated,
        plan: user.plan,
        email: user.email,
        name: user.name,
        isOwner: user.isOwner,
        expiresAt: user.expiresAt,
        activationsCount: user.activationsCount,
        maxDevices: 5,
        usedCharsToday: usedChars,
        dailyLimitChars: paid ? -1 : FREE_DAILY_CHARS,
        remainingChars,
        remainingMinutes,
        checkout: {
          pro: CHECKOUT_PRO_URL,
          founder: CHECKOUT_FOUNDER_URL,
          brl: CHECKOUT_PRO_URL,
          usd: CHECKOUT_PRO_URL
        }
      });
      return;
    }

    // ---------------------------------------------------------------------
    // BILLING CHECKOUT: GET /api/billing/checkout
    // ---------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/api/billing/checkout') {
      sendJson(res, 200, {
        ok: true,
        unlockUrl: CHECKOUT_PRO_URL,
        founderUrl: CHECKOUT_FOUNDER_URL,
        isDevPreview: !IS_PROD
      });
      return;
    }

    // ---------------------------------------------------------------------
    // BILLING CHECKOUT: POST /api/billing/checkout
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/billing/checkout') {
      const user = resolveUserContext(req, ip);
      if (!user.authenticated || !user.userId) {
        sendJson(res, 401, { ok: false, error: 'AUTH_REQUIRED' });
        return;
      }

      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const requestedPlan = String(body.plan || '').trim().toLowerCase();
      if (!['free', 'pro', 'founder'].includes(requestedPlan)) {
        sendJson(res, 400, { ok: false, error: 'INVALID_PLAN' });
        return;
      }

      // Modo Sandbox/Admin (dev ou OWNER_EMAILS): troca de plano instantânea sem pagar
      if (!IS_PROD || isOwnerEmail(user.email)) {
        const now = new Date().toISOString();
        db.prepare('UPDATE users SET plan = ?, plan_updated_at = ? WHERE id = ?').run(
          requestedPlan,
          now,
          user.userId
        );
        sendJson(res, 200, { ok: true, plan: requestedPlan, sandbox: true });
        return;
      }

      if (requestedPlan === 'free') {
        sendJson(res, 200, { ok: true, plan: 'free' });
        return;
      }

      const baseCheckout = requestedPlan === 'founder' ? CHECKOUT_FOUNDER_URL : CHECKOUT_PRO_URL;
      const checkoutUrl = new URL(baseCheckout);
      checkoutUrl.searchParams.set('email', user.email);

      const cookies = parseCookies(req.headers['cookie']);
      const refCode = String(body.ref || cookies.lispeak_ref || cookies.ref || '').trim().slice(0, 64);
      if (refCode) {
        checkoutUrl.searchParams.set('ref', refCode);
      }

      sendJson(res, 200, { ok: true, checkoutUrl: checkoutUrl.toString() });
      return;
    }

    // ---------------------------------------------------------------------
    // WEBHOOK UNIVERSAL DE PAGAMENTO: POST /api/billing/webhook
    // (Kiwify, Hotmart, Mercado Pago, Stripe)
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/billing/webhook') {
      if (!BILLING_WEBHOOK_SECRET) {
        sendJson(res, 503, { ok: false, error: 'WEBHOOK_NOT_CONFIGURED' });
        return;
      }

      const providedSecret =
        url.searchParams.get('secret') ||
        String(req.headers['x-webhook-secret'] || '').trim();

      if (!safeEqualStr(providedSecret, BILLING_WEBHOOK_SECRET)) {
        sendJson(res, 401, { ok: false, error: 'INVALID_WEBHOOK_SECRET' });
        return;
      }

      const raw = await readBody(req);
      const payload = JSON.parse(raw.toString('utf8') || '{}');

      // Extração tolerante de e-mail
      const email = String(
        payload.email ||
        payload.Customer?.email ||
        payload.customer?.email ||
        payload.data?.customer_email ||
        payload.data?.buyer?.email ||
        payload.buyer?.email ||
        ''
      ).trim().toLowerCase();

      if (!email || !email.includes('@')) {
        sendJson(res, 400, { ok: false, error: 'MISSING_CUSTOMER_EMAIL' });
        return;
      }

      // Detecção de revogação / reembolso / cancelamento
      const orderStatus = String(payload.order_status || payload.status || payload.data?.status || '').toLowerCase();
      const eventType = String(payload.webhook_event_type || payload.event || payload.type || '').toLowerCase();
      const isRevoke =
        ['refunded', 'chargedback', 'canceled', 'cancelled'].includes(orderStatus) ||
        ['order_refunded', 'chargeback', 'subscription_canceled', 'subscription_cancelled', 'purchase_refunded'].includes(eventType);

      // Detecção de plano pelo nome do produto
      const productName = String(
        payload.Product?.product_name ||
        payload.product?.name ||
        payload.plan ||
        payload.product ||
        payload.data?.product?.name ||
        ''
      ).toLowerCase();

      let targetPlan = 'pro';
      if (isRevoke) {
        targetPlan = 'free';
      } else if (/fundador|founder|vital[ií]cio|lifetime/.test(productName)) {
        targetPlan = 'founder';
      }

      const now = new Date().toISOString();

      // Persistência obrigatória em 2 passos:
      // 1. paid_emails (garante liberação mesmo se pagar ANTES de criar conta!)
      db.prepare(`
        INSERT INTO paid_emails (email, plan, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET plan = excluded.plan, updated_at = excluded.updated_at
      `).run(email, targetPlan, now);

      // 2. users (upgrade/downgrade imediato se a conta já existir)
      const upd = db.prepare('UPDATE users SET plan = ?, plan_updated_at = ? WHERE lower(email) = ?').run(
        targetPlan,
        now,
        email
      );

      // Telemetria server-side exclusiva de purchase_confirmed quando aprovado (!isRevoke)
      if (!isRevoke) {
        db.prepare(`
          INSERT INTO funnel_events (event_name, email, plan, metadata, created_at)
          VALUES ('purchase_confirmed', ?, ?, ?, ?)
        `).run(email, targetPlan, JSON.stringify({ eventType, orderStatus, productName }), now);
      }

      console.log(`[Billing Webhook] email=${email} plan=${targetPlan} revoke=${isRevoke} usersUpdated=${upd.changes}`);
      sendJson(res, 200, {
        ok: true,
        email,
        plan: targetPlan,
        revoked: isRevoke,
        usersUpdated: upd.changes
      });
      return;
    }

    // ---------------------------------------------------------------------
    // LICENSE ACTIVATION (Retrocompatibilidade com chaves LSPK-XXXX)
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/v1/license/activate') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const key = String(body.licenseKey || '').trim().toUpperCase();
      const email = String(body.email || '').trim().toLowerCase();
      const clientId = String(req.headers['x-lispeak-client'] || body.clientId || 'anon').slice(0, 64);

      const lic = getLicense(key);
      if (!isLicenseValid(lic)) {
        sendJson(res, 403, { ok: false, error: 'INVALID_OR_EXPIRED_LICENSE' });
        return;
      }

      const nextEmail = lic.email || email;
      const activations = [...lic.activations];
      if (!activations.includes(clientId)) {
        if (activations.length >= 5) {
          sendJson(res, 403, { ok: false, error: 'MAX_DEVICES_REACHED' });
          return;
        }
        activations.push(clientId);
      }
      db.prepare('UPDATE licenses SET email = ?, activations = ? WHERE key = ?').run(
        nextEmail,
        JSON.stringify(activations),
        key
      );

      const token = signToken({ licenseKey: lic.key, plan: lic.plan, iat: Date.now() });
      sendJson(res, 200, {
        ok: true,
        token,
        plan: lic.plan,
        email: nextEmail,
        activationsCount: activations.length,
        maxDevices: 5,
        expiresAt: lic.expires_at
      });
      return;
    }

    // ---------------------------------------------------------------------
    // NEURAL TTS: POST /v1/tts (e /tts)
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && (pathname === '/v1/tts' || pathname === '/tts')) {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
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
      const paid = isPaidPlan(user.plan);

      if (!paid) {
        const used = getQuotaUsage(user.quotaKey);
        if (used + text.length > FREE_DAILY_CHARS) {
          sendJson(res, 402, {
            ok: false,
            error: 'QUOTA_EXCEEDED',
            plan: 'free',
            usedCharsToday: used,
            dailyLimitChars: FREE_DAILY_CHARS,
            checkout: { pro: CHECKOUT_PRO_URL, founder: CHECKOUT_FOUNDER_URL, brl: CHECKOUT_PRO_URL }
          });
          return;
        }
      }

      const { buffer, cacheHit } = await getNeuralMp3(text, voice, rate);
      const newUsed = paid ? 0 : addQuotaUsage(user.quotaKey, text.length);

      sendJson(res, 200, {
        ok: true,
        mime: 'audio/mpeg',
        audioBase64: buffer.toString('base64'),
        voice,
        cacheHit,
        plan: user.plan,
        remainingChars: paid ? -1 : Math.max(0, FREE_DAILY_CHARS - newUsed)
      });
      return;
    }

    // ---------------------------------------------------------------------
    // ADMIN ENDPOINTS (X-Admin-Secret)
    // ---------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/v1/admin/licenses') {
      if (!safeEqualStr(req.headers['x-admin-secret'], ADMIN_SECRET)) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const lic = createLicense({
        email: body.email || '',
        plan: body.plan || 'pro',
        provider: 'admin',
        expiresAt: body.expiresAt || null
      });
      sendJson(res, 201, { ok: true, license: lic });
      return;
    }

    if (req.method === 'GET' && pathname === '/v1/admin/backup') {
      if (!safeEqualStr(req.headers['x-admin-secret'], ADMIN_SECRET)) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const users = db.prepare('SELECT id, email, name, plan, plan_updated_at, created_at FROM users').all();
      const paidEmails = db.prepare('SELECT * FROM paid_emails').all();
      const licenses = db.prepare('SELECT * FROM licenses').all();
      const funnel = db.prepare('SELECT * FROM funnel_events ORDER BY id DESC LIMIT 100').all();
      sendJson(res, 200, {
        ok: true,
        exportedAt: new Date().toISOString(),
        counts: { users: users.length, paidEmails: paidEmails.length, licenses: licenses.length },
        users,
        paidEmails,
        licenses,
        recentPurchases: funnel
      });
      return;
    }

    // Legacy Lemon Squeezy & Stripe webhooks (fail-closed)
    if (req.method === 'POST' && pathname === '/v1/webhooks/lemonsqueezy') {
      if (!LEMONSQUEEZY_WEBHOOK_SECRET) {
        sendJson(res, 503, { ok: false, error: 'WEBHOOK_NOT_CONFIGURED' });
        return;
      }
      const raw = await readBody(req);
      if (!verifyHmacHex(raw, LEMONSQUEEZY_WEBHOOK_SECRET, String(req.headers['x-signature'] || ''))) {
        sendJson(res, 401, { ok: false, error: 'INVALID_SIGNATURE' });
        return;
      }
      const event = JSON.parse(raw.toString('utf8') || '{}');
      const email = String(event?.data?.attributes?.user_email || '').trim().toLowerCase();
      const eventName = event?.meta?.event_name || '';
      const now = new Date().toISOString();
      if (email && (eventName === 'order_created' || eventName === 'subscription_created')) {
        db.prepare('INSERT INTO paid_emails (email, plan, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET plan=excluded.plan, updated_at=excluded.updated_at').run(email, 'pro', now);
        db.prepare('UPDATE users SET plan=?, plan_updated_at=? WHERE lower(email)=?').run('pro', now, email);
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && pathname === '/v1/webhooks/stripe') {
      if (!STRIPE_WEBHOOK_SECRET) {
        sendJson(res, 503, { ok: false, error: 'WEBHOOK_NOT_CONFIGURED' });
        return;
      }
      const raw = await readBody(req);
      if (!verifyStripeSignature(raw, STRIPE_WEBHOOK_SECRET, String(req.headers['stripe-signature'] || ''))) {
        sendJson(res, 401, { ok: false, error: 'INVALID_SIGNATURE' });
        return;
      }
      const event = JSON.parse(raw.toString('utf8') || '{}');
      const obj = event?.data?.object || {};
      const email = String(obj.customer_details?.email || obj.customer_email || '').trim().toLowerCase();
      const now = new Date().toISOString();
      if (email && (event.type === 'checkout.session.completed' || event.type === 'invoice.paid')) {
        db.prepare('INSERT INTO paid_emails (email, plan, updated_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET plan=excluded.plan, updated_at=excluded.updated_at').run(email, 'pro', now);
        db.prepare('UPDATE users SET plan=?, plan_updated_at=? WHERE lower(email)=?').run('pro', now, email);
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
    `[LiSpeak Cloud API v2.2] Listening on http://0.0.0.0:${PORT} | DB=SQLite | TTS=${AZURE_SPEECH_KEY ? 'Azure Official (' + AZURE_SPEECH_REGION + ')' : 'Local Edge Fallback'}`
  );
});
