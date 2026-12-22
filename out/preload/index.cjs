"use strict";
const electron = require("electron");
const appVersion = process.argv.find((arg) => arg.startsWith("--app-version="))?.slice("--app-version=".length) ?? "0.1.0";
const api = {
  platform: process.platform,
  versions: {
    app: appVersion,
    electron: process.versions.electron,
    chrome: process.versions.chrome
  },
  license: {
    check: () => electron.ipcRenderer.invoke("license:check"),
    activate: (code) => electron.ipcRenderer.invoke("license:activate", code),
    openAccessPage: async () => {
      try { window.dispatchEvent(new CustomEvent('icode:open-auth')); } catch {}
      try { return await electron.ipcRenderer.invoke("license:open-access"); } catch { return { ok: false }; }
    },
    onOpenAuth: (listener) => {
      const handler = () => {
        try { window.dispatchEvent(new CustomEvent('icode:open-auth')); } catch {}
        try { listener(); } catch {}
      };
      electron.ipcRenderer.on("license:open-auth", handler);
      return () => electron.ipcRenderer.removeListener("license:open-auth", handler);
    }
  },
  account: {
    signup: (input) => electron.ipcRenderer.invoke("account:signup", input),
    login: (input) => electron.ipcRenderer.invoke("account:login", input),
    logout: () => electron.ipcRenderer.invoke("account:logout"),
    me: () => electron.ipcRenderer.invoke("account:me")
  },
  billing: {
    plans: () => electron.ipcRenderer.invoke("billing:plans"),
    start: (input) => electron.ipcRenderer.invoke("billing:start", input),
    status: (paymentId) => electron.ipcRenderer.invoke("billing:status", paymentId),
    entitlement: () => electron.ipcRenderer.invoke("billing:entitlement")
  },
  appConfig: {
    get: () => electron.ipcRenderer.invoke("app:config"),
    onChange: (listener) => {
      const handler = (_event, cfg) => { try { listener(cfg); } catch {} };
      electron.ipcRenderer.on("icode:app-config", handler);
      return () => electron.ipcRenderer.removeListener("icode:app-config", handler);
    }
  },
  fallback: {
    status: () => electron.ipcRenderer.invoke("fallback:status")
  },
  server: {
    info: () => electron.ipcRenderer.invoke("server:info"),
    wait: () => electron.ipcRenderer.invoke("server:wait"),
    restart: () => electron.ipcRenderer.invoke("server:restart")
  },
  api: {
    request: (input) => electron.ipcRenderer.invoke("api:request", input),
    subscribe: (directory) => electron.ipcRenderer.invoke("server:subscribe", directory),
    unsubscribe: () => electron.ipcRenderer.invoke("server:unsubscribe"),
    onEvent: (listener) => {
      const handler = (_event, payload) => listener(payload);
      electron.ipcRenderer.on("server:event", handler);
      return () => electron.ipcRenderer.removeListener("server:event", handler);
    },
    onStatus: (listener) => {
      const handler = (_event, payload) => listener(payload);
      electron.ipcRenderer.on("server:status", handler);
      return () => electron.ipcRenderer.removeListener("server:status", handler);
    }
  },
  projects: {
    list: () => electron.ipcRenderer.invoke("projects:list"),
    pick: () => electron.ipcRenderer.invoke("projects:pick"),
    open: (path) => electron.ipcRenderer.invoke("projects:open", path),
    remove: (path) => electron.ipcRenderer.invoke("projects:remove", path)
  },
  window: {
    minimize: () => electron.ipcRenderer.send("window:minimize"),
    toggleMaximize: () => electron.ipcRenderer.send("window:toggle-maximize"),
    close: () => electron.ipcRenderer.send("window:close"),
    state: () => electron.ipcRenderer.invoke("window:state"),
    onState: (listener) => {
      const handler = (_event, payload) => listener(payload);
      electron.ipcRenderer.on("window:state", handler);
      return () => electron.ipcRenderer.removeListener("window:state", handler);
    }
  },
  shell: {
    openExternal: (url) => electron.ipcRenderer.invoke("shell:open-external", url),
    reveal: (path) => electron.ipcRenderer.invoke("shell:reveal", path)
  }
};
electron.contextBridge.exposeInMainWorld("icode", api);

function __icodeOpenAuthGate() {
  try { window.dispatchEvent(new CustomEvent('icode:open-auth')); } catch (e) {}
  try { if (window.__icodeOpenAuth) window.__icodeOpenAuth(); } catch (e) {}
  try {
    var root = document.getElementById('icode-gate-root');
    if (root) { root.style.display = 'flex'; root.style.pointerEvents = 'auto'; root.style.zIndex = '2147483647'; }
  } catch (e) {}
}

function __icodeBindDeadButtons() {
  try {
    var nodes = document.querySelectorAll('button,a,[role="button"],div,span,p');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var t = ((el.innerText || el.textContent) || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!t) continue;
      var match = t === 'sign in to icode to continue' ||
                  t === 'sign in to continue' ||
                  (t.indexOf('sign in') !== -1 && t.indexOf('continue') !== -1 && t.length < 120) ||
                  (t.indexOf('sign in') !== -1 && t.indexOf('icode') !== -1 && t.length < 120);
      if (match && !el.__icodeBound) {
        el.__icodeBound = true;
        el.style.cursor = 'pointer';
        el.style.pointerEvents = 'auto';
        el.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); __icodeOpenAuthGate(); }, true);
      }
    }
  } catch (e) {}
}

window.addEventListener('DOMContentLoaded', function () {
  try {
    document.addEventListener('click', function (e) {
      var el = e.target && e.target.closest ? e.target.closest('button,a,[role="button"],div,span,p') : e.target;
      var t = ((el && (el.innerText || el.textContent)) || '').replace(/\s+/g, ' ').trim().toLowerCase();
      var match = t === 'sign in to icode to continue' ||
                  t === 'sign in to continue' ||
                  (t.indexOf('sign in') !== -1 && t.indexOf('continue') !== -1 && t.length < 120) ||
                  (t.indexOf('sign in') !== -1 && t.indexOf('icode') !== -1 && t.length < 120);
      if (match) { e.preventDefault(); e.stopPropagation(); __icodeOpenAuthGate(); }
    }, true);
  } catch (e) {}
  __icodeBindDeadButtons();
  setInterval(__icodeBindDeadButtons, 500);
  setTimeout(__icodeOpenAuthGateIfBlocked, 200);
  setTimeout(__icodeOpenAuthGateIfBlocked, 1000);
  setTimeout(__icodeOpenAuthGateIfBlocked, 2500);
});

function __icodeOpenAuthGateIfBlocked() {
  try {
    var text = ((document.body && document.body.innerText) || '').toLowerCase();
    if (text.indexOf('sign in to icode to continue') !== -1 || (text.indexOf('sign in') !== -1 && text.indexOf('continue') !== -1)) {
      __icodeOpenAuthGate();
    }
  } catch (e) {}
}

try { electron.ipcRenderer.on('license:open-auth', function(){ __icodeOpenAuthGate(); }); } catch (e) {}

