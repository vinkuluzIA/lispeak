// LiSpeak — Script do Popup (v1.2 com Voz Neural HD)

const DEFAULTS = {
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

const els = {
  toggleBtn: document.getElementById('toggleBtn'),
  toggleBtnText: document.getElementById('toggleBtnText'),
  statusLine: document.getElementById('statusLine'),
  targetLang: document.getElementById('targetLang'),
  voiceSelect: document.getElementById('voiceSelect'),
  voiceHint: document.getElementById('voiceHint'),
  testVoiceBtn: document.getElementById('testVoiceBtn'),
  rateRange: document.getElementById('rateRange'),
  rateVal: document.getElementById('rateVal'),
  duckingRange: document.getElementById('duckingRange'),
  duckingVal: document.getElementById('duckingVal'),
  voiceVolRange: document.getElementById('voiceVolRange'),
  voiceVolVal: document.getElementById('voiceVolVal'),
  duckingEnabled: document.getElementById('duckingEnabled'),
  autoSyncSpeed: document.getElementById('autoSyncSpeed'),
  mergeSentences: document.getElementById('mergeSentences'),
  glossaryEnabled: document.getElementById('glossaryEnabled'),
  showHud: document.getElementById('showHud'),
  autoStart: document.getElementById('autoStart'),
  tabBtnDub: document.getElementById('tabBtnDub'),
  tabBtnStudio: document.getElementById('tabBtnStudio'),
  panelDub: document.getElementById('panelDub'),
  panelStudio: document.getElementById('panelStudio'),
  planBadge: document.getElementById('planBadge'),
  planMeta: document.getElementById('planMeta'),
  upgradeBtn: document.getElementById('upgradeBtn'),
  quotaWrap: document.getElementById('quotaWrap'),
  quotaFill: document.getElementById('quotaFill'),
  licenseToggleBtn: document.getElementById('licenseToggleBtn'),
  licenseDrawer: document.getElementById('licenseDrawer'),
  licenseInput: document.getElementById('licenseInput'),
  activateLicenseBtn: document.getElementById('activateLicenseBtn'),
  emailLoginInput: document.getElementById('emailLoginInput'),
  passLoginInput: document.getElementById('passLoginInput'),
  loginAccountBtn: document.getElementById('loginAccountBtn'),
  licenseFeedback: document.getElementById('licenseFeedback')
};

let activeTabId = null;
let currentSettings = { ...DEFAULTS };
let neuralOnline = false;
let neuralVoices = [];
let previewAudio = null;

function scoreVoice(voice, targetLang) {
  const lang = (voice.lang || '').toLowerCase();
  const name = (voice.name || '').toLowerCase();
  const target = (targetLang || 'pt').toLowerCase();
  if (!lang.startsWith(target)) return -1;

  let score = 10;
  if (target === 'pt' && lang === 'pt-br') score += 30;
  if (name.includes('natural') || name.includes('online')) score += 50;
  if (name.includes('francisca')) score += 35;
  if (name.includes('antonio') || name.includes('antônio')) score += 32;
  if (name.includes('thalita')) score += 30;
  if (name.includes('google') && lang === 'pt-br') score += 28;
  if (name.includes('microsoft')) score += 15;
  return score;
}

function populateVoices() {
  const target = (currentSettings.targetLang || 'pt').toLowerCase();
  els.voiceSelect.innerHTML = '';

  const matchingNeural = neuralVoices.filter((v) => (v.lang || '').toLowerCase() === target);

  if (neuralOnline && matchingNeural.length > 0) {
    const grpNeural = document.createElement('optgroup');
    grpNeural.label = 'Vozes Neurais HD (Humanas • Sem Robô)';
    for (const nv of matchingNeural) {
      const opt = document.createElement('option');
      opt.value = `neural:${nv.id}`;
      opt.textContent = nv.label.replace(/^⭐\s*/, '');
      grpNeural.appendChild(opt);
    }
    els.voiceSelect.appendChild(grpNeural);
    els.voiceHint.innerHTML =
      '<strong>Voz Neural HD ativa</strong> — sincronia real 1.00x sem pausas.';
  } else {
    els.voiceHint.innerHTML =
      'Motor neural offline (usando voz do navegador).';
  }

  const all = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  const matchingBrowser = all
    .filter((v) => (v.lang || '').toLowerCase().startsWith(target))
    .sort((a, b) => scoreVoice(b, target) - scoreVoice(a, target));

  const grpBrowser = document.createElement('optgroup');
  grpBrowser.label = 'Vozes do Navegador (Fallback)';

  const autoOpt = document.createElement('option');
  autoOpt.value = '';
  autoOpt.textContent = '✨ Automática do navegador';
  grpBrowser.appendChild(autoOpt);

  for (const v of matchingBrowser) {
    const opt = document.createElement('option');
    opt.value = v.name;
    const isNeural = /natural|online|google/i.test(v.name);
    const cleanName = v.name
      .replace('Microsoft ', '')
      .replace('Online (Natural) - ', '')
      .replace('Portuguese (Brazil)', 'PT-BR');
    opt.textContent = `${isNeural ? '⭐ ' : ''}${cleanName} (${v.lang})`;
    grpBrowser.appendChild(opt);
  }
  els.voiceSelect.appendChild(grpBrowser);

  if (neuralOnline && currentSettings.useNeuralServer && matchingNeural.length > 0) {
    const wanted = `neural:${currentSettings.neuralVoice}`;
    const exists = matchingNeural.some((v) => `neural:${v.id}` === wanted);
    els.voiceSelect.value = exists ? wanted : `neural:${matchingNeural[0].id}`;
  } else {
    els.voiceSelect.value = currentSettings.voiceName || '';
  }
}

function savePatch(patch) {
  currentSettings = { ...currentSettings, ...patch };
  chrome.storage.sync.set(patch);
}

function renderSettings() {
  els.targetLang.value = currentSettings.targetLang;
  els.rateRange.value = currentSettings.rate;
  els.rateVal.textContent = `${Number(currentSettings.rate).toFixed(2)}x`;

  const duckPct = Math.round(Number(currentSettings.duckingLevel) * 100);
  els.duckingRange.value = duckPct;
  els.duckingVal.textContent = duckPct === 0 ? 'Mudo' : `${duckPct}%`;

  const volPct = Math.round(Number(currentSettings.voiceVolume) * 100);
  els.voiceVolRange.value = volPct;
  els.voiceVolVal.textContent = `${volPct}%`;

  els.duckingEnabled.checked = Boolean(currentSettings.duckingEnabled);
  els.autoSyncSpeed.checked = Boolean(currentSettings.autoSyncSpeed);
  els.mergeSentences.checked = Boolean(currentSettings.mergeSentences);
  if (els.glossaryEnabled) els.glossaryEnabled.checked = currentSettings.glossaryEnabled !== false;
  els.showHud.checked = Boolean(currentSettings.showHud);
  els.autoStart.checked = Boolean(currentSettings.autoStart);

  populateVoices();
}

function updateToggleUI(status) {
  if (!status || !status.ok) {
    els.toggleBtn.disabled = true;
    els.toggleBtn.classList.remove('active');
    els.toggleBtnText.textContent = 'Abra um vídeo no YouTube';
    els.statusLine.textContent = 'Acesse youtube.com/watch para ativar a dublagem.';
    return;
  }

  if (!status.videoId) {
    els.toggleBtn.disabled = true;
    els.toggleBtn.classList.remove('active');
    els.toggleBtnText.textContent = 'Selecione um vídeo';
    els.statusLine.textContent = 'Você está no YouTube, mas nenhum vídeo está aberto.';
    return;
  }

  els.toggleBtn.disabled = false;
  if (status.isActive) {
    els.toggleBtn.classList.add('active');
    els.toggleBtnText.textContent = 'Parar Dublagem';
    const modeTxt =
      status.mode === 'live'
        ? 'Modo Ao Vivo ativo'
        : `${status.segmentsCount || 0} falas sincronizadas`;
    els.statusLine.textContent = `Ativo • ${modeTxt}`;
  } else {
    els.toggleBtn.classList.remove('active');
    els.toggleBtnText.textContent = 'Ativar Dublagem PT-BR';
    els.statusLine.textContent = 'Pronto! Clique acima ou aperte Alt+D no vídeo.';
  }
}

async function queryActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || !tab.id || !tab.url || !tab.url.startsWith('https://www.youtube.com/')) {
    updateToggleUI(null);
    return;
  }
  activeTabId = tab.id;
  chrome.tabs.sendMessage(activeTabId, { type: 'GET_STATUS' }, (res) => {
    if (chrome.runtime.lastError || !res) {
      els.toggleBtn.disabled = true;
      els.toggleBtnText.textContent = 'Recarregue a aba do YouTube';
      els.statusLine.textContent = 'Recarregue a página (F5) após atualizar a extensão.';
      return;
    }
    updateToggleUI(res);
  });
}

function stopPreviewAudio() {
  if (previewAudio) {
    try {
      previewAudio.pause();
      previewAudio.src = '';
    } catch (_) {}
    previewAudio = null;
  }
  if (window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}

function testSelectedVoice() {
  stopPreviewAudio();
  // Silencia a dublagem da aba do YouTube para nunca sobrepor as duas vozes!
  if (activeTabId) {
    try {
      chrome.tabs.sendMessage(activeTabId, { type: 'PAUSE_SPEECH_FOR_TEST' }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  }

  const samples = {
    pt: 'Olá! Esta é a dublagem neural do LiSpeak em português do Brasil.',
    es: '¡Hola! Este es el doblaje neural de LiSpeak en español.',
    en: 'Hello! This is LiSpeak neural dubbing in English.',
    fr: 'Bonjour ! Voici le doublage neural de LiSpeak en français.',
    de: 'Hallo! Das ist die neuronale Synchronisation von LiSpeak auf Deutsch.',
    it: 'Ciao! Questo è il doppiaggio neurale di LiSpeak in italiano.'
  };

  const text = samples[currentSettings.targetLang] || samples.pt;
  const val = els.voiceSelect.value || '';

  if (val.startsWith('neural:') && neuralOnline) {
    const neuralId = val.slice('neural:'.length);
    els.testVoiceBtn.textContent = '⏳ Gerando...';
    chrome.runtime.sendMessage(
      { type: 'SYNTHESIZE_NEURAL', text, voice: neuralId, rate: 1.0 },
      (res) => {
        els.testVoiceBtn.textContent = '🔊 Testar voz';
        if (chrome.runtime.lastError || !res || !res.ok || !res.audioBase64) return;
        const bin = atob(res.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: res.mime || 'audio/mpeg' }));
        previewAudio = new Audio(url);
        previewAudio.playbackRate = Number(currentSettings.rate) || 1.05;
        previewAudio.volume = Number(currentSettings.voiceVolume) || 1.0;
        previewAudio.onended = () => URL.revokeObjectURL(url);
        previewAudio.play().catch(() => {});
      }
    );
    return;
  }

  if (!window.speechSynthesis) return;
  const utter = new SpeechSynthesisUtterance(text);
  const all = window.speechSynthesis.getVoices();

  let chosen = null;
  if (currentSettings.voiceName) {
    chosen = all.find((v) => v.name === currentSettings.voiceName);
  }
  if (!chosen) {
    const target = (currentSettings.targetLang || 'pt').toLowerCase();
    chosen = all
      .filter((v) => (v.lang || '').toLowerCase().startsWith(target))
      .sort((a, b) => scoreVoice(b, target) - scoreVoice(a, target))[0];
  }
  if (chosen) {
    utter.voice = chosen;
    utter.lang = chosen.lang;
  } else {
    utter.lang = currentSettings.targetLang === 'pt' ? 'pt-BR' : currentSettings.targetLang;
  }
  utter.rate = Number(currentSettings.rate) || 1.05;
  utter.volume = Number(currentSettings.voiceVolume) || 1.0;
  window.speechSynthesis.speak(utter);
}

// Event listeners
els.toggleBtn.addEventListener('click', () => {
  if (!activeTabId) return;
  chrome.tabs.sendMessage(activeTabId, { type: 'TOGGLE_DUBBING' }, () => {
    void chrome.runtime.lastError;
    setTimeout(queryActiveTab, 350);
  });
});

els.targetLang.addEventListener('change', () => {
  const newLang = els.targetLang.value;
  const firstNeural = neuralVoices.find((v) => v.lang === newLang);
  savePatch({
    targetLang: newLang,
    voiceName: '',
    neuralVoice: firstNeural ? firstNeural.id : currentSettings.neuralVoice
  });
  populateVoices();
});

els.voiceSelect.addEventListener('change', () => {
  const val = els.voiceSelect.value || '';
  if (val.startsWith('neural:')) {
    savePatch({ useNeuralServer: true, neuralVoice: val.slice('neural:'.length) });
  } else {
    savePatch({ useNeuralServer: false, voiceName: val });
  }
});

els.testVoiceBtn.addEventListener('click', testSelectedVoice);

els.rateRange.addEventListener('input', () => {
  const val = Number(els.rateRange.value);
  els.rateVal.textContent = `${val.toFixed(2)}x`;
  savePatch({ rate: val });
});

els.duckingRange.addEventListener('input', () => {
  const pct = Number(els.duckingRange.value);
  els.duckingVal.textContent = pct === 0 ? 'Mudo' : `${pct}%`;
  savePatch({ duckingLevel: pct / 100 });
});

els.voiceVolRange.addEventListener('input', () => {
  const pct = Number(els.voiceVolRange.value);
  els.voiceVolVal.textContent = `${pct}%`;
  savePatch({ voiceVolume: pct / 100 });
});

els.duckingEnabled.addEventListener('change', () => savePatch({ duckingEnabled: els.duckingEnabled.checked }));
els.autoSyncSpeed.addEventListener('change', () => savePatch({ autoSyncSpeed: els.autoSyncSpeed.checked }));
els.mergeSentences.addEventListener('change', () => savePatch({ mergeSentences: els.mergeSentences.checked }));
if (els.glossaryEnabled) {
  els.glossaryEnabled.addEventListener('change', () => savePatch({ glossaryEnabled: els.glossaryEnabled.checked }));
}
els.showHud.addEventListener('change', () => savePatch({ showHud: els.showHud.checked }));
els.autoStart.addEventListener('change', () => savePatch({ autoStart: els.autoStart.checked }));

// Troca de abas (Dublagem / Estúdio)
function switchTab(tab) {
  const isDub = tab === 'dub';
  if (els.tabBtnDub) {
    els.tabBtnDub.classList.toggle('active', isDub);
    els.tabBtnDub.setAttribute('aria-selected', String(isDub));
  }
  if (els.tabBtnStudio) {
    els.tabBtnStudio.classList.toggle('active', !isDub);
    els.tabBtnStudio.setAttribute('aria-selected', String(!isDub));
  }
  if (els.panelDub) els.panelDub.classList.toggle('active', isDub);
  if (els.panelStudio) els.panelStudio.classList.toggle('active', !isDub);
}
if (els.tabBtnDub) els.tabBtnDub.addEventListener('click', () => switchTab('dub'));
if (els.tabBtnStudio) els.tabBtnStudio.addEventListener('click', () => switchTab('studio'));

// Máscara automática LSPK-XXXX-XXXX-XXXX na entrada da chave Pro
if (els.licenseInput) {
  els.licenseInput.addEventListener('input', () => {
    const raw = els.licenseInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
    const parts = raw.match(/.{1,4}/g) || [];
    els.licenseInput.value = parts.join('-');
  });
}

if (window.speechSynthesis) {
  window.speechSynthesis.onvoiceschanged = populateVoices;
}

// Init
function renderAccountInfo(acc) {
  if (!acc) return;
  if (acc.checkoutUrl && els.upgradeBtn) {
    els.upgradeBtn.href = acc.checkoutUrl;
  }

  if (acc.plan === 'founder' || acc.plan === 'pro') {
    els.planBadge.textContent = acc.plan === 'founder' ? 'FUNDADOR' : 'PRO';
    els.planBadge.classList.add('pro');
    const devs = acc.activationsCount ? ` • ${acc.activationsCount}/${acc.maxDevices || 5} disp.` : '';
    els.planMeta.textContent = acc.plan === 'founder' ? 'Vitalício ilimitado' : `Voz Neural ilimitada${devs}`;
    els.upgradeBtn.style.display = 'none';
    els.quotaWrap.style.display = 'none';
  } else if (acc.mode === 'local') {
    els.planBadge.textContent = 'LOCAL HD';
    els.planBadge.classList.remove('pro');
    els.planMeta.textContent = neuralOnline ? 'Neural HD ativo' : 'Modo navegador';
    els.upgradeBtn.style.display = 'inline-block';
    els.quotaWrap.style.display = 'none';
  } else {
    els.planBadge.textContent = 'GRÁTIS';
    els.planBadge.classList.remove('pro');
    const mins = typeof acc.remainingMinutes === 'number' && acc.remainingMinutes >= 0 ? acc.remainingMinutes : 20;
    els.planMeta.textContent = `${mins} min Neural HD hoje`;
    els.upgradeBtn.style.display = 'inline-block';
    if (acc.dailyLimitChars > 0) {
      const pct = Math.max(0, Math.min(100, Math.round(((acc.dailyLimitChars - (acc.usedCharsToday || 0)) / acc.dailyLimitChars) * 100)));
      els.quotaWrap.style.display = 'block';
      els.quotaFill.style.width = `${pct}%`;
    }
  }
}

if (els.licenseToggleBtn) {
  els.licenseToggleBtn.addEventListener('click', () => {
    const visible = els.licenseDrawer.style.display !== 'none';
    els.licenseDrawer.style.display = visible ? 'none' : 'flex';
  });
}

if (els.loginAccountBtn) {
  els.loginAccountBtn.addEventListener('click', () => {
    const email = (els.emailLoginInput?.value || '').trim();
    const password = els.passLoginInput?.value || '';
    if (!email || password.length < 6) {
      els.licenseFeedback.textContent = 'Informe e-mail e senha (mín. 6 caracteres).';
      return;
    }
    els.loginAccountBtn.disabled = true;
    chrome.runtime.sendMessage({ type: 'LOGIN_ACCOUNT', email, password }, (res) => {
      els.loginAccountBtn.disabled = false;
      if (res && res.ok) {
        els.licenseFeedback.textContent = `Conectado (${(res.plan || 'free').toUpperCase()})!`;
        chrome.runtime.sendMessage({ type: 'GET_ACCOUNT_INFO' }, renderAccountInfo);
      } else {
        els.licenseFeedback.textContent = 'E-mail ou senha inválidos. Crie conta em lispeak-landing.vercel.app/login';
      }
    });
  });
}

if (els.activateLicenseBtn) {
  els.activateLicenseBtn.addEventListener('click', () => {
    const key = (els.licenseInput.value || '').trim().toUpperCase();
    if (!key) {
      els.licenseFeedback.textContent = 'Digite uma chave no formato LSPK-XXXX-XXXX-XXXX.';
      return;
    }
    els.activateLicenseBtn.disabled = true;
    els.activateLicenseBtn.textContent = '...';
    chrome.runtime.sendMessage({ type: 'ACTIVATE_LICENSE', licenseKey: key }, (res) => {
      els.activateLicenseBtn.disabled = false;
      els.activateLicenseBtn.textContent = 'Ativar';
      if (res && res.ok) {
        els.licenseFeedback.textContent = '✅ Licença LiSpeak Pro ativada com sucesso!';
        els.licenseInput.value = '';
        chrome.runtime.sendMessage({ type: 'GET_ACCOUNT_INFO' }, renderAccountInfo);
      } else {
        const err = res?.error || 'ERRO';
        els.licenseFeedback.textContent =
          err === 'CLOUD_NOT_CONFIGURED'
            ? 'Modo local ativo (não precisa de chave). Em produção, configure a Cloud API.'
            : '❌ Chave inválida ou expirada. Verifique e tente novamente.';
      }
    });
  });
}

chrome.runtime.sendMessage({ type: 'NEURAL_HEALTH' }, (health) => {
  if (!chrome.runtime.lastError && health && health.ok) {
    neuralOnline = true;
    neuralVoices = Array.isArray(health.voices) ? health.voices : [];
  } else {
    neuralOnline = false;
    neuralVoices = [];
  }

  chrome.runtime.sendMessage({ type: 'GET_ACCOUNT_INFO' }, (acc) => {
    if (!chrome.runtime.lastError && acc) renderAccountInfo(acc);
  });

  chrome.storage.sync.get(Object.keys(DEFAULTS), (saved) => {
    currentSettings = { ...DEFAULTS, ...saved };
    renderSettings();
    queryActiveTab();
  });
});
