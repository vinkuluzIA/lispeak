// VoxTube — Page Bridge (MAIN world, document_start)
// Intercepta requisições /api/timedtext do próprio player do YouTube (com token pot válido)
// e extrai faixas de legenda completas sem bloqueio de CORS.

(function () {
  if (window.__VOXTUBE_BRIDGE_LOADED__) return;
  window.__VOXTUBE_BRIDGE_LOADED__ = true;

  // Cache de faixas interceptadas por videoId:
  // Map<videoId, { url, lang, tlang, pot, segments, rawText, capturedAt }>
  const interceptedTracks = new Map();
  const pendingWaiters = new Map(); // videoId -> Set<resolveFn>

  function notifyWaiters(videoId, entry) {
    const waiters = pendingWaiters.get(videoId);
    if (!waiters) return;
    for (const resolve of waiters) {
      try {
        resolve(entry);
      } catch (_) {}
    }
    pendingWaiters.delete(videoId);
  }

  function waitForInterceptedTrack(videoId, timeoutMs = 2600) {
    if (interceptedTracks.has(videoId)) {
      return Promise.resolve(interceptedTracks.get(videoId));
    }
    return new Promise((resolve) => {
      let set = pendingWaiters.get(videoId);
      if (!set) {
        set = new Set();
        pendingWaiters.set(videoId, set);
      }
      const done = (entry) => {
        clearTimeout(timer);
        set.delete(done);
        resolve(entry);
      };
      const timer = setTimeout(() => {
        set.delete(done);
        resolve(interceptedTracks.get(videoId) || null);
      }, timeoutMs);
      set.add(done);
    });
  }

  function parseJson3(data) {
    if (!data || !Array.isArray(data.events)) return [];
    const segments = [];
    for (const ev of data.events) {
      if (!ev || typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;
      const rawText = ev.segs
        .map((s) => (s && typeof s.utf8 === 'string' ? s.utf8 : ''))
        .join('')
        .replace(/\n+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (!rawText || /^\[.*\]$/.test(rawText) || /^\(.*\)$/.test(rawText)) continue;

      const startMs = ev.tStartMs;
      const durationMs =
        typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? ev.dDurationMs : 2500;
      segments.push({
        startMs,
        endMs: startMs + durationMs,
        text: rawText
      });
    }
    return segments;
  }

  function parseTimedtextPayload(text) {
    if (!text || !text.trim()) return [];
    const trimmed = text.trim();
    if (trimmed.startsWith('{')) {
      try {
        return parseJson3(JSON.parse(trimmed));
      } catch (_) {
        return [];
      }
    }
    // Fallback XML (<text start="..." dur="..."> ou <p t="..." d="...">)
    if (trimmed.startsWith('<')) {
      try {
        const doc = new DOMParser().parseFromString(trimmed, 'text/xml');
        const pNodes = doc.querySelectorAll('p[t]');
        if (pNodes.length > 0) {
          const segs = [];
          pNodes.forEach((p) => {
            const startMs = parseInt(p.getAttribute('t') || '0', 10);
            const durMs = parseInt(p.getAttribute('d') || '2500', 10);
            const txt = (p.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && !/^\[.*\]$/.test(txt)) {
              segs.push({ startMs, endMs: startMs + (durMs > 0 ? durMs : 2500), text: txt });
            }
          });
          return segs;
        }
        const tNodes = doc.querySelectorAll('text[start]');
        if (tNodes.length > 0) {
          const segs = [];
          tNodes.forEach((t) => {
            const startMs = Math.round(parseFloat(t.getAttribute('start') || '0') * 1000);
            const durMs = Math.round(parseFloat(t.getAttribute('dur') || '2.5') * 1000);
            const txt = (t.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && !/^\[.*\]$/.test(txt)) {
              segs.push({ startMs, endMs: startMs + (durMs > 0 ? durMs : 2500), text: txt });
            }
          });
          return segs;
        }
      } catch (_) {}
    }
    return [];
  }

  function recordInterceptedTimedtext(urlStr, responseText) {
    try {
      const url = new URL(urlStr, window.location.origin);
      if (!url.pathname.includes('/api/timedtext')) return;
      const videoId = url.searchParams.get('v');
      if (!videoId) return;

      const segments = parseTimedtextPayload(responseText);
      const pot = url.searchParams.get('pot') || '';
      const lang = url.searchParams.get('lang') || '';
      const tlang = url.searchParams.get('tlang') || '';

      if (segments.length > 0 || pot) {
        const existing = interceptedTracks.get(videoId);
        // Prioriza entrada com segmentos preenchidos ou pot novo
        if (!existing || segments.length >= (existing.segments?.length || 0) || (pot && !existing.pot)) {
          const entry = {
            url: url.toString(),
            lang,
            tlang,
            pot,
            segments: segments.length > 0 ? segments : existing?.segments || [],
            capturedAt: Date.now()
          };
          interceptedTracks.set(videoId, entry);
          notifyWaiters(videoId, entry);
        }
      }
    } catch (_) {}
  }

  // Hook em window.fetch para capturar /api/timedtext do player do YouTube
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (input, init) {
      const urlStr = typeof input === 'string' ? input : input && input.url ? input.url : '';
      const promise = originalFetch.apply(this, arguments);
      if (urlStr && urlStr.includes('/api/timedtext')) {
        promise
          .then((res) => {
            if (res && res.ok) {
              res
                .clone()
                .text()
                .then((txt) => recordInterceptedTimedtext(urlStr, txt))
                .catch(() => {});
            }
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Hook em XMLHttpRequest para capturar /api/timedtext do player do YouTube
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__vtUrl = typeof url === 'string' ? url : String(url || '');
    return origXhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (this.__vtUrl && this.__vtUrl.includes('/api/timedtext')) {
      this.addEventListener('load', function () {
        try {
          if (this.status >= 200 && this.status < 300 && typeof this.responseText === 'string') {
            recordInterceptedTimedtext(this.__vtUrl, this.responseText);
          }
        } catch (_) {}
      });
    }
    return origXhrSend.apply(this, arguments);
  };

  function getCurrentVideoId() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname === '/watch') {
        return url.searchParams.get('v');
      }
      const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
      if (shortsMatch) return shortsMatch[1];
    } catch (_) {}
    return null;
  }

  function getPlayerResponse(expectedVideoId) {
    try {
      const player = document.getElementById('movie_player');
      if (player && typeof player.getPlayerResponse === 'function') {
        const pr = player.getPlayerResponse();
        if (pr && pr.videoDetails && (!expectedVideoId || pr.videoDetails.videoId === expectedVideoId)) {
          return pr;
        }
      }
    } catch (_) {}

    try {
      const pr = window.ytInitialPlayerResponse;
      if (pr && pr.videoDetails && (!expectedVideoId || pr.videoDetails.videoId === expectedVideoId)) {
        return pr;
      }
    } catch (_) {}

    return null;
  }

  function isLangMatch(code, targetLang) {
    const c = (code || '').toLowerCase();
    const t = (targetLang || 'pt').toLowerCase();
    return c === t || c.startsWith(t + '-');
  }

  function pickBestTrack(tracks, targetLang) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    const manualTarget = tracks.find((t) => isLangMatch(t.languageCode, targetLang) && t.kind !== 'asr');
    if (manualTarget) return { track: manualTarget, isNativeTarget: true };

    const autoTarget = tracks.find((t) => isLangMatch(t.languageCode, targetLang));
    if (autoTarget) return { track: autoTarget, isNativeTarget: true };

    const manualEn = tracks.find((t) => (t.languageCode || '').toLowerCase().startsWith('en') && t.kind !== 'asr');
    if (manualEn) return { track: manualEn, isNativeTarget: false };

    const anyManual = tracks.find((t) => t.kind !== 'asr');
    if (anyManual) return { track: anyManual, isNativeTarget: false };

    const autoEn = tracks.find((t) => (t.languageCode || '').toLowerCase().startsWith('en'));
    return { track: autoEn || tracks[0], isNativeTarget: false };
  }

  function buildJson3Url(baseUrl, targetLang, applyTranslate) {
    const url = new URL(baseUrl, window.location.origin);
    url.searchParams.set('fmt', 'json3');
    if (applyTranslate && targetLang) {
      url.searchParams.set('tlang', targetLang);
    } else {
      url.searchParams.delete('tlang');
    }
    return url.toString();
  }

  async function fetchTimedtextSegments(url) {
    try {
      const res = await originalFetch(url, { credentials: 'include' });
      if (!res.ok) return [];
      const text = await res.text();
      return parseTimedtextPayload(text);
    } catch (_) {
      return [];
    }
  }

  async function fetchCaptionsFromHtmlFallback(videoId) {
    try {
      const res = await originalFetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        credentials: 'include'
      });
      if (!res.ok) return null;
      const html = await res.text();
      const marker = 'ytInitialPlayerResponse = ';
      const idx = html.indexOf(marker);
      if (idx === -1) return null;
      const rest = html.slice(idx + marker.length);
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let endIdx = -1;
      for (let i = 0; i < rest.length; i++) {
        const ch = rest[i];
        if (inStr) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inStr = false;
        } else {
          if (ch === '"') inStr = true;
          else if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              endIdx = i + 1;
              break;
            }
          }
        }
      }
      if (endIdx > 0) return JSON.parse(rest.slice(0, endIdx));
    } catch (_) {}
    return null;
  }

  function triggerPlayerCaptionsLoad() {
    try {
      const player = document.getElementById('movie_player');
      if (player && typeof player.loadModule === 'function') {
        player.loadModule('captions');
      }
      const ccBtn = document.querySelector('.ytp-subtitles-button');
      if (ccBtn) {
        const wasOn = ccBtn.getAttribute('aria-pressed') === 'true';
        if (!wasOn) {
          ccBtn.click();
          // Desliga de volta após capturar se o usuário tinha legendas desligadas
          setTimeout(() => {
            try {
              if (ccBtn.getAttribute('aria-pressed') === 'true') {
                ccBtn.click();
              }
            } catch (_) {}
          }, 1400);
        } else {
          // Força recarga rápida das legendas para interceptar o /api/timedtext com pot
          ccBtn.click();
          setTimeout(() => {
            try {
              ccBtn.click();
            } catch (_) {}
          }, 200);
        }
      }
    } catch (_) {}
  }

  async function resolveFromIntercepted(entry, videoId, targetLang, includeOriginal) {
    if (!entry) return null;

    const capturedAlreadyTarget =
      isLangMatch(entry.tlang, targetLang) || (!entry.tlang && isLangMatch(entry.lang, targetLang));

    let segments = [];
    let originalSegments = [];
    let needsClientTranslation = false;

    if (capturedAlreadyTarget && entry.segments && entry.segments.length > 0) {
      segments = entry.segments;
      if (includeOriginal && entry.tlang) {
        const origUrl = buildJson3Url(entry.url, targetLang, false);
        originalSegments = await fetchTimedtextSegments(origUrl);
      }
    } else if (entry.url) {
      const translatedUrl = buildJson3Url(entry.url, targetLang, !isLangMatch(entry.lang, targetLang));
      segments = await fetchTimedtextSegments(translatedUrl);

      if (includeOriginal && !isLangMatch(entry.lang, targetLang)) {
        if (!entry.tlang && entry.segments && entry.segments.length > 0) {
          originalSegments = entry.segments;
        } else {
          const origUrl = buildJson3Url(entry.url, targetLang, false);
          originalSegments = await fetchTimedtextSegments(origUrl);
        }
      }

      if (segments.length === 0 && entry.segments && entry.segments.length > 0) {
        segments = entry.segments;
        originalSegments = entry.segments;
        needsClientTranslation = !capturedAlreadyTarget;
      }
    }

    if (segments.length === 0) return null;

    return {
      source: 'VOXTUBE_BRIDGE',
      ok: true,
      videoId,
      sourceLang: entry.lang || 'auto',
      targetLang,
      isNativeTarget: isLangMatch(entry.lang, targetLang),
      needsClientTranslation,
      segments,
      originalSegments,
      viaIntercept: true
    };
  }

  async function handleGetCaptions(requestId, targetLang, includeOriginal) {
    const videoId = getCurrentVideoId();
    if (!videoId) {
      window.postMessage(
        { source: 'VOXTUBE_BRIDGE', requestId, ok: false, error: 'NO_VIDEO_ID' },
        '*'
      );
      return;
    }

    // 1. Melhor caminho: usar faixa já interceptada do player (tem token pot válido!)
    const cachedIntercept = interceptedTracks.get(videoId);
    if (cachedIntercept) {
      const resolved = await resolveFromIntercepted(cachedIntercept, videoId, targetLang, includeOriginal);
      if (resolved) {
        window.postMessage({ ...resolved, requestId }, '*');
        return;
      }
    }

    // 2. Tenta via playerResponse.captionTracks
    let pr = getPlayerResponse(videoId);
    let tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;

    if (!Array.isArray(tracks) || tracks.length === 0) {
      const htmlPr = await fetchCaptionsFromHtmlFallback(videoId);
      if (htmlPr) {
        pr = htmlPr;
        tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      }
    }

    if (Array.isArray(tracks) && tracks.length > 0) {
      const picked = pickBestTrack(tracks, targetLang);
      if (picked && picked.track && picked.track.baseUrl) {
        const { track, isNativeTarget } = picked;
        const translatedUrl = buildJson3Url(track.baseUrl, targetLang, !isNativeTarget);
        const originalUrl =
          includeOriginal && !isNativeTarget ? buildJson3Url(track.baseUrl, targetLang, false) : null;

        const [segments, originalSegments] = await Promise.all([
          fetchTimedtextSegments(translatedUrl),
          originalUrl ? fetchTimedtextSegments(originalUrl) : Promise.resolve([])
        ]);

        if (segments.length > 0) {
          window.postMessage(
            {
              source: 'VOXTUBE_BRIDGE',
              requestId,
              ok: true,
              videoId,
              sourceLang: track.languageCode || 'auto',
              targetLang,
              isNativeTarget,
              needsClientTranslation: false,
              segments,
              originalSegments,
              tracksCount: tracks.length
            },
            '*'
          );
          return;
        }

        if (originalSegments.length > 0) {
          window.postMessage(
            {
              source: 'VOXTUBE_BRIDGE',
              requestId,
              ok: true,
              videoId,
              sourceLang: track.languageCode || 'auto',
              targetLang,
              isNativeTarget: false,
              needsClientTranslation: true,
              segments: originalSegments,
              originalSegments,
              tracksCount: tracks.length
            },
            '*'
          );
          return;
        }
      }
    }

    // 3. Se fetch direto veio vazio (YouTube exigindo pot), dispara o player para carregar
    // a legenda oficialmente e intercepta a requisição /api/timedtext com pot válido!
    const waitPromise = waitForInterceptedTrack(videoId, 2800);
    triggerPlayerCaptionsLoad();
    const freshIntercept = await waitPromise;

    if (freshIntercept) {
      const resolved = await resolveFromIntercepted(freshIntercept, videoId, targetLang, includeOriginal);
      if (resolved) {
        window.postMessage({ ...resolved, requestId }, '*');
        return;
      }
    }

    window.postMessage(
      {
        source: 'VOXTUBE_BRIDGE',
        requestId,
        ok: false,
        videoId,
        error: 'EMPTY_TIMEDTEXT'
      },
      '*'
    );
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'VOXTUBE_CONTENT') return;

    const { action, requestId, targetLang, includeOriginal } = event.data;
    if (action === 'GET_CAPTIONS') {
      handleGetCaptions(requestId, targetLang || 'pt', Boolean(includeOriginal));
    }
  });
})();
