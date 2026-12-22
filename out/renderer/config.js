(function () {
  var base = (window.__ICODE_CONTROL_URL__ || "https://icode-s05p.onrender.com").replace(/\/+$/, "");
  window.__ICODE_CONTROL_URL__ = base;
  window.__ICODE_APP_CONFIG__ = null;
  try {
    fetch(base + "/v1/app-config", { headers: { "accept": "application/json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cfg) {
        if (!cfg || !cfg.ok) return;
        window.__ICODE_APP_CONFIG__ = cfg;
        try { localStorage.setItem("icode_app_config", JSON.stringify(cfg)); } catch {}
        try { window.dispatchEvent(new CustomEvent("icode:app-config", { detail: cfg })); } catch {}
      })
      .catch(function () {});
  } catch {}
  try {
    var cached = localStorage.getItem("icode_app_config");
    if (cached && !window.__ICODE_APP_CONFIG__) window.__ICODE_APP_CONFIG__ = JSON.parse(cached);
  } catch {}
})();
