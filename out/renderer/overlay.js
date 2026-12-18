(() => {
  const api = window.icode;
  if (!api) return;

  const root = document.createElement('div');
  root.id = 'icode-gate-root';
  root.innerHTML = `
    <div class="icode-gate-card" role="dialog" aria-modal="true" aria-label="iCode activation">
      <div class="icode-gate-toprow">
        <div class="icode-gate-brand">
          <div class="icode-gate-logo">i</div>
          <div>
            <h1>iCode</h1>
            <p>AI coding desktop</p>
          </div>
        </div>
        <div class="icode-gate-user" id="icode-gate-user"></div>
      </div>
      <div id="icode-gate-screen"></div>
      <div id="icode-gate-error" class="icode-gate-error"></div>
    </div>`;

  const state = {
    mode: 'login', // login | signup
    screen: 'loading', // loading | auth | plans | payment | waiting | success
    loading: false,
    error: '',
    user: null,
    entitlement: null,
    plans: [],
    selectedPlan: 'trial_3w',
    method: 'none',
    phone: '',
    paymentId: null,
    checkoutUrl: null,
    pollTimer: null,
    statusMessage: '',
  };

  function $(id) { return root.querySelector(id); }
  function screenEl() { return $('#icode-gate-screen'); }
  function errorEl() { return $('#icode-gate-error'); }
  function userEl() { return $('#icode-gate-user'); }

  function setError(msg) {
    state.error = msg || '';
    const el = errorEl();
    el.textContent = state.error;
    el.classList.toggle('show', !!state.error);
  }

  function show() { root.classList.add('show'); }
  function hide() { root.classList.remove('show'); stopPolling(); }

  function stopPolling() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  }

  function isActiveEntitlement(ent) {
    if (!ent) return false;
    if (ent.active === true) return true;
    const st = String(ent.state || ent.status || '').toLowerCase();
    return st === 'active' || st === 'trial' || st === 'ok';
  }

  function planCatalog() {
    // fallback catalog; backend /v1/plans can override names/prices
    return [
      { id: 'trial_3w', name: 'Free trial', price: 'Free', description: 'Try iCode free for 3 weeks on this account.', badge: '3 weeks' },
      { id: 'week_500', name: 'Weekly', price: '500 RWF / week', description: 'Pay weekly and keep coding without interruption.', badge: 'Popular for starters' },
      { id: 'month_2000', name: 'Monthly', price: '2000 RWF / month', description: 'Best value for regular use.', badge: 'Best value' },
    ];
  }

  function mergePlans(apiPlans) {
    const base = planCatalog();
    if (!Array.isArray(apiPlans) || apiPlans.length === 0) return base;
    // map by id/code/plan
    const byId = new Map();
    for (const p of apiPlans) {
      const id = p.id || p.code || p.plan;
      if (!id) continue;
      byId.set(String(id), p);
    }
    return base.map((p) => {
      const m = byId.get(p.id);
      if (!m) return p;
      return {
        ...p,
        name: m.name || p.name,
        price: m.priceLabel || m.price_label || (m.price ? `${m.price} RWF` : p.price),
        description: m.description || p.description,
      };
    });
  }

  function selectedPlanObj() {
    return state.plans.find((p) => p.id === state.selectedPlan) || state.plans[0];
  }

  function render() {
    setError(state.error);
    const u = state.user;
    userEl().innerHTML = u ? `${escapeHtml(u.email || u.username || u.name || 'Signed in')} <button class="icode-gate-link" id="icode-logout-link" style="margin-left:8px;">Log out</button>` : '';
    const logout = $('#icode-logout-link');
    if (logout) logout.onclick = onLogout;

    const s = state.screen;
    if (s === 'loading') return renderLoading();
    if (s === 'auth') return renderAuth();
    if (s === 'plans') return renderPlans();
    if (s === 'payment') return renderPayment();
    if (s === 'waiting') return renderWaiting();
    if (s === 'success') return renderSuccess();
  }

  function renderLoading() {
    screenEl().innerHTML = `
      <div class="icode-gate-title">Checking your account</div>
      <p class="icode-gate-sub">One moment while we verify your iCode access.</p>
      <div class="icode-wait"><span class="icode-spinner"></span><p>Connecting securely...</p></div>`;
  }

  function renderAuth() {
    const isLogin = state.mode === 'login';
    screenEl().innerHTML = `
      <div class="icode-gate-title">${isLogin ? 'Welcome back' : 'Create your account'}</div>
      <p class="icode-gate-sub">${isLogin ? 'Sign in to activate iCode on this device.' : 'Sign up to start using iCode. No OTP needed.'}</p>
      <div class="icode-gate-tabs">
        <button class="icode-gate-tab ${isLogin ? 'active' : ''}" id="icode-tab-login">Sign in</button>
        <button class="icode-gate-tab ${!isLogin ? 'active' : ''}" id="icode-tab-signup">Sign up</button>
      </div>
      <form id="icode-auth-form">
        ${!isLogin ? `
          <div class="icode-gate-field"><label for="icode-name">Full name</label><input id="icode-name" autocomplete="name" placeholder="Your name" required /></div>
          <div class="icode-gate-row">
            <div class="icode-gate-field"><label for="icode-username">Username <span class="icode-small">(optional)</span></label><input id="icode-username" autocomplete="username" placeholder="username" /></div>
            <div class="icode-gate-field"><label for="icode-phone">Phone number</label><input id="icode-phone" autocomplete="tel" placeholder="07..." required /></div>
          </div>
        ` : ''}
        <div class="icode-gate-field"><label for="icode-email">${isLogin ? 'Email or username' : 'Email'}</label><input id="icode-email" type="${isLogin ? 'text' : 'email'}" autocomplete="username" placeholder="${isLogin ? 'you@example.com or username' : 'you@example.com'}" required /></div>
        <div class="icode-gate-field"><label for="icode-password">Password</label><input id="icode-password" type="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" placeholder="${isLogin ? 'Your password' : 'Create a password'}" required /></div>
        <div class="icode-gate-actions">
          <button class="icode-btn primary block" type="submit" id="icode-auth-submit">${state.loading ? '<span class="icode-spinner"></span> Please wait...' : (isLogin ? 'Sign in' : 'Create account')}</button>
        </div>
      </form>
      <div class="icode-gate-note">By continuing, you agree to use iCode under your account. Your access is tied to your account.</div>
    `;
    $('#icode-tab-login').onclick = () => { state.mode = 'login'; setError(''); render(); };
    $('#icode-tab-signup').onclick = () => { state.mode = 'signup'; setError(''); render(); };
    $('#icode-auth-form').onsubmit = onAuthSubmit;
  }

  function renderPlans() {
    const plans = state.plans.length ? state.plans : planCatalog();
    screenEl().innerHTML = `
      <div class="icode-gate-title">Choose a plan</div>
      <p class="icode-gate-sub">Pick how you want to use iCode. You can start free for 3 weeks.</p>
      <div class="icode-plans" id="icode-plan-list">
        ${plans.map((p) => `
          <div class="icode-plan ${state.selectedPlan === p.id ? 'selected' : ''}" data-plan="${escapeHtml(p.id)}">
            <div class="icode-plan-top">
              <div>
                <p class="icode-plan-name">${escapeHtml(p.name)}</p>
                <p class="icode-plan-desc">${escapeHtml(p.description)}</p>
                ${p.badge ? `<span class="icode-plan-badge">${escapeHtml(p.badge)}</span>` : ''}
              </div>
              <div class="icode-plan-price">${escapeHtml(p.price)}</div>
            </div>
          </div>`).join('')}
      </div>
      <div class="icode-gate-actions">
        <button class="icode-btn primary block" id="icode-plan-continue" ${state.loading ? 'disabled' : ''}>${state.loading ? '<span class="icode-spinner"></span> Please wait...' : 'Continue'}</button>
      </div>
      <div class="icode-gate-note">Payment happens securely. iCode never asks for your card number inside the app.</div>
    `;
    root.querySelectorAll('[data-plan]').forEach((el) => {
      el.onclick = () => { state.selectedPlan = el.getAttribute('data-plan'); setError(''); render(); };
    });
    $('#icode-plan-continue').onclick = onPlanContinue;
  }

  function renderPayment() {
    const plan = selectedPlanObj() || { name: 'Plan', price: '' };
    const isMomo = state.method === 'momo';
    screenEl().innerHTML = `
      <div class="icode-gate-title">Complete payment</div>
      <p class="icode-gate-sub"><strong>${escapeHtml(plan.name)}</strong> — ${escapeHtml(plan.price || '')}. Choose a payment method.</p>
      <div class="icode-payment-methods">
        <button class="icode-method ${isMomo ? 'selected' : ''}" id="icode-method-momo">
          <div class="icode-method-title">MoMo</div>
          <div class="icode-method-desc">Pay with MTN MoMo on your phone.</div>
        </button>
        <button class="icode-method ${!isMomo ? 'selected' : ''}" id="icode-method-card">
          <div class="icode-method-title">Card / Bank</div>
          <div class="icode-method-desc">Pay securely with NardoPay checkout.</div>
        </button>
      </div>
      ${isMomo ? `
        <div class="icode-gate-field">
          <label for="icode-pay-phone">MoMo phone number</label>
          <input id="icode-pay-phone" placeholder="07XXXXXXXX" value="${escapeHtml(state.phone)}" />
        </div>
      ` : `
        <div class="icode-wait"><div style="font-size:18px">↗</div><p>You'll continue to NardoPay's secure checkout in your browser. <span class="muted">No card details are entered in iCode.</span></p></div>
      `}
      <div class="icode-gate-actions">
        <button class="icode-btn ghost" id="icode-pay-back" ${state.loading ? 'disabled' : ''}>Back</button>
        <button class="icode-btn primary" id="icode-pay-start" style="flex:1" ${state.loading ? 'disabled' : ''}>${state.loading ? '<span class="icode-spinner"></span> Please wait...' : (isMomo ? 'Pay with MoMo' : 'Continue to payment')}</button>
      </div>
    `;
    $('#icode-method-momo').onclick = () => { state.method = 'momo'; setError(''); render(); };
    $('#icode-method-card').onclick = () => { state.method = 'nardopay'; setError(''); render(); };
    $('#icode-pay-back').onclick = () => { state.screen = 'plans'; setError(''); render(); };
    $('#icode-pay-start').onclick = onStartPayment;
  }

  function renderWaiting() {
    const isMomo = state.method === 'momo';
    screenEl().innerHTML = `
      <div class="icode-gate-title">Waiting for confirmation</div>
      <p class="icode-gate-sub">${isMomo ? 'Check your phone and enter your MoMo PIN to confirm the payment.' : 'Complete the payment in your browser, then we will activate iCode automatically.'}</p>
      <div class="icode-wait">
        <span class="icode-spinner" style="margin-top:2px"></span>
        <p>
          ${escapeHtml(state.statusMessage || (isMomo ? 'Waiting for MoMo confirmation...' : 'Waiting for payment confirmation...'))}
          <span class="muted">This updates automatically. You can also check manually.</span>
        </p>
      </div>
      ${state.checkoutUrl && !isMomo ? `<div class="icode-gate-actions" style="margin-top:0"><button class="icode-btn ghost block" id="icode-open-checkout">Open payment page again</button></div>` : ''}
      <div class="icode-gate-actions">
        <button class="icode-btn ghost" id="icode-wait-back" ${state.loading ? 'disabled' : ''}>Back</button>
        <button class="icode-btn primary" id="icode-wait-check" style="flex:1" ${state.loading ? 'disabled' : ''}>${state.loading ? '<span class="icode-spinner"></span> Checking...' : 'I have paid / Check status'}</button>
      </div>
    `;
    const openCheckout = $('#icode-open-checkout');
    if (openCheckout) openCheckout.onclick = () => state.checkoutUrl && api.shell.openExternal(state.checkoutUrl);
    $('#icode-wait-back').onclick = () => { stopPolling(); state.screen = 'payment'; state.loading = false; setError(''); render(); };
    $('#icode-wait-check').onclick = () => pollStatus(true);
  }
  function renderSuccess() {
    screenEl().innerHTML = `
      <div class="icode-success-icon">✓</div>
      <div class="icode-gate-title">iCode is activated</div>
      <p class="icode-gate-sub">Your account is ready. Opening iCode...</p>
      <div class="icode-wait"><span class="icode-spinner"></span><p>Loading your workspace...</p></div>
    `;
  }

  async function onAuthSubmit(e) {
    e.preventDefault();
    if (state.loading) return;
    setError('');
    state.loading = true; render();

    try {
      if (state.mode === 'signup') {
        const name = $('#icode-name').value.trim();
        const username = $('#icode-username').value.trim();
        const phone = $('#icode-phone').value.trim();
        const email = $('#icode-email').value.trim();
        const password = $('#icode-password').value;
        if (!name || !email || !phone || !password) throw new Error('Please fill in all required fields.');
        const res = await api.account.signup({ name, username: username || undefined, email, phone, password });
        if (!res || !res.ok) throw new Error(res?.message || 'Could not create your account.');
        state.user = res.user || { name, email, username, phone };
        state.entitlement = res.entitlement || null;
        await afterAuth();
      } else {
        const emailOrUsername = $('#icode-email').value.trim();
        const password = $('#icode-password').value;
        if (!emailOrUsername || !password) throw new Error('Please enter your email/username and password.');
        const res = await api.account.login({ emailOrUsername, password });
        if (!res || !res.ok) throw new Error(res?.message || 'Could not sign in.');
        state.user = res.user || { email: emailOrUsername };
        state.entitlement = res.entitlement || null;
        await afterAuth();
      }
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      state.loading = false;
      if (state.screen !== 'success') render();
    }
  }

  async function afterAuth() {
    // prefer entitlement from auth response; otherwise fetch
    let ent = state.entitlement;
    if (!ent) {
      const me = await api.account.me();
      if (me && me.ok && me.authenticated) {
        state.user = me.user || state.user;
        ent = me.entitlement || null;
      }
    }
    state.entitlement = ent;
    if (isActiveEntitlement(ent)) {
      return activateAndEnter('Your iCode access is active.');
    }
    await loadPlans();
    state.screen = 'plans';
    render();
  }

  async function loadPlans() {
    try {
      const res = await api.billing.plans();
      const plans = res?.plans || res?.data?.plans || (Array.isArray(res) ? res : null);
      state.plans = mergePlans(plans);
    } catch {
      state.plans = planCatalog();
    }
    if (!state.plans.find((p) => p.id === state.selectedPlan)) state.selectedPlan = state.plans[0]?.id || 'trial_3w';
  }

  async function onPlanContinue() {
    if (state.loading) return;
    setError('');
    const plan = selectedPlanObj();
    if (!plan) return;
    if (plan.id === 'trial_3w') {
      // Start free trial without payment method selection
      state.loading = true; render();
      try {
        const res = await api.billing.start({ plan: 'trial_3w', method: 'none' });
        if (!res || res.ok === false) throw new Error(res?.message || 'Could not start your free trial.');
        // If backend returns entitlement directly / active
        if (res.entitlement && isActiveEntitlement(res.entitlement)) {
          state.entitlement = res.entitlement;
          return activateAndEnter('Free trial activated.');
        }
        // Otherwise confirm via entitlement endpoint
        const entRes = await api.billing.entitlement();
        const ent = entRes?.entitlement || entRes;
        if (isActiveEntitlement(ent)) {
          state.entitlement = ent;
          return activateAndEnter('Free trial activated.');
        }
        // Some backends may return status pending but trial should be instant; poll once briefly
        if (res.paymentId) {
          state.paymentId = res.paymentId;
          state.method = 'none';
          state.screen = 'waiting';
          state.statusMessage = 'Activating your free trial...';
          state.loading = false;
          render();
          startPolling();
          return;
        }
        throw new Error(res?.message || 'Trial started but activation could not be confirmed yet. Please try Check status.');
      } catch (err) {
        setError(err?.message || String(err));
      } finally {
        state.loading = false;
        if (state.screen !== 'success' && state.screen !== 'waiting') render();
      }
      return;
    }

    // paid plan
    state.method = 'momo';
    state.screen = 'payment';
    render();
  }

  async function onStartPayment() {
    if (state.loading) return;
    setError('');
    const plan = selectedPlanObj();
    if (!plan) return;
    const method = state.method === 'nardopay' ? 'nardopay' : 'momo';
    const payload = { plan: plan.id, method };
    if (method === 'momo') {
      const phone = ($('#icode-pay-phone')?.value || state.phone || '').trim();
      if (!phone) { setError('Enter the MoMo phone number to use for payment.'); return; }
      state.phone = phone;
      payload.phone = phone;
    }
    state.loading = true; render();
    try {
      const res = await api.billing.start(payload);
      if (!res || res.ok === false) throw new Error(res?.message || 'Could not start payment.');
      state.paymentId = res.paymentId || res.payment_id || res.id || null;
      state.checkoutUrl = res.checkoutUrl || res.checkout_url || res.url || null;
      state.statusMessage = res.message || (method === 'momo' ? 'Check your phone and enter your MoMo PIN.' : 'Complete payment in the browser.');

      if (method === 'nardopay' && state.checkoutUrl) {
        await api.shell.openExternal(state.checkoutUrl);
      }

      // Some flows may activate immediately
      const immediate = res.entitlement || (res.status === 'active' ? res : null);
      if (immediate && isActiveEntitlement(immediate)) {
        state.entitlement = immediate.entitlement || immediate;
        return activateAndEnter('Payment confirmed. iCode is activated.');
      }

      state.screen = 'waiting';
      state.loading = false;
      render();
      startPolling();
      return;
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      state.loading = false;
      if (state.screen !== 'waiting' && state.screen !== 'success') render();
    }
  }

  function startPolling() {
    stopPolling();
    const tick = async () => {
      await pollStatus(false);
      if (state.screen === 'waiting') {
        state.pollTimer = setTimeout(tick, 4000);
      }
    };
    state.pollTimer = setTimeout(tick, 2500);
  }

  async function pollStatus(manual) {
    if (!state.paymentId) {
      // fallback: try entitlement directly
      try {
        const entRes = await api.billing.entitlement();
        const ent = entRes?.entitlement || (entRes?.ok ? entRes : null);
        if (isActiveEntitlement(ent)) {
          state.entitlement = ent;
          return activateAndEnter('iCode is activated.');
        }
        if (manual) setError(entRes?.message || 'Payment is not confirmed yet.');
      } catch (err) {
        if (manual) setError(err?.message || String(err));
      } finally {
        if (manual) { state.loading = false; render(); }
      }
      return;
    }

    if (manual) { state.loading = true; render(); }
    try {
      const res = await api.billing.status(state.paymentId);
      if (!res) throw new Error('Could not check payment status.');
      const status = String(res.status || res.state || '').toLowerCase();
      state.statusMessage = res.message || state.statusMessage;
      if (status === 'success' || status === 'succeeded' || status === 'paid' || status === 'active' || status === 'completed' || res.ok === true && isActiveEntitlement(res)) {
        // confirm entitlement from backend source of truth
        const entRes = await api.billing.entitlement().catch(() => null);
        const ent = entRes?.entitlement || (entRes?.ok ? entRes : null) || res.entitlement || res;
        if (isActiveEntitlement(ent) || status === 'success' || status === 'succeeded' || status === 'paid' || status === 'completed') {
          state.entitlement = ent || { active: true, plan: res.plan, expiresAt: res.expiresAt };
          return activateAndEnter('Payment confirmed. iCode is activated.');
        }
      }
      if (status === 'failed' || status === 'cancelled' || status === 'canceled' || status === 'expired') {
        stopPolling();
        setError(res.message || 'Payment was not completed. Please try again.');
        state.screen = 'payment';
      } else if (manual) {
        setError('');
      }
    } catch (err) {
      if (manual) setError(err?.message || String(err));
    } finally {
      if (manual) { state.loading = false; if (state.screen !== 'success') render(); }
      else if (state.screen === 'waiting') {
        // update status message without resetting button state
        const msg = root.querySelector('.icode-wait p');
        if (msg) msg.childNodes[0].textContent = (state.statusMessage || 'Waiting for payment confirmation...') + ' ';
      }
    }
  }

  async function activateAndEnter(message) {
    stopPolling();
    state.screen = 'success';
    state.loading = false;
    setError('');
    render();
    // give backend/local state a moment; then let main app through
    setTimeout(() => {
      hide();
    }, 900);
  }

  async function onLogout() {
    if (state.loading) return;
    setError('');
    state.loading = true; render();
    try {
      await api.account.logout();
    } catch {}
    state.user = null;
    state.entitlement = null;
    state.paymentId = null;
    state.checkoutUrl = null;
    state.statusMessage = '';
    state.selectedPlan = 'trial_3w';
    state.method = 'none';
    state.screen = 'auth';
    state.mode = 'login';
    state.loading = false;
    render();
  }

  async function boot() {
    document.body.appendChild(root);
    show();
    renderLoading();

    try {
      const me = await api.account.me();
      if (me && me.ok && me.authenticated) {
        state.user = me.user || null;
        state.entitlement = me.entitlement || null;
        if (isActiveEntitlement(state.entitlement)) {
          hide();
          return;
        }
        // logged in but not entitled
        await loadPlans();
        state.screen = 'plans';
        render();
        return;
      }
    } catch {
      // fall through
    }

    // No account session: preserve legacy passcode/trial access if already valid.
    try {
      const lic = await api.license.check();
      const st = String(lic?.state || '').toLowerCase();
      if (st === 'ok' || st === 'trial') {
        hide();
        return;
      }
      // For legacy states that need passcode/offline/trial_expired, still show account-first gate.
      // Account is the primary flow; legacy passcode remains available via old APIs for compatibility/admin.
    } catch {
      // ignore and show auth
    }

    // No session / no active legacy license
    state.screen = 'auth';
    state.mode = 'login';
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
