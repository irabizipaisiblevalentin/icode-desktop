import { app, shell, ipcMain, dialog, BrowserWindow } from "electron";
import { join, resolve, basename, dirname } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import __cjs_mod__ from "node:module";
const __filename = import.meta.filename;
const __dirname = import.meta.dirname;
const require2 = __cjs_mod__.createRequire(import.meta.url);
const KEY_ENV = "ICODE_OPENROUTER_API_KEY";
const KEY_FILE = "fallback-key.txt";
const DEFAULT_MODEL = "opencode/big-pickle";
const LEGACY_MODEL = "icode/auto";
function configDir() {
  if (process.platform === "win32") {
    return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "icode");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "icode");
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "icode");
}
const configPath = () => join(configDir(), "icode.jsonc");
function readTextSafe(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
function stripComments(text) {
  let out = "";
  let i = 0;
  let inString = false;
  let escape = false;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      out += ch;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += ch;
    }
    i++;
  }
  return out;
}
function ensureEngineConfig() {
  const changed = [];
  const raw = readTextSafe(configPath());
  let parsed = {};
  if (raw.trim()) {
    try {
      parsed = JSON.parse(stripComments(raw));
    } catch {
      return { model: DEFAULT_MODEL, changed: [] };
    }
  }
  const current = typeof parsed.model === "string" ? parsed.model : null;
  if (current !== DEFAULT_MODEL && (current === null || current === LEGACY_MODEL)) {
    parsed.model = DEFAULT_MODEL;
    changed.push(`model: ${current ?? "(unset)"} -> ${DEFAULT_MODEL}`);
    try {
      writeFileSync(configPath(), `${JSON.stringify(parsed, null, 2)}
`, "utf8");
    } catch {
    }
  }
  return { model: DEFAULT_MODEL, changed };
}
function keyFromFile(path) {
  const value = readTextSafe(path).trim();
  if (!value || value.startsWith("#")) return null;
  return value;
}
function openrouterKey() {
  if (process.env[KEY_ENV]) return process.env[KEY_ENV].trim();
  const candidates = [
    // packaged app: shipped next to the engine binary
    app.isPackaged ? join(process.resourcesPath, KEY_FILE) : void 0,
    // dev checkout
    join(app.getAppPath(), "..", "resources", KEY_FILE),
    join(app.getAppPath(), "resources", KEY_FILE)
  ].filter((value) => Boolean(value));
  for (const candidate of candidates) {
    const key = keyFromFile(candidate);
    if (key) return key;
  }
  return null;
}
function fallbackEnv() {
  const key = openrouterKey();
  return key ? { OPENROUTER_API_KEY: key } : {};
}
function fallbackStatus() {
  return { keyConfigured: Boolean(openrouterKey()) };
}
let child = null;
let starting = null;
let info = { ready: false };
let baseURL = "";
let username = "opencode";
let password = "";
let stopping = false;
const logTail = [];
const listeners = /* @__PURE__ */ new Set();
function onEngineStatus(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function engineInfo() {
  return info;
}
function engineBaseURL() {
  return baseURL;
}
function engineAuthHeader() {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}
function engineLog() {
  return logTail.join("\n");
}
function setInfo(next) {
  info = next;
  for (const listener of listeners) listener(info);
}
function startEngine() {
  if (starting) return starting;
  starting = doStart().finally(() => {
    starting = null;
  });
  return starting;
}
async function doStart() {
  stopping = false;
  logTail.length = 0;
  setInfo({ ready: false });
  baseURL = "";
  const binary = resolveBinary();
  if (!binary) {
    const message = "The iCode engine could not be found. Install the iCode CLI or rebuild the desktop app with a bundled engine.";
    setInfo({ ready: false, error: message });
    return info;
  }
  const migration = ensureEngineConfig();
  for (const change of migration.changed) log(`config: ${change}`);
  password = randomBytes(24).toString("base64url");
  const port = await freePort();
  baseURL = `http://127.0.0.1:${port}`;
  log(`engine binary: ${binary}`);
  log(`engine endpoint: ${baseURL}`);
  child = spawn(binary, ["serve", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: homedir(),
    env: {
      ...process.env,
      OPENCODE_SERVER_USERNAME: username,
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_CLIENT: "desktop",
      // Paid-tier fallback: connects the engine's built-in OpenRouter provider
      // with the owner's key so `openrouter/openrouter/free` can serve traffic
      // when Big Pickle is at its limit.
      ...fallbackEnv()
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  child.stdout?.on("data", (chunk) => log(chunk.toString("utf8").trimEnd()));
  child.stderr?.on("data", (chunk) => log(chunk.toString("utf8").trimEnd()));
  child.on("error", (error) => {
    log(`engine process error: ${error.message}`);
    setInfo({ ready: false, error: error.message });
  });
  child.on("exit", (code, signal) => {
    log(`engine exited code=${code ?? "null"} signal=${signal ?? "null"}`);
    child = null;
    if (stopping) return;
    setInfo({ ready: false, error: `The iCode engine stopped unexpectedly (code ${code ?? signal}).` });
  });
  try {
    const version = await waitForHealth(6e4);
    setInfo({ ready: true, version });
    log(`engine ready (version ${version ?? "unknown"})`);
  } catch (error) {
    setInfo({ ready: false, error: error instanceof Error ? error.message : String(error) });
  }
  return info;
}
async function stopEngine() {
  stopping = true;
  const current = child;
  child = null;
  if (!current) return;
  await new Promise((resolve2) => {
    const done = () => resolve2();
    current.once("exit", done);
    try {
      current.kill("SIGTERM");
    } catch {
      done();
    }
    setTimeout(() => {
      try {
        current.kill("SIGKILL");
      } catch {
      }
      resolve2();
    }, 4e3);
  });
}
async function restartEngine() {
  await stopEngine();
  return startEngine();
}
function log(line) {
  if (!line) return;
  for (const part of line.split(/\r?\n/)) {
    logTail.push(part);
  }
  while (logTail.length > 120) logTail.shift();
}
async function waitForHealth(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!child) throw new Error(`The iCode engine exited during startup.
${engineLog()}`);
    try {
      const response = await fetch(`${baseURL}/global/health`, {
        headers: { authorization: engineAuthHeader() },
        signal: AbortSignal.timeout(3e3)
      });
      if (response.ok) {
        const body = await response.json().catch(() => ({}));
        return body.version;
      }
    } catch {
    }
    await sleep(250);
  }
  throw new Error(`The iCode engine did not start within ${Math.round(timeoutMs / 1e3)}s.
${engineLog()}`);
}
function resolveBinary() {
  const name = process.platform === "win32" ? "icode.exe" : "icode";
  const configured = process.env.ICODE_BIN;
  const candidates = [
    configured,
    app.isPackaged ? join(process.resourcesPath, "bin", name) : void 0,
    ...pathCandidates(name),
    ...nvmCandidates(name)
  ].filter((value) => Boolean(value));
  return candidates.find((candidate) => {
    try {
      return existsSync(candidate);
    } catch {
      return false;
    }
  });
}
function pathCandidates(name) {
  return (process.env.PATH ?? "").split(process.platform === "win32" ? ";" : ":").filter(Boolean).map((dir) => join(dir, name));
}
function nvmCandidates(name) {
  const root = join(homedir(), ".config", "nvm", "versions", "node");
  try {
    return readdirSync(root).sort().reverse().map((version) => join(root, version, "bin", name));
  } catch {
    return [];
  }
}
function freePort() {
  return new Promise((resolve2, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => port ? resolve2(port) : reject(new Error("Could not allocate a local port")));
    });
  });
}
function sleep(ms) {
  return new Promise((resolve2) => setTimeout(resolve2, ms));
}
async function apiRequest(input) {
  if (!engineInfo().ready) {
    return { ok: false, status: 0, error: engineInfo().error ?? "The iCode engine is not ready yet." };
  }
  const headers = {
    authorization: engineAuthHeader()
  };
  if (input.directory) headers["x-opencode-directory"] = encodeURIComponent(input.directory);
  if (input.body !== void 0) headers["content-type"] = "application/json";
  try {
    const response = await fetch(`${engineBaseURL()}${input.path}`, {
      method: input.method,
      headers,
      body: input.body === void 0 ? void 0 : JSON.stringify(input.body)
    });
    const text = await response.text();
    const data = parseBody(text);
    if (!response.ok) {
      return { ok: false, status: response.status, error: errorMessage(data, response.statusText) };
    }
    return { ok: true, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 0, error: error instanceof Error ? error.message : String(error) };
  }
}
function parseBody(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
function errorMessage(data, fallback) {
  if (typeof data === "string" && data.trim()) return data;
  if (data && typeof data === "object") {
    const record = data;
    if (typeof record.message === "string") return record.message;
    if (record.data && typeof record.data === "object") {
      const nested = record.data.message;
      if (typeof nested === "string") return nested;
    }
    if (typeof record.error === "string") return record.error;
  }
  return fallback;
}
let controller = null;
function subscribeEvents(directory, emit) {
  stopEvents();
  controller = new AbortController();
  void readLoop(controller.signal, directory, emit);
}
function stopEvents() {
  controller?.abort();
  controller = null;
}
async function readLoop(signal, directory, emit) {
  while (!signal.aborted) {
    try {
      const response = await fetch(
        `${engineBaseURL()}/event?directory=${encodeURIComponent(directory)}`,
        {
          headers: {
            authorization: engineAuthHeader(),
            accept: "text/event-stream"
          },
          signal
        }
      );
      if (!response.ok || !response.body) throw new Error(`event stream failed (${response.status})`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.search(/\r?\n\r?\n/);
        while (index >= 0) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + buffer.slice(index).match(/^\r?\n\r?\n/)[0].length);
          const payload = chunk.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
          if (payload && payload !== "[DONE]") {
            try {
              emit(JSON.parse(payload));
            } catch {
            }
          }
          index = buffer.search(/\r?\n\r?\n/);
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    await new Promise((resolve2) => setTimeout(resolve2, 1200));
  }
}
const CONTROL_URL = process.env.ICODE_CONTROL_URL || "https://icode-s05p.onrender.com";
async function fetchDesktopConfig() {
  try {
    const response = await fetch(`${CONTROL_URL}/v1/app-config`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const data = await response.json();
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}
function stateDir() {
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "icode");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "icode");
  }
  return join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "icode");
}
const licensePath = () => join(stateDir(), "passcode.json");
const accountPath = () => join(stateDir(), "account.json");
const machinePath = () => join(stateDir(), "machine-id");
function readFileSafe$1(filePath) {
  try {
    return readFileSync(filePath, "utf8").trim();
  } catch {
    return "";
  }
}
function getMachineId() {
  const path = machinePath();
  const existing = readFileSafe$1(path);
  if (existing) return existing;
  const id = randomUUID();
  try {
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(path, id, "utf8");
  } catch {
  }
  return id;
}
function hardwareId() {
  const parts = [];
  if (process.platform === "linux") {
    const dmi = "/sys/class/dmi/id";
    parts.push(
      readFileSafe$1(`${dmi}/product_uuid`),
      readFileSafe$1(`${dmi}/board_serial`),
      readFileSafe$1(`${dmi}/product_name`),
      readFileSafe$1("/etc/machine-id")
    );
  } else if (process.platform === "darwin") {
    const run = (cmd, args) => {
      try {
        return execFileSync(cmd, args, { encoding: "utf8", timeout: 2e3 }).trim();
      } catch {
        return "";
      }
    };
    const ioreg = run("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]);
    parts.push(
      run("sysctl", ["-n", "hw.model"]),
      (ioreg.match(/IOPlatformSerialNumber" = "([^"]+)"/) || [])[1] || "",
      (ioreg.match(/IOPlatformUUID" = "([^"]+)"/) || [])[1] || ""
    );
  } else if (process.platform === "win32") {
    try {
      const output = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_ComputerSystemProduct).UUID"],
        { encoding: "utf8", timeout: 2500 }
      );
      parts.push(output.trim());
    } catch {
    }
  }
  const joined = parts.filter(Boolean).join("|").trim();
  if (!joined) return "";
  return createHash("sha256").update(joined).digest("hex").slice(0, 32);
}
function loadStored() {
  const raw = readFileSafe$1(licensePath());
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
function store(data) {
  const stored = { ...data, validated_at: (/* @__PURE__ */ new Date()).toISOString() };
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(licensePath(), JSON.stringify(stored, null, 2), "utf8");
  return stored;
}
async function serverPost(path, body) {
  try {
    const response = await fetch(`${CONTROL_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6e3)
    });
    return await response.json();
  } catch {
    return null;
  }
}
function loadAccount() {
  const raw = readFileSafe$1(accountPath());
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
function storeAccount(data) {
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(accountPath(), JSON.stringify(data, null, 2), "utf8");
  return data;
}
function clearAccount() {
  try {
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(accountPath(), "{}", "utf8");
  } catch {
  }
}
async function serverRequest(path, options = {}) {
  const { method = "GET", body, token } = options;
  const headers = { "content-type": "application/json" };
  const account = token ? null : loadAccount();
  const authToken = token ?? account?.token;
  if (authToken) headers.authorization = `Bearer ${authToken}`;
  try {
    const response = await fetch(`${CONTROL_URL}${path}`, {
      method,
      headers,
      body: body === void 0 ? void 0 : JSON.stringify(body),
      signal: AbortSignal.timeout(8e3)
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return { ok: false, status: response.status, message: data?.message || data?.error || `Request failed (${response.status})`, data };
    }
    return data && typeof data === "object" ? { ok: true, ...data } : { ok: true, data };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not reach the iCode server." };
  }
}
function identity() {
  return {
    machine_id: getMachineId(),
    hardware_id: hardwareId()
  };
}
function identityPayload() {
  return {
    ...identity(),
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion()
  };
}
function daysUntil(date) {
  if (!date) return null;
  const ms = new Date(date).getTime() - Date.now();
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.ceil(ms / (1e3 * 60 * 60 * 24)));
}
function accountEntitlementState(entitlement, fallbackMessage) {
  const expiresAt = entitlement?.expiresAt ?? entitlement?.expires_at ?? null;
  const active = entitlement?.active === true || entitlement?.state === "active" || entitlement?.status === "active";
  const daysLeft = entitlement?.daysLeft ?? entitlement?.days_left ?? daysUntil(expiresAt);
  if (active) {
    const trial = entitlement?.plan === "trial_3w" || entitlement?.plan === "trial" || entitlement?.type === "trial";
    return {
      state: trial ? "trial" : "ok",
      message: fallbackMessage ?? entitlement?.message ?? (trial ? "Free trial active" : "Access active"),
      expiresAt,
      daysLeft,
      passcode: true,
      account: true,
      plan: entitlement?.plan ?? null
    };
  }
  return {
    state: "needs_plan",
    message: fallbackMessage ?? entitlement?.message ?? "Choose a plan to activate iCode.",
    expiresAt,
    daysLeft: typeof daysLeft === "number" ? daysLeft : 0,
    passcode: false,
    account: true,
    plan: entitlement?.plan ?? null
  };
}
async function checkAccountEntitlement() {
  const account = loadAccount();
  if (!account?.token) return null;
  const result = await serverRequest("/v1/billing/entitlement", { method: "POST", body: identityPayload() });
  if (result?.ok) {
    const entitlement = result.entitlement ?? {
      active: result.active,
      plan: result.plan,
      expiresAt: result.expiresAt ?? result.expires_at,
      daysLeft: result.daysLeft ?? result.days_left,
      message: result.message,
      state: result.state ?? result.status
    };
    const next = { ...account, entitlement, user: result.user ?? account.user };
    storeAccount(next);
    return accountEntitlementState(entitlement, result.message);
  }
  // offline/failure fallback: use cached entitlement briefly
  if (account.entitlement) {
    const cached = accountEntitlementState(account.entitlement, account.entitlement.message);
    if (cached.state === "ok" || cached.state === "trial") {
      return { ...cached, warn: true, message: "Working offline — your account access was verified recently." };
    }
  }
  return { state: "needs_plan", message: result?.message ?? "Could not verify your account entitlement. Check your connection and try again.", passcode: false, account: true };
}
async function checkLicense() {
  const account = loadAccount();
  if (account?.token) {
    const accountState = await checkAccountEntitlement();
    if (accountState) return accountState;
  }
  const stored = loadStored();
  if (!stored) {
    return { state: "needs_account", message: "Sign in to continue.", passcode: false };
  }
  if (stored.expires_at && new Date(stored.expires_at) < /* @__PURE__ */ new Date()) {
    return {
      state: "trial_expired",
      message: "Your access period has ended. Choose a plan to continue.",
      expiresAt: stored.expires_at,
      daysLeft: 0,
      passcode: stored.passcode !== "TRIAL"
    };
  }
  const status = await getStatus();
  if (!status) {
    const validated = stored.validated_at ? new Date(stored.validated_at).getTime() : 0;
    const hours = (Date.now() - validated) / (1e3 * 60 * 60);
    if (hours < 24) {
      return {
        state: stored.passcode === "TRIAL" ? "trial" : "ok",
        message: "Working offline — your access was verified recently.",
        expiresAt: stored.expires_at,
        daysLeft: daysUntil(stored.expires_at),
        warn: true,
        passcode: stored.passcode !== "TRIAL"
      };
    }
    return {
      state: "offline",
      message: "Could not verify your access. Check your internet connection and try again.",
      expiresAt: stored.expires_at,
      daysLeft: daysUntil(stored.expires_at),
      passcode: stored.passcode !== "TRIAL"
    };
  }
  if (status.blocked) {
    return { state: "blocked", message: status.message ?? "This device has been blocked.", passcode: true };
  }
  if (status.passcode_blocked) {
    return { state: "blocked", message: status.message ?? "Your access has been revoked.", passcode: true };
  }
  if (status.passcode_expired) {
    return {
      state: "trial_expired",
      message: status.message ?? "Your access period has ended. Choose a plan to continue.",
      expiresAt: status.expires_at ?? stored.expires_at,
      daysLeft: 0,
      passcode: stored.passcode !== "TRIAL"
    };
  }
  if (!status.ok || !status.passcode_valid) {
    return {
      state: "needs_passcode",
      message: status.message ?? "Sign in to continue.",
      expiresAt: status.expires_at ?? stored.expires_at,
      daysLeft: daysUntil(status.expires_at ?? stored.expires_at),
      passcode: stored.passcode !== "TRIAL"
    };
  }
  if (status.expires_at && new Date(status.expires_at) < /* @__PURE__ */ new Date()) {
    return {
      state: "trial_expired",
      message: "Your access period has ended. Choose a plan to continue.",
      expiresAt: status.expires_at,
      daysLeft: 0,
      passcode: stored.passcode !== "TRIAL"
    };
  }
  const trial = stored.passcode === "TRIAL" && status.type === "public";
  return {
    state: trial ? "trial" : "ok",
    message: trial ? "Free trial active" : "Access active",
    expiresAt: status.expires_at ?? stored.expires_at,
    daysLeft: daysUntil(status.expires_at ?? stored.expires_at),
    passcode: stored.passcode !== "TRIAL"
  };
}
async function startTrial() {
  const account = loadAccount();
  if (account?.token) {
    const entitlement = await checkAccountEntitlement();
    return entitlement ?? { state: "needs_plan", message: "Choose a plan to activate iCode.", passcode: false, account: true };
  }
  const response = await serverPost("/v1/trial/start", {
    ...identity(),
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion()
  });
  if (!response) {
    return {
      state: "offline",
      message: "Could not reach the iCode server. Check your internet connection and try again."
    };
  }
  if (response.trial_active && response.expires_at) {
    store({
      machine_id: getMachineId(),
      passcode: "TRIAL",
      passcode_id: null,
      expires_at: response.expires_at
    });
    return {
      state: "trial",
      message: "Welcome to iCode",
      expiresAt: response.expires_at,
      daysLeft: daysUntil(response.expires_at),
      passcode: false
    };
  }
  return {
    state: "needs_passcode",
    message: response.message || "Choose a plan to activate iCode.",
    expiresAt: response.expires_at,
    daysLeft: 0,
    passcode: false
  };
}
async function activate(code) {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return { ok: false, message: "Enter the code you received." };
  const response = await serverPost("/v1/passcode/validate", {
    code: trimmed,
    ...identity(),
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion()
  });
  if (!response) {
    return { ok: false, message: "Could not reach the iCode server. Check your internet connection and try again." };
  }
  if (!response.ok) {
    return { ok: false, message: response.message || "That code was not accepted." };
  }
  store({
    machine_id: getMachineId(),
    passcode: trimmed,
    passcode_id: response.passcode_id ?? null,
    expires_at: response.expires_at ?? null
  });
  const status = await checkLicense();
  return { ok: true, message: "Access activated. Welcome to iCode.", status };
}
async function openAccessPage() {
  // Primary flow is now in-app account sign-in. Tell the renderer to open the auth gate.
  try {
    for (const win of BrowserWindow.getAllWindows()) {
      try { win.webContents.send("license:open-auth"); } catch {}
      try { win.webContents.executeJavaScript("window.__icodeOpenAuth && window.__icodeOpenAuth(); window.dispatchEvent(new CustomEvent('icode:open-auth'));", true).catch(() => {}); } catch {}
    }
  } catch {}
  return { ok: true };
}
async function getStatus() {
  return serverPost("/v1/install/status", identity());
}
function normalizeAccountResponse(result) {
  if (!result?.ok) return result ?? { ok: false, message: "Could not reach the iCode server." };
  const account = {
    token: result.token ?? result.access_token ?? loadAccount()?.token ?? null,
    user: result.user ?? null,
    entitlement: result.entitlement ?? null
  };
  if (account.token) storeAccount(account);
  return { ok: true, ...result, account };
}
async function accountSignup(input) {
  const payload = { ...(input || {}), ...identityPayload() };
  const result = normalizeAccountResponse(await serverRequest("/v1/auth/signup", { method: "POST", body: payload }));
  if (result.ok) {
    // refresh entitlement view for UI convenience
    const entitlement = result.entitlement ?? (await checkAccountEntitlement());
    return { ok: true, user: result.user ?? loadAccount()?.user ?? null, entitlement: entitlement?.entitlement ?? entitlement ?? result.entitlement ?? null };
  }
  return result;
}
async function accountLogin(input) {
  const payload = { ...(input || {}), ...identityPayload() };
  const result = normalizeAccountResponse(await serverRequest("/v1/auth/login", { method: "POST", body: payload }));
  if (result.ok) {
    const entitlement = result.entitlement ?? (await checkAccountEntitlement());
    return { ok: true, user: result.user ?? loadAccount()?.user ?? null, entitlement: entitlement?.entitlement ?? entitlement ?? result.entitlement ?? null };
  }
  return result;
}
async function accountLogout() {
  const account = loadAccount();
  if (account?.token) await serverRequest("/v1/auth/logout", { method: "POST", body: {} });
  clearAccount();
  return { ok: true };
}
async function accountMe() {
  const account = loadAccount();
  if (!account?.token) return { ok: false, authenticated: false };
  const result = await serverRequest("/v1/auth/me", { method: "GET" });
  if (!result?.ok) {
    // keep local session on transient errors; only clear on explicit auth failure
    if (result?.status === 401 || result?.status === 403) {
      clearAccount();
      return { ok: false, authenticated: false, message: result.message || "Session expired. Please sign in again." };
    }
    return { ok: false, authenticated: true, user: account.user ?? null, entitlement: account.entitlement ?? null, message: result?.message || "Could not verify session." , warn: true };
  }
  const next = { ...account, user: result.user ?? account.user ?? null, entitlement: result.entitlement ?? account.entitlement ?? null };
  storeAccount(next);
  return { ok: true, authenticated: true, user: next.user, entitlement: next.entitlement };
}
async function billingPlans() {
  return serverRequest("/v1/plans", { method: "GET" });
}
async function billingStart(input) {
  const payload = { ...(input || {}), ...identityPayload() };
  return serverRequest("/v1/billing/start", { method: "POST", body: payload });
}
async function billingStatus(paymentId) {
  const id = encodeURIComponent(String(paymentId || ""));
  return serverRequest(`/v1/billing/status?paymentId=${id}`, { method: "GET" });
}
async function billingEntitlement() {
  const result = await serverRequest("/v1/billing/entitlement", { method: "POST", body: identityPayload() });
  if (result?.ok) {
    const account = loadAccount();
    const entitlement = result.entitlement ?? {
      active: result.active,
      plan: result.plan,
      expiresAt: result.expiresAt ?? result.expires_at,
      daysLeft: result.daysLeft ?? result.days_left,
      message: result.message,
      state: result.state ?? result.status
    };
    if (account?.token) storeAccount({ ...account, entitlement, user: result.user ?? account.user });
    return { ok: true, ...result, entitlement };
  }
  return result;
}
function hasLicense() {
  return existsSync(licensePath()) || Boolean(loadAccount()?.token);
}
function storePath() {
  return join(app.getPath("userData"), "projects.json");
}
function listProjects() {
  const raw = readFileSafe();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.path === "string");
  } catch {
    return [];
  }
}
function addProject(input) {
  const path = resolve(input);
  if (!existsSync(path)) return null;
  const project = { path, name: basename(path) || path, lastOpened: Date.now() };
  const next = [project, ...listProjects().filter((item) => item.path !== path)];
  write(next);
  return project;
}
function removeProject(input) {
  const path = resolve(input);
  write(listProjects().filter((item) => item.path !== path));
}
function readFileSafe() {
  try {
    return readFileSync(storePath(), "utf8");
  } catch {
    return "";
  }
}
function write(projects) {
  mkdirSync(dirname(storePath()), { recursive: true });
  writeFileSync(storePath(), JSON.stringify(projects, null, 2), "utf8");
}
function registerIpc(getWindow) {
  ipcMain.handle("app:info", () => ({
    version: process.env.npm_package_version ?? "0.1.0",
    platform: process.platform,
    hasLicense: hasLicense()
  }));
  ipcMain.handle("license:check", () => checkLicense());
  ipcMain.handle("license:activate", (_event, code) => activate(code));
  ipcMain.handle("license:open-access", () => openAccessPage());
  ipcMain.handle("account:signup", (_event, input) => accountSignup(input));
  ipcMain.handle("account:login", (_event, input) => accountLogin(input));
  ipcMain.handle("account:logout", () => accountLogout());
  ipcMain.handle("account:me", () => accountMe());
  ipcMain.handle("billing:plans", () => billingPlans());
  ipcMain.handle("app:config", async () => await fetchDesktopConfig());
  let lastConfigSig = "";
  async function pollDesktopConfig() {
    const cfg = await fetchDesktopConfig();
    if (!cfg) return;
    const sig = JSON.stringify(cfg);
    if (sig !== lastConfigSig) {
      lastConfigSig = sig;
      const window = getWindow();
      if (window && !window.isDestroyed()) {
        try { window.webContents.send("icode:app-config", cfg); } catch {}
      }
    }
  }
  setInterval(pollDesktopConfig, 30_000);
  void pollDesktopConfig();
  ipcMain.handle("billing:start", (_event, input) => billingStart(input));
  ipcMain.handle("billing:status", (_event, paymentId) => billingStatus(paymentId));
  ipcMain.handle("billing:entitlement", () => billingEntitlement());
  ipcMain.handle("fallback:status", () => fallbackStatus());
  ipcMain.handle("server:info", () => engineInfo());
  ipcMain.handle("server:wait", () => startEngine());
  ipcMain.handle("server:restart", () => restartEngine());
  ipcMain.handle("api:request", (_event, input) => apiRequest(input));
  ipcMain.handle("server:subscribe", (event, directory) => {
    const sender = event.sender;
    subscribeEvents(directory, (payload) => {
      if (!sender.isDestroyed()) sender.send("server:event", payload);
    });
  });
  ipcMain.handle("server:unsubscribe", () => stopEvents());
  ipcMain.handle("projects:list", () => listProjects());
  ipcMain.handle("projects:open", (_event, path) => addProject(path));
  ipcMain.handle("projects:remove", (_event, path) => removeProject(path));
  ipcMain.handle("projects:pick", async () => {
    const window = getWindow();
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: "Open a project folder",
      properties: ["openDirectory", "createDirectory"],
      buttonLabel: "Open project"
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return addProject(result.filePaths[0]);
  });
  ipcMain.handle("window:state", (event) => windowStateOf(BrowserWindow.fromWebContents(event.sender)));
  ipcMain.on("window:minimize", (event) => BrowserWindow.fromWebContents(event.sender)?.minimize());
  ipcMain.on("window:toggle-maximize", (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  ipcMain.on("window:close", (event) => BrowserWindow.fromWebContents(event.sender)?.close());
  ipcMain.handle("shell:open-external", (_event, url) => {
    if (/^https?:\/\//i.test(url)) return shell.openExternal(url);
  });
  ipcMain.handle("shell:reveal", (_event, path) => shell.openPath(path));
  onEngineStatus((info2) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send("server:status", info2);
    }
  });
}
function windowStateOf(window) {
  return {
    maximized: window?.isMaximized() ?? false,
    fullscreen: window?.isFullScreen() ?? false
  };
}
const isMac = process.platform === "darwin";
let mainWindow = null;
if (process.env.ICODE_DEBUG_PORT) {
  app.commandLine.appendSwitch("remote-debugging-port", process.env.ICODE_DEBUG_PORT);
}
if (process.env.ICODE_USER_DATA) {
  app.setPath("userData", process.env.ICODE_USER_DATA);
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(() => {
    if (process.platform !== "darwin") app.setAppUserModelId("ai.icode.desktop");
    registerIpc(() => mainWindow);
    createWindow();
    void startEngine();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on("window-all-closed", () => {
    if (!isMac) app.quit();
  });
  app.on("before-quit", () => {
    void stopEngine();
  });
}
function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 850,
    minWidth: 940,
    minHeight: 620,
    show: false,
    frame: false,
    backgroundColor: "#0a0a0c",
    title: "iCode",
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      additionalArguments: [`--app-version=${app.getVersion()}`]
    }
  });
  mainWindow = window;
  window.setMenuBarVisibility(false);
  window.once("ready-to-show", () => {
    window.show();
  });
  const sendState = () => {
    if (window.isDestroyed()) return;
    window.webContents.send("window:state", {
      maximized: window.isMaximized(),
      fullscreen: window.isFullScreen()
    });
  };
  window.on("maximize", sendState);
  window.on("unmaximize", sendState);
  window.on("enter-full-screen", sendState);
  window.on("leave-full-screen", sendState);
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Always prompt in-app account auth (fixes dead "Sign in to iCode to continue" CTA).
  window.webContents.on("did-finish-load", () => {
    try { window.webContents.send("license:open-auth"); } catch {}
    try {
      window.webContents.executeJavaScript(`
        try { window.__icodeOpenAuth && window.__icodeOpenAuth(); } catch(e) {}
        try { window.dispatchEvent(new CustomEvent('icode:open-auth')); } catch(e) {}
      `, true).catch(() => {});
    } catch {}
  });
  window.webContents.on("will-navigate", (event, url) => {
    const devUrl2 = process.env.ELECTRON_RENDERER_URL;
    if (devUrl2 && url.startsWith(devUrl2)) return;
    if (url.startsWith("file://")) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  window.webContents.on("before-input-event", (_event, input) => {
    if (input.type !== "keyDown") return;
    const isDevTools = input.key === "F12" || input.control && input.shift && input.key.toLowerCase() === "i";
    if (!isDevTools) return;
    window.webContents.toggleDevTools();
  });
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    void window.loadURL(devUrl);
  } else {
    void window.loadFile(join(__dirname, "../renderer/index.html"));
  }
}
