// LiSpeak — Background Service Worker (Manifest V3 • Commercial v2.0)

// URL oficial de produção da Cloud API (Render + Azure AI Speech Neural)
const DEFAULT_CLOUD_API_URL = 'https://lispeak-api.onrender.com';
const LOCAL_NEURAL_URL = 'http://127.0.0.1:5055';
const DEFAULT_CHECKOUT_URL = 'https://lispeak-landing.vercel.app/pricing?highlight=lifetime';

const DEFAULT_SETTINGS = {
  settingsVersion: 2,
  autoStart: false,
  targetLang: 'pt',
  voiceName: '',
  useNeuralServer: true,
  neuralVoice: 'pt-BR-AntonioNeural',
  rate: 1.0,
  pitch: 1.0,
  voiceVolume: 1.0,
  duckingEnabled: true,
  duckingLevel: 0.06,
  autoSyncSpeed: true,
  showHud: false,
  bilingualMode: true,
  mergeSentences: true,
  glossaryEnabled: true
};

// Glossário Tech, IA & Finanças ("Anti-Tradução Literal") — evita traduções como "pull request" -> "solicitação de puxada"
const PROTECTED_TERMS = [
  'pull request', 'merge request', 'machine learning', 'deep learning', 'neural network',
  'fine-tuning', 'fine tuning', 'open source', 'dividend yield', 'price action', 'stop loss',
  'take profit', 'cash flow', 'venture capital', 'product market fit', 'cold start',
  'rate limit', 'load balancer', 'service worker', 'web assembly', 'smart contract',
  'framework', 'frameworks', 'backend', 'frontend', 'fullstack', 'full-stack',
  'deploy', 'deployment', 'pipeline', 'container', 'containers', 'docker', 'kubernetes',
  'commit', 'commits', 'branch', 'branches', 'merge', 'rebase', 'webhook', 'webhooks',
  'endpoint', 'endpoints', 'payload', 'middleware', 'runtime', 'build', 'debug',
  'token', 'tokens', 'prompt', 'prompts', 'embedding', 'embeddings', 'rag', 'llm', 'llms',
  'api', 'apis', 'sdk', 'cli', 'saas', 'mvp', 'kpi', 'kpis', 'roi', 'mrr', 'arr', 'cac', 'ltv',
  'churn', 'hedge', 'etf', 'etfs', 'ipo', 'pitch', 'startup', 'startups', 'benchmark', 'cache'
];

const GLOSSARY_REGEX = new RegExp(
  `\\b(${PROTECTED_TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`,
  'gi'
);

function protectGlossaryTerms(text) {
  const tokens = [];
  const masked = text.replace(GLOSSARY_REGEX, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `ZXQ${idx}ZXQ`;
  });
  return { masked, tokens };
}

function restoreGlossaryTerms(translated, tokens) {
  let out = translated;
  for (let i = 0; i < tokens.length; i++) {
    out = out.replace(new RegExp(`ZXQ\\s*${i}\\s*ZXQ`, 'gi'), tokens[i]);
  }
  return out;
}

// In-memory translation cache (key: `${targetLang}::${text}`)
const translationCache = new Map();
const MAX_CACHE_SIZE = 1500;

async function getClientAuthState() {
  const data = await chrome.storage.local.get(['clientId', 'authToken', 'licenseKey', 'plan', 'cloudApiUrl']);
  let clientId = data.clientId;
  if (!clientId) {
    clientId = `ls_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await chrome.storage.local.set({ clientId });
  }
  const cloudApiUrl = (data.cloudApiUrl || DEFAULT_CLOUD_API_URL || '').replace(/\/+$/, '');
  return {
    clientId,
    authToken: data.authToken || '',
    licenseKey: data.licenseKey || '',
    plan: data.plan || 'free',
    cloudApiUrl
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  await getClientAuthState();
  const existing = await chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS));
  const toSave = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[k] === undefined) {
      toSave[k] = v;
    }
  }
  if (!existing.settingsVersion || existing.settingsVersion < 2) {
    toSave.settingsVersion = 2;
    toSave.showHud = false;
    toSave.duckingLevel = 0.06;
    toSave.useNeuralServer = true;
    if (!existing.neuralVoice) {
      toSave.neuralVoice = 'pt-BR-AntonioNeural';
    }
  }
  if (Object.keys(toSave).length > 0) {
    await chrome.storage.sync.set(toSave);
  }
});

async function translateText(text, targetLang = 'pt', glossaryEnabled = true) {
  const cleaned = (text || '').trim();
  if (!cleaned) return '';

  const cacheKey = `${targetLang}::${glossaryEnabled ? 'g1' : 'g0'}::${cleaned}`;
  if (translationCache.has(cacheKey)) {
    return translationCache.get(cacheKey);
  }

  const { masked, tokens } = glossaryEnabled
    ? protectGlossaryTerms(cleaned)
    : { masked: cleaned, tokens: [] };

  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(masked)}`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  let translated = '';
  if (Array.isArray(data) && Array.isArray(data[0])) {
    translated = data[0].map((part) => (part && part[0] ? part[0] : '')).join('');
  }
  translated = translated.trim() || masked;
  if (tokens.length > 0) {
    translated = restoreGlossaryTerms(translated, tokens);
  }

  if (translationCache.size >= MAX_CACHE_SIZE) {
    const firstKey = translationCache.keys().next().value;
    translationCache.delete(firstKey);
  }
  translationCache.set(cacheKey, translated);
  return translated;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function checkNeuralHealth() {
  const state = await getClientAuthState();

  // 1. Se Cloud API estiver configurada, usa modo SaaS comercial
  if (state.cloudApiUrl) {
    try {
      const res = await fetchWithTimeout(`${state.cloudApiUrl}/health`, {}, 3000);
      if (res.ok) {
        const data = await res.json();
        return { ...data, mode: 'cloud', apiUrl: state.cloudApiUrl };
      }
    } catch (_) {}
  }

  // 2. Modo local Windows (127.0.0.1:5055)
  try {
    const res = await fetchWithTimeout(`${LOCAL_NEURAL_URL}/health`, {}, 1500);
    if (res.ok) {
      const data = await res.json();
      return { ...data, mode: 'local', apiUrl: LOCAL_NEURAL_URL };
    }
  } catch (_) {}

  return { ok: false, mode: 'browser' };
}

async function getAccountInfo() {
  const state = await getClientAuthState();
  if (!state.cloudApiUrl) {
    return {
      ok: true,
      mode: 'local',
      plan: state.licenseKey ? 'pro' : 'local',
      remainingMinutes: -1,
      dailyLimitChars: -1,
      usedCharsToday: 0,
      checkoutUrl: DEFAULT_CHECKOUT_URL
    };
  }

  try {
    const headers = { 'X-LiSpeak-Client': state.clientId };
    if (state.authToken) headers['Authorization'] = `Bearer ${state.authToken}`;
    const res = await fetchWithTimeout(`${state.cloudApiUrl}/v1/me`, { headers }, 3000);
    if (res.ok) {
      const data = await res.json();
      await chrome.storage.local.set({ plan: data.plan || 'free' });
      return {
        ...data,
        mode: 'cloud',
        checkoutUrl: data.checkout?.brl || DEFAULT_CHECKOUT_URL
      };
    }
  } catch (_) {}

  return {
    ok: false,
    mode: 'cloud',
    plan: state.plan || 'free',
    remainingMinutes: -1,
    checkoutUrl: DEFAULT_CHECKOUT_URL
  };
}

async function loginOrRegisterAccount(mode, email, password) {
  const state = await getClientAuthState();
  if (!state.cloudApiUrl) return { ok: false, error: 'CLOUD_NOT_CONFIGURED' };
  const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
  try {
    const res = await fetchWithTimeout(
      `${state.cloudApiUrl}${endpoint}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LiSpeak-Client': state.clientId },
        body: JSON.stringify({ email, password })
      },
      8000
    );
    const data = await res.json();
    if (res.ok && data.ok && data.token) {
      await chrome.storage.local.set({
        authToken: data.token,
        userEmail: data.user?.email || email,
        plan: data.user?.plan || 'free'
      });
      return { ok: true, plan: data.user?.plan || 'free', email: data.user?.email || email };
    }
    return { ok: false, error: data.error || `HTTP_${res.status}` };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function activateLicense(licenseKey, email = '') {
  const state = await getClientAuthState();
  const cleanKey = String(licenseKey || '').trim().toUpperCase();
  if (!cleanKey) return { ok: false, error: 'EMPTY_KEY' };

  if (!state.cloudApiUrl) {
    return { ok: false, error: 'CLOUD_NOT_CONFIGURED' };
  }

  try {
    const res = await fetchWithTimeout(
      `${state.cloudApiUrl}/v1/license/activate`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LiSpeak-Client': state.clientId
        },
        body: JSON.stringify({ licenseKey: cleanKey, email, clientId: state.clientId })
      },
      6000
    );
    const data = await res.json();
    if (res.ok && data.ok && data.token) {
      await chrome.storage.local.set({
        authToken: data.token,
        licenseKey: cleanKey,
        plan: data.plan || 'pro'
      });
      return { ok: true, plan: data.plan || 'pro', email: data.email || email };
    }
    return { ok: false, error: data.error || `HTTP_${res.status}` };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function synthesizeNeural(text, voice, rate = 1.0) {
  const state = await getClientAuthState();
  const baseUrl = state.cloudApiUrl || LOCAL_NEURAL_URL;
  const endpoint = state.cloudApiUrl ? `${baseUrl}/v1/tts` : `${baseUrl}/tts`;

  const headers = {
    'Content-Type': 'application/json',
    'X-LiSpeak-Client': state.clientId
  };
  if (state.authToken && state.cloudApiUrl) {
    headers['Authorization'] = `Bearer ${state.authToken}`;
  }

  try {
    const res = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, voice, rate })
      },
      15000
    );
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP_${res.status}` }));
    if (res.status === 402 || data.error === 'QUOTA_EXCEEDED') {
      return {
        ok: false,
        error: 'QUOTA_EXCEEDED',
        checkoutUrl: data.checkout?.brl || DEFAULT_CHECKOUT_URL
      };
    }
    if (!res.ok) {
      return { ok: false, error: data.error || `HTTP_${res.status}` };
    }
    return data;
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === 'TRANSLATE_TEXT') {
    translateText(message.text, message.targetLang || 'pt', message.glossaryEnabled !== false)
      .then((translated) => sendResponse({ ok: true, translated }))
      .catch((err) => sendResponse({ ok: false, error: String(err), translated: message.text }));
    return true;
  }

  if (message.type === 'NEURAL_HEALTH') {
    checkNeuralHealth().then((res) => sendResponse(res));
    return true;
  }

  if (message.type === 'GET_ACCOUNT_INFO') {
    getAccountInfo().then((res) => sendResponse(res));
    return true;
  }

  if (message.type === 'ACTIVATE_LICENSE') {
    activateLicense(message.licenseKey, message.email).then((res) => sendResponse(res));
    return true;
  }

  if (message.type === 'LOGIN_ACCOUNT' || message.type === 'REGISTER_ACCOUNT') {
    const mode = message.type === 'REGISTER_ACCOUNT' ? 'register' : 'login';
    loginOrRegisterAccount(mode, message.email, message.password).then((res) => sendResponse(res));
    return true;
  }

  if (message.type === 'LOGOUT_LICENSE') {
    chrome.storage.local.remove(['authToken', 'licenseKey', 'userEmail', 'plan']).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'SYNTHESIZE_NEURAL') {
    synthesizeNeural(message.text, message.voice || 'pt-BR-AntonioNeural', message.rate || 1.0)
      .then((res) => sendResponse(res));
    return true;
  }

  if (message.type === 'GET_DEFAULTS') {
    sendResponse({ ok: true, defaults: DEFAULT_SETTINGS });
    return false;
  }

  if (message.type === 'UPDATE_BADGE' && sender.tab && sender.tab.id) {
    const active = Boolean(message.active);
    chrome.action.setBadgeText({
      tabId: sender.tab.id,
      text: active ? 'ON' : ''
    });
    if (active) {
      chrome.action.setBadgeBackgroundColor({
        tabId: sender.tab.id,
        color: '#D4AF37'
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
