const NATIVE = window.DailiesAndroid;
const COOKIE = "dailies";
const LS = "dailies:v2";
const GAMES_COOKIE = "dailies_games";
const GAMES_LS = "dailies:games";
const SCORES_COOKIE = "dailies_scores";
const SCORES_LS = "dailies:scores";
const SYNC_LS = "dailies:sync";
const KEEP_DAYS = 400;
const DEFAULT_SYNC_SERVER = "https://dailies.okoloki.com";

const DEFAULT_GAMES = [
  { bit: 0, name: "Wordle",    blurb: "Five letters, six tries",       url: "https://www.nytimes.com/games/wordle/index.html" },
  { bit: 1, name: "Krillion",  blurb: "Rare answers score deeper",     url: "https://krillion.io" },
  { bit: 2, name: "Farflung",  blurb: "Find the place from map clues", url: "https://farflung.game" },
  { bit: 3, name: "Plain",     blurb: "Estimate the number",           url: "https://playplain.app" },
  { bit: 4, name: "Chartered", blurb: "Pin the place, guess the year", url: "https://playchartered.com" },
];

const $ = (id) => document.getElementById(id);
const b64 = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str)));
const unb64 = (str) => new TextDecoder().decode(Uint8Array.from(atob(str), (c) => c.charCodeAt(0)));

const isSameOriginBackend =
  !NATIVE &&
  (location.protocol === "http:" || location.protocol === "https:") &&
  location.hostname !== "lenni707.github.io";

if (NATIVE) document.documentElement.classList.add("native");

/* ---------- local storage helpers ---------- */
function readCookie(name = COOKIE) {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : "";
}

function writeCookie(val, name = COOKIE) {
  const path = location.pathname.replace(/[^/]*$/, "") || "/";
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(val)}; Max-Age=${KEEP_DAYS * 86400}; Path=${path}; SameSite=Lax${secure}`;
}

function encode(days) {
  const keys = [...days.keys()].filter((k) => days.get(k));
  if (!keys.length) return "";
  const end = Math.max(...keys);
  const start = Math.max(Math.min(...keys), end - KEEP_DAYS);
  const bits = 32 - Math.clz32(Math.max(...keys.map((k) => days.get(k))));
  const W = Math.max(1, Math.ceil(bits / 5));
  let s = "";
  for (let d = start; d <= end; d++) s += (days.get(d) || 0).toString(32).padStart(W, "0");
  return `2.${start.toString(36)}.${W}.${s}`;
}

function decode(str) {
  const days = new Map();
  const [v, start, w, s] = (str || "").split(".");
  if (v !== "2" || !s) return days;
  const st = parseInt(start, 36), wd = +w;
  for (let i = 0; i * wd < s.length; i++) {
    const m = parseInt(s.slice(i * wd, i * wd + wd), 32);
    if (m) days.set(st + i, m);
  }
  return days;
}

function loadDays() {
  if (NATIVE) return decode(NATIVE.load());
  const days = decode(readCookie());
  let ls = "";
  try { ls = localStorage.getItem(LS) || ""; } catch {}
  for (const [k, m] of decode(ls)) days.set(k, (days.get(k) || 0) | m);
  return days;
}

function saveDays(days) {
  const val = encode(days);
  if (NATIVE) { NATIVE.save(val); return; }
  writeCookie(val);
  try { localStorage.setItem(LS, val); } catch {}
}

function loadGames() {
  let raw = "";
  if (NATIVE) raw = NATIVE.loadGames();
  else {
    try { raw = unb64(readCookie(GAMES_COOKIE)); } catch {}
    if (!raw) try { raw = localStorage.getItem(GAMES_LS) || ""; } catch {}
  }
  try {
    const cfg = JSON.parse(raw);
    if (Array.isArray(cfg.games)) return cfg;
  } catch {}
  return { next: DEFAULT_GAMES.length, games: DEFAULT_GAMES.map((g) => ({ ...g })) };
}

function saveGames(cfg) {
  const json = JSON.stringify(cfg);
  if (NATIVE) { NATIVE.saveGames(json); return; }
  writeCookie(b64(json), GAMES_COOKIE);
  try { localStorage.setItem(GAMES_LS, json); } catch {}
}

function loadScoresRaw() {
  let raw = "";
  if (NATIVE && typeof NATIVE.loadScores === "function") {
    try { raw = NATIVE.loadScores(); } catch {}
  }
  if (!raw) {
    try { raw = localStorage.getItem(SCORES_LS) || ""; } catch {}
    if (!raw) {
      try { raw = unb64(readCookie(SCORES_COOKIE)); } catch {}
    }
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {}
  return { wordle: {} };
}

function saveScoresRaw(obj) {
  const json = JSON.stringify(obj);
  if (NATIVE && typeof NATIVE.saveScores === "function") {
    try { NATIVE.saveScores(json); } catch {}
  }
  try { localStorage.setItem(SCORES_LS, json); } catch {}
  try {
    if (json.length < 2800) writeCookie(b64(json), SCORES_COOKIE);
  } catch {}
}

/* ---------- sync config & API ---------- */
function loadSyncConfig() {
  let raw = "";
  if (NATIVE && typeof NATIVE.loadSyncConfig === "function") {
    try { raw = NATIVE.loadSyncConfig() || ""; } catch {}
  }
  if (!raw) {
    try { raw = localStorage.getItem(SYNC_LS) || ""; } catch {}
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        serverUrl: parsed.serverUrl || DEFAULT_SYNC_SERVER,
        token: parsed.token || "",
        username: parsed.username || "",
      };
    }
  } catch {}
  return { serverUrl: DEFAULT_SYNC_SERVER, token: "", username: "" };
}

function saveSyncConfig(next) {
  syncCfg = {
    serverUrl: (next.serverUrl || DEFAULT_SYNC_SERVER).replace(/\/+$/, ""),
    token: next.token || "",
    username: next.username || "",
  };
  const json = JSON.stringify(syncCfg);
  if (NATIVE && typeof NATIVE.saveSyncConfig === "function") {
    try { NATIVE.saveSyncConfig(json); } catch {}
  }
  try { localStorage.setItem(SYNC_LS, json); } catch {}
}

let syncCfg = loadSyncConfig();
let currentUser = syncCfg.username ? { username: syncCfg.username } : null;
let authMode = "login";
let lastSyncedAt = 0;

function apiBase() {
  if (isSameOriginBackend) return "";
  return (syncCfg.serverUrl || DEFAULT_SYNC_SERVER).replace(/\/+$/, "");
}

async function apiFetch(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (syncCfg.token) headers["Authorization"] = `Bearer ${syncCfg.token}`;
  const res = await fetch(`${apiBase()}${path}`, {
    ...opts,
    headers,
    credentials: isSameOriginBackend ? "include" : "omit",
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const msg = (data && data.error) || `Request failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

function updateUI(state = "ok", text = "") {
  if (currentUser) {
    $("authView").hidden = true;
    $("signedInView").hidden = false;
    $("signedInUser").textContent = currentUser.username;
    const dot = $("pageSyncDot");
    dot.className = "sync-dot" + (state === "syncing" ? " syncing" : state === "error" ? " error" : "");
    $("syncStatusText").textContent = text || (state === "syncing" ? "Syncing…" : state === "error" ? "Offline" : "Synced");
    const host = isSameOriginBackend ? location.host : apiBase().replace(/^https?:\/\//, "");
    const when = lastSyncedAt
      ? `Last synced ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
      : "Connected";
    $("syncMeta").textContent = `${when} · ${host}`;
  } else {
    $("authView").hidden = false;
    $("signedInView").hidden = true;
  }
}

function applyRemoteState(data) {
  if (!data) return;
  if (typeof data.games === "string" && data.games.trim()) {
    try {
      const parsed = JSON.parse(data.games);
      if (Array.isArray(parsed.games)) saveGames(parsed);
    } catch {}
  }
  if (typeof data.progress === "string") {
    saveDays(decode(data.progress));
  }
  if (typeof data.scores === "string" && data.scores.trim()) {
    try {
      const parsed = JSON.parse(data.scores);
      if (parsed && typeof parsed === "object") saveScoresRaw(parsed);
    } catch {}
  }
  lastSyncedAt = Date.now();
}

async function syncNow(merge = true) {
  if (!currentUser) return;
  updateUI("syncing", "Syncing…");
  try {
    const days = loadDays();
    const games = loadGames();
    const scores = loadScoresRaw();
    const res = await apiFetch("/api/sync", {
      method: "PUT",
      body: JSON.stringify({
        progress: encode(days),
        games: JSON.stringify(games),
        scores: JSON.stringify(scores),
        merge,
      }),
    });
    applyRemoteState(res);
    updateUI("ok", "Synced");
  } catch (err) {
    if (err.status === 401) {
      currentUser = null;
      saveSyncConfig({ ...syncCfg, token: "", username: "" });
      updateUI();
    } else {
      updateUI("error", "Offline");
    }
  }
}

async function init() {
  if (!isSameOriginBackend) {
    $("serverUrlWrap").hidden = false;
    $("serverUrlInput").value = syncCfg.serverUrl || DEFAULT_SYNC_SERVER;
  }
  updateUI(currentUser ? "syncing" : "off");
  if (!isSameOriginBackend && !syncCfg.token) return;
  try {
    const me = await apiFetch("/api/auth/me", { method: "GET" });
    if (me && me.signup_enabled === false) $("tabRegister").hidden = true;
    if (me && me.user) {
      currentUser = me.user;
      if (syncCfg.username !== me.user.username) {
        saveSyncConfig({ ...syncCfg, username: me.user.username });
      }
      await syncNow(true);
    } else {
      currentUser = null;
      if (syncCfg.token || syncCfg.username) {
        saveSyncConfig({ ...syncCfg, token: "", username: "" });
      }
      updateUI();
    }
  } catch {
    if (currentUser) updateUI("error", "Offline");
  }
}

/* ---------- auth form ---------- */
function setAuthMode(mode) {
  authMode = mode;
  $("tabLogin").classList.toggle("active", mode === "login");
  $("tabRegister").classList.toggle("active", mode === "register");
  $("tabLogin").setAttribute("aria-selected", String(mode === "login"));
  $("tabRegister").setAttribute("aria-selected", String(mode === "register"));
  $("authSubmit").textContent = mode === "login" ? "Sign in" : "Create account";
  $("authPassword").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("authNote").textContent = "";
}

$("tabLogin").addEventListener("click", () => setAuthMode("login"));
$("tabRegister").addEventListener("click", () => setAuthMode("register"));

$("authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const note = $("authNote");
  const btn = $("authSubmit");
  if (!isSameOriginBackend) {
    const rawUrl = ($("serverUrlInput").value || DEFAULT_SYNC_SERVER).trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(rawUrl)) {
      note.textContent = "Server URL must start with https:// or http://";
      return;
    }
    saveSyncConfig({ ...syncCfg, serverUrl: rawUrl });
  }
  const username = $("authUsername").value.trim();
  const password = $("authPassword").value;
  note.textContent = authMode === "login" ? "Signing in…" : "Creating account…";
  btn.disabled = true;
  try {
    const device = NATIVE ? "Android App" : "Web Browser";
    const endpoint = authMode === "login" ? "/api/auth/login" : "/api/auth/register";
    const res = await apiFetch(endpoint, {
      method: "POST",
      body: JSON.stringify({ username, password, device_name: device }),
    });
    currentUser = res.user;
    saveSyncConfig({
      serverUrl: syncCfg.serverUrl,
      token: isSameOriginBackend ? "" : (res.token || ""),
      username: res.user.username,
    });
    $("authPassword").value = "";
    note.textContent = "";
    await syncNow(true);
  } catch (err) {
    note.textContent = err.message || "Authentication failed.";
  } finally {
    btn.disabled = false;
  }
});

$("syncNowBtn").addEventListener("click", () => syncNow(true));

$("logoutBtn").addEventListener("click", async () => {
  try { await apiFetch("/api/auth/logout", { method: "POST" }); } catch {}
  currentUser = null;
  lastSyncedAt = 0;
  saveSyncConfig({ serverUrl: syncCfg.serverUrl, token: "", username: "" });
  updateUI();
});

/* ---------- export & import ---------- */
function buildBackupObject() {
  return {
    format: "dailies-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    progress: encode(loadDays()),
    games: loadGames(),
    scores: loadScoresRaw(),
  };
}

$("exportFileBtn").addEventListener("click", () => {
  const json = JSON.stringify(buildBackupObject(), null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  a.href = url;
  a.download = `dailies-backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  $("backupNote").textContent = "Backup downloaded.";
});

$("exportCopyBtn").addEventListener("click", async () => {
  const json = JSON.stringify(buildBackupObject());
  try {
    await navigator.clipboard.writeText(json);
    $("backupNote").textContent = "Backup copied to clipboard.";
  } catch {
    $("importInput").value = json;
    $("importInput").select();
    $("backupNote").textContent = "Placed backup in the box below — copy it manually.";
  }
});

function parseCookieBundle(raw) {
  const cookies = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try { cookies[k] = decodeURIComponent(v); } catch { cookies[k] = v; }
    }
  }
  const out = {};
  if (cookies[COOKIE] && cookies[COOKIE].startsWith("2.")) out.progress = cookies[COOKIE];
  if (cookies[GAMES_COOKIE]) {
    try { out.games = JSON.parse(unb64(cookies[GAMES_COOKIE])); } catch {}
  }
  if (cookies[SCORES_COOKIE]) {
    try { out.scores = JSON.parse(unb64(cookies[SCORES_COOKIE])); } catch {}
  }
  return Object.keys(out).length ? out : null;
}

function parseImportPayload(raw) {
  const text = (raw || "").trim();
  if (!text) return null;
  if (text.startsWith("{")) {
    const obj = JSON.parse(text);
    const out = {};
    if (typeof obj.progress === "string") out.progress = obj.progress;
    if (obj.games) out.games = typeof obj.games === "string" ? JSON.parse(obj.games) : obj.games;
    if (obj.scores) out.scores = typeof obj.scores === "string" ? JSON.parse(obj.scores) : obj.scores;
    if (out.progress !== undefined || out.games || out.scores) return out;
  }
  if (/^2\.[0-9a-z]+\.\d+\.[0-9a-v]+$/i.test(text)) {
    return { progress: text };
  }
  if (text.includes("=")) {
    const parsed = parseCookieBundle(text);
    if (parsed) return parsed;
  }
  return null;
}

async function applyImport(parsed, merge) {
  let importedDays = 0;
  let importedScores = 0;

  if (parsed.games && Array.isArray(parsed.games.games)) {
    let cfg = loadGames();
    if (merge) {
      const seen = new Set(cfg.games.map((g) => g.bit));
      for (const g of parsed.games.games) {
        if (typeof g.bit === "number" && !seen.has(g.bit)) {
          cfg.games.push(g);
          seen.add(g.bit);
        }
      }
      const maxBit = Math.max(-1, ...cfg.games.map((g) => g.bit));
      cfg.next = Math.max(cfg.next || 0, parsed.games.next || 0, maxBit + 1);
    } else {
      cfg = parsed.games;
    }
    saveGames(cfg);
  }

  if (typeof parsed.progress === "string" && parsed.progress.trim()) {
    const incDays = decode(parsed.progress.trim());
    importedDays = incDays.size;
    let days = loadDays();
    if (merge) {
      for (const [d, m] of incDays) days.set(d, (days.get(d) || 0) | m);
    } else {
      days = incDays;
    }
    saveDays(days);
  }

  if (parsed.scores && typeof parsed.scores === "object") {
    const cur = loadScoresRaw();
    const { wordle = {}, ...dayScores } = parsed.scores;
    if (merge) {
      if (!cur.wordle || typeof cur.wordle !== "object") cur.wordle = {};
      for (const [d, map] of Object.entries(dayScores)) {
        if (!map || typeof map !== "object") continue;
        if (!cur[d] || typeof cur[d] !== "object") cur[d] = {};
        for (const [bit, val] of Object.entries(map)) {
          if (typeof val === "string" && val.trim()) {
            cur[d][bit] = val;
            importedScores++;
          }
        }
      }
      if (wordle && typeof wordle === "object") {
        for (const [d, map] of Object.entries(wordle)) {
          if (!map || typeof map !== "object") continue;
          if (!cur.wordle[d] || typeof cur.wordle[d] !== "object") cur.wordle[d] = {};
          for (const [bit, board] of Object.entries(map)) {
            cur.wordle[d][bit] = board;
          }
        }
      }
      saveScoresRaw(cur);
    } else {
      importedScores = Object.values(dayScores).reduce((n, m) => n + Object.keys(m || {}).length, 0);
      saveScoresRaw({ ...dayScores, wordle: wordle && typeof wordle === "object" ? wordle : {} });
    }
  }

  if (currentUser) await syncNow(merge);
  return { importedDays, importedScores };
}

$("importFile").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  $("importInput").value = await file.text();
  $("backupNote").textContent = `Loaded ${file.name}. Click Import to apply.`;
  e.target.value = "";
});

$("importApplyBtn").addEventListener("click", async () => {
  const note = $("backupNote");
  const raw = $("importInput").value;
  if (!raw.trim()) {
    note.textContent = "Paste a backup or load a .json file first.";
    return;
  }
  try {
    const parsed = parseImportPayload(raw);
    if (!parsed) {
      note.textContent = "Unrecognized format. Paste backup JSON, document.cookie, or progress string.";
      return;
    }
    const merge = $("importMerge").checked;
    const { importedDays, importedScores } = await applyImport(parsed, merge);
    $("importInput").value = "";
    const parts = [];
    if (importedDays) parts.push(`${importedDays} day${importedDays === 1 ? "" : "s"}`);
    if (importedScores) parts.push(`${importedScores} score${importedScores === 1 ? "" : "s"}`);
    note.textContent = `Imported ${parts.length ? parts.join(" & ") : "data"}${currentUser ? " and synced to your account." : "."}`;
  } catch (err) {
    note.textContent = `Import failed: ${err.message}`;
  }
});

/* ---------- Android in-app updater ---------- */
let latestUpdateInfo = null;

function initAppUpdater() {
  if (!NATIVE || typeof NATIVE.checkForUpdate !== "function") return;
  const card = $("appUpdateCard");
  if (!card) return;
  card.hidden = false;

  try {
    const ver = JSON.parse(NATIVE.appVersion());
    $("appVersionText").textContent = `Version ${ver.versionName} (build ${ver.versionCode})`;
  } catch {
    $("appVersionText").textContent = "Installed Android app";
  }

  window.dailiesUpdateResult = (info) => {
    const btn = $("checkUpdateBtn");
    const status = $("appUpdateStatus");
    const installBtn = $("installUpdateBtn");
    btn.disabled = false;
    btn.textContent = "Check for updates";
    if (!info || info.error) {
      status.textContent = (info && info.error) || "Could not check for updates.";
      installBtn.hidden = true;
      return;
    }
    latestUpdateInfo = info;
    if (info.updateAvailable) {
      status.textContent = `Update available: v${info.latestVersion} (build ${info.latestCode})`;
      installBtn.hidden = false;
      installBtn.disabled = false;
      installBtn.textContent = "Update now";
    } else {
      status.textContent = `You're on the latest version (v${info.currentVersion}).`;
      installBtn.hidden = true;
    }
  };

  window.dailiesUpdateProgress = (pct) => {
    $("accountUpdateProgress").hidden = false;
    $("accountUpdateFill").style.width = `${pct}%`;
    $("appUpdateStatus").textContent = `Downloading update… ${pct}%`;
  };

  window.dailiesUpdateStatus = (state, msg) => {
    const status = $("appUpdateStatus");
    const installBtn = $("installUpdateBtn");
    status.textContent = msg || "";
    if (state === "downloading") {
      $("accountUpdateProgress").hidden = false;
      installBtn.disabled = true;
      installBtn.textContent = "Downloading…";
    } else if (state === "installing") {
      installBtn.disabled = false;
      installBtn.textContent = "Install again";
    } else {
      $("accountUpdateProgress").hidden = true;
      installBtn.disabled = false;
      installBtn.textContent = "Update now";
    }
  };

  $("checkUpdateBtn").addEventListener("click", () => {
    const btn = $("checkUpdateBtn");
    btn.disabled = true;
    btn.textContent = "Checking…";
    $("appUpdateStatus").textContent = "Checking GitHub Releases…";
    $("installUpdateBtn").hidden = true;
    NATIVE.checkForUpdate();
  });

  $("installUpdateBtn").addEventListener("click", () => {
    if (!latestUpdateInfo || !latestUpdateInfo.downloadUrl) return;
    NATIVE.downloadAndInstallUpdate(latestUpdateInfo.downloadUrl);
  });
}

init();
initAppUpdater();
