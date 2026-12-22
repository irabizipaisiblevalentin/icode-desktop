(function () {
  var base = (window.__ICODE_CONTROL_URL__ || "https://icode-s05p.onrender.com").replace(/\/+$/, "");
  window.__ICODE_CONTROL_URL__ = base;
  function apply(cfg){
    if (!cfg || !cfg.ok) return;
    var prev = null;
    try { prev = localStorage.getItem("icode_app_config"); } catch {}
    var next = JSON.stringify(cfg);
    window.__ICODE_APP_CONFIG__ = cfg;
    try { localStorage.setItem("icode_app_config", next); } catch {}
    try { window.dispatchEvent(new CustomEvent("icode:app-config", { detail: cfg })); } catch {}
    // First-time or changed config: reload once so the bundled app picks it up.
    if (prev !== next) {
      var flag = sessionStorage.getItem("icode_cfg_reload");
      var sig = String((cfg.updatedAt || "") + "|" + ((cfg.modelPolicy && cfg.modelPolicy.defaultModel) || ""));
      if (flag !== sig) {
        try { sessionStorage.setItem("icode_cfg_reload", sig); } catch {}
        // Avoid loop: only reload if we had no config or policy changed.
        if (!prev) { location.reload(); return; }
      }
    }
  }
  function load(){
    try {
      fetch(base + "/v1/app-config", { headers: { "accept": "application/json" }, cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(apply)
        .catch(function () {});
    } catch {}
  }
  try {
    var cached = localStorage.getItem("icode_app_config");
    if (cached && !window.__ICODE_APP_CONFIG__) window.__ICODE_APP_CONFIG__ = JSON.parse(cached);
  } catch {}
  load();
  setInterval(load, 60000);
  document.addEventListener("visibilitychange", function(){ if (!document.hidden) load(); });
})();
