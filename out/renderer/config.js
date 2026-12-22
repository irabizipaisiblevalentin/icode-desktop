(function () {
  var base = (window.__ICODE_CONTROL_URL__ || "https://icode-s05p.onrender.com").replace(/\/+$/, "");
  window.__ICODE_CONTROL_URL__ = base;

  function signature(cfg) {
    if (!cfg || !cfg.ok) return "";
    return JSON.stringify({
      plans: cfg.plans,
      paymentMethods: cfg.paymentMethods,
      models: cfg.models,
      modelPolicy: cfg.modelPolicy
    });
  }
  function hashSig(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }
  function readCache() {
    try { var raw = localStorage.getItem("icode_app_config"); return raw ? JSON.parse(raw) : null; }
    catch { return null; }
  }
  var bootSig = signature(readCache());
  var lastAppliedSig = bootSig;

  function apply(cfg) {
    if (!cfg || !cfg.ok) return;
    var sig = signature(cfg);
    if (!sig || sig === lastAppliedSig) {
      window.__ICODE_APP_CONFIG__ = cfg;
      return;
    }
    lastAppliedSig = sig;
    window.__ICODE_APP_CONFIG__ = cfg;
    try { localStorage.setItem("icode_app_config", JSON.stringify(cfg)); } catch {}
    try { window.dispatchEvent(new CustomEvent("icode:app-config", { detail: cfg })); } catch {}
    // Reload once per distinct config so the React app re-reads default/display/fallback/plans.
    var reloadKey = "icode_cfg_reloaded_" + hashSig(sig);
    try {
      if (!sessionStorage.getItem(reloadKey)) {
        sessionStorage.setItem(reloadKey, "1");
        location.reload();
        return;
      }
    } catch {}
  }

  function loadFromFetch() {
    try {
      fetch(base + "/v1/app-config", { headers: { "accept": "application/json" }, cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(apply)
        .catch(function () {});
    } catch {}
  }
  function loadFromMain() {
    try {
      if (window.icode && window.icode.appConfig) {
        window.icode.appConfig.get().then(apply).catch(function () {});
        window.icode.appConfig.onChange(apply);
        return true;
      }
    } catch {}
    return false;
  }

  try {
    var cached = readCache();
    if (cached && !window.__ICODE_APP_CONFIG__) window.__ICODE_APP_CONFIG__ = cached;
  } catch {}

  if (!loadFromMain()) {
    loadFromFetch();
    setInterval(loadFromFetch, 30_000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) loadFromFetch(); });
  }
  window.addEventListener("icode:app-config", function (e) { if (e.detail) apply(e.detail); });
})();
