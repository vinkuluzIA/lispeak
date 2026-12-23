// VoxTube — Motor Principal de Dublagem Inteligente para YouTube
// Diferenciais:
// 1. Fusão inteligente de frases (Smart Sentence Merger) -> fala natural, sem cortes robóticos
// 2. Audio Ducking suave -> abaixa o som original só durante a fala e restaura nas pausas/músicas
// 3. Sincronia dinâmica de velocidade (Auto-Sync) -> acompanha a velocidade do YouTube e evita atrasos
// 4. Seleção automática de vozes Neurais (Microsoft Francisca/Antonio/Thalita, Google PT-BR)
// 5. Modo Bilíngue no HUD + Fallback automático para legendas ao vivo (DOM)

(function () {
  if (window.__VOXTUBE_CONTENT_LOADED__) return;
  window.__VOXTUBE_CONTENT_LOADED__ = true;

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

  const DEFAULT_NEURAL_BY_LANG = {
    pt: 'pt-BR-AntonioNeural',
    es: 'es-MX-DaliaNeural',
    en: 'en-US-AndrewMultilingualNeural',
    fr: 'fr-FR-DeniseNeural',
    de: 'de-DE-KatjaNeural',
    it: 'it-IT-ElsaNeural'
  };

  let settings = { ...DEFAULT_SETTINGS };
  let isActive = false;
  let isLoading = false;
  let currentVideoId = null;
  let currentMode = 'idle'; // 'timeline' | 'live' | 'idle'
  let segments = [];
  let lastSpokenIndex = -1;
  let speakingNow = false;
  let currentVoice = null;
  let voicesReady = false;
  let needsClientTranslation = false;

  // Motor Neural Local (Edge-TTS via background.js)
  let neuralServerAvailable = false;
  let activeAudio = null;
  const neuralAudioCache = new Map(); // key -> Promise<string|null> (objectUrl)
  const MAX_AUDIO_CACHE = 40;

  // Fluid Speech Queue (evita cortar palavras no meio)
  let speechQueue = [];
  let currentUtterance = null;
  let speechWatchdog = null;
  let speechSessionId = 0;

  // Timers & Observers
  let syncInterval = null;
  let keepAliveInterval = null;
  let duckRestoreTimer = null;
  let duckAnimFrame = null;
  let liveObserver = null;
  let liveFlushTimer = null;
  let lastLiveText = '';
  let liveBuffer = '';
  let toastTimer = null;

  // Audio Ducking state
  let userVolume = 1.0;
  let isDucked = false;
  let internalVolumeChange = false;

  // Bridge pending promises
  let bridgeReqSeq = 0;
  const bridgePending = new Map();

  // =========================================================================
  // 1. Configurações e Comunicação
  // =========================================================================

  async function loadSettings() {
    try {
      const saved = await chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS));
      settings = { ...DEFAULT_SETTINGS, ...saved };
    } catch (_) {
      settings = { ...DEFAULT_SETTINGS };
    }
    refreshSelectedVoice();
    updateHudVisibility();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    let langChanged = false;
    let mergeChanged = false;
    let duckingChanged = false;
    let voiceChanged = false;
    for (const [k, change] of Object.entries(changes)) {
      if (k in DEFAULT_SETTINGS) {
        settings[k] = change.newValue;
        if (k === 'targetLang') langChanged = true;
        if (k === 'mergeSentences') mergeChanged = true;
        if (k === 'duckingEnabled' || k === 'duckingLevel') duckingChanged = true;
        if (k === 'neuralVoice' || k === 'voiceName' || k === 'useNeuralServer') voiceChanged = true;
      }
    }
    refreshSelectedVoice();
    updateHudVisibility();
    updateHudButtons();

    if (duckingChanged && isActive) {
      if (settings.duckingEnabled) {
        applyDucking();
      } else {
        scheduleRestoreVolume(true);
      }
    }

    if (isActive && (langChanged || mergeChanged)) {
      stopDubbing(false);
      startDubbing();
      return;
    }

    // Troca de voz instantânea: limpa a fila antiga e já pré-carrega a nova voz!
    if (isActive && voiceChanged) {
      cancelSpeech();
      if (currentMode === 'timeline' && lastSpokenIndex >= 0) {
        prefetchUpcoming(lastSpokenIndex);
      }
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'VOXTUBE_BRIDGE') return;
    const { requestId } = event.data;
    const resolver = bridgePending.get(requestId);
    if (resolver) {
      bridgePending.delete(requestId);
      resolver(event.data);
    }
  });

  function requestBridge(action, payload = {}, timeoutMs = 12000) {
    return new Promise((resolve) => {
      const requestId = `vt_${++bridgeReqSeq}_${Date.now()}`;
      const timer = setTimeout(() => {
        if (bridgePending.has(requestId)) {
          bridgePending.delete(requestId);
          resolve({ ok: false, error: 'BRIDGE_TIMEOUT' });
        }
      }, timeoutMs);

      bridgePending.set(requestId, (data) => {
        clearTimeout(timer);
        resolve(data);
      });

      window.postMessage(
        { source: 'VOXTUBE_CONTENT', action, requestId, ...payload },
        '*'
      );
    });
  }

  function translateViaBackground(text, targetLang) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: 'TRANSLATE_TEXT', text, targetLang, glossaryEnabled: settings.glossaryEnabled !== false },
          (res) => {
            if (chrome.runtime.lastError || !res || !res.ok) {
              resolve(text);
            } else {
              resolve(res.translated || text);
            }
          }
        );
      } catch (_) {
        resolve(text);
      }
    });
  }

  function updateBadge(active) {
    try {
      chrome.runtime.sendMessage({ type: 'UPDATE_BADGE', active }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  }

  // =========================================================================
  // 2. Seleção Inteligente de Vozes Neurais
  // =========================================================================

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
    if (name.includes('maria') || name.includes('daniel')) score += 8;
    return score;
  }

  function getAvailableVoicesForTarget() {
    const all = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    const target = (settings.targetLang || 'pt').toLowerCase();
    return all
      .filter((v) => (v.lang || '').toLowerCase().startsWith(target))
      .sort((a, b) => scoreVoice(b, target) - scoreVoice(a, target));
  }

  function refreshSelectedVoice() {
    if (!window.speechSynthesis) return;
    const all = window.speechSynthesis.getVoices();
    if (!all || all.length === 0) return;
    voicesReady = true;

    if (settings.voiceName) {
      const exact = all.find((v) => v.name === settings.voiceName);
      if (exact) {
        currentVoice = exact;
        return;
      }
    }

    const candidates = getAvailableVoicesForTarget();
    currentVoice = candidates[0] || all[0] || null;
  }

  if (window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = refreshSelectedVoice;
    refreshSelectedVoice();
  }

  // =========================================================================
  // 3. Smart Sentence Merger (Fusão Inteligente de Frases)
  // =========================================================================

  function findMatchingOriginal(startMs, endMs, originalSegments) {
    if (!Array.isArray(originalSegments) || originalSegments.length === 0) return '';
    const mid = (startMs + endMs) / 2;
    const matched = [];
    for (const seg of originalSegments) {
      if (seg.endMs >= startMs - 200 && seg.startMs <= endMs + 200) {
        const overlap = Math.min(endMs, seg.endMs) - Math.max(startMs, seg.startMs);
        if (overlap > 120 || (seg.startMs <= mid && seg.endMs >= mid)) {
          matched.push(seg.text);
        }
      }
    }
    return matched.join(' ').replace(/\s+/g, ' ').trim();
  }

  function cleanOverlapText(prev, next) {
    const pWords = prev.trim().split(/\s+/);
    const nWords = next.trim().split(/\s+/);
    const maxCheck = Math.min(5, pWords.length, nWords.length);
    for (let k = maxCheck; k >= 1; k--) {
      const tail = pWords.slice(-k).join(' ').toLowerCase();
      const head = nWords.slice(0, k).join(' ').toLowerCase();
      if (tail === head) {
        return nWords.slice(k).join(' ');
      }
    }
    return next;
  }

  function buildProcessedSegments(rawSegments, originalSegments) {
    if (!Array.isArray(rawSegments) || rawSegments.length === 0) return [];

    if (!settings.mergeSentences) {
      return rawSegments.map((s) => ({
        startMs: s.startMs,
        endMs: s.endMs,
        text: s.text,
        originalText: findMatchingOriginal(s.startMs, s.endMs, originalSegments)
      }));
    }

    const merged = [];
    let acc = null;

    for (const seg of rawSegments) {
      const txt = (seg.text || '').trim();
      if (!txt) continue;

      if (!acc) {
        acc = { startMs: seg.startMs, endMs: seg.endMs, text: txt };
        continue;
      }

      const gap = seg.startMs - acc.endMs;
      const endsSentence = /[.!?…]["”']?$/.test(acc.text);
      const dedupedNext = cleanOverlapText(acc.text, txt);
      const combinedText = dedupedNext ? `${acc.text} ${dedupedNext}` : acc.text;
      const combinedDuration = seg.endMs - acc.startMs;

      const shouldMerge =
        !endsSentence &&
        gap <= 850 &&
        combinedText.length <= 210 &&
        combinedDuration <= 11000;

      if (shouldMerge) {
        acc.text = combinedText;
        acc.endMs = Math.max(acc.endMs, seg.endMs);
      } else {
        acc.originalText = findMatchingOriginal(acc.startMs, acc.endMs, originalSegments);
        merged.push(acc);
        acc = { startMs: seg.startMs, endMs: seg.endMs, text: txt };
      }
    }

    if (acc) {
      acc.originalText = findMatchingOriginal(acc.startMs, acc.endMs, originalSegments);
      merged.push(acc);
    }

    return merged;
  }

  // =========================================================================
  // 4. Audio Ducking Real e Contínuo
  // =========================================================================

  function getVideoElement() {
    return (
      document.querySelector('#movie_player video.html5-main-video') ||
      document.querySelector('video.html5-main-video') ||
      document.querySelector('video')
    );
  }

  function getDuckedTargetVolume() {
    const level = Math.max(0, Math.min(1, Number(settings.duckingLevel)));
    const base = userVolume > 0.05 ? userVolume : 1.0;
    return Math.max(0, Math.min(1, base * level));
  }

  function rampVideoVolume(targetVol, durationMs = 150) {
    const video = getVideoElement();
    if (!video) return;

    if (duckAnimFrame) {
      cancelAnimationFrame(duckAnimFrame);
      duckAnimFrame = null;
    }

    const startVol = video.volume;
    const clampedTarget = Math.max(0, Math.min(1, targetVol));
    if (Math.abs(startVol - clampedTarget) < 0.008) {
      internalVolumeChange = true;
      video.volume = clampedTarget;
      internalVolumeChange = false;
      return;
    }

    const startTime = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = t * (2 - t);
      internalVolumeChange = true;
      video.volume = startVol + (clampedTarget - startVol) * eased;
      internalVolumeChange = false;
      if (t < 1) {
        duckAnimFrame = requestAnimationFrame(step);
      } else {
        duckAnimFrame = null;
      }
    };
    duckAnimFrame = requestAnimationFrame(step);
  }

  function applyDucking() {
    if (!settings.duckingEnabled) return;
    const video = getVideoElement();
    if (!video) return;

    if (duckRestoreTimer) {
      clearTimeout(duckRestoreTimer);
      duckRestoreTimer = null;
    }

    if (!isDucked) {
      userVolume = video.volume > 0.05 ? video.volume : userVolume || 1.0;
      isDucked = true;
    }

    rampVideoVolume(getDuckedTargetVolume(), 140);
  }

  function enforceDucking() {
    if (!isActive || !settings.duckingEnabled || !isDucked || duckAnimFrame) return;
    const video = getVideoElement();
    if (!video) return;
    const target = getDuckedTargetVolume();
    if (Math.abs(video.volume - target) > 0.03) {
      internalVolumeChange = true;
      video.volume = target;
      internalVolumeChange = false;
    }
  }

  function scheduleRestoreVolume(immediate = false) {
    if (duckRestoreTimer) {
      clearTimeout(duckRestoreTimer);
      duckRestoreTimer = null;
    }
    if (!isDucked) return;

    const restore = () => {
      // Não restaura se ainda estiver falando ou com fila pendente
      if (!immediate && isActive && (speakingNow || speechQueue.length > 0)) return;
      isDucked = false;
      rampVideoVolume(userVolume, immediate ? 80 : 320);
    };

    if (immediate) {
      restore();
    } else {
      // Mantém o áudio abaixado entre frases consecutivas; só sobe em pausas reais (> 2.2s)
      duckRestoreTimer = setTimeout(restore, 2200);
    }
  }

  function attachVideoListeners() {
    const video = getVideoElement();
    if (!video || video.__voxtubeBound) return;
    video.__voxtubeBound = true;

    userVolume = video.volume;

    video.addEventListener('volumechange', () => {
      if (!internalVolumeChange && !isDucked) {
        userVolume = video.volume;
      }
    });

    video.addEventListener('pause', () => {
      if (isActive) {
        cancelSpeech();
        scheduleRestoreVolume(true);
      }
    });

    video.addEventListener('seeking', () => {
      if (isActive) {
        cancelSpeech();
        lastSpokenIndex = -1;
        scheduleRestoreVolume(true);
      }
    });

    video.addEventListener('ended', () => {
      if (isActive) {
        cancelSpeech();
        scheduleRestoreVolume(true);
      }
    });
  }

  // =========================================================================
  // 5. Motor de Fala Neural (Pré-Buffer sem Pausas) + Fallback Web Speech
  // =========================================================================

  function getActiveNeuralVoice() {
    const lang = (settings.targetLang || 'pt').toLowerCase();
    const chosen = (settings.neuralVoice || '').trim();
    if (chosen && chosen.toLowerCase().startsWith(lang + '-')) {
      return chosen;
    }
    return DEFAULT_NEURAL_BY_LANG[lang] || 'pt-BR-AntonioNeural';
  }

  function checkNeuralServerHealth() {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'NEURAL_HEALTH' }, (res) => {
          if (chrome.runtime.lastError || !res || !res.ok) {
            neuralServerAvailable = false;
            resolve(false);
          } else {
            neuralServerAvailable = true;
            resolve(true);
          }
        });
      } catch (_) {
        neuralServerAvailable = false;
        resolve(false);
      }
    });
  }

  function base64ToBlobUrl(base64, mime = 'audio/mpeg') {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  }

  function requestNeuralAudio(text, voice, attempt = 0) {
    const cleaned = (text || '').trim();
    if (!cleaned) return Promise.resolve(null);
    const key = `${voice}::${cleaned}`;
    if (attempt === 0 && neuralAudioCache.has(key)) {
      return neuralAudioCache.get(key);
    }

    const promise = new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { type: 'SYNTHESIZE_NEURAL', text: cleaned, voice, rate: 1.0 },
          (res) => {
            if (chrome.runtime.lastError || !res || !res.ok || !res.audioBase64) {
              neuralAudioCache.delete(key);
              if (res && res.error === 'QUOTA_EXCEEDED') {
                neuralServerAvailable = false;
                showToast(
                  'Seus 20 min de Voz Neural HD hoje acabaram — Clique para desbloquear Pro →',
                  { url: res.checkoutUrl || 'https://lispeak-landing.vercel.app/#pricing', durationMs: 7500 }
                );
                resolve(null);
                return;
              }
              // Retry automático (até 2x) para nunca trocar para voz robótica por oscilação momentânea
              if (attempt < 2) {
                setTimeout(() => {
                  requestNeuralAudio(cleaned, voice, attempt + 1).then(resolve);
                }, attempt === 0 ? 280 : 650);
                return;
              }
              resolve(null);
            } else {
              try {
                const url = base64ToBlobUrl(res.audioBase64, res.mime || 'audio/mpeg');
                resolve(url);
              } catch (_) {
                neuralAudioCache.delete(key);
                resolve(null);
              }
            }
          }
        );
      } catch (_) {
        neuralAudioCache.delete(key);
        resolve(null);
      }
    });

    if (attempt === 0) {
      neuralAudioCache.set(key, promise);
    }
    if (neuralAudioCache.size > MAX_AUDIO_CACHE) {
      const oldestKey = neuralAudioCache.keys().next().value;
      const oldestPromise = neuralAudioCache.get(oldestKey);
      neuralAudioCache.delete(oldestKey);
      if (oldestPromise) {
        oldestPromise.then((u) => {
          if (u) {
            try {
              URL.revokeObjectURL(u);
            } catch (_) {}
          }
        });
      }
    }
    return promise;
  }

  function clearSpeechWatchdog() {
    if (speechWatchdog) {
      clearTimeout(speechWatchdog);
      speechWatchdog = null;
    }
  }

  function stopActiveAudio() {
    if (activeAudio) {
      try {
        activeAudio.onended = null;
        activeAudio.onerror = null;
        activeAudio.pause();
        activeAudio.src = '';
      } catch (_) {}
      activeAudio = null;
    }
  }

  function cancelSpeech() {
    speechSessionId++;
    speechQueue = [];
    currentUtterance = null;
    speakingNow = false;
    clearSpeechWatchdog();
    stopActiveAudio();
    setHudSpeaking(false);
    try {
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
  }

  function computeSpeechRate(text, availableMs, playbackRate, backlogCount = 0, actualAudioMs = 0) {
    const baseRate = Math.max(0.7, Math.min(1.6, Number(settings.rate) || 1.0));
    const videoSpeed = Math.max(0.5, Math.min(2.0, Number(playbackRate) || 1.0));
    let rate = baseRate * videoSpeed;

    if (settings.autoSyncSpeed && availableMs && availableMs > 700) {
      // Usa a duração REAL do MP3 neural quando disponível (sincronia acústica exata!)
      const estDurationMs = actualAudioMs > 200 ? actualAudioMs : (text.length / 13.8) * 1000;
      const ratio = estDurationMs / availableMs;
      // Só ajusta suavemente se realmente ultrapassar a janela do falante (> 6% de sobra)
      if (ratio > 1.06) {
        const gentleTarget = baseRate * videoSpeed * Math.min(1.18, ratio);
        rate = Math.max(rate, gentleTarget);
      }
    }

    // Ajuste ultra-sutil só se a fila realmente acumular (2+ falas esperando)
    if (backlogCount >= 2) {
      rate *= 1 + Math.min(0.12, (backlogCount - 1) * 0.05);
    }

    // Limite natural: mantém a voz humana e sincronizada sem acelerar demais
    const maxCap = Math.min(1.45, baseRate * videoSpeed * 1.22);
    return Math.max(0.75, Math.min(maxCap, Number(rate.toFixed(2))));
  }

  function splitLongUtterance(text, maxLen = 220) {
    const cleaned = (text || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length <= maxLen) return cleaned ? [cleaned] : [];

    const parts = [];
    let rest = cleaned;
    while (rest.length > maxLen) {
      let cut = -1;
      for (const sep of ['. ', '! ', '? ', '; ', ', ', ' ']) {
        const idx = rest.lastIndexOf(sep, maxLen);
        if (idx > maxLen * 0.45) {
          cut = idx + sep.length;
          break;
        }
      }
      if (cut === -1) cut = maxLen;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  }

  function speakWithWebSpeech(item, cleaned, computedRate, sessionAtStart, finishAndNext) {
    if (!window.speechSynthesis) {
      finishAndNext();
      return;
    }
    if (!voicesReady) refreshSelectedVoice();

    const utter = new SpeechSynthesisUtterance(cleaned);
    if (currentVoice) {
      utter.voice = currentVoice;
      utter.lang = currentVoice.lang;
    } else {
      utter.lang = settings.targetLang === 'pt' ? 'pt-BR' : settings.targetLang;
    }

    utter.rate = computedRate;
    utter.pitch = Math.max(0.5, Math.min(2.0, Number(settings.pitch) || 1.0));
    utter.volume = Math.max(0, Math.min(1, Number(settings.voiceVolume) || 1.0));

    currentUtterance = utter;

    utter.onstart = () => {
      if (sessionAtStart !== speechSessionId) return;
      speakingNow = true;
      setHudSpeaking(true);
      updateHudText(cleaned, item.originalText || '');
      applyDucking();
    };

    utter.onend = finishAndNext;
    utter.onerror = (ev) => {
      if (ev && (ev.error === 'interrupted' || ev.error === 'canceled')) return;
      finishAndNext();
    };

    const estMs = Math.max(2500, (cleaned.length / (12 * computedRate)) * 1000 + 4500);
    clearSpeechWatchdog();
    speechWatchdog = setTimeout(() => {
      if (sessionAtStart === speechSessionId && currentUtterance === utter) {
        try {
          window.speechSynthesis.cancel();
        } catch (_) {}
        finishAndNext();
      }
    }, estMs);

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utter);
    } catch (_) {
      finishAndNext();
    }
  }

  async function processSpeechQueue() {
    if (speakingNow) return;
    if (speechQueue.length === 0) {
      setHudSpeaking(false);
      scheduleRestoreVolume(false);
      return;
    }

    const item = speechQueue.shift();
    const cleaned = (item.text || '').trim();
    if (!cleaned) {
      processSpeechQueue();
      return;
    }

    const video = getVideoElement();
    const playbackRate = video ? video.playbackRate : 1.0;
    const sessionAtStart = speechSessionId;
    const computedRate = computeSpeechRate(
      cleaned,
      item.availableMs,
      playbackRate,
      speechQueue.length
    );

    speakingNow = true;
    setHudSpeaking(true);
    updateHudText(cleaned, item.originalText || '');
    applyDucking();

    const finishAndNext = () => {
      if (sessionAtStart !== speechSessionId) return;
      clearSpeechWatchdog();
      stopActiveAudio();
      currentUtterance = null;
      speakingNow = false;
      if (speechQueue.length > 0) {
        processSpeechQueue();
      } else {
        setHudSpeaking(false);
        scheduleRestoreVolume(false);
      }
    };

    // Garante que nenhum áudio anterior (HTMLAudio ou WebSpeech) fique sobreposto
    stopActiveAudio();
    try {
      if (window.speechSynthesis && window.speechSynthesis.speaking) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}

    // Caminho 1: Voz Neural Humana (Edge-TTS / Cloud com pré-buffer instantâneo!)
    if (settings.useNeuralServer && neuralServerAvailable) {
      const voice = getActiveNeuralVoice();
      const audioPromise = item.audioPromise || requestNeuralAudio(cleaned, voice);
      const blobUrl = await audioPromise;

      if (sessionAtStart !== speechSessionId) return;

      if (blobUrl) {
        const audio = new Audio(blobUrl);
        audio.volume = Math.max(0, Math.min(1, Number(settings.voiceVolume) || 1.0));
        if ('preservesPitch' in audio) audio.preservesPitch = true;

        // Aguarda metadados do MP3 (<= 250ms) para sincronizar usando a duração REAL do áudio!
        const realDurationMs = await new Promise((resolve) => {
          if (audio.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
            resolve(audio.duration * 1000);
            return;
          }
          const t = setTimeout(() => resolve(0), 250);
          audio.onloadedmetadata = () => {
            clearTimeout(t);
            resolve(audio.duration && Number.isFinite(audio.duration) ? audio.duration * 1000 : 0);
          };
        });

        if (sessionAtStart !== speechSessionId) return;

        const exactRate = computeSpeechRate(
          cleaned,
          item.availableMs,
          playbackRate,
          speechQueue.length,
          realDurationMs
        );
        audio.playbackRate = exactRate;

        activeAudio = audio;
        audio.onended = finishAndNext;
        audio.onerror = finishAndNext;

        const estMs = Math.max(3500, (realDurationMs > 0 ? realDurationMs / exactRate : (cleaned.length / (10 * exactRate)) * 1000) + 5500);
        clearSpeechWatchdog();
        speechWatchdog = setTimeout(() => {
          if (sessionAtStart === speechSessionId && activeAudio === audio) {
            finishAndNext();
          }
        }, estMs);

        try {
          await audio.play();
          return;
        } catch (_) {
          stopActiveAudio();
        }
      } else {
        // Se falhou só este segmento mesmo após 2 retries, pula sem trocar para voz robótica!
        finishAndNext();
        return;
      }
    }

    // Caminho 2: Fallback Web Speech API do navegador
    speakWithWebSpeech(item, cleaned, computedRate, sessionAtStart, finishAndNext);
  }

  function enqueueSpeech(text, originalText, availableMs, { interrupt = false } = {}) {
    const cleaned = (text || '').trim();
    if (!cleaned) return;

    if (interrupt) {
      cancelSpeech();
    }

    const useNeural = settings.useNeuralServer && neuralServerAvailable;
    const neuralVoice = useNeural ? getActiveNeuralVoice() : '';
    const maxLen = useNeural ? 240 : 180;
    const chunks = splitLongUtterance(cleaned, maxLen);

    for (let i = 0; i < chunks.length; i++) {
      const chunkText = chunks[i];
      // Já dispara o pré-carregamento do áudio neural imediatamente ao entrar na fila!
      const audioPromise = useNeural ? requestNeuralAudio(chunkText, neuralVoice) : null;
      speechQueue.push({
        text: chunkText,
        originalText: i === 0 ? originalText || '' : '',
        availableMs: chunks.length > 1 ? Math.round((availableMs || 4000) / chunks.length) : availableMs,
        audioPromise,
        queuedAt: Date.now()
      });
    }

    // Evita atraso acumulado: descarta itens antigos AINDA NÃO FALADOS (nunca corta a fala atual!)
    while (speechQueue.length > 4) {
      speechQueue.shift();
    }

    if (!speakingNow) {
      processSpeechQueue();
    }
  }

  // Alias compatível com chamadas diretas (ex: TEST_VOICE)
  function speakText(text, originalText, availableMs, interrupt = false) {
    enqueueSpeech(text, originalText, availableMs, { interrupt });
  }

  // =========================================================================
  // 6. Loop de Sincronia (Modo Timeline) e Fallback Ao Vivo (DOM com Buffer)
  // =========================================================================

  function findSegmentIndexAt(timeMs) {
    let lo = 0;
    let hi = segments.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (segments[mid].startMs <= timeMs + 160) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (ans !== -1) {
      const seg = segments[ans];
      if (timeMs <= seg.endMs + 350) {
        return ans;
      }
    }
    return -1;
  }

  function prefetchUpcoming(fromIdx) {
    const useNeural = settings.useNeuralServer && neuralServerAvailable;
    const neuralVoice = useNeural ? getActiveNeuralVoice() : '';

    for (let i = fromIdx + 1; i <= Math.min(segments.length - 1, fromIdx + 3); i++) {
      const s = segments[i];
      if (!s) continue;

      if (needsClientTranslation) {
        if (!s.translatedCached && !s._translating) {
          s._translating = true;
          translateViaBackground(s.text, settings.targetLang).then((tr) => {
            s.translatedCached = tr;
            s._translating = false;
            if (useNeural && tr) {
              requestNeuralAudio(tr, neuralVoice);
            }
          });
        } else if (useNeural && s.translatedCached) {
          requestNeuralAudio(s.translatedCached, neuralVoice);
        }
      } else if (useNeural && s.text) {
        requestNeuralAudio(s.text, neuralVoice);
      }
    }
  }

  async function tickTimeline() {
    if (!isActive || currentMode !== 'timeline') return;
    enforceDucking();

    const video = getVideoElement();
    if (!video || video.paused || video.ended) return;

    const nowMs = video.currentTime * 1000;
    const idx = findSegmentIndexAt(nowMs);
    if (idx === -1 || idx === lastSpokenIndex) return;

    // Evita falar frase que já está quase acabando (ex: usuário pulou para o meio)
    const seg = segments[idx];
    if (nowMs - seg.startMs > 3000 && seg.endMs - nowMs < 900) {
      lastSpokenIndex = idx;
      return;
    }

    lastSpokenIndex = idx;
    prefetchUpcoming(idx);

    const nextSeg = segments[idx + 1];
    const availableMs = nextSeg
      ? Math.max(1000, nextSeg.startMs - Math.max(nowMs, seg.startMs))
      : Math.max(1400, seg.endMs - seg.startMs);

    let textToSpeak = seg.text;
    let origText = seg.originalText || '';

    if (needsClientTranslation) {
      origText = seg.text;
      textToSpeak = seg.translatedCached || (await translateViaBackground(seg.text, settings.targetLang));
      seg.translatedCached = textToSpeak;
    }

    if (!isActive || video.paused) return;
    // Enfileira de forma contínua (NÃO cancela a fala atual!)
    enqueueSpeech(textToSpeak, origText, availableMs, { interrupt: false });
  }

  async function flushLiveBuffer() {
    clearTimeout(liveFlushTimer);
    liveFlushTimer = null;

    const phrase = liveBuffer.replace(/\s+/g, ' ').trim();
    liveBuffer = '';
    if (!isActive || currentMode !== 'live' || phrase.length < 3) return;

    const translated = await translateViaBackground(phrase, settings.targetLang);
    if (!isActive || currentMode !== 'live') return;
    enqueueSpeech(translated, phrase, 4200, { interrupt: false });
  }

  function startLiveCaptionFallback() {
    currentMode = 'live';
    lastLiveText = '';
    liveBuffer = '';

    // Ativa as legendas do YouTube automaticamente se estiverem desligadas
    const ccBtn = document.querySelector('.ytp-subtitles-button');
    if (ccBtn && ccBtn.getAttribute('aria-pressed') === 'false') {
      ccBtn.click();
    }

    const container = document.querySelector('#movie_player') || document.body;

    liveObserver = new MutationObserver(() => {
      if (!isActive || currentMode !== 'live') return;
      const video = getVideoElement();
      if (video && (video.paused || video.ended)) return;

      const nodes = document.querySelectorAll('.ytp-caption-segment');
      if (!nodes.length) return;
      const text = Array.from(nodes)
        .map((n) => (n.textContent || '').trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (!text || text === lastLiveText) return;

      const delta = cleanOverlapText(lastLiveText, text).trim();
      lastLiveText = text;
      if (!delta) return;

      // Acumula no buffer de frases em vez de interromper a voz a cada palavra!
      const dedupedDelta = liveBuffer ? cleanOverlapText(liveBuffer, delta).trim() : delta;
      if (dedupedDelta) {
        liveBuffer = liveBuffer ? `${liveBuffer} ${dedupedDelta}` : dedupedDelta;
      }

      const wordCount = liveBuffer.split(/\s+/).filter(Boolean).length;
      const endsSentence = /[.!?…]["”']?$/.test(liveBuffer);
      const endsClause = /[,;:]["”']?$/.test(liveBuffer) && wordCount >= 5;

      if (endsSentence || endsClause || wordCount >= 11) {
        flushLiveBuffer();
      } else {
        clearTimeout(liveFlushTimer);
        liveFlushTimer = setTimeout(() => {
          flushLiveBuffer();
        }, 850);
      }
    });

    liveObserver.observe(container, { childList: true, subtree: true, characterData: true });
    showToast('LiSpeak: Modo Ao Vivo fluido ativado');
    setHudStatus('Modo Ao Vivo • Contínuo');
  }

  function stopLiveCaptionFallback() {
    if (liveObserver) {
      liveObserver.disconnect();
      liveObserver = null;
    }
    if (liveFlushTimer) {
      clearTimeout(liveFlushTimer);
      liveFlushTimer = null;
    }
    lastLiveText = '';
    liveBuffer = '';
  }

  // =========================================================================
  // 7. Controle Principal (Iniciar / Parar)
  // =========================================================================

  function getCurrentVideoId() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === '/watch') return url.searchParams.get('v');
      const m = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
      if (m) return m[1];
    } catch (_) {}
    return null;
  }

  async function startDubbing() {
    const videoId = getCurrentVideoId();
    if (!videoId) {
      showToast('Abra um vídeo do YouTube para ativar a dublagem.');
      return;
    }

    attachVideoListeners();
    refreshSelectedVoice();

    isLoading = true;
    updatePlayerButtonState();
    ensureHud();
    setHudStatus('Carregando legendas...');
    updateHudVisibility(true);

    // Verifica servidor de Voz Neural em paralelo com a busca de legendas
    const [res] = await Promise.all([
      requestBridge('GET_CAPTIONS', {
        targetLang: settings.targetLang || 'pt',
        includeOriginal: true
      }),
      settings.useNeuralServer ? checkNeuralServerHealth() : Promise.resolve(false)
    ]);

    isLoading = false;

    if (!res || !res.ok || !Array.isArray(res.segments) || res.segments.length === 0) {
      // Fallback automático para legendas ao vivo
      isActive = true;
      currentVideoId = videoId;
      updatePlayerButtonState();
      updateBadge(true);
      applyDucking();
      startLiveCaptionFallback();
      return;
    }

    needsClientTranslation = Boolean(res.needsClientTranslation);
    segments = buildProcessedSegments(res.segments, res.originalSegments || []);
    lastSpokenIndex = -1;
    currentVideoId = videoId;
    currentMode = 'timeline';
    isActive = true;

    updatePlayerButtonState();
    updateBadge(true);
    applyDucking();

    let statusText = '';
    if (settings.useNeuralServer && neuralServerAvailable) {
      const nName = getActiveNeuralVoice()
        .replace(/^[a-z]{2}-[A-Z]{2}-/, '')
        .replace(/MultilingualNeural|Neural/g, '')
        .trim();
      statusText = `⭐ Neural HD: ${nName}`;
    } else {
      const voiceLabel = currentVoice
        ? currentVoice.name.replace(/Microsoft |Online \(Natural\) - Portuguese \(Brazil\)/gi, '').trim()
        : 'Voz Padrão';
      const isNeural = currentVoice && /natural|online|google/i.test(currentVoice.name);
      statusText = `${isNeural ? '⭐ Neural' : '🎙️ Voz'}: ${voiceLabel}`;
    }
    setHudStatus(statusText);
    updateHudVisibility(true);
    showToast(`LiSpeak ativado • ${statusText} (${segments.length} falas)`);

    // Loop de sincronia 120ms
    if (syncInterval) clearInterval(syncInterval);
    syncInterval = setInterval(tickTimeline, 120);

    // Keep-alive contra bug de pausa do speechSynthesis no Chrome
    if (keepAliveInterval) clearInterval(keepAliveInterval);
    keepAliveInterval = setInterval(() => {
      if (isActive && speakingNow && window.speechSynthesis && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }, 3000);

    tickTimeline();
  }

  function stopDubbing(showFeedback = true) {
    isActive = false;
    isLoading = false;
    currentMode = 'idle';
    lastSpokenIndex = -1;

    if (syncInterval) {
      clearInterval(syncInterval);
      syncInterval = null;
    }
    if (keepAliveInterval) {
      clearInterval(keepAliveInterval);
      keepAliveInterval = null;
    }

    stopLiveCaptionFallback();
    cancelSpeech();
    scheduleRestoreVolume(true);
    updatePlayerButtonState();
    updateHudVisibility(false);
    updateBadge(false);

    if (showFeedback) {
      showToast('LiSpeak desativado');
    }
  }

  function toggleDubbing() {
    if (isLoading) return;
    if (isActive) {
      stopDubbing(true);
    } else {
      startDubbing();
    }
  }

  // =========================================================================
  // 8. UI Integrada no Player do YouTube + HUD Bilíngue
  // =========================================================================

  function injectPlayerButton() {
    const controls = document.querySelector('.ytp-right-controls');
    if (!controls || document.getElementById('voxtube-player-btn')) return;

    const btn = document.createElement('button');
    btn.id = 'voxtube-player-btn';
    btn.className = 'ytp-button voxtube-player-btn';
    btn.title = 'LiSpeak — Dublagem Neural PT-BR (Alt+D)';
    btn.setAttribute('aria-label', 'LiSpeak Dublagem Neural');
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.49 6-3.31 6-6.72h-1.7z"/>
      </svg>
      <span class="voxtube-dot"></span>
    `;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleDubbing();
    });

    const ccBtn = controls.querySelector('.ytp-subtitles-button');
    if (ccBtn) {
      controls.insertBefore(btn, ccBtn);
    } else {
      controls.prepend(btn);
    }
    updatePlayerButtonState();
  }

  function updatePlayerButtonState() {
    const btn = document.getElementById('voxtube-player-btn');
    if (!btn) return;
    btn.classList.toggle('voxtube-active', isActive);
    btn.classList.toggle('voxtube-loading', isLoading);
  }

  function ensureHud() {
    const player = document.getElementById('movie_player');
    if (!player) return null;

    let hud = document.getElementById('voxtube-hud');
    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'voxtube-hud';
      hud.className = 'voxtube-hidden';
      hud.innerHTML = `
        <div class="voxtube-hud-card" id="voxtube-hud-card">
          <div class="voxtube-hud-header">
            <span class="voxtube-hud-badge">
              <span class="voxtube-hud-wave"><span></span><span></span><span></span></span>
              <span id="voxtube-hud-status">LiSpeak Pronto</span>
            </span>
            <span class="voxtube-hud-actions">
              <button class="voxtube-hud-pill-btn" id="voxtube-btn-bilingual" title="Mostrar texto original">Bilíngue</button>
              <button class="voxtube-hud-pill-btn" id="voxtube-btn-ducking" title="Abaixar áudio original durante a fala">Ducking</button>
              <button class="voxtube-hud-pill-btn" id="voxtube-btn-stop" title="Desativar dublagem (Alt+D)">✕</button>
            </span>
          </div>
          <div class="voxtube-hud-pt" id="voxtube-hud-pt">Aguardando próxima fala...</div>
          <div class="voxtube-hud-orig" id="voxtube-hud-orig"></div>
        </div>
      `;
      player.appendChild(hud);

      hud.querySelector('#voxtube-btn-bilingual').addEventListener('click', (e) => {
        e.stopPropagation();
        settings.bilingualMode = !settings.bilingualMode;
        chrome.storage.sync.set({ bilingualMode: settings.bilingualMode });
        updateHudButtons();
      });

      hud.querySelector('#voxtube-btn-ducking').addEventListener('click', (e) => {
        e.stopPropagation();
        settings.duckingEnabled = !settings.duckingEnabled;
        if (!settings.duckingEnabled) scheduleRestoreVolume(true);
        chrome.storage.sync.set({ duckingEnabled: settings.duckingEnabled });
        updateHudButtons();
      });

      hud.querySelector('#voxtube-btn-stop').addEventListener('click', (e) => {
        e.stopPropagation();
        stopDubbing(true);
      });
    }
    updateHudButtons();
    return hud;
  }

  function updateHudButtons() {
    const biBtn = document.getElementById('voxtube-btn-bilingual');
    const dkBtn = document.getElementById('voxtube-btn-ducking');
    const origEl = document.getElementById('voxtube-hud-orig');
    if (biBtn) biBtn.classList.toggle('active', Boolean(settings.bilingualMode));
    if (dkBtn) dkBtn.classList.toggle('active', Boolean(settings.duckingEnabled));
    if (origEl) origEl.style.display = settings.bilingualMode ? 'block' : 'none';
  }

  function updateHudVisibility(forceShow) {
    const hud = document.getElementById('voxtube-hud');
    if (!hud) return;
    const shouldShow =
      typeof forceShow === 'boolean'
        ? forceShow && settings.showHud
        : isActive && settings.showHud;
    hud.classList.toggle('voxtube-hidden', !shouldShow);
  }

  function setHudStatus(text) {
    const el = document.getElementById('voxtube-hud-status');
    if (el) el.textContent = text;
  }

  function setHudSpeaking(flag) {
    const card = document.getElementById('voxtube-hud-card');
    if (card) card.classList.toggle('voxtube-speaking', Boolean(flag));
  }

  function updateHudText(ptText, origText) {
    const ptEl = document.getElementById('voxtube-hud-pt');
    const origEl = document.getElementById('voxtube-hud-orig');
    if (ptEl) ptEl.textContent = ptText || '';
    if (origEl) {
      const showOrig = settings.bilingualMode && origText && origText.toLowerCase() !== (ptText || '').toLowerCase();
      origEl.textContent = showOrig ? origText : '';
      origEl.style.display = showOrig ? 'block' : 'none';
    }
  }

  function showToast(message, opts = {}) {
    const player = document.getElementById('movie_player') || document.body;
    let toast = document.getElementById('voxtube-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'voxtube-toast';
      player.appendChild(toast);
    }
    toast.textContent = message;
    if (opts && opts.url) {
      toast.classList.add('voxtube-clickable');
      toast.onclick = (e) => {
        e.stopPropagation();
        window.open(opts.url, '_blank', 'noopener');
      };
    } else {
      toast.classList.remove('voxtube-clickable');
      toast.onclick = null;
    }
    toast.classList.add('voxtube-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.remove('voxtube-show');
    }, opts.durationMs || 2800);
  }

  // =========================================================================
  // 9. Mensagens do Popup + Atalho Alt+D + Navegação SPA do YouTube
  // =========================================================================

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'GET_STATUS') {
      sendResponse({
        ok: true,
        isActive,
        isLoading,
        videoId: getCurrentVideoId(),
        mode: currentMode,
        segmentsCount: segments.length,
        activeVoice: currentVoice ? currentVoice.name : ''
      });
      return false;
    }

    if (msg.type === 'TOGGLE_DUBBING') {
      toggleDubbing();
      sendResponse({ ok: true, isActive: !isActive });
      return false;
    }

    if (msg.type === 'PAUSE_SPEECH_FOR_TEST') {
      cancelSpeech();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'TEST_VOICE') {
      refreshSelectedVoice();
      checkNeuralServerHealth().then(() => {
        speakText(
          'Olá! Esta é a dublagem neural do LiSpeak em português do Brasil.',
          '',
          5000,
          true
        );
      });
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      toggleDubbing();
    }
  });

  function handlePageChange() {
    const vid = getCurrentVideoId();
    if (vid !== currentVideoId) {
      if (isActive) {
        stopDubbing(false);
      }
      currentVideoId = vid;
    }

    setTimeout(() => {
      injectPlayerButton();
      attachVideoListeners();
      if (vid && settings.autoStart && !isActive) {
        startDubbing();
      }
    }, 900);
  }

  window.addEventListener('yt-navigate-finish', handlePageChange);

  // Observer leve para garantir que o botão sempre apareça no player
  const domWatcher = new MutationObserver(() => {
    if (!document.getElementById('voxtube-player-btn') && document.querySelector('.ytp-right-controls')) {
      injectPlayerButton();
    }
  });
  domWatcher.observe(document.documentElement, { childList: true, subtree: true });

  // Inicialização
  loadSettings().then(() => {
    handlePageChange();
  });
})();
