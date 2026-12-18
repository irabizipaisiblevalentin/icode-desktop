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
    openAccessPage: () => electron.ipcRenderer.invoke("license:open-access")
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
