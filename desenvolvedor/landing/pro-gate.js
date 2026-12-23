/**
 * LiSpeak ProGate Component (Vanilla JS — Padrão Vinkuluz)
 * Envolve módulos pagos exibindo preview borrado por baixo + card central de desbloqueio
 * com comparação matemática (PRO Mensal vs Vitalício pagamento único) + suporte opcional
 * a degustação controlada (trialKey, freeLimit, periodDays).
 */
(function () {
  function getTrialState(trialKey, periodDays) {
    if (!trialKey) return { count: 0, resetAt: 0 };
    try {
      const raw = JSON.parse(localStorage.getItem(`lispeak_trial_${trialKey}`) || '{}');
      const now = Date.now();
      if (!raw.resetAt || now > raw.resetAt) {
        return { count: 0, resetAt: now + periodDays * 86400 * 1000 };
      }
      return raw;
    } catch (_) {
      return { count: 0, resetAt: Date.now() + periodDays * 86400 * 1000 };
    }
  }

  function consumeTrial(trialKey, periodDays) {
    const st = getTrialState(trialKey, periodDays);
    st.count += 1;
    localStorage.setItem(`lispeak_trial_${trialKey}`, JSON.stringify(st));
    return st.count;
  }

  function mountProGate(container, { userPlan = 'free', trialKey = '', freeLimit = 0, periodDays = 7 } = {}) {
    const isUnlocked = userPlan === 'pro' || userPlan === 'founder';
    if (isUnlocked) return;

    const trial = getTrialState(trialKey, periodDays);
    if (trialKey && freeLimit > 0 && trial.count < freeLimit) {
      container.dataset.trialRemaining = String(freeLimit - trial.count);
      return;
    }

    container.style.position = 'relative';
    container.style.overflow = 'hidden';
    container.style.borderRadius = '16px';

    const inner = document.createElement('div');
    while (container.firstChild) inner.appendChild(container.firstChild);
    inner.style.filter = 'blur(7px)';
    inner.style.pointerEvents = 'none';
    inner.style.userSelect = 'none';
    inner.style.opacity = '0.45';
    container.appendChild(inner);

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:absolute;inset:0;display:grid;place-items:center;padding:24px;background:rgba(9,9,11,0.62);backdrop-filter:blur(4px);z-index:10;';
    overlay.innerHTML = `
      <div style="max-width:440px;width:100%;background:linear-gradient(155deg,rgba(20,18,12,0.97),rgba(9,9,11,0.98));border:1px solid rgba(212,175,55,0.55);border-radius:16px;padding:24px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,0.65);">
        <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(212,175,55,0.16);border:1px solid rgba(212,175,55,0.45);color:#f8dc7a;font-size:11px;font-weight:800;letter-spacing:0.8px;margin-bottom:12px;">RECURSO LISPEAK PRO</div>
        <h3 style="font-size:20px;color:#fff7d6;margin-bottom:8px;">Desbloqueie Voz Neural HD Ilimitada</h3>
        <p style="font-size:13.5px;color:#a1a1aa;line-height:1.5;margin-bottom:14px;">
          <strong style="color:#fafaf9;">PRO Mensal:</strong> R$ 19,90/mês (R$ 238,80/ano)<br/>
          <strong style="color:#f5d061;">Fundador Vitalício:</strong> R$ 97 pagamento único — se paga em menos de 5 meses!
        </p>
        <a href="/pricing?highlight=lifetime" style="display:inline-flex;align-items:center;justify-content:center;width:100%;padding:12px 18px;border-radius:10px;background:linear-gradient(135deg,#f8dc7a,#d4af37);color:#09090b;font-weight:800;font-size:14px;text-decoration:none;">Desbloquear Acesso Vitalício →</a>
      </div>
    `;
    container.appendChild(overlay);
  }

  window.LiSpeakProGate = { mountProGate, getTrialState, consumeTrial };
})();
