// Default games. Your own list (added/removed in the app) is saved separately and wins.
// `bit` is a game's permanent slot in saved progress: never reuse or renumber one.
const DEFAULT_GAMES = [
  { bit: 0, name: "Wordle",    blurb: "Five letters, six tries",       url: "https://www.nytimes.com/games/wordle/index.html", reset: "local" },
  { bit: 1, name: "Krillion",  blurb: "Rare answers score deeper",     url: "https://krillion.io",                             reset: "America/New_York" },
  { bit: 2, name: "Farflung",  blurb: "Find the place from map clues", url: "https://farflung.game",                           reset: "local" },
  { bit: 3, name: "Plain",     blurb: "Estimate the number",           url: "https://playplain.app",                           reset: "America/New_York" },
  { bit: 4, name: "Chartered", blurb: "Pin the place, guess the year", url: "https://playchartered.com",                       reset: "local" },
];
const MAX_BITS = 30; // progress is a 31-bit mask per day

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url || ""; } };

/* ---------- dates & per-game daily resets ---------- */
// Day number = days since 1970-01-01 (DST-safe).
const dayNum = (d = new Date()) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
const fromDayNum = (n) => { const u = new Date(n * 864e5); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()); };
const today = () => dayNum();

const RESET_OPTIONS = [
  { value: "local",                  label: "Local midnight" },
  { value: "UTC",                    label: "Midnight UTC" },
  { value: "America/New_York",       label: "Midnight ET (New York)" },
  { value: "America/New_York@03:00", label: "3:00 AM ET (New York)" },
  { value: "America/Los_Angeles",    label: "Midnight PT (Los Angeles)" },
  { value: "Europe/London",          label: "Midnight UK (London)" },
  { value: "local@04:00",            label: "4:00 AM local" },
];

const _tzFormatters = new Map();
function tzFormatter(tz) {
  let f = _tzFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    _tzFormatters.set(tz, f);
  }
  return f;
}

function parseResetSpec(spec) {
  const raw = (spec || "local").trim();
  const [tzPart, hmPart] = raw.split("@");
  const tz = tzPart || "local";
  let hour = 0, min = 0;
  if (hmPart) {
    const [h, m] = hmPart.split(":").map(Number);
    if (Number.isFinite(h)) hour = Math.max(0, Math.min(23, h));
    if (Number.isFinite(m)) min = Math.max(0, Math.min(59, m));
  }
  return { tz, hour, min };
}

function resolveGameReset(game) {
  if (!game) return "local";
  if (typeof game.reset === "string" && game.reset.trim()) return game.reset.trim();
  const normUrl = (u) => (u || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
  const gUrl = normUrl(game.url);
  const gHost = hostOf(game.url || "").toLowerCase();
  const gName = (game.name || "").trim().toLowerCase();
  const sources = [
    ...(Array.isArray(window.GAME_CATALOG) ? window.GAME_CATALOG : []),
    ...DEFAULT_GAMES,
  ];
  // 1. Exact URL match
  if (gUrl) {
    for (const item of sources) {
      if (item.reset && normUrl(item.url) === gUrl) return item.reset;
    }
  }
  // 2. Exact game name match
  if (gName) {
    for (const item of sources) {
      if (item.reset && (item.name || "").trim().toLowerCase() === gName) return item.reset;
    }
  }
  // 3. Host match (skip shared multi-game domains like nytimes.com)
  const sharedHosts = new Set(["nytimes.com", "gamefinity.io", "merriam-webster.com", "britannica.com", "vulture.com"]);
  if (gHost && !sharedHosts.has(gHost)) {
    for (const item of sources) {
      if (item.reset && hostOf(item.url || "").toLowerCase() === gHost) return item.reset;
    }
  }
  if (gHost === "jetish.com") return "America/New_York";
  return "local";
}

function dayNumForReset(spec, now = new Date()) {
  const { tz, hour: resetH, min: resetM } = parseResetSpec(spec);
  let y, m, d, h, min;
  if (tz === "local") {
    y = now.getFullYear();
    m = now.getMonth() + 1;
    d = now.getDate();
    h = now.getHours();
    min = now.getMinutes();
  } else {
    try {
      const parts = tzFormatter(tz).formatToParts(now);
      const get = (t) => Number(parts.find((p) => p.type === t)?.value);
      y = get("year");
      m = get("month");
      d = get("day");
      h = get("hour") % 24;
      min = get("minute");
    } catch {
      y = now.getFullYear();
      m = now.getMonth() + 1;
      d = now.getDate();
      h = now.getHours();
      min = now.getMinutes();
    }
  }
  let dn = Math.round(Date.UTC(y, m - 1, d) / 864e5);
  if (h * 60 + min < resetH * 60 + resetM) dn -= 1;
  return dn;
}

function nextResetDate(spec, now = new Date()) {
  const cur = dayNumForReset(spec, now);
  let lo = now.getTime();
  let hi = lo + 26 * 3600_000;
  while (dayNumForReset(spec, new Date(hi)) === cur && hi - lo < 48 * 3600_000) {
    hi += 3600_000;
  }
  for (let i = 0; i < 12; i++) {
    const mid = Math.floor((lo + hi) / 2);
    if (dayNumForReset(spec, new Date(mid)) === cur) lo = mid;
    else hi = mid;
  }
  return new Date(Math.round(hi / 60_000) * 60_000);
}

function formatResetLocalTime(spec, now = new Date()) {
  return nextResetDate(spec, now).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function gameToday(game, now = new Date()) {
  return dayNumForReset(resolveGameReset(game), now);
}

function gameTodayByBit(bit, now = new Date()) {
  const g = typeof GAMES !== "undefined" ? GAMES.find((x) => x.bit === bit) : null;
  return gameToday(g, now);
}

function maxGameToday(now = new Date()) {
  let max = today();
  if (typeof GAMES !== "undefined") {
    for (const g of GAMES) {
      const d = gameToday(g, now);
      if (d > max) max = d;
    }
  }
  return max;
}

function currentDaySignature(now = new Date()) {
  const parts = [today()];
  if (typeof GAMES !== "undefined") {
    for (const g of GAMES) parts.push(`${g.bit}:${gameToday(g, now)}`);
  }
  return parts.join(",");
}

/* ---------- storage ----------
   days: Map<dayNum, bitmask of games played>
   Saved to a cookie (primary) and localStorage (backup), merged on load.
   Cookie format: "2.<startDay base36>.<w>.<chars>" where each day is w base32 chars. */
// Inside the Android app, progress lives in the app (shared with its widgets) instead of a cookie.
const NATIVE = window.DailiesAndroid;
const COOKIE = "dailies";
const LS = "dailies:v2";
const KEEP_DAYS = 400; // browsers cap cookie lifetime at 400 days anyway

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

function readCookie(name = COOKIE) {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : "";
}

function writeCookie(val, name = COOKIE) {
  const path = location.pathname.replace(/[^/]*$/, "") || "/";
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(val)}; Max-Age=${KEEP_DAYS * 86400}; Path=${path}; SameSite=Lax${secure}`;
}

/* ---------- game list ----------
   { next: <next free bit>, games: [{ bit, name, url, blurb }] }
   Web: cookie "dailies_games" (base64 JSON) + localStorage backup. App: stored natively, shared with widgets. */
const GAMES_COOKIE = "dailies_games";
const GAMES_LS = "dailies:games";
const b64 = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str)));
const unb64 = (str) => new TextDecoder().decode(Uint8Array.from(atob(str), (c) => c.charCodeAt(0)));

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

let suppressSyncPush = false;
let syncReady = false;

function saveGames() {
  const json = JSON.stringify(cfg);
  if (NATIVE) { NATIVE.saveGames(json); }
  else {
    writeCookie(b64(json), GAMES_COOKIE);
    try { localStorage.setItem(GAMES_LS, json); } catch {}
  }
  if (syncReady && !suppressSyncPush) scheduleSyncPush();
}

let cfg = loadGames();
let GAMES = cfg.games;

function load() {
  if (NATIVE) return decode(NATIVE.load());
  const days = decode(readCookie());
  let ls = "";
  try { ls = localStorage.getItem(LS) || ""; } catch {}
  for (const [k, m] of decode(ls)) days.set(k, (days.get(k) || 0) | m);
  migrateV1(days);
  return days;
}

// v1 stored { gameId: ["YYYY-MM-DD", ...] } in localStorage
function migrateV1(days) {
  let old;
  try { old = JSON.parse(localStorage.getItem("dailies:v1")); } catch {}
  if (!old) return;
  const ids = ["wordle", "krillion", "farflung", "plain", "chartered"];
  for (const [id, list] of Object.entries(old)) {
    const bit = ids.indexOf(id);
    if (bit < 0) continue;
    for (const s of list) {
      const [y, mo, d] = s.split("-").map(Number);
      const n = dayNum(new Date(y, mo - 1, d));
      days.set(n, (days.get(n) || 0) | (1 << bit));
    }
  }
  try { localStorage.removeItem("dailies:v1"); } catch {}
  save(days);
}

function save(days) {
  const val = encode(days);
  if (NATIVE) { NATIVE.save(val); }
  else {
    writeCookie(val);
    try { localStorage.setItem(LS, val); } catch {}
  }
  if (syncReady && !suppressSyncPush) scheduleSyncPush();
}

let days = load();
save(days);

/* ---------- scores ----------
   Map of dayNum -> { bit: "score" }.
   Saved in native bridge if available, otherwise localStorage + cookie backup. */
const SCORES_COOKIE = "dailies_scores";
const SCORES_LS = "dailies:scores";

let wordleBoards = {};

function loadScores() {
  wordleBoards = {};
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
    if (parsed && typeof parsed === "object") {
      const { wordle = {}, ...dayScores } = parsed;
      if (wordle && typeof wordle === "object") wordleBoards = wordle;
      return dayScores;
    }
  } catch {}
  return {};
}

function saveScores() {
  const json = JSON.stringify({ ...scores, wordle: wordleBoards });
  if (NATIVE && typeof NATIVE.saveScores === "function") {
    try { NATIVE.saveScores(json); } catch {}
  }
  try { localStorage.setItem(SCORES_LS, json); } catch {}
  try {
    if (json.length < 2800) writeCookie(b64(json), SCORES_COOKIE);
  } catch {}
  if (syncReady && !suppressSyncPush) scheduleSyncPush();
}

let scores = loadScores();

function getScore(bit, d = gameTodayByBit(bit)) {
  return (scores[d] && scores[d][bit]) || "";
}

function setScore(bit, d, val, board = null) {
  val = (val || "").trim();
  if (board) {
    (wordleBoards[d] ??= {})[bit] = board;
  } else if ((!val || val !== getScore(bit, d)) && wordleBoards[d]) {
    delete wordleBoards[d][bit];
    if (!Object.keys(wordleBoards[d]).length) delete wordleBoards[d];
  }
  if (val) {
    if (!scores[d]) scores[d] = {};
    scores[d][bit] = val;
    if (!has(bit, d)) set(bit, d, true);
  } else {
    if (scores[d]) {
      delete scores[d][bit];
      if (Object.keys(scores[d]).length === 0) delete scores[d];
    }
  }
  saveScores();
  render();
}

const has = (bit, d = gameTodayByBit(bit)) => !!((days.get(d) || 0) & (1 << bit));

function set(bit, d, on) {
  const m = days.get(d) || 0;
  const next = on ? m | (1 << bit) : m & ~(1 << bit);
  next ? days.set(d, next) : days.delete(d);
  save(days);
  render();
}
const toggle = (bit, d = gameTodayByBit(bit)) => set(bit, d, !has(bit, d));

function streak(bit, asOf = gameTodayByBit(bit)) {
  let d = asOf;
  if (!has(bit, d)) d--; // not played yet today doesn't break it
  let n = 0;
  while (has(bit, d)) { n++; d--; }
  return n;
}

const gamesOnDay = (d) =>
  GAMES.filter((g) => (!g.addedDay || d >= g.addedDay || has(g.bit, d)) && (d <= gameToday(g) || has(g.bit, d)));
const countOn = (d) => gamesOnDay(d).filter((g) => has(g.bit, d)).length;

function backfillAddedDays() {
  let changed = false;
  for (const g of GAMES) {
    if (g.addedDay || g.bit < DEFAULT_GAMES.length) continue;
    let earliest = null;
    for (const [d, mask] of days.entries()) {
      if (mask & (1 << g.bit)) {
        if (earliest === null || d < earliest) earliest = d;
      }
    }
    for (const dStr of Object.keys(scores)) {
      const d = Number(dStr);
      if (Number.isFinite(d) && scores[dStr]?.[g.bit]) {
        if (earliest === null || d < earliest) earliest = d;
      }
    }
    g.addedDay = earliest ?? gameToday(g);
    changed = true;
  }
  if (changed) saveGames();
}
backfillAddedDays();

/* ---------- today list ---------- */
const $ = (id) => document.getElementById(id);
const list = $("games");

function buildList() {
  list.innerHTML = "";
  const tpl = $("row");
  GAMES.forEach((g, i) => {
    const li = tpl.content.firstElementChild.cloneNode(true);
    li.dataset.bit = g.bit;
    const a = li.querySelector(".open");
    a.href = g.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    li.querySelector(".key").textContent = i < 9 ? i + 1 : "";
    li.querySelector(".name").textContent = g.name;
    li.querySelector(".blurb").textContent = g.blurb || hostOf(g.url);
    li.querySelector(".check").addEventListener("click", () => toggle(g.bit, gameToday(g)));
    const scorePill = li.querySelector(".score-pill");
    const onScoreClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openScoreModal(g, gameToday(g));
    };
    scorePill.addEventListener("click", onScoreClick);
    scorePill.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") onScoreClick(e);
    });
    a.addEventListener("click", (e) => {
      if (NATIVE) { e.preventDefault(); openGame(g); return; }
      const gd = gameToday(g);
      const was = has(g.bit, gd);
      set(g.bit, gd, true);
      if (!was) toastPlayed(g);
    });
    list.appendChild(li);
  });
  $("maxkey").textContent = Math.min(9, GAMES.length);
  $("empty").hidden = GAMES.length > 0;
}

function renderList() {
  const now = new Date();
  const localToday = today();
  let done = 0;
  for (const li of list.children) {
    const bit = +li.dataset.bit;
    const g = GAMES.find((x) => x.bit === bit);
    const gd = gameToday(g, now);
    const d = has(bit, gd);
    if (d) done++;
    li.classList.toggle("done", d);
    const chk = li.querySelector(".check");
    chk.setAttribute("aria-pressed", d);
    chk.title = chk.ariaLabel = d ? "Mark as not played" : "Mark as played";
    const s = streak(bit, gd);
    li.querySelector(".streak").textContent = s > 1 ? `${s}d` : "";

    let resetNote = li.querySelector(".reset-note");
    if (!resetNote) {
      resetNote = document.createElement("span");
      resetNote.className = "reset-note";
      li.querySelector(".text")?.appendChild(resetNote);
    }
    if (gd !== localToday) {
      const spec = resolveGameReset(g);
      const dayLabel = fmtDay(gd, { month: "short", day: "numeric" });
      if (gd < localToday) {
        resetNote.textContent = `Still ${dayLabel} · resets ${formatResetLocalTime(spec, now)}`;
      } else {
        resetNote.textContent = `${dayLabel} puzzle live`;
      }
      resetNote.hidden = false;
    } else {
      resetNote.textContent = "";
      resetNote.hidden = true;
    }

    const sc = getScore(bit, gd);
    const scorePill = li.querySelector(".score-pill");
    if (sc) {
      scorePill.textContent = sc;
      scorePill.classList.add("has-score");
      scorePill.title = `Score: ${sc} · Click to edit`;
      scorePill.setAttribute("aria-label", `Score: ${sc}`);
    } else {
      scorePill.textContent = "+ score";
      scorePill.classList.remove("has-score");
      scorePill.title = gd === localToday ? "Record score for today" : `Record score for ${fmtDay(gd)}`;
      scorePill.setAttribute("aria-label", gd === localToday ? "Record score for today" : `Record score for ${fmtDay(gd)}`);
    }
  }
  $("count").textContent = `${done}/${GAMES.length}`;
  $("fill").style.width = `${GAMES.length ? (done / GAMES.length) * 100 : 0}%`;
  $("next").disabled = done === GAMES.length;
  $("date").textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

/* ---------- score parsing & stats calculation ---------- */
const GUESS_GAME_RE = /(?:wordle|hardle|nerdle|worldle|dordle|quordle|octordle|absurdle|framed|bandle|phoodle|tradle|flagdle|flagle|costcodle|heardle|globle|contexto|semantle)/i;

function parseScore(val, gameName = "") {
  if (!val) return null;
  val = String(val).trim();
  const fracMatch = val.match(/^(\d+|x)\s*\/\s*(\d+|∞)$/i);
  if (fracMatch) {
    const isX = fracMatch[1].toUpperCase() === "X";
    const isInf = fracMatch[2] === "∞";
    const den = isInf ? 10 : parseInt(fracMatch[2], 10);
    const num = isX ? den + 1 : parseInt(fracMatch[1], 10);
    return {
      type: "fraction",
      value: num,
      denominator: den,
      raw: val,
      isLoss: isX,
      lowerIsBetter: den === 6 || isInf || (den <= 12 && GUESS_GAME_RE.test(gameName))
    };
  }
  if (val.toUpperCase() === "X") {
    return { type: "fraction", value: 7, denominator: 6, raw: val, isLoss: true, lowerIsBetter: true };
  }
  const pctMatch = val.match(/^(\d+(?:\.\d+)?)\s*%$/);
  if (pctMatch) {
    return {
      type: "percent",
      value: parseFloat(pctMatch[1]),
      raw: val,
      lowerIsBetter: false
    };
  }
const LOWER_NUMBER_GAME_RE = /(?:geogrid|globle|contexto|semantle)/i;

  const clean = val.replace(/,/g, "");
  const numMatch = clean.match(/^(\d+(?:\.\d+)?)/);
  if (numMatch) {
    return {
      type: "number",
      value: parseFloat(numMatch[1]),
      raw: val,
      lowerIsBetter: LOWER_NUMBER_GAME_RE.test(gameName)
    };
  }
  return { type: "text", value: null, raw: val };
}

function scoreLevelForGame(bit, d) {
  if (!has(bit, d)) return 0;
  const sc = getScore(bit, d);
  if (!sc) return 3;
  const g = GAMES.find((x) => x.bit === bit);
  const ps = parseScore(sc, g ? g.name : "");
  if (!ps || ps.value === null) return 3;

  if (ps.type === "fraction") {
    if (ps.isLoss) return 1;
    if (ps.denominator === 6 && ps.lowerIsBetter) {
      if (ps.value <= 2) return 5;
      if (ps.value === 3) return 4;
      if (ps.value === 4) return 3;
      if (ps.value === 5) return 2;
      return 1;
    }
    const r = ps.value / ps.denominator;
    return Math.max(1, Math.min(5, Math.round(r * 5)));
  }

  if (ps.type === "percent") {
    if (ps.value >= 95) return 5;
    if (ps.value >= 85) return 4;
    if (ps.value >= 75) return 3;
    if (ps.value >= 60) return 2;
    return 1;
  }

  if (ps.type === "number") {
    const allVals = [];
    for (const dayStr of Object.keys(scores)) {
      const s = scores[dayStr]?.[bit];
      if (s) {
        const p = parseScore(s);
        if (p && p.value !== null) allVals.push(p.value);
      }
    }
    if (allVals.length <= 1) return 4;
    const min = Math.min(...allVals);
    const max = Math.max(...allVals);
    if (max === min) return 4;
    const norm = ps.lowerIsBetter
      ? (max - ps.value) / (max - min)
      : (ps.value - min) / (max - min);
    return Math.max(1, Math.min(5, Math.round(1 + norm * 4)));
  }

  return 3;
}

/* ---------- calendar (year grid: weeks are columns, Monday on top) ---------- */
const WEEKS = 53;
const weekStart = 1; // Monday
let selected = today();
let showAllChipsForDay = null;
let activeCalGame = "all";

const fmtDay = (n, opts = { weekday: "short", month: "short", day: "numeric" }) =>
  fromDayNum(n).toLocaleDateString(undefined, opts);
const level = (c, total = GAMES.length) => (c === 0 ? 0 : Math.max(1, Math.round((c / Math.max(1, total)) * 5)));

function renderCal() {
  const t = maxGameToday();
  const localToday = today();
  const dow = (fromDayNum(t).getDay() - weekStart + 7) % 7;
  const start = t - dow - (WEEKS - 1) * 7;

  // Calendar filter pills
  const calFilter = $("calFilter");
  if (calFilter) {
    calFilter.innerHTML = "";
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "cal-pill" + (activeCalGame === "all" ? " active" : "");
    allBtn.textContent = "All games";
    allBtn.onclick = () => { activeCalGame = "all"; renderCal(); };
    calFilter.appendChild(allBtn);

    GAMES.forEach((g) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-pill" + (activeCalGame === String(g.bit) ? " active" : "");
      btn.textContent = g.name;
      btn.onclick = () => {
        activeCalGame = String(g.bit);
        activeStatsGame = g.bit;
        render();
      };
      calFilter.appendChild(btn);
    });
  }

  const grid = $("grid");
  const months = $("months");
  const scroller = $("scroller");
  const keepScroll = grid.childElementCount ? scroller.scrollLeft : null;
  grid.innerHTML = "";
  months.innerHTML = "";

  const isSpecific = activeCalGame !== "all";
  const selBit = isSpecific ? +activeCalGame : null;
  const selGame = isSpecific ? (GAMES.find((g) => g.bit === selBit) || { bit: selBit, name: "Game" }) : null;

  let total = 0, full = 0;
  for (let w = 0; w < WEEKS; w++) {
    const label = document.createElement("span");
    for (let i = 0; i < 7; i++) {
      const n = start + w * 7 + i;
      const d = fromDayNum(n);
      if ((d.getDate() === 1 && n <= t) || (w === 0 && i === 0 && d.getDate() < 15)) {
        label.textContent = d.toLocaleDateString(undefined, { month: "short" });
        break;
      }
    }
    months.appendChild(label);

    for (let i = 0; i < 7; i++) {
      const n = start + w * 7 + i;
      const cell = document.createElement("button");
      cell.className = "cell";
      if (n > t) { cell.classList.add("future"); cell.tabIndex = -1; grid.appendChild(cell); continue; }

      if (!isSpecific) {
        const dayGames = gamesOnDay(n);
        const c = dayGames.filter((g) => has(g.bit, n)).length;
        total += c;
        if (c && dayGames.length && c === dayGames.length) full++;
        cell.dataset.day = n;
        cell.dataset.l = level(c, dayGames.length);
        cell.setAttribute("aria-label", `${fmtDay(n)}: ${c} of ${dayGames.length}`);
      } else {
        const on = has(selBit, n);
        if (on) total++;
        const l = scoreLevelForGame(selBit, n);
        const sc = getScore(selBit, n);
        cell.dataset.day = n;
        cell.dataset.l = l;
        cell.setAttribute("aria-label", `${fmtDay(n)}: ${selGame.name} ${sc ? "score " + sc : (on ? "played" : "not played")}`);
      }

      if (n === localToday) cell.classList.add("today");
      if (n === selected) cell.classList.add("sel");
      grid.appendChild(cell);
    }
  }

  // Update stats header & legend
  if (!isSpecific) {
    $("calStats").textContent = `${total} ${total === 1 ? "game" : "games"} · ${full} full ${full === 1 ? "day" : "days"} this year`;
    if ($("legendMin")) $("legendMin").textContent = "Less";
    if ($("legendMax")) $("legendMax").textContent = "More";
  } else {
    const st = calculateGameStats(selBit);
    $("calStats").textContent = `${st.game.name} · ${st.playedCount} played · ${st.avgScore ? "Avg " + st.avgScore : "Active streak " + st.currentStreak + "d"}`;
    const isWordle = selGame.name.toLowerCase().includes("wordle");
    if ($("legendMin")) $("legendMin").textContent = isWordle ? "More tries" : "Lower";
    if ($("legendMax")) $("legendMax").textContent = isWordle ? "Fewer tries" : "Higher";
  }

  scroller.scrollLeft = keepScroll ?? scroller.scrollWidth;

  // selected day: edit what was played & scores
  $("dayLabel").textContent = selected === localToday ? "Today" : fmtDay(selected);
  const chips = $("chips");
  chips.innerHTML = "";
  const dayGames = gamesOnDay(selected);
  const visibleGames = showAllChipsForDay === selected ? GAMES : dayGames;
  for (const g of visibleGames) {
    const on = has(g.bit, selected);
    const sc = getScore(g.bit, selected);

    const grp = document.createElement("div");
    grp.className = "day-chip-group" + (on ? " on" : "");

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "chip-toggle";
    toggleBtn.textContent = g.name;
    toggleBtn.setAttribute("aria-pressed", on);
    toggleBtn.title = on ? "Mark as not played" : "Mark as played";
    toggleBtn.addEventListener("click", () => toggle(g.bit, selected));
    grp.appendChild(toggleBtn);

    const scoreBtn = document.createElement("button");
    scoreBtn.type = "button";
    scoreBtn.className = "chip-score";
    scoreBtn.textContent = sc || "+score";
    scoreBtn.title = sc ? `Score: ${sc} · Click to edit` : "Record score";
    scoreBtn.addEventListener("click", () => openScoreModal(g, selected));
    grp.appendChild(scoreBtn);

    chips.appendChild(grp);
  }
  if (visibleGames.length < GAMES.length) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "cal-pill";
    moreBtn.textContent = `+ ${GAMES.length - visibleGames.length} more`;
    moreBtn.title = "Show games not yet active on this date";
    moreBtn.onclick = () => { showAllChipsForDay = selected; renderCal(); };
    chips.appendChild(moreBtn);
  }
}

/* tooltip */
const tip = $("tip");
function showTip(cell) {
  const n = +cell.dataset.day;
  const dayGames = gamesOnDay(n);
  const c = dayGames.filter((g) => has(g.bit, n)).length;
  tip.innerHTML = "";
  const head = document.createElement("div");
  head.className = "tip-head";
  head.textContent = `${fmtDay(n, { weekday: "long", month: "short", day: "numeric" })} · ${c}/${dayGames.length}`;
  tip.appendChild(head);
  for (const g of dayGames) {
    const on = has(g.bit, n);
    const sc = getScore(g.bit, n);
    const row = document.createElement("div");
    row.className = "tip-row" + (on ? " on" : "");
    const nameEl = document.createElement("span");
    nameEl.textContent = g.name;
    row.appendChild(nameEl);
    if (sc) {
      const scoreEl = document.createElement("span");
      scoreEl.className = "tip-score";
      scoreEl.textContent = sc;
      row.appendChild(scoreEl);
    }
    tip.appendChild(row);
  }
  tip.hidden = false;
  const r = cell.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = r.left + r.width / 2 - w / 2;
  x = Math.max(8, Math.min(x, innerWidth - w - 8));
  let y = r.top - h - 8;
  if (y < 8) y = r.bottom + 8;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
const hideTip = () => { tip.hidden = true; };

$("grid").addEventListener("mouseover", (e) => {
  const cell = e.target.closest(".cell[data-day]");
  if (cell) showTip(cell);
});
$("grid").addEventListener("mouseleave", hideTip);
$("grid").addEventListener("click", (e) => {
  const cell = e.target.closest(".cell[data-day]");
  if (!cell) return;
  selected = +cell.dataset.day;
  render();
  const again = $("grid").querySelector(`[data-day="${selected}"]`);
  if (again) showTip(again); // keeps the tooltip on touch screens
});
$("scroller").addEventListener("scroll", hideTip, { passive: true });
addEventListener("scroll", hideTip, { passive: true });
document.addEventListener("click", (e) => { if (!e.target.closest(".cell")) hideTip(); });

/* toast with undo after opening a game */
let toastTimer;
function toastPlayed(g) {
  const gd = gameToday(g);
  const el = $("toast");
  $("toastText").textContent = `${g.name} marked as played`;
  $("toastPaste").hidden = false;
  $("toastScore").hidden = false;
  $("undo").hidden = false;
  el.hidden = false;
  $("toastScore").onclick = () => {
    el.hidden = true;
    openScoreModal(g, gd);
  };
  $("toastPaste").onclick = () => {
    $("toastScore").onclick();
    $("pasteScoreClipboard").click();
  };
  $("undo").onclick = () => {
    set(g.bit, gd, false);
    el.hidden = true;
  };
  clearTimeout(toastTimer);
  // the game opens in another tab, so start the countdown once you're back
  const arm = () => { toastTimer = setTimeout(() => (el.hidden = true), 6000); };
  if (document.hidden) document.addEventListener("visibilitychange", arm, { once: true });
  else arm();
}

/* ---------- game editor ---------- */
const editor = $("editor");

function renderEditor() {
  const ul = $("editList");
  ul.innerHTML = "";
  GAMES.forEach((g, i) => {
    const li = document.createElement("li");
    const text = document.createElement("div");
    text.className = "edit-text";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = g.name;
    const host = document.createElement("span");
    host.className = "blurb";
    host.textContent = hostOf(g.url);

    const resetSel = document.createElement("select");
    resetSel.className = "edit-reset-select";
    resetSel.setAttribute("aria-label", `${g.name} daily reset time`);
    const currentReset = resolveGameReset(g);
    const hasPreset = RESET_OPTIONS.some((o) => o.value === currentReset);
    const opts = hasPreset ? RESET_OPTIONS : [...RESET_OPTIONS, { value: currentReset, label: currentReset }];
    opts.forEach((o) => {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = `Resets: ${o.label}`;
      if (o.value === currentReset) opt.selected = true;
      resetSel.appendChild(opt);
    });
    resetSel.onchange = () => {
      g.reset = resetSel.value;
      gamesChanged();
    };
    text.append(name, host, resetSel);

    const up = document.createElement("button");
    up.className = "icon";
    up.ariaLabel = `Move ${g.name} up`;
    up.disabled = i === 0;
    up.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    up.onclick = () => { [GAMES[i - 1], GAMES[i]] = [GAMES[i], GAMES[i - 1]]; gamesChanged(); };

    const del = document.createElement("button");
    del.className = "remove";
    del.textContent = "Remove";
    del.onclick = () => {
      if (!del.classList.contains("armed")) { del.classList.add("armed"); del.textContent = "Sure?"; return; }
      GAMES.splice(i, 1);
      gamesChanged();
    };
    li.append(text, up, del);
    ul.appendChild(li);
  });
  const full = cfg.next >= MAX_BITS;
  $("addForm").querySelector("button").disabled = full;
  $("formNote").textContent = full ? "That's the maximum number of games." : "";
}

function gamesChanged() {
  saveGames();
  buildList();
  render();
  renderEditor();
}

$("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const name = f.name.value.trim();
  let url = f.url.value.trim();
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  try { new URL(url); } catch { $("formNote").textContent = "That link doesn't look right."; return; }
  if (!name || cfg.next >= MAX_BITS) return;
  const reset = (f.reset && f.reset.value) ? f.reset.value : "local";
  const newGame = { bit: cfg.next++, name, url, blurb: f.blurb.value.trim(), reset };
  newGame.addedDay = gameToday(newGame);
  GAMES.push(newGame);
  f.reset();
  gamesChanged();
  f.name.focus();
});

$("edit").addEventListener("click", () => { renderEditor(); editor.showModal(); });
$("emptyAdd").addEventListener("click", () => { renderEditor(); editor.showModal(); });
$("closeEditor").addEventListener("click", () => editor.close());
editor.addEventListener("click", (e) => { if (e.target === editor) editor.close(); });

/* ---------- statistics & trends section ---------- */
let activeStatsGame = (GAMES[0] && GAMES[0].bit) ?? 0;
let statsChartRange = 30; // 14, 30, or "all"

function calculateGameStats(bit) {
  const g = GAMES.find((x) => x.bit === bit) || { bit, name: "Game" };
  const allDayNums = Object.keys(scores).map(Number).sort((a, b) => a - b);
  
  const playedDays = [];
  const entries = [];
  const guessCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, X: 0 };
  let isGuessGame = false;

  for (const [dayNum, mask] of days.entries()) {
    if (mask & (1 << bit)) playedDays.push(dayNum);
  }

  for (const d of allDayNums) {
    const sc = scores[d]?.[bit];
    if (sc) {
      const ps = parseScore(sc, g.name);
      if (ps) {
        entries.push({ day: d, raw: sc, parsed: ps });
        if (ps.type === "fraction" && ps.denominator === 6) {
          isGuessGame = true;
          if (ps.isLoss) guessCounts.X++;
          else if (ps.value >= 1 && ps.value <= 6) guessCounts[ps.value]++;
        }
      }
    }
  }

  const currentStreak = streak(bit);
  
  let bestStreak = 0, run = 0, prev = -999999;
  for (const d of [...playedDays].sort((a, b) => a - b)) {
    run = (d === prev + 1) ? run + 1 : 1;
    prev = d;
    bestStreak = Math.max(bestStreak, run);
  }

  let avgScore = null;
  let bestScore = null;
  let bestScoreDay = null;
  const numValues = comparableScores(entries).filter((e) => !e.parsed.isLoss);

  if (numValues.length > 0) {
    const sum = numValues.reduce((acc, e) => acc + e.parsed.value, 0);
    const avgVal = sum / numValues.length;
    const firstType = numValues[0].parsed.type;
    const lowerIsBetter = !!numValues[0].parsed.lowerIsBetter;
    const bestEntry = numValues.reduce((best, cur) => {
      if (!best) return cur;
      return lowerIsBetter
        ? (cur.parsed.value <= best.parsed.value ? cur : best)
        : (cur.parsed.value >= best.parsed.value ? cur : best);
    }, null);
    bestScoreDay = bestEntry ? bestEntry.day : null;

    if (firstType === "fraction") {
      avgScore = `${avgVal.toFixed(1)} / ${numValues[0].parsed.denominator}`;
      bestScore = `${bestEntry.parsed.value} / ${numValues[0].parsed.denominator}`;
    } else if (firstType === "percent") {
      avgScore = `${avgVal.toFixed(1)}%`;
      bestScore = `${bestEntry.parsed.value}%`;
    } else {
      const hasDecimals = numValues.some((e) => !Number.isInteger(e.parsed.value));
      avgScore = hasDecimals ? avgVal.toFixed(1) : Math.round(avgVal).toLocaleString();
      bestScore = hasDecimals ? String(bestEntry.parsed.value) : bestEntry.parsed.value.toLocaleString();
    }
  }

  const latestEntry = entries.length ? entries[entries.length - 1] : null;

  return {
    game: g,
    playedCount: playedDays.length,
    recordedCount: entries.length,
    currentStreak,
    bestStreak,
    avgScore,
    bestScore,
    bestScoreDay,
    latestScore: latestEntry ? latestEntry.raw : null,
    entries,
    guessCounts,
    isGuessGame
  };
}

function renderStatsSection() {
  const sec = $("statsSection");
  if (!sec) return;

  if (!GAMES.some((g) => g.bit === activeStatsGame) && GAMES.length > 0) {
    activeStatsGame = GAMES[0].bit;
  }

  const pills = $("statsGamePills");
  if (pills) {
    pills.innerHTML = "";
    GAMES.forEach((g) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "stats-pill" + (activeStatsGame === g.bit ? " active" : "");
      btn.textContent = g.name;
      btn.onclick = () => {
        activeStatsGame = g.bit;
        activeCalGame = String(g.bit);
        render();
      };
      pills.appendChild(btn);
    });
  }

  const st = calculateGameStats(activeStatsGame);
  const subEl = $("statsSub");
  if (subEl) subEl.textContent = `${st.game.name} performance over time`;
  const chartTitle = $("chartTitle");
  if (chartTitle) chartTitle.textContent = `${st.game.name} score over time`;

  const rangeWrap = $("chartRange");
  if (rangeWrap) {
    for (const btn of rangeWrap.children) {
      const r = btn.dataset.range;
      btn.classList.toggle("active", String(statsChartRange) === r);
      btn.onclick = () => {
        statsChartRange = r === "all" ? "all" : +r;
        renderStatsSection();
      };
    }
  }

  const kpiGrid = $("kpiGrid");
  const isKrillionGame = st.game.name.toLowerCase().includes("krillion");
  const isFarflungGame = st.game.name.toLowerCase().includes("farflung");

  // Aggregate decoded emoji combinations for Krillion & Farflung
  let comboDays = 0;
  let totalPrompts = 0;
  let totalKrillions = 0;
  let bestDayKrillions = 0;
  const tierTotals = {};
  if (isKrillionGame || isFarflungGame) {
    for (const dayStr of Object.keys(wordleBoards)) {
      const b = wordleBoards[dayStr]?.[st.game.bit];
      if (!b || !isEmojiSequenceBoard(b)) continue;
      const dec = decodeRoundEmojis(b, st.game.name);
      if (!dec) continue;
      comboDays++;
      totalPrompts += dec.items.length;
      for (const [k, v] of Object.entries(dec.counts)) {
        tierTotals[k] = (tierTotals[k] || 0) + v;
      }
      if (isKrillionGame) {
        totalKrillions += dec.krillionHits;
        if (dec.krillionHits > bestDayKrillions) bestDayKrillions = dec.krillionHits;
      }
    }
  }

  if (kpiGrid) {
    const bestDateStr = st.bestScoreDay != null
      ? (st.bestScoreDay === gameToday(st.game)
        ? "Today"
        : fmtDay(st.bestScoreDay, fromDayNum(st.bestScoreDay).getFullYear() === new Date().getFullYear()
          ? { month: "short", day: "numeric" }
          : { month: "short", day: "numeric", year: "numeric" }))
      : "Personal record";
    const krillionCard = isKrillionGame ? `
      <div class="kpi-card krillion-highlight">
        <span class="kpi-label">🌟 1 in a Krillion</span>
        <span class="kpi-val">${totalKrillions}</span>
        <span class="kpi-sub">${comboDays ? `Best: ${bestDayKrillions} in a dive · ${Math.round((totalKrillions / Math.max(1, totalPrompts)) * 100)}%` : "Smart paste results to track"}</span>
      </div>
    ` : "";
    kpiGrid.innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Days Played</span>
        <span class="kpi-val">${st.playedCount}</span>
        <span class="kpi-sub">${st.recordedCount} with score</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Average Score</span>
        <span class="kpi-val">${st.avgScore || "—"}</span>
        <span class="kpi-sub">${st.recordedCount ? "Across recorded" : "No scores"}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Best Score</span>
        <span class="kpi-val">${st.bestScore || "—"}</span>
        <span class="kpi-sub">${bestDateStr}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Current Streak</span>
        <span class="kpi-val">${st.currentStreak}d</span>
        <span class="kpi-sub">Best: ${st.bestStreak}d</span>
      </div>
      ${krillionCard}
    `;
  }

  renderScoreChart(st);
  renderWordleStats(st.game.bit);

  // Render Krillion / Farflung tier breakdown card
  const tierCard = $("tierCard");
  const tierChart = $("tierChart");
  if (tierCard && tierChart) {
    if ((isKrillionGame || isFarflungGame) && comboDays > 0) {
      tierCard.hidden = false;
      const tiers = isKrillionGame ? KRILLION_TIERS : FARFLUNG_TIERS;
      $("tierTitle").textContent = isKrillionGame ? "Krillion rarity breakdown" : "Farflung rarity breakdown";
      $("tierSub").textContent = `${comboDays} ${comboDays === 1 ? "day" : "days"} · ${totalPrompts} rounds`;
      tierChart.innerHTML = "";
      const maxTier = Math.max(1, ...tiers.map((t) => tierTotals[t.key] || 0));
      tiers.forEach((t) => {
        const count = tierTotals[t.key] || 0;
        const pct = count ? Math.max(12, Math.round((count / maxTier) * 100)) : 0;
        const row = document.createElement("div");
        row.className = "dist-row tier-row";
        row.innerHTML = `
          <span class="tier-label">${t.short}</span>
          <div class="dist-bar-track">
            <div class="dist-bar tier-bar" data-result="${t.color}" style="width: ${count ? pct : 6}%; opacity: ${count ? 1 : 0.35};">
              ${count}
            </div>
          </div>
        `;
        tierChart.appendChild(row);
      });
    } else {
      tierCard.hidden = true;
    }
  }

  const distCard = $("distCard");
  const distChart = $("distChart");
  if (distCard && distChart) {
    if (st.isGuessGame && st.recordedCount > 0) {
      distCard.hidden = false;
      distChart.innerHTML = "";
      const maxCount = Math.max(1, ...Object.values(st.guessCounts));
      const todayScore = getScore(st.game.bit, gameToday(st.game));

      ["1", "2", "3", "4", "5", "6", "X"].forEach((tryKey) => {
        const count = st.guessCounts[tryKey] || 0;
        const pct = Math.max(10, Math.round((count / maxCount) * 100));
        const isToday = todayScore && (todayScore.startsWith(tryKey + "/") || todayScore.toUpperCase() === tryKey);

        const row = document.createElement("div");
        row.className = "dist-row";
        row.innerHTML = `
          <span class="dist-label">${tryKey}</span>
          <div class="dist-bar-track">
            <div class="dist-bar ${isToday ? 'highlight' : ''}" style="width: ${pct}%;">
              ${count}
            </div>
          </div>
        `;
        distChart.appendChild(row);
      });
    } else {
      distCard.hidden = true;
    }
  }
}

function comparableScores(entries) {
  const numeric = entries.filter(({ parsed }) => Number.isFinite(parsed.value));
  const last = numeric.at(-1)?.parsed;
  return numeric.filter(({ parsed }) => parsed.type === last.type && parsed.denominator === last.denominator);
}

function renderScoreChart(st) {
  const wrap = $("scoreChartWrap");
  if (!wrap) return;
  wrap.innerHTML = "";

  const t = Math.max(today(), gameToday(st.game));
  let entries = comparableScores(st.entries);

  if (statsChartRange === 14) {
    entries = entries.filter((e) => e.day >= t - 14);
  } else if (statsChartRange === 30) {
    entries = entries.filter((e) => e.day >= t - 30);
  }

  if (entries.length === 0) {
    wrap.innerHTML = `<div class="scores-empty">No scores recorded for this time range. Record today's score using "+ score" above to start your trend chart!</div>`;
    return;
  }

  const W = 520, H = 160;
  const pad = { top: 20, right: 24, bottom: 28, left: 38 };
  const pw = W - pad.left - pad.right;
  const ph = H - pad.top - pad.bottom;

  const firstParsed = entries[0].parsed;
  const lowerIsBetter = firstParsed.lowerIsBetter;
  const vals = entries.map((e) => e.parsed.value);

  let yMin, yMax;
  if (firstParsed.type === "fraction") {
    yMin = lowerIsBetter ? 1 : 0;
    yMax = Math.max(2, firstParsed.denominator, Math.max(...vals));
  } else if (firstParsed.type === "percent") {
    const minVal = Math.min(...vals);
    yMin = Math.max(0, Math.min(60, Math.floor(minVal / 10) * 10));
    yMax = Math.max(100, ...vals);
  } else {
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    yMin = Math.floor(minVal * 0.9);
    yMax = Math.ceil(maxVal * 1.05);
    if (yMin === yMax) { yMin -= 5; yMax += 5; }
  }

  const firstDay = entries[0].day;
  const lastDay = entries.at(-1).day;
  const points = entries.map((e) => {
    const x = firstDay === lastDay ? pad.left + pw / 2 : pad.left + ((e.day - firstDay) / (lastDay - firstDay)) * pw;
    let y;
    if (lowerIsBetter) {
      y = pad.top + ((e.parsed.value - yMin) / (yMax - yMin)) * ph;
    } else {
      y = pad.top + ph - ((e.parsed.value - yMin) / (yMax - yMin)) * ph;
    }
    return { x, y, day: e.day, raw: e.raw, val: e.parsed.value };
  });

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const defs = document.createElementNS(svgNS, "defs");
  defs.innerHTML = `
    <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--done)" stop-opacity="0.3"/>
      <stop offset="100%" stop-color="var(--done)" stop-opacity="0.0"/>
    </linearGradient>
  `;
  svg.appendChild(defs);

  const ticks = [yMin, (yMin + yMax) / 2, yMax];
  ticks.forEach((tickVal) => {
    let tickY;
    if (lowerIsBetter) {
      tickY = pad.top + ((tickVal - yMin) / (yMax - yMin)) * ph;
    } else {
      tickY = pad.top + ph - ((tickVal - yMin) / (yMax - yMin)) * ph;
    }

    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", pad.left);
    line.setAttribute("x2", pad.left + pw);
    line.setAttribute("y1", tickY);
    line.setAttribute("y2", tickY);
    line.setAttribute("stroke", "var(--line)");
    line.setAttribute("stroke-dasharray", "3,3");
    svg.appendChild(line);

    const txt = document.createElementNS(svgNS, "text");
    txt.setAttribute("x", pad.left - 6);
    txt.setAttribute("y", tickY + 3);
    txt.setAttribute("text-anchor", "end");
    txt.setAttribute("fill", "var(--muted)");
    txt.setAttribute("font-size", "10");
    txt.setAttribute("font-family", "Geist Mono, monospace");
    const labelStr = firstParsed.type === "percent" ? `${Math.round(tickVal)}%` : String(Math.round(tickVal));
    txt.textContent = labelStr;
    svg.appendChild(txt);
  });

  if (points.length >= 2) {
    const bottomY = pad.top + ph;
    const pathD = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
    const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${bottomY} L ${points[0].x.toFixed(1)} ${bottomY} Z`;

    const area = document.createElementNS(svgNS, "path");
    area.setAttribute("d", areaD);
    area.setAttribute("fill", "url(#scoreGrad)");
    svg.appendChild(area);

    const line = document.createElementNS(svgNS, "path");
    line.setAttribute("d", pathD);
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "var(--done)");
    line.setAttribute("stroke-width", "2.5");
    line.setAttribute("stroke-linecap", "round");
    line.setAttribute("stroke-linejoin", "round");
    svg.appendChild(line);
  }

  let lastLabelX = -Infinity;
  points.forEach((p, i) => {
    const isLast = i === points.length - 1;
    if (i === 0 || isLast || (p.x - lastLabelX >= 80 && points.at(-1).x - p.x >= 80)) {
      lastLabelX = p.x;
      const txt = document.createElementNS(svgNS, "text");
      txt.setAttribute("x", p.x);
      txt.setAttribute("y", H - 8);
      txt.setAttribute("text-anchor", "middle");
      txt.setAttribute("fill", "var(--muted)");
      txt.setAttribute("font-size", "10");
      txt.setAttribute("font-family", "Geist Mono, monospace");
      txt.textContent = fmtDay(p.day, { month: "short", day: "numeric" });
      svg.appendChild(txt);
    }
  });

  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  wrap.appendChild(tooltip);

  points.forEach((p) => {
    const circle = document.createElementNS(svgNS, "circle");
    circle.setAttribute("cx", p.x);
    circle.setAttribute("cy", p.y);
    circle.setAttribute("r", points.length > 25 ? "3" : "4.5");
    circle.setAttribute("fill", "var(--surface)");
    circle.setAttribute("stroke", "var(--done)");
    circle.setAttribute("stroke-width", "2");
    circle.classList.add("chart-point");

    const showTip = () => {
      tooltip.textContent = `${p.raw} · ${fmtDay(p.day, { month: "short", day: "numeric" })}`;
      tooltip.hidden = false;
      const pctX = (p.x / W) * 100;
      const pctY = (p.y / H) * 100;
      tooltip.style.left = `${pctX}%`;
      tooltip.style.top = `${pctY}%`;
    };

    circle.addEventListener("mouseenter", showTip);
    circle.addEventListener("touchstart", showTip, { passive: true });
    circle.addEventListener("click", () => {
      const g = GAMES.find((x) => x.bit === activeStatsGame);
      if (g) openScoreModal(g, p.day);
    });

    svg.appendChild(circle);
  });

  wrap.onmouseleave = () => { tooltip.hidden = true; };
  wrap.appendChild(svg);
}

/* ---------- result imports & Wordle / grid boards ---------- */
const BOARD_TILE_MAP = {
  "🟩": "g", "🟢": "g", "✅": "g",
  "🟨": "y", "🟡": "y",
  "⬛": "x", "⬜": "x", "🔲": "x", "🔳": "x", "🟫": "x", "⚫": "x", "⚪": "x",
  "🟦": "b", "🔵": "b",
  "🟧": "o", "🟠": "o",
  "🟥": "r", "🔴": "r", "❌": "r", "🌋": "r",
  "🟪": "p", "🟣": "p",
};

function extractEmojiBoard(text) {
  const lines = text.split(/\r?\n/);
  const hasStandardGreenYellow = /[🟩🟨🟢🟡]/u.test(text);
  const rawRows = [];
  for (const line of lines) {
    const cleaned = line.replace(/[\s\u200B-\u200D\uFE0E\uFE0F]/g, "");
    if (!cleaned) continue;
    const chars = Array.from(cleaned);
    if (chars.length >= 3 && chars.length <= 10 && chars.every((c) => Object.prototype.hasOwnProperty.call(BOARD_TILE_MAP, c))) {
      const mapped = chars.map((c) => {
        // High-contrast Wordle uses orange=correct, blue=misplaced when no green/yellow exist
        if (!hasStandardGreenYellow && c === "🟧") return "g";
        if (!hasStandardGreenYellow && c === "🟦") return "y";
        return BOARD_TILE_MAP[c];
      }).join("");
      rawRows.push(mapped);
    }
  }
  if (!rawRows.length) return null;
  // Keep rows matching the most common column width (handles headers/footers with stray emojis)
  const counts = new Map();
  for (const r of rawRows) counts.set(r.length, (counts.get(r.length) || 0) + 1);
  let bestLen = 0, bestCount = 0;
  for (const [len, c] of counts) {
    if (c > bestCount) { bestLen = len; bestCount = c; }
  }
  const rows = rawRows.filter((r) => r.length === bestLen);
  return rows.length >= 1 && rows.length <= 16 ? rows : null;
}

/* ---------- Krillion & Farflung emoji combination decoder ---------- */
const ROUND_EMOJI_SET = new Set([
  "🟩","🟨","🟧","🟥","🟦","🟪","⬛","⬜","🟫","🔲","🔳",
  "🟢","🟡","🟠","🔴","🔵","🟣","⚫","⚪",
  "🌟","⭐","💎","✨","👑","🏮","🦑","🐙","🐋","🐳","🦈","🐟","🐠","🐡","🦐","🦀","🫧","🌊","🤡",
  "📍","🌍","🌎","🌏","🗺","🧭","🔥","✅","❌","💥","⚡","🎯","🏆"
]);

function isEmojiSequenceBoard(rows) {
  return Array.isArray(rows) && rows.length === 1 && typeof rows[0] === "string" && rows[0].startsWith("emoji:");
}

function extractRoundEmojis(text) {
  const withoutLinks = text.replace(/(?:https?:\/\/|www\.)\S+/gi, "");
  const lines = withoutLinks.split(/\r?\n/);
  let best = null;
  for (const line of lines) {
    const cleaned = line.replace(/[\uFE0E\uFE0F\u200B-\u200D]/g, "");
    const chars = Array.from(cleaned.replace(/\s+/g, ""));
    if (!chars.length) continue;
    const emojis = chars.filter((c) => ROUND_EMOJI_SET.has(c));
    // Prefer a dedicated emoji-only row of 3–10 symbols
    if (emojis.length >= 3 && emojis.length <= 10 && emojis.length === chars.length) {
      return [`emoji:${emojis.join(",")}`];
    }
    if (emojis.length >= 4 && emojis.length <= 10 && (!best || emojis.length > best.length)) {
      best = emojis;
    }
  }
  return best ? [`emoji:${best.join(",")}`] : null;
}

const KRILLION_TIERS = [
  { key: "krillion", label: "One in a Krillion", pts: 100, color: "p", short: "🌟 One in a Krillion" },
  { key: "deepcut",  label: "Deep Cut",          pts: 85,  color: "b", short: "Deep Cut" },
  { key: "rare",     label: "Rare",              pts: 60,  color: "g", short: "Rare" },
  { key: "schooler", label: "Schooler",          pts: 30,  color: "y", short: "Schooler" },
  { key: "clever",   label: "Too Clever",        pts: 15,  color: "o", short: "🤡 Too Clever" },
  { key: "plankton", label: "Plankton",          pts: 10,  color: "c", short: "🫧 Plankton" },
  { key: "miss",     label: "Miss",              pts: 0,   color: "x", short: "Miss" },
];

const FARFLUNG_TIERS = [
  { key: "gem",      label: "Farflung Gem",    color: "p", short: "🌟 Farflung Gem" },
  { key: "elusive",  label: "Elusive",         color: "b", short: "Elusive" },
  { key: "rare",     label: "Rare",            color: "g", short: "Rare" },
  { key: "uncommon", label: "Uncommon",        color: "y", short: "Uncommon" },
  { key: "common",   label: "Common",          color: "o", short: "Common" },
  { key: "miss",     label: "Missed",          color: "x", short: "Missed" },
];

function decodeRoundEmojis(rows, gameName = "") {
  if (!isEmojiSequenceBoard(rows)) return null;
  const emojis = rows[0].slice(6).split(",").filter(Boolean);
  if (!emojis.length) return null;
  const lname = (gameName || "").toLowerCase();
  const isKrillion = lname.includes("krillion");
  const isFarflung = lname.includes("farflung");
  const hasTopPurpleOrStar = emojis.some((e) => ["🌟","💎","✨","⭐","👑","🟪","🟣"].includes(e));

  const items = emojis.map((emoji) => {
    if (isKrillion) {
      if (["🌟","💎","✨","⭐","👑","🟪","🟣"].includes(emoji)) return { emoji, tier: KRILLION_TIERS[0] }; // One in a Krillion
      if (["🏮","🐙","🐋","🐳","🟦","🔵"].includes(emoji)) return { emoji, tier: KRILLION_TIERS[1] }; // Deep Cut
      if (["🦑","🦈","🟩","🟢"].includes(emoji)) return { emoji, tier: KRILLION_TIERS[2] }; // Rare
      if (["🐟","🐠","🐡","🦐","🦀","🟨","🟡"].includes(emoji)) return { emoji, tier: KRILLION_TIERS[3] }; // Schooler
      if (["🤡","🟧","🟠"].includes(emoji)) return { emoji, tier: KRILLION_TIERS[4] }; // Too Clever
      if (["🫧","🌊","⬜","⚪"].includes(emoji)) return { emoji, tier: KRILLION_TIERS[5] }; // Plankton
      return { emoji, tier: KRILLION_TIERS[6] }; // Miss (⬛, ⚫, ❌, 🟥, 🔴)
    }
    if (isFarflung) {
      if (["🌟","💎","✨","⭐","🟪","🟣"].includes(emoji)) return { emoji, tier: FARFLUNG_TIERS[0] };
      if (!hasTopPurpleOrStar && ["🟩","🟢"].includes(emoji)) return { emoji, tier: FARFLUNG_TIERS[0] };
      if (["🟦","🔵"].includes(emoji)) return { emoji, tier: FARFLUNG_TIERS[1] };
      if (["🟩","🟢","📍","🌍","🌎","🌏"].includes(emoji)) return { emoji, tier: FARFLUNG_TIERS[2] };
      if (["🟨","🟡"].includes(emoji)) return { emoji, tier: FARFLUNG_TIERS[3] };
      if (["🟧","🟠","🟥","🔴","⬜","⚪"].includes(emoji)) return { emoji, tier: FARFLUNG_TIERS[4] };
      return { emoji, tier: FARFLUNG_TIERS[5] };
    }
    return { emoji, tier: { key: "other", label: "Round", color: "g", short: "Round" } };
  });

  const counts = {};
  let estimatedPts = 0;
  for (const it of items) {
    counts[it.tier.key] = (counts[it.tier.key] || 0) + 1;
    if (typeof it.tier.pts === "number") estimatedPts += it.tier.pts;
  }
  return {
    emojis,
    items,
    counts,
    estimatedPts,
    tiers: isKrillion ? KRILLION_TIERS : isFarflung ? FARFLUNG_TIERS : [],
    krillionHits: isKrillion ? (counts.krillion || 0) : 0,
  };
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectGameFromText(text, gamesList = GAMES) {
  const lower = text.toLowerCase();
  const withoutLinks = text.replace(/(?:https?:\/\/|www\.)\S+/gi, "");
  const firstLines = withoutLinks.split(/\r?\n/).slice(0, 4).join("\n");

  // 1. Check URL / hostname match first (most specific)
  for (const g of gamesList) {
    const host = hostOf(g.url || "").toLowerCase();
    if (host && host.length >= 4 && lower.includes(host)) return g;
  }
  // 2. Check game name at start of lines or as word boundary in first lines
  const sorted = [...gamesList].sort((a, b) => b.name.length - a.name.length);
  for (const g of sorted) {
    const nm = g.name.trim();
    if (nm.length < 3) continue;
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(nm)}(?:$|[^a-z0-9])`, "i");
    if (re.test(firstLines)) return g;
  }
  return null;
}

function parseSharedResult(game, input) {
  const text = (input || "").trim().replace(/[\uFE0E\uFE0F]/g, "");
  if (!text) return null;
  const name = (game?.name || "").trim().toLowerCase();
  const host = hostOf(game?.url || "").toLowerCase();

  const scoreNumber = String.raw`(?:\d{1,3}(?:[, '\u00a0\u202f]\d{3})+|\d+)(?:\.\d+)?`;
  const plainScore = new RegExp(`^(?:${scoreNumber}\\s*%?|(?:[1-9]\\d*|X)\\s*\\/\\s*(?:[1-9]\\d*|∞)|\\d+\\s*\\/\\s*\\d+)$`, "i");
  const normalize = (score) => score.toUpperCase().replace(/[, '\u00a0\u202f]/g, "");

  if (plainScore.test(text)) return { score: normalize(text), board: null };

  // Check if pasted text clearly belongs to another game in the user's library
  const detected = detectGameFromText(text, GAMES);
  if (detected && game && detected.bit !== game.bit) {
    const alt = parseSharedResult(detected, text);
    if (alt && alt.score) {
      return { wrongGame: detected, score: alt.score, board: alt.board || null };
    }
    return null;
  }

  const withoutLinks = text.replace(/(?:https?:\/\/|www\.)\S+/gi, "");
  const lines = withoutLinks.split(/\r?\n/);
  const isKrillionOrFarflung = name === "krillion" || name === "farflung";
  const board = (isKrillionOrFarflung && extractRoundEmojis(text)) || extractEmojiBoard(text);

  // 0. GeoGrid (3x3 country grid with rarity score, e.g. "GeoGrid #840\nScore: 42.5\n🟩🟩🟩...")
  if (/geogrid/i.test(name) || /\bgeogrid\b/i.test(text) || /geogridgame\.com/i.test(text)) {
    const ggScore = withoutLinks.match(/\b(?:score|rarity(?:\s+score)?)\s*[:=·]\s*(\d+(?:\.\d+)?)/i);
    if (ggScore) {
      return { score: ggScore[1], board };
    }
    const ggFrac = withoutLinks.match(/\b([0-9])\s*\/\s*9\b/);
    if (ggFrac) {
      return { score: `${ggFrac[1]}/9`, board };
    }
  }

  // 0b. Krillion (take score directly from pasted text: pts, N/700, depth m, labelled score, or standalone number)
  if (name === "krillion") {
    const kPts = withoutLinks.match(new RegExp(`(?:^|[^\\w#.,/-])(${scoreNumber})\\s*(?:points?|pts\\.?)(?![\\w/])`, "i"));
    if (kPts) return { score: normalize(kPts[1]), board };
    const kFrac = withoutLinks.match(new RegExp(`(?:^|[^\\w#.,/-])(${scoreNumber})\\s*(?:/|out of)\\s*(${scoreNumber})(?![\\w.,/])`, "i"));
    if (kFrac && +normalize(kFrac[2]) > 0 && +normalize(kFrac[1]) <= +normalize(kFrac[2])) {
      return { score: `${normalize(kFrac[1])}/${normalize(kFrac[2])}`, board };
    }
    const kDepth = withoutLinks.match(new RegExp(`(?:depth\\s*[:=·]\\s*)?(${scoreNumber})\\s*m(?:et(?:er|re)s?)?\\b`, "i"));
    if (kDepth) return { score: normalize(kDepth[1]), board };
    const kLabel = withoutLinks.match(new RegExp(`\\b(?:score|depth|total)\\s*[:=·]\\s*(${scoreNumber})`, "i"));
    if (kLabel) return { score: normalize(kLabel[1]), board };
    for (const line of lines) {
      const stripped = line.replace(/#\d+/g, "").trim();
      const numOnly = stripped.match(new RegExp(`(?:^|[^\\w#.,/-])(${scoreNumber})(?:$|[^\\w.,/-])`));
      if (numOnly && !/krillion/i.test(stripped)) {
        return { score: normalize(numOnly[1]), board };
      }
    }
    return null;
  }

  // 1. Classic Wordle / Hardle / Worldle / Nerdle / Bandle / Kabloom / Phoodle / Tradle / etc. fraction header:
  //    e.g. "Wordle 1,234 3/6*", "Hardle #42 4/8", "Kabloom #90 5/7", "Cosmillion 585/700", "Absurdle 4/∞"
  const guessFracRe = /(?:^|[\s:–—-])((?:\d{1,3}(?:,\d{3})+|\d+)|X)\s*\/\s*((?:\d{1,3}(?:,\d{3})+|[1-9]\d*)|∞)\*?(?=[\s.,)!?(*]|$)/i;
  for (const line of lines.slice(0, 6)) {
    // Skip date-like strings such as 12/04/2026
    const noDates = line.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, "");
    const m = noDates.match(guessFracRe);
    if (m) {
      const tries = normalize(m[1]);
      const max = m[2] === "∞" ? "∞" : normalize(m[2]);
      const maxNum = max === "∞" ? 99 : parseInt(max, 10);
      const tryNum = tries === "X" ? maxNum : parseInt(tries, 10);
      if (maxNum > 0 && (tries === "X" || tryNum <= maxNum || max === "∞")) {
        return { score: `${tries}/${max}`, board };
      }
    }
  }

  // 2. Connections (NYT): 4-column colored rows (🟨🟩🟦🟪)
  if (/connections/i.test(name) || /connections/i.test(text)) {
    if (board && board.every((r) => r.length === 4)) {
      const solvedGroups = board.filter((r) => /^([gybp])\1{3}$/.test(r)).length;
      const mistakes = board.length - solvedGroups;
      if (solvedGroups === 4) {
        return { score: `${mistakes === 0 ? "4/4" : `4/4 (${mistakes}m)`}`, board };
      }
      return { score: `${solvedGroups}/4`, board };
    }
  }

  // 3. Framed single-row emoji format: "🎥 🟥 🟥 🟩 ⬛ ⬛ ⬛"
  if (/framed/i.test(name) || /🎥|🎬/.test(text)) {
    const framedRow = Array.from(text).filter((c) => c === "🟥" || c === "🟩" || c === "⬛" || c === "⬜");
    if (framedRow.length >= 3 && framedRow.length <= 8) {
      const winIdx = framedRow.indexOf("🟩");
      const score = winIdx >= 0 ? `${winIdx + 1}/${framedRow.length}` : `X/${framedRow.length}`;
      return { score, board: null };
    }
  }

  // 4. Quordle / Octordle keycap numbers (e.g. 3️⃣ 5️⃣ 4️⃣ 6️⃣ or 🟥 for miss)
  if (/quordle|octordle|dordle/i.test(name) || /quordle|octordle|dordle/i.test(text)) {
    const keycaps = text.match(/[1-9]\u20E3|🔟|🟥/gu);
    if (keycaps && keycaps.length >= 2) {
      const solved = keycaps.filter((k) => k !== "🟥").length;
      return { score: `${solved}/${keycaps.length}`, board: null };
    }
  }

  // 5. Strands hints count (🔵🟡💡)
  if (/strands/i.test(name) || /strands/i.test(text)) {
    const hints = (text.match(/💡/gu) || []).length;
    if (/[🔵🟡]/u.test(text)) {
      return { score: hints === 0 ? "0 hints" : `${hints} hint${hints === 1 ? "" : "s"}`, board: null };
    }
  }

  // 6. Globle / Contexto / Semantle / Hardle / Peakle / Clueffy "N guesses" / "N steps" / "N clues" / "= N"
  const guessesRe = /\b(\d+)\s*(?:guesses|tries|attempts|steps|climbs?|clues|rounds?)\b/i;
  const guessesMatch = withoutLinks.match(guessesRe);
  if (guessesMatch) {
    return { score: guessesMatch[1], board };
  }
  const equalsGuess = withoutLinks.match(/[⬜🟨🟧🟥🟩🟢🟡🔴⚫⚪]\s*=\s*(\d+)\b/u);
  if (equalsGuess) {
    return { score: equalsGuess[1], board };
  }

  // 7. Known unit / total / labelled formats (Krillion, Farflung, Plain, Chartered, Uncommet, Cosmillion, Stranded, Clueffy, Chainle, Peakle, TimeGuessr, Chronophoto, etc.)
  const knownUnits = {
    krillion: "points?|pts\\.?",
    uncommet: "points?|pts\\.?|km|ly|light[- ]?years?",
    cosmillion: "points?|pts\\.?|km|ly|light[- ]?years?",
    stranded: "points?|pts\\.?|km|ly|light[- ]?years?",
    clueffy: "points?|pts\\.?|m|km",
    chainle: "points?|pts\\.?",
    peakle: "steps|m|met(?:er|re)s?|ft|feet",
    farflung: "km|kilomet(?:er|re)s?",
    plain: "m|met(?:er|re)s?",
    chartered: "points?|pts\\.?",
    timeguessr: "points?|pts\\.?",
    chronophoto: "points?|pts\\.?",
  };
  const unitPat = knownUnits[name] || "points?|pts\\.?|km|kilomet(?:er|re)s?|m|met(?:er|re)s?|ft|mi";
  const unitRe = new RegExp(`(?:^|[^\\w#.,/-])(${scoreNumber})\\s*(?:${unitPat})(?![\\w/])`, "i");
  const totalRe = new RegExp(`(?:^|[^\\w#.,/-])(${scoreNumber})\\s*(?:/|out of)\\s*(${scoreNumber})(?![\\w.,/])`, "i");
  const labelledRe = new RegExp(`\\b(?:score|total|points|altitude|height|distance|accuracy|result|rarity|climb)\\s*[:=·]\\s*(${scoreNumber})(\\s*%)?`, "i");
  const pctRe = new RegExp(`(?:^|[^\\w#.,/-])(${scoreNumber})\\s*%`, "i");

  for (const line of lines) {
    const match = line.match(totalRe);
    if (match && +normalize(match[2]) > 0 && +normalize(match[1]) <= +normalize(match[2])) {
      return { score: `${normalize(match[1])}/${normalize(match[2])}`, board };
    }
    const measured = line.match(unitRe);
    if (measured) return { score: normalize(measured[1]), board };
    const marked = line.match(labelledRe);
    if (marked) return { score: normalize(marked[1]) + (marked[2] ? "%" : ""), board };
  }
  for (const line of lines) {
    const pct = line.match(pctRe);
    if (pct) return { score: `${normalize(pct[1])}%`, board };
  }

  // 7b. Emoji-prefixed metric fallback (e.g. "🚀 640", "⛰️ 12", "🏆 2,450") when text mentions the game
  const mentionsGame = (name.length >= 3 && new RegExp(`\\b${escapeRegExp(name)}\\b`, "i").test(text)) ||
    (host.length >= 4 && text.toLowerCase().includes(host));
  if (mentionsGame) {
    const emojiMetric = withoutLinks.match(new RegExp(`[🚀⛰🏔🌋🏆⭐🎯👽🛸🔥]\\s*(${scoreNumber})\\b`, "u"));
    if (emojiMetric) return { score: normalize(emojiMetric[1]), board };
  }

  // 8. Emoji-grid-only fallback (e.g. Hardle or any Wordle clone where only the grid or title + grid is copied)
  if (board && !isEmojiSequenceBoard(board) && board.length >= 1) {
    const lastRow = board[board.length - 1];
    const allCorrect = /^g+$/.test(lastRow);
    const maxTries = Math.max(6, board.length);
    const score = allCorrect
      ? `${board.length}/${maxTries}`
      : (board.length >= 6 ? `X/${maxTries}` : `${board.length}/${maxTries}`);
    return { score, board };
  }

  // 9. Standalone score line if text mentions game name or host
  const standalone = lines.map((line) => line.trim()).filter((line) => plainScore.test(line));
  if (mentionsGame && standalone.length === 1) {
    return { score: normalize(standalone[0]), board: null };
  }

  return null;
}

const wordleTileNames = {
  g: "Correct",
  y: "Misplaced",
  x: "Absent",
  b: "Blue",
  o: "Orange",
  r: "Red",
  p: "Purple",
};

function renderWordleBoard(container, rows, compact = false, gameName = "") {
  container.replaceChildren();
  if (isEmojiSequenceBoard(rows)) {
    const decoded = decodeRoundEmojis(rows, gameName);
    if (!decoded) return;
    const strip = document.createElement("div");
    strip.className = "emoji-combo-strip" + (compact ? " compact" : "");
    decoded.items.forEach((it, idx) => {
      const chip = document.createElement("span");
      chip.className = "emoji-combo-chip";
      chip.dataset.result = it.tier.color;
      chip.title = `#${idx + 1}: ${it.tier.label}`;
      chip.textContent = it.emoji;
      strip.appendChild(chip);
    });
    container.appendChild(strip);
    if (!compact && decoded.tiers.length) {
      const summary = document.createElement("div");
      summary.className = "wordle-legend";
      for (const t of decoded.tiers) {
        const cnt = decoded.counts[t.key] || 0;
        if (!cnt) continue;
        const item = document.createElement("span");
        item.dataset.result = t.color;
        item.textContent = `${cnt}× ${t.label}`;
        summary.append(item);
      }
      container.appendChild(summary);
    }
    return;
  }
  if (!Array.isArray(rows) || !rows.length || rows.some((row) => !/^[gyxborp]{3,10}$/.test(row))) return;
  const cols = rows[0].length;
  const board = document.createElement("div");
  board.className = "wordle-board" + (compact ? " compact" : "");
  const tileSize = compact
    ? (cols <= 5 ? "16px" : "13px")
    : (cols <= 5 ? "clamp(22px, 7vw, 36px)" : "clamp(16px, 5vw, 28px)");
  board.style.gridTemplateColumns = compact
    ? `repeat(${cols}, ${tileSize})`
    : `1.5rem repeat(${cols}, ${tileSize})`;
  board.setAttribute("role", "img");
  board.setAttribute("aria-label", rows.map((row, i) =>
    `Guess ${i + 1}: ${Array.from(row, (cell) => wordleTileNames[cell] || cell).join(", ")}`
  ).join("; "));
  const usedColors = new Set();
  rows.forEach((row, i) => {
    if (!compact) {
      const number = document.createElement("span");
      number.className = "wordle-guess";
      number.textContent = i + 1;
      board.append(number);
    }
    for (const cell of row) {
      usedColors.add(cell);
      const tile = document.createElement("span");
      tile.className = "wordle-tile";
      tile.dataset.result = cell;
      tile.title = wordleTileNames[cell] || "";
      board.append(tile);
    }
  });
  if (compact) {
    container.append(board);
    return;
  }
  const legend = document.createElement("div");
  legend.className = "wordle-legend";
  for (const [result, label] of Object.entries(wordleTileNames)) {
    if (!usedColors.has(result)) continue;
    const item = document.createElement("span");
    item.dataset.result = result;
    item.textContent = label;
    legend.append(item);
  }
  container.append(board, legend);
}

function renderWordleStats(bit) {
  const card = $("wordleCard");
  const select = $("wordleDate");
  const titleEl = card.querySelector(".chart-title");
  const game = GAMES.find((g) => g.bit === bit);
  const gName = game ? game.name : "Wordle";
  if (titleEl) {
    const ln = gName.toLowerCase();
    titleEl.textContent = ln.includes("krillion") ? "Krillion dive combinations"
      : ln.includes("farflung") ? "Farflung expedition combinations"
      : `${gName} boards`;
  }
  const previous = select.value;
  const dates = Object.keys(wordleBoards).filter((day) => wordleBoards[day]?.[bit])
    .map(Number).sort((a, b) => b - a);
  card.hidden = dates.length === 0;
  if (card.hidden) return;
  select.replaceChildren(...dates.map((day) => new Option(
    `${fmtDay(day, { year: "numeric", month: "short", day: "numeric" })} · ${getScore(bit, day)}`, day
  )));
  if (dates.includes(Number(previous))) select.value = previous;
  select.onchange = () => renderWordleBoard($("wordleStatsBoard"), wordleBoards[select.value]?.[bit], false, gName);
  select.onchange();
}

/* ---------- score modal ---------- */
const scoreModal = $("scoreModal");
let currentScoreGame = null;
let currentScoreDay = null;
let importedScore = null;

function openScoreModal(game, day) {
  currentScoreGame = game;
  currentScoreDay = day;
  $("scoreTitle").textContent = `${game.name} score`;
  const gd = gameToday(game);
  $("scoreDate").textContent = day === gd
    ? (day === today() ? `Today · ${fmtDay(day)}` : `Active puzzle · ${fmtDay(day)}`)
    : fmtDay(day);
  const currentVal = getScore(game.bit, day);
  $("scoreInput").value = currentVal;
  $("shareInput").value = "";
  $("pastePanel").hidden = true;
  $("pasteStatus").textContent = "";
  importedScore = null;
  renderWordleBoard($("scoreWordleBoard"), wordleBoards[day]?.[game.bit], false, game.name);
  $("clearScore").hidden = !currentVal;

  const quick = $("scoreQuick");
  quick.innerHTML = "";
  let presets = [];
  const lname = game.name.toLowerCase();
  if (/(?:wordle|hardle|worldle|nerdle|framed|bandle|phoodle|tradle|flagdle|flagle|costcodle|heardle)/i.test(lname)) {
    presets = ["1/6", "2/6", "3/6", "4/6", "5/6", "6/6", "X/6"];
  }

  presets.forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-chip";
    btn.textContent = p;
    btn.onclick = () => {
      $("scoreInput").value = p;
      setScore(currentScoreGame.bit, currentScoreDay, p);
      scoreModal.close();
    };
    quick.appendChild(btn);
  });

  scoreModal.showModal();
  $("scoreInput").focus();
}

$("scoreForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!currentScoreGame) return;
  const val = $("scoreInput").value.trim();
  const board = importedScore?.score === val ? importedScore.board : null;
  setScore(currentScoreGame.bit, currentScoreDay, val, board);
  scoreModal.close();
});

function previewScoreImport(text) {
  const field = $("scoreInput");
  const previous = importedScore;
  importedScore = parseSharedResult(currentScoreGame, text);
  const status = $("pasteStatus");
  status.replaceChildren();
  if (!importedScore) {
    if (previous?.score === field.value) field.value = getScore(currentScoreGame.bit, currentScoreDay);
    status.textContent = text.trim() ? "No score found for this game. Paste a full result or enter the score above." : "";
    renderWordleBoard($("scoreWordleBoard"), wordleBoards[currentScoreDay]?.[currentScoreGame.bit], false, currentScoreGame.name);
    return;
  }
  if (importedScore.wrongGame) {
    const target = importedScore.wrongGame;
    const detectedResult = { score: importedScore.score, board: importedScore.board };
    importedScore = null;
    status.append(`Looks like ${target.name} (${detectedResult.score}). `);
    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "inline-link-btn";
    switchBtn.textContent = `Save to ${target.name}`;
    switchBtn.onclick = () => {
      setScore(target.bit, currentScoreDay, detectedResult.score, detectedResult.board);
      scoreModal.close();
      showToastMessage(`Saved ${detectedResult.score} to ${target.name}`);
    };
    status.append(switchBtn);
    renderWordleBoard($("scoreWordleBoard"), detectedResult.board, false, target.name);
    return;
  }
  field.value = importedScore.score;
  const decoded = isEmojiSequenceBoard(importedScore.board) ? decodeRoundEmojis(importedScore.board, currentScoreGame.name) : null;
  const krillionTag = decoded && decoded.krillionHits ? ` · ${decoded.krillionHits}× 🌟 1 in a Krillion` : "";
  status.textContent = `Found ${importedScore.score}${krillionTag}${!krillionTag && importedScore.board ? " + combo" : ""}. Select Save to record it for ${fmtDay(currentScoreDay)}.`;
  renderWordleBoard($("scoreWordleBoard"), importedScore.board, false, currentScoreGame.name);
}

function showToastMessage(msg) {
  const el = $("toast");
  $("toastText").textContent = msg;
  $("toastPaste").hidden = true;
  $("toastScore").hidden = true;
  $("undo").hidden = true;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
    $("toastPaste").hidden = false;
    $("toastScore").hidden = false;
    $("undo").hidden = false;
  }, 3200);
}

$("shareInput").addEventListener("input", (event) => previewScoreImport(event.target.value));

$("scoreInput").addEventListener("paste", (event) => {
  const text = event.clipboardData?.getData("text/plain");
  if (!text || (!/\r?\n/.test(text) && !parseSharedResult(currentScoreGame, text))) return;
  event.preventDefault();
  $("pastePanel").hidden = false;
  $("shareInput").value = text;
  previewScoreImport(text);
});

$("pasteScoreClipboard").addEventListener("click", async () => {
  const input = $("shareInput");
  const game = currentScoreGame;
  const day = currentScoreDay;
  $("pastePanel").hidden = false;
  input.focus();
  let text = "";
  try {
    text = typeof NATIVE?.readClipboard === "function"
      ? NATIVE.readClipboard() : await navigator.clipboard?.readText();
  } catch {}
  if (!scoreModal.open || currentScoreGame !== game || currentScoreDay !== day || !text) return;
  input.value = text;
  previewScoreImport(text);
});

$("clearScore").addEventListener("click", () => {
  if (!currentScoreGame) return;
  setScore(currentScoreGame.bit, currentScoreDay, "");
  scoreModal.close();
});
$("cancelScore").addEventListener("click", () => scoreModal.close());
$("closeScore").addEventListener("click", () => scoreModal.close());
scoreModal.addEventListener("click", (e) => { if (e.target === scoreModal) scoreModal.close(); });

/* ---------- scores log modal ---------- */
const scoresLogModal = $("scoresLogModal");
let activeScoresFilter = "all";

function openScoresLog() {
  renderScoresLog();
  scoresLogModal.showModal();
}

function renderScoresLog() {
  const filterWrap = $("scoresFilter");
  filterWrap.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "filter-pill" + (activeScoresFilter === "all" ? " active" : "");
  allBtn.textContent = "All games";
  allBtn.onclick = () => { activeScoresFilter = "all"; renderScoresLog(); };
  filterWrap.appendChild(allBtn);

  GAMES.forEach((g) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "filter-pill" + (activeScoresFilter === String(g.bit) ? " active" : "");
    btn.textContent = g.name;
    btn.onclick = () => { activeScoresFilter = String(g.bit); renderScoresLog(); };
    filterWrap.appendChild(btn);
  });

  // Collect all recorded scores sorted by day descending
  const entries = [];
  const dayKeys = Object.keys(scores).map(Number).sort((a, b) => b - a);
  for (const d of dayKeys) {
    const dayScores = scores[d] || {};
    for (const [bitStr, scoreVal] of Object.entries(dayScores)) {
      const bit = +bitStr;
      if (activeScoresFilter !== "all" && activeScoresFilter !== String(bit)) continue;
      const game = GAMES.find((g) => g.bit === bit) || { bit, name: `Game #${bit}` };
      entries.push({ day: d, bit, game, score: scoreVal });
    }
  }

  // Summary statistics
  const summary = $("scoresSummary");
  if (entries.length > 0) {
    summary.hidden = false;
    summary.innerHTML = "";

    const totalStat = document.createElement("div");
    totalStat.className = "summary-stat";
    totalStat.innerHTML = `<span class="stat-label">Recorded</span><span class="stat-val">${entries.length}</span>`;
    summary.appendChild(totalStat);

    // If filtering a single game or all, check if numeric / fraction
    const guesses = [];
    const nums = [];
    entries.forEach((e) => {
      const m = e.score.match(/^(\d+)\/(\d+)$/);
      if (m) {
        guesses.push(+m[1]);
      } else {
        const num = parseFloat(e.score.replace(/[^0-9.-]/g, ""));
        if (!isNaN(num)) nums.push(num);
      }
    });

    if (guesses.length >= 2) {
      const avg = (guesses.reduce((a, b) => a + b, 0) / guesses.length).toFixed(1);
      const best = Math.min(...guesses);
      const statEl = document.createElement("div");
      statEl.className = "summary-stat";
      statEl.innerHTML = `<span class="stat-label">Avg tries</span><span class="stat-val">${avg}</span>`;
      summary.appendChild(statEl);

      const bestEl = document.createElement("div");
      bestEl.className = "summary-stat";
      bestEl.innerHTML = `<span class="stat-label">Best</span><span class="stat-val">${best}</span>`;
      summary.appendChild(bestEl);
    } else if (nums.length >= 2 && activeScoresFilter !== "all") {
      const avg = Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
      const max = Math.max(...nums);
      const statEl = document.createElement("div");
      statEl.className = "summary-stat";
      statEl.innerHTML = `<span class="stat-label">Average</span><span class="stat-val">${avg}</span>`;
      summary.appendChild(statEl);

      const maxEl = document.createElement("div");
      maxEl.className = "summary-stat";
      maxEl.innerHTML = `<span class="stat-label">Best</span><span class="stat-val">${max}</span>`;
      summary.appendChild(maxEl);
    }
  } else {
    summary.hidden = true;
  }

  const listEl = $("scoresList");
  listEl.innerHTML = "";
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "scores-empty";
    empty.textContent = "No scores recorded yet. Click '+ score' on any game to record one.";
    listEl.appendChild(empty);
    return;
  }

  entries.forEach((item) => {
    const row = document.createElement("div");
    row.className = "score-row";
    row.title = "Click to edit score";

    const left = document.createElement("div");
    left.className = "score-row-left";

    const gameName = document.createElement("span");
    gameName.className = "score-row-game";
    gameName.textContent = item.game.name;

    const dateStr = document.createElement("span");
    dateStr.className = "score-row-date";
    dateStr.textContent = item.day === gameToday(item.game) ? `Today · ${fmtDay(item.day)}` : fmtDay(item.day);

    left.append(gameName, dateStr);

    const val = document.createElement("span");
    val.className = "score-row-val";
    val.textContent = item.score;

    row.append(left, val);
    row.onclick = () => {
      scoresLogModal.close();
      openScoreModal(item.game, item.day);
    };
    listEl.appendChild(row);
  });
}

$("viewScores").addEventListener("click", openScoresLog);
$("closeScoresLog").addEventListener("click", () => scoresLogModal.close());
scoresLogModal.addEventListener("click", (e) => { if (e.target === scoresLogModal) scoresLogModal.close(); });

/* ---------- share card modal ---------- */
const shareModal = $("shareModal");
let shareMode = "all"; // "all" or String(game.bit)
let shareDay = today();
let shareUseActiveDay = true;
let shareFeedbackTimer = null;
const shareDayFor = (g) => (shareUseActiveDay ? gameToday(g) : shareDay);

const SHARE_TILE_COLORS = {
  g: "#538d4e",
  y: "#b59f3b",
  x: "#5a5d61",
  b: "#4f8ef7",
  o: "#e07a32",
  r: "#d64545",
  p: "#9b59b6",
};
const SHARE_TILE_EMOJIS = {
  g: "🟩",
  y: "🟨",
  x: "⬛",
  b: "🟦",
  o: "🟧",
  r: "🟥",
  p: "🟪",
};

function showShareFeedback(msg) {
  const el = $("shareFeedback");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(shareFeedbackTimer);
  shareFeedbackTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function renderShareCardCanvas() {
  const canvas = $("shareCanvas");
  if (!canvas) return;
  const dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const bg = dark ? "#121215" : "#f6f5f2";
  const surface = dark ? "#1b1b1f" : "#ffffff";
  const line = dark ? "#2c2c32" : "#e5e2dc";
  const text = dark ? "#eceae4" : "#16161a";
  const muted = dark ? "#85858d" : "#787880";
  const done = dark ? "#4cc38a" : "#2f9e62";
  const doneSoft = dark ? "rgba(76, 195, 138, 0.16)" : "rgba(47, 158, 98, 0.12)";

  const dpr = 2;
  const W = 440;
  const pad = 28;
  const dateStr = fmtDay(shareDay, { weekday: "short", month: "short", day: "numeric" });

  let H = 260;
  let singleGame = null;
  let board = null;
  if (shareMode === "all") {
    const shareGames = shareUseActiveDay ? GAMES : gamesOnDay(shareDay);
    const rows = Math.max(1, shareGames.length);
    H = 128 + rows * 44 + 42;
  } else {
    singleGame = GAMES.find((g) => String(g.bit) === shareMode) || GAMES[0];
    const sd = singleGame ? shareDayFor(singleGame) : shareDay;
    board = singleGame ? wordleBoards[sd]?.[singleGame.bit] : null;
    const boardH = Array.isArray(board) && board.length ? board.length * 32 + 24 : 0;
    H = 200 + boardH;
  }

  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  // Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  drawRoundedRect(ctx, 12, 12, W - 24, H - 24, 16);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (shareMode === "all") {
    const shareGames = shareUseActiveDay ? GAMES : gamesOnDay(shareDay);
    const playedCnt = shareGames.filter((g) => has(g.bit, shareDayFor(g))).length;
    const totalCnt = shareGames.length;

    // Header
    ctx.fillStyle = text;
    ctx.font = '600 22px "Geist", system-ui, -apple-system, sans-serif';
    ctx.fillText("Dailies", pad, 50);

    ctx.fillStyle = muted;
    ctx.font = '400 13px "Geist", system-ui, -apple-system, sans-serif';
    ctx.fillText(dateStr, pad, 70);

    // Count pill on top right
    const countText = `${playedCnt}/${totalCnt}`;
    ctx.font = '600 13px "Geist Mono", monospace';
    const cw = ctx.measureText(countText).width + 20;
    drawRoundedRect(ctx, W - pad - cw, 34, cw, 28, 8);
    ctx.fillStyle = playedCnt === totalCnt && totalCnt > 0 ? doneSoft : bg;
    ctx.fill();
    ctx.strokeStyle = playedCnt === totalCnt && totalCnt > 0 ? done : line;
    ctx.stroke();
    ctx.fillStyle = playedCnt === totalCnt && totalCnt > 0 ? done : text;
    ctx.fillText(countText, W - pad - cw + 10, 52);

    // Progress bar
    const barY = 86;
    const barW = W - pad * 2;
    drawRoundedRect(ctx, pad, barY, barW, 4, 2);
    ctx.fillStyle = line;
    ctx.fill();
    if (totalCnt > 0 && playedCnt > 0) {
      drawRoundedRect(ctx, pad, barY, Math.max(6, (playedCnt / totalCnt) * barW), 4, 2);
      ctx.fillStyle = done;
      ctx.fill();
    }

    // Game rows
    let y = 108;
    shareGames.forEach((g) => {
      const sd = shareDayFor(g);
      const isPlayed = has(g.bit, sd);
      const sc = getScore(g.bit, sd);
      const st = streak(g.bit);

      drawRoundedRect(ctx, pad, y, W - pad * 2, 36, 9);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = isPlayed ? (dark ? "rgba(76, 195, 138, 0.35)" : "rgba(47, 158, 98, 0.3)") : line;
      ctx.stroke();

      // Status circle
      ctx.beginPath();
      ctx.arc(pad + 18, y + 18, 6, 0, Math.PI * 2);
      if (isPlayed) {
        ctx.fillStyle = done;
        ctx.fill();
      } else {
        ctx.strokeStyle = muted;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      // Game name
      ctx.fillStyle = isPlayed ? text : muted;
      ctx.font = '500 14px "Geist", system-ui, -apple-system, sans-serif';
      ctx.fillText(g.name, pad + 34, y + 23);

      // Right side: score badge + streak
      let rightX = W - pad - 10;
      const badgeText = sc || (isPlayed ? "✓" : "—");
      ctx.font = '600 12px "Geist Mono", monospace';
      const bw = ctx.measureText(badgeText).width + 16;
      drawRoundedRect(ctx, rightX - bw, y + 7, bw, 22, 6);
      ctx.fillStyle = sc ? doneSoft : surface;
      ctx.fill();
      ctx.strokeStyle = sc ? done : line;
      ctx.stroke();
      ctx.fillStyle = sc ? done : (isPlayed ? done : muted);
      ctx.fillText(badgeText, rightX - bw + 8, y + 22);
      rightX -= bw + 8;

      if (st > 1) {
        const stText = `${st}d`;
        ctx.fillStyle = muted;
        ctx.font = '500 11px "Geist Mono", monospace';
        const sw = ctx.measureText(stText).width;
        ctx.fillText(stText, rightX - sw, y + 22);
      }

      y += 44;
    });
  } else if (singleGame) {
    const sd = shareDayFor(singleGame);
    const isPlayed = has(singleGame.bit, sd);
    const sc = getScore(singleGame.bit, sd);
    const st = streak(singleGame.bit);

    // Header
    ctx.fillStyle = text;
    ctx.font = '600 22px "Geist", system-ui, -apple-system, sans-serif';
    ctx.fillText(singleGame.name, pad, 52);

    ctx.fillStyle = muted;
    ctx.font = '400 13px "Geist", system-ui, -apple-system, sans-serif';
    ctx.fillText(dateStr, pad, 72);

    if (st > 1) {
      const stText = `${st}d streak`;
      ctx.font = '500 12px "Geist Mono", monospace';
      const sw = ctx.measureText(stText).width + 18;
      drawRoundedRect(ctx, W - pad - sw, 36, sw, 26, 8);
      ctx.fillStyle = doneSoft;
      ctx.fill();
      ctx.fillStyle = done;
      ctx.fillText(stText, W - pad - sw + 9, 53);
    }

    // Main score display
    const mainVal = sc || (isPlayed ? "Played ✓" : "Not played");
    ctx.fillStyle = sc || isPlayed ? done : muted;
    ctx.font = '600 36px "Geist Mono", monospace';
    const mw = ctx.measureText(mainVal).width;
    ctx.fillText(mainVal, (W - mw) / 2, 128);

    // Optional board grid
    if (Array.isArray(board) && board.length) {
      const cols = board[0].length;
      const tile = cols <= 5 ? 26 : 20;
      const gap = 5;
      const gridW = cols * tile + (cols - 1) * gap;
      const startX = (W - gridW) / 2;
      let rowY = 152;
      board.forEach((row) => {
        for (let c = 0; c < row.length; c++) {
          drawRoundedRect(ctx, startX + c * (tile + gap), rowY, tile, tile, 5);
          ctx.fillStyle = SHARE_TILE_COLORS[row[c]] || SHARE_TILE_COLORS.x;
          ctx.fill();
        }
        rowY += tile + gap;
      });
    }
  }

  // Footer branding
  ctx.fillStyle = muted;
  ctx.font = '400 11px "Geist Mono", monospace';
  const footLeft = currentUser ? `@${currentUser.username}` : "dailies";
  ctx.fillText(footLeft, pad, H - 24);
  const footRight = "dailies.okoloki.com";
  const frw = ctx.measureText(footRight).width;
  ctx.fillText(footRight, W - pad - frw, H - 24);
}

function buildShareText() {
  const dateStr = fmtDay(shareDay, { month: "short", day: "numeric" });
  if (shareMode === "all") {
    const shareGames = shareUseActiveDay ? GAMES : gamesOnDay(shareDay);
    const playedCnt = shareGames.filter((g) => has(g.bit, shareDayFor(g))).length;
    const lines = [`Dailies · ${dateStr} (${playedCnt}/${shareGames.length})`];
    shareGames.forEach((g) => {
      const sd = shareDayFor(g);
      const isPlayed = has(g.bit, sd);
      const sc = getScore(g.bit, sd);
      const mark = isPlayed ? "✅" : "⬜";
      lines.push(`${mark} ${g.name}${sc ? `: ${sc}` : ""}`);
    });
    return lines.join("\n");
  }
  const g = GAMES.find((x) => String(x.bit) === shareMode) || GAMES[0];
  if (!g) return "";
  const sd = shareDayFor(g);
  const sc = getScore(g.bit, sd);
  const board = wordleBoards[sd]?.[g.bit];
  const gDateStr = fmtDay(sd, { month: "short", day: "numeric" });
  const lines = [`${g.name} · ${gDateStr}${sc ? ` · ${sc}` : ""}`];
  if (Array.isArray(board) && board.length) {
    lines.push("");
    board.forEach((row) => {
      lines.push(Array.from(row, (c) => SHARE_TILE_EMOJIS[c] || "⬛").join(""));
    });
  }
  return lines.join("\n");
}

function renderShareFilter() {
  const wrap = $("shareFilter");
  if (!wrap) return;
  wrap.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "share-pill" + (shareMode === "all" ? " active" : "");
  allBtn.textContent = "All games";
  allBtn.onclick = () => { shareMode = "all"; renderShareFilter(); renderShareCardCanvas(); };
  wrap.appendChild(allBtn);

  GAMES.forEach((g) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "share-pill" + (shareMode === String(g.bit) ? " active" : "");
    btn.textContent = g.name;
    btn.onclick = () => { shareMode = String(g.bit); renderShareFilter(); renderShareCardCanvas(); };
    wrap.appendChild(btn);
  });
}

function openShareModal(mode = "all", day = today(), useActiveDay = false) {
  shareMode = mode;
  shareDay = day;
  shareUseActiveDay = useActiveDay;
  $("shareSubtitle").textContent = useActiveDay || day === today() ? `Today · ${fmtDay(day)}` : fmtDay(day);
  $("shareFeedback").hidden = true;
  renderShareFilter();
  renderShareCardCanvas();
  shareModal.showModal();
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
}

if ($("shareBtn")) {
  $("shareBtn").addEventListener("click", () => openShareModal("all", today(), true));
}
if ($("scoreShareCard")) {
  $("scoreShareCard").addEventListener("click", () => {
    if (!currentScoreGame) return;
    const g = currentScoreGame;
    const d = currentScoreDay;
    scoreModal.close();
    openShareModal(String(g.bit), d);
  });
}
if ($("closeShare")) {
  $("closeShare").addEventListener("click", () => shareModal.close());
}
if (shareModal) {
  shareModal.addEventListener("click", (e) => { if (e.target === shareModal) shareModal.close(); });
}

if ($("copyGraphicBtn")) {
  $("copyGraphicBtn").addEventListener("click", async () => {
    const canvas = $("shareCanvas");
    if (NATIVE && typeof NATIVE.shareImage === "function") {
      NATIVE.shareImage(canvas.toDataURL("image/png"), buildShareText());
      showShareFeedback("Opened Android share sheet.");
      return;
    }
    try {
      const blob = await canvasToBlob(canvas);
      if (blob && navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        showShareFeedback("Image copied to clipboard!");
        return;
      }
    } catch {}
    const ok = await copyClipboardText(buildShareText());
    showShareFeedback(ok ? "Image copy unavailable — copied text instead." : "Use Save image or Share… instead.");
  });
}

if ($("copyShareTextBtn")) {
  $("copyShareTextBtn").addEventListener("click", async () => {
    const ok = await copyClipboardText(buildShareText());
    showShareFeedback(ok ? "Text copied to clipboard!" : "Could not copy text.");
  });
}

if ($("nativeShareBtn")) {
  $("nativeShareBtn").addEventListener("click", async () => {
    const canvas = $("shareCanvas");
    const text = buildShareText();
    if (NATIVE && typeof NATIVE.shareImage === "function") {
      NATIVE.shareImage(canvas.toDataURL("image/png"), text);
      return;
    }
    try {
      const blob = await canvasToBlob(canvas);
      const file = blob ? new File([blob], "dailies.png", { type: "image/png" }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "Dailies", text });
        return;
      }
      if (navigator.share) {
        await navigator.share({ title: "Dailies", text });
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
    const ok = await copyClipboardText(text);
    showShareFeedback(ok ? "Copied share text to clipboard!" : "Sharing not supported in this browser.");
  });
}

if ($("downloadGraphicBtn")) {
  $("downloadGraphicBtn").addEventListener("click", () => {
    const canvas = $("shareCanvas");
    if (NATIVE && typeof NATIVE.shareImage === "function") {
      NATIVE.shareImage(canvas.toDataURL("image/png"), buildShareText());
      return;
    }
    const d = fromDayNum(shareDay);
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `dailies-${stamp}.png`;
    a.click();
    showShareFeedback("Saved PNG image.");
  });
}

/* ---------- glue ---------- */
let activeTab = "today";

function render() {
  renderList();
  renderCal();
  renderStatsSection();
  if (typeof renderBrowse === "function" && activeTab === "browse") renderBrowse();
}

function openGame(g) {
  if (NATIVE) NATIVE.open(g.url);
  else window.open(g.url, "_blank", "noopener,noreferrer");
  const gd = gameToday(g);
  const was = has(g.bit, gd);
  set(g.bit, gd, true);
  if (!was) toastPlayed(g);
}

$("next").addEventListener("click", () => {
  const g = GAMES.find((g) => !has(g.bit, gameToday(g)));
  if (g) openGame(g);
});

document.addEventListener("keydown", (e) => {
  if (activeTab !== "today") return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest("input, textarea, select, dialog")) return;
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= Math.min(9, GAMES.length)) openGame(GAMES[n - 1]);
  else if (e.key.toLowerCase() === "n") $("next").click();
});

// pick up changes from other tabs and roll over whenever any game's reset boundary passes
let lastDay = today();
let lastDaySig = currentDaySignature();
function refresh() {
  days = load();
  scores = loadScores();
  const fresh = loadGames();
  if (JSON.stringify(fresh) !== JSON.stringify(cfg)) { cfg = fresh; GAMES = cfg.games; buildList(); }
  const curToday = today();
  const curSig = currentDaySignature();
  if (curToday !== lastDay || curSig !== lastDaySig) {
    if (selected === lastDay) selected = curToday;
    lastDay = curToday;
    lastDaySig = curSig;
  }
  render();
  if (typeof syncOnRefresh === "function") syncOnRefresh();
}
window.dailiesRefresh = refresh;
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(refresh, 60_000);

// offer the Android app to Android browsers (not inside the app itself)
if (!NATIVE && /Android/i.test(navigator.userAgent)) $("android").hidden = false;
if (NATIVE) document.documentElement.classList.add("native");

/* ---------- background sync ---------- */
const DEFAULT_SYNC_SERVER = "https://dailies.okoloki.com";
const SYNC_LS = "dailies:sync";
const isSameOriginBackend =
  !NATIVE &&
  (location.protocol === "http:" || location.protocol === "https:") &&
  location.hostname !== "lenni707.github.io";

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
let syncTimer = null;
let syncInFlight = false;
let lastSyncedSnapshot = "";
syncReady = true;

function apiBase() {
  if (isSameOriginBackend) return "";
  return (syncCfg.serverUrl || DEFAULT_SYNC_SERVER).replace(/\/+$/, "");
}

function localSnapshotObj() {
  return {
    progress: encode(days),
    games: JSON.stringify(cfg),
    scores: JSON.stringify({ ...scores, wordle: wordleBoards }),
  };
}

function localSnapshotKey() {
  const s = localSnapshotObj();
  return `${s.progress}|${s.games}|${s.scores}`;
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

function setSyncIndicator(state) {
  const dot = $("syncDot");
  const label = $("accountBtnLabel");
  if (!dot || !label) return;
  if (currentUser) {
    dot.hidden = false;
    dot.className = "sync-dot" + (state === "syncing" ? " syncing" : state === "error" ? " error" : "");
    label.textContent = currentUser.username;
  } else {
    dot.hidden = true;
    label.textContent = "Account";
  }
}

function applyRemoteState(data) {
  if (!data) return;
  let changed = false;
  suppressSyncPush = true;
  try {
    if (typeof data.games === "string" && data.games.trim()) {
      try {
        const parsedGames = JSON.parse(data.games);
        if (Array.isArray(parsedGames.games) && JSON.stringify(parsedGames) !== JSON.stringify(cfg)) {
          cfg = parsedGames;
          GAMES = cfg.games;
          saveGames();
          buildList();
          changed = true;
        }
      } catch {}
    }
    if (typeof data.progress === "string") {
      const remoteDays = decode(data.progress);
      if (encode(remoteDays) !== encode(days)) {
        days = remoteDays;
        save(days);
        changed = true;
      }
    }
    if (typeof data.scores === "string" && data.scores.trim()) {
      try {
        const parsed = JSON.parse(data.scores);
        if (parsed && typeof parsed === "object") {
          const { wordle = {}, ...dayScores } = parsed;
          const nextJson = JSON.stringify({ ...dayScores, wordle: wordle || {} });
          const curJson = JSON.stringify({ ...scores, wordle: wordleBoards });
          if (nextJson !== curJson) {
            scores = dayScores;
            wordleBoards = wordle && typeof wordle === "object" ? wordle : {};
            saveScores();
            changed = true;
          }
        }
      } catch {}
    }
    lastSyncedSnapshot = localSnapshotKey();
  } finally {
    suppressSyncPush = false;
  }
  backfillAddedDays();
  if (changed) render();
}

function scheduleSyncPush() {
  if (!currentUser) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncPush(false); }, 450);
}

async function syncPush(merge = false) {
  if (!currentUser || syncInFlight) return;
  syncInFlight = true;
  setSyncIndicator("syncing");
  try {
    const snap = localSnapshotObj();
    const res = await apiFetch("/api/sync", {
      method: "PUT",
      body: JSON.stringify({
        progress: snap.progress,
        games: snap.games,
        scores: snap.scores,
        merge,
      }),
    });
    applyRemoteState(res);
    setSyncIndicator("ok");
  } catch (err) {
    if (err.status === 401) {
      currentUser = null;
      saveSyncConfig({ ...syncCfg, token: "", username: "" });
      setSyncIndicator("off");
    } else {
      setSyncIndicator("error");
    }
  } finally {
    syncInFlight = false;
  }
}

async function syncPull() {
  if (!currentUser || syncInFlight) return;
  syncInFlight = true;
  setSyncIndicator("syncing");
  try {
    const res = await apiFetch("/api/sync", { method: "GET" });
    applyRemoteState(res);
    setSyncIndicator("ok");
  } catch (err) {
    if (err.status === 401) {
      currentUser = null;
      saveSyncConfig({ ...syncCfg, token: "", username: "" });
      setSyncIndicator("off");
    } else {
      setSyncIndicator("error");
    }
  } finally {
    syncInFlight = false;
  }
}

function syncOnRefresh() {
  if (!currentUser) return;
  if (lastSyncedSnapshot && localSnapshotKey() !== lastSyncedSnapshot) {
    syncPush(true);
  } else {
    syncPull();
  }
}

async function initSync() {
  setSyncIndicator(currentUser ? "syncing" : "off");
  if (!isSameOriginBackend && !syncCfg.token) return;
  try {
    const me = await apiFetch("/api/auth/me", { method: "GET" });
    if (me && me.user) {
      currentUser = me.user;
      if (syncCfg.username !== me.user.username) {
        saveSyncConfig({ ...syncCfg, username: me.user.username });
      }
      setSyncIndicator("syncing");
      const hasLocal = days.size > 0 || Object.keys(scores).length > 0;
      if (hasLocal) await syncPush(true);
      else await syncPull();
    } else {
      currentUser = null;
      if (syncCfg.token || syncCfg.username) {
        saveSyncConfig({ ...syncCfg, token: "", username: "" });
      }
      setSyncIndicator("off");
    }
  } catch {
    if (currentUser) setSyncIndicator("error");
  }
  if (activeTab === "groups") renderGroupsTab();
}

/* ---------- tabs navigation ---------- */
function setActiveTab(tab) {
  if (!["today", "browse", "groups"].includes(tab)) tab = "today";
  activeTab = tab;
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const on = btn.dataset.tab === tab;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== tab;
  });
  if (tab === "browse") renderBrowse();
  if (tab === "groups") renderGroupsTab();
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    setActiveTab(btn.dataset.tab);
    if (location.hash !== `#${btn.dataset.tab}`) {
      history.replaceState(null, "", `#${btn.dataset.tab}`);
    }
  });
});

if ($("emptyBrowse")) {
  $("emptyBrowse").addEventListener("click", () => setActiveTab("browse"));
}

/* ---------- global smart paste ---------- */
async function readClipboardText() {
  try {
    if (typeof NATIVE?.readClipboard === "function") return NATIVE.readClipboard() || "";
    if (navigator.clipboard?.readText) return (await navigator.clipboard.readText()) || "";
  } catch {}
  return "";
}

async function copyClipboardText(text) {
  if (typeof NATIVE?.copyClipboard === "function") {
    try { NATIVE.copyClipboard(text); return true; } catch {}
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  return false;
}

if ($("globalSmartPaste")) {
  $("globalSmartPaste").addEventListener("click", async () => {
    const text = await readClipboardText();
    if (!text.trim()) {
      const target = GAMES.find((g) => !getScore(g.bit, gameToday(g))) || GAMES[0];
      if (!target) { showToastMessage("Add a game first."); return; }
      openScoreModal(target, gameToday(target));
      $("pastePanel").hidden = false;
      $("shareInput").focus();
      $("pasteStatus").textContent = "Paste your copied game result here.";
      return;
    }
    const detected = detectGameFromText(text, GAMES);
    if (detected) {
      openScoreModal(detected, gameToday(detected));
      $("pastePanel").hidden = false;
      $("shareInput").value = text;
      previewScoreImport(text);
      return;
    }
    // Try matching against every game in library (e.g. grid-only Wordle/Hardle paste)
    const fallback = GAMES.find((g) => {
      const r = parseSharedResult(g, text);
      return r && !r.wrongGame && r.score;
    });
    if (fallback) {
      openScoreModal(fallback, gameToday(fallback));
      $("pastePanel").hidden = false;
      $("shareInput").value = text;
      previewScoreImport(text);
      return;
    }
    showToastMessage("Couldn't detect a game in your clipboard. Open a game's +score to paste manually.");
  });
}

/* ---------- browse game library ---------- */
let browseCategory = "All";
let browseQuery = "";

function normalizeGameUrl(url) {
  return (url || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
}

function findInLibrary(item) {
  const itemHost = hostOf(item.url).toLowerCase();
  const itemUrl = normalizeGameUrl(item.url);
  const itemName = item.name.trim().toLowerCase();
  return GAMES.find((g) => {
    const gUrl = normalizeGameUrl(g.url);
    const gName = g.name.trim().toLowerCase();
    return gUrl === itemUrl || gName === itemName || (itemHost && hostOf(g.url).toLowerCase() === itemHost && gName === itemName);
  });
}

function addCatalogGame(item) {
  if (findInLibrary(item)) return;
  if (cfg.next >= MAX_BITS) {
    showToastMessage(`Library full (max ${MAX_BITS} games).`);
    return;
  }
  const added = {
    bit: cfg.next++,
    name: item.name,
    url: item.url,
    blurb: item.blurb || "",
    reset: item.reset || "local",
  };
  added.addedDay = gameToday(added);
  GAMES.push(added);
  gamesChanged();
  renderBrowse();
  showToastMessage(`Added ${item.name} to your library`);
}

function removeCatalogGame(item) {
  const existing = findInLibrary(item);
  if (!existing) return;
  const idx = GAMES.indexOf(existing);
  if (idx >= 0) {
    GAMES.splice(idx, 1);
    gamesChanged();
    renderBrowse();
    showToastMessage(`Removed ${item.name} from your library`);
  }
}

function renderBrowse() {
  const catalog = Array.isArray(window.GAME_CATALOG) ? window.GAME_CATALOG : [];
  const catsWrap = $("browseCategories");
  const grid = $("browseGrid");
  if (!catsWrap || !grid) return;

  const categories = ["All", ...new Set(catalog.map((g) => g.category))];
  catsWrap.innerHTML = "";
  categories.forEach((cat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "filter-pill" + (browseCategory === cat ? " active" : "");
    btn.textContent = cat;
    btn.onclick = () => { browseCategory = cat; renderBrowse(); };
    catsWrap.appendChild(btn);
  });

  const q = browseQuery.trim().toLowerCase();
  const filtered = catalog.filter((item) => {
    if (browseCategory !== "All" && item.category !== browseCategory) return false;
    if (!q) return true;
    return item.name.toLowerCase().includes(q) ||
      item.blurb.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      hostOf(item.url).toLowerCase().includes(q);
  });

  if ($("browseSub")) {
    $("browseSub").textContent = `${GAMES.length} in your library · ${catalog.length} curated games`;
  }

  grid.innerHTML = "";
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "scores-empty";
    empty.textContent = "No games match that search. Use '+ Custom' to add any daily game URL.";
    grid.appendChild(empty);
    return;
  }

  filtered.forEach((item) => {
    const inLib = !!findInLibrary(item);
    const card = document.createElement("div");
    card.className = "browse-card" + (inLib ? " added" : "");

    const info = document.createElement("a");
    info.className = "browse-card-info";
    info.href = item.url;
    info.target = "_blank";
    info.rel = "noopener noreferrer";
    if (NATIVE) {
      info.addEventListener("click", (e) => { e.preventDefault(); NATIVE.open(item.url); });
    }

    const titleRow = document.createElement("div");
    titleRow.className = "browse-card-title";
    const nameEl = document.createElement("span");
    nameEl.className = "name";
    nameEl.textContent = item.name;
    const catEl = document.createElement("span");
    catEl.className = "browse-tag";
    catEl.textContent = item.category;
    titleRow.append(nameEl, catEl);
    if (item.smartPaste) {
      const sp = document.createElement("span");
      sp.className = "browse-tag smart";
      sp.textContent = "Smart paste";
      titleRow.appendChild(sp);
    }

    const blurbEl = document.createElement("p");
    blurbEl.className = "browse-blurb";
    blurbEl.textContent = item.blurb;

    const hostEl = document.createElement("span");
    hostEl.className = "browse-host";
    hostEl.textContent = `${hostOf(item.url)} ↗`;

    info.append(titleRow, blurbEl, hostEl);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = inLib ? "ghost browse-toggle-btn in-lib" : "primary browse-toggle-btn";
    btn.textContent = inLib ? "Added ✓" : "+ Add";
    btn.title = inLib ? `Remove ${item.name} from your library` : `Add ${item.name} to your library`;
    btn.onclick = () => {
      if (inLib) removeCatalogGame(item);
      else addCatalogGame(item);
    };

    card.append(info, btn);
    grid.appendChild(card);
  });
}

if ($("browseSearch")) {
  $("browseSearch").addEventListener("input", (e) => {
    browseQuery = e.target.value;
    renderBrowse();
  });
}
if ($("browseCustomBtn")) {
  $("browseCustomBtn").addEventListener("click", () => {
    renderEditor();
    editor.showModal();
  });
}

/* ---------- groups & friend scores ---------- */
let userGroups = [];
let activeGroupId = null;
let groupViewDay = today();
let groupViewMode = "game"; // "game" | "member"
let groupScoresData = null;
let groupsLoadedOnce = false;

function renderGroupsTab() {
  const signedOut = $("groupsSignedOut");
  const signedIn = $("groupsSignedIn");
  if (!signedOut || !signedIn) return;
  if (!currentUser) {
    signedOut.hidden = false;
    signedIn.hidden = true;
    return;
  }
  signedOut.hidden = true;
  signedIn.hidden = false;
  if (!groupsLoadedOnce) {
    loadGroups();
  } else {
    renderGroupTabs();
    if (activeGroupId) loadGroupScores();
  }
}

async function loadGroups() {
  if (!currentUser) return;
  try {
    const res = await apiFetch("/api/groups", { method: "GET" });
    userGroups = Array.isArray(res.groups) ? res.groups : [];
    groupsLoadedOnce = true;
    if (!userGroups.some((g) => g.id === activeGroupId)) {
      activeGroupId = userGroups[0] ? userGroups[0].id : null;
    }
    renderGroupTabs();
    if (activeGroupId) {
      await loadGroupScores();
    } else {
      $("groupsEmpty").hidden = false;
      $("groupDetail").hidden = true;
    }
  } catch (err) {
    if (err.status === 401) {
      currentUser = null;
      renderGroupsTab();
    } else {
      $("groupScoresBody").innerHTML = `<div class="scores-empty">Could not load groups: ${err.message}</div>`;
    }
  }
}

function renderGroupTabs() {
  const wrap = $("groupTabs");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!userGroups.length) {
    $("groupsEmpty").hidden = false;
    $("groupDetail").hidden = true;
    return;
  }
  $("groupsEmpty").hidden = true;
  $("groupDetail").hidden = false;
  userGroups.forEach((g) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "filter-pill" + (g.id === activeGroupId ? " active" : "");
    btn.textContent = `${g.name} (${g.member_count})`;
    btn.onclick = () => {
      activeGroupId = g.id;
      renderGroupTabs();
      loadGroupScores();
    };
    wrap.appendChild(btn);
  });
}

async function loadGroupScores() {
  if (!currentUser || !activeGroupId) return;
  const body = $("groupScoresBody");
  body.innerHTML = `<div class="scores-empty">Loading scores…</div>`;
  updateGroupDayNav();
  try {
    const res = await apiFetch(`/api/groups/${activeGroupId}/scores?day=${groupViewDay}`, { method: "GET" });
    groupScoresData = res;
    renderGroupDetail();
  } catch (err) {
    body.innerHTML = `<div class="scores-empty">Could not load group scores: ${err.message}</div>`;
  }
}

function updateGroupDayNav() {
  const t = today();
  const maxT = maxGameToday();
  $("groupDayLabel").textContent = groupViewDay === t ? "Today" : groupViewDay === t - 1 ? "Yesterday" : fmtDay(groupViewDay);
  $("groupNextDay").disabled = groupViewDay >= maxT;
  $("groupTodayBtn").hidden = groupViewDay === t;
}

function compareScoresForRank(a, b, gameName) {
  if (a.score && !b.score) return -1;
  if (!a.score && b.score) return 1;
  if (a.played && !b.played) return -1;
  if (!a.played && b.played) return 1;
  if (a.score && b.score) {
    const pa = parseScore(a.score, gameName);
    const pb = parseScore(b.score, gameName);
    if (pa && pb && pa.value !== null && pb.value !== null && pa.type === pb.type) {
      if (pa.lowerIsBetter) return pa.value - pb.value;
      return pb.value - pa.value;
    }
  }
  return a.username.localeCompare(b.username);
}

function renderGroupDetail() {
  if (!groupScoresData) return;
  const { group, members } = groupScoresData;
  $("activeGroupName").textContent = group.name;
  $("activeGroupMembers").textContent = `${group.member_count} ${group.member_count === 1 ? "member" : "members"} · ${group.members.map((m) => m.username).join(", ")}`;
  $("activeGroupCode").textContent = group.invite_code;
  const leaveBtn = $("leaveGroupBtn");
  leaveBtn.textContent = group.is_owner && group.member_count === 1 ? "Delete" : "Leave";
  leaveBtn.classList.remove("armed");

  updateGroupDayNav();
  document.querySelectorAll("[data-gview]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.gview === groupViewMode);
  });

  const body = $("groupScoresBody");
  body.innerHTML = "";

  if (groupViewMode === "game") {
    renderGroupByGame(body, members);
  } else {
    renderGroupByMember(body, members);
  }
}

function renderGroupByGame(body, members) {
  // Collect all unique games across group members, keyed by lowercase name
  const gameMap = new Map();
  for (const m of members) {
    for (const g of m.games) {
      const key = g.name.trim().toLowerCase();
      if (!gameMap.has(key)) {
        gameMap.set(key, { name: g.name, host: g.host, url: g.url, entries: [] });
      }
      gameMap.get(key).entries.push({
        userId: m.id,
        username: m.username,
        is_me: m.is_me,
        played: g.played,
        score: g.score,
        board: g.board,
        streak: g.streak,
      });
    }
  }

  const myGameNames = new Set(GAMES.map((g) => g.name.trim().toLowerCase()));
  const sortedGames = [...gameMap.values()].sort((a, b) => {
    const aPlayed = a.entries.filter((e) => e.played).length;
    const bPlayed = b.entries.filter((e) => e.played).length;
    if (bPlayed !== aPlayed) return bPlayed - aPlayed;
    const aMine = myGameNames.has(a.name.trim().toLowerCase()) ? 1 : 0;
    const bMine = myGameNames.has(b.name.trim().toLowerCase()) ? 1 : 0;
    if (bMine !== aMine) return bMine - aMine;
    return b.entries.length - a.entries.length;
  });

  if (!sortedGames.length) {
    body.innerHTML = `<div class="scores-empty">No games found for this group yet.</div>`;
    return;
  }

  sortedGames.forEach((gameGroup) => {
    const card = document.createElement("div");
    card.className = "group-game-card";

    const head = document.createElement("div");
    head.className = "group-game-head";
    const title = gameGroup.url ? document.createElement("a") : document.createElement("span");
    title.className = "group-game-name";
    title.textContent = gameGroup.name;
    if (gameGroup.url) {
      title.href = gameGroup.url;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
      if (NATIVE) {
        title.addEventListener("click", (e) => { e.preventDefault(); NATIVE.open(gameGroup.url); });
      }
    }
    const playedCnt = gameGroup.entries.filter((e) => e.played).length;
    const sub = document.createElement("span");
    sub.className = "group-game-sub";
    sub.textContent = `${playedCnt}/${gameGroup.entries.length} played`;
    head.append(title, sub);
    card.appendChild(head);

    const rowsWrap = document.createElement("div");
    rowsWrap.className = "group-score-rows";

    const sortedEntries = [...gameGroup.entries].sort((a, b) => compareScoresForRank(a, b, gameGroup.name));
    sortedEntries.forEach((entry) => {
      const rowWrap = document.createElement("div");
      rowWrap.className = "group-score-entry";

      const row = document.createElement("div");
      row.className = "group-score-row" + (entry.is_me ? " is-me" : "") + (!entry.played ? " not-played" : "");

      const userSpan = document.createElement("span");
      userSpan.className = "group-user";
      userSpan.textContent = entry.is_me ? `${entry.username} (you)` : entry.username;

      const right = document.createElement("div");
      right.className = "group-row-right";

      if (entry.streak > 1) {
        const st = document.createElement("span");
        st.className = "streak";
        st.textContent = `${entry.streak}d`;
        right.appendChild(st);
      }

      if (entry.score) {
        const pill = document.createElement(entry.board ? "button" : "span");
        if (entry.board) pill.type = "button";
        pill.className = "group-score-badge has-score" + (entry.board ? " has-board" : "");
        pill.textContent = entry.board ? `${entry.score} ▦` : entry.score;
        if (entry.board) {
          pill.title = "Toggle board preview";
          const boardBox = document.createElement("div");
          boardBox.className = "group-board-preview";
          boardBox.hidden = true;
          renderWordleBoard(boardBox, entry.board, true, gameGroup.name);
          pill.onclick = () => { boardBox.hidden = !boardBox.hidden; };
          rowWrap.append(row, boardBox);
        }
        right.appendChild(pill);
      } else if (entry.played) {
        const pill = document.createElement("span");
        pill.className = "group-score-badge played";
        pill.textContent = "Played ✓";
        right.appendChild(pill);
      } else {
        const pill = document.createElement("span");
        pill.className = "group-score-badge pending";
        pill.textContent = "—";
        right.appendChild(pill);
      }

      row.append(userSpan, right);
      if (!rowWrap.firstChild) rowWrap.appendChild(row);
      rowsWrap.appendChild(rowWrap);
    });

    card.appendChild(rowsWrap);
    body.appendChild(card);
  });
}

function renderGroupByMember(body, members) {
  const sorted = [...members].sort((a, b) => b.played_count - a.played_count || a.username.localeCompare(b.username));
  sorted.forEach((m) => {
    const card = document.createElement("div");
    card.className = "group-game-card";

    const head = document.createElement("div");
    head.className = "group-game-head";
    const title = document.createElement("span");
    title.className = "group-game-name";
    title.textContent = m.is_me ? `${m.username} (you)` : m.username;
    const sub = document.createElement("span");
    sub.className = "group-game-sub";
    sub.textContent = `${m.played_count}/${m.total_games} played`;
    head.append(title, sub);
    card.appendChild(head);

    const chips = document.createElement("div");
    chips.className = "group-member-chips";
    m.games.forEach((g) => {
      const chip = document.createElement("span");
      chip.className = "group-member-chip" + (g.score ? " has-score" : g.played ? " played" : "");
      chip.textContent = g.score ? `${g.name}: ${g.score}` : g.played ? `${g.name} ✓` : g.name;
      chips.appendChild(chip);
    });
    card.appendChild(chips);
    body.appendChild(card);
  });
}

if ($("toggleCreateGroupBtn")) {
  $("toggleCreateGroupBtn").addEventListener("click", () => {
    $("joinGroupForm").hidden = true;
    $("createGroupForm").hidden = !$("createGroupForm").hidden;
    if (!$("createGroupForm").hidden) $("createGroupName").focus();
  });
}
if ($("cancelCreateGroup")) {
  $("cancelCreateGroup").addEventListener("click", () => { $("createGroupForm").hidden = true; });
}
if ($("toggleJoinGroupBtn")) {
  $("toggleJoinGroupBtn").addEventListener("click", () => {
    $("createGroupForm").hidden = true;
    $("joinGroupForm").hidden = !$("joinGroupForm").hidden;
    if (!$("joinGroupForm").hidden) $("joinGroupCode").focus();
  });
}
if ($("cancelJoinGroup")) {
  $("cancelJoinGroup").addEventListener("click", () => { $("joinGroupForm").hidden = true; });
}

if ($("createGroupForm")) {
  $("createGroupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = $("createGroupNote");
    const name = $("createGroupName").value.trim();
    if (!name) return;
    note.textContent = "Creating…";
    try {
      const res = await apiFetch("/api/groups", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      $("createGroupName").value = "";
      $("createGroupForm").hidden = true;
      note.textContent = "";
      activeGroupId = res.group.id;
      await loadGroups();
      showToastMessage(`Created "${res.group.name}" · Code: ${res.group.invite_code}`);
    } catch (err) {
      note.textContent = err.message || "Could not create group.";
    }
  });
}

if ($("joinGroupForm")) {
  $("joinGroupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const note = $("joinGroupNote");
    const invite_code = $("joinGroupCode").value.trim();
    if (!invite_code) return;
    note.textContent = "Joining…";
    try {
      const res = await apiFetch("/api/groups/join", {
        method: "POST",
        body: JSON.stringify({ invite_code }),
      });
      $("joinGroupCode").value = "";
      $("joinGroupForm").hidden = true;
      note.textContent = "";
      activeGroupId = res.group.id;
      await loadGroups();
      showToastMessage(`Joined "${res.group.name}"`);
    } catch (err) {
      note.textContent = err.message || "Could not join group.";
    }
  });
}

if ($("copyInviteBtn")) {
  $("copyInviteBtn").addEventListener("click", async () => {
    const code = $("activeGroupCode").textContent.trim();
    if (!code) return;
    const ok = await copyClipboardText(code);
    showToastMessage(ok ? `Copied invite code ${code}` : `Invite code: ${code}`);
  });
}

if ($("leaveGroupBtn")) {
  $("leaveGroupBtn").addEventListener("click", async () => {
    const btn = $("leaveGroupBtn");
    if (!activeGroupId) return;
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed");
      btn.textContent = "Sure?";
      return;
    }
    try {
      await apiFetch(`/api/groups/${activeGroupId}/leave`, { method: "DELETE" });
      activeGroupId = null;
      await loadGroups();
      showToastMessage("Left group");
    } catch (err) {
      showToastMessage(err.message || "Could not leave group");
    }
  });
}

if ($("groupPrevDay")) {
  $("groupPrevDay").addEventListener("click", () => { groupViewDay--; loadGroupScores(); });
}
if ($("groupNextDay")) {
  $("groupNextDay").addEventListener("click", () => {
    if (groupViewDay < maxGameToday()) { groupViewDay++; loadGroupScores(); }
  });
}
if ($("groupTodayBtn")) {
  $("groupTodayBtn").addEventListener("click", () => { groupViewDay = today(); loadGroupScores(); });
}
if ($("refreshGroupBtn")) {
  $("refreshGroupBtn").addEventListener("click", () => loadGroupScores());
}
document.querySelectorAll("[data-gview]").forEach((btn) => {
  btn.addEventListener("click", () => {
    groupViewMode = btn.dataset.gview;
    renderGroupDetail();
  });
});

// Restore tab from URL hash if present
if (location.hash === "#browse") setActiveTab("browse");
else if (location.hash === "#groups") setActiveTab("groups");

/* ---------- Android in-app update popup ---------- */
const UPDATE_DISMISSED_LS = "dailies:dismissedUpdateCode";
let pendingUpdateInfo = null;

function initAndroidUpdateCheck() {
  if (!NATIVE || typeof NATIVE.checkForUpdate !== "function") return;
  const modal = $("updateModal");
  if (!modal) return;

  window.dailiesUpdateResult = (info) => {
    if (!info || info.error || !info.updateAvailable) return;
    const dismissed = Number(localStorage.getItem(UPDATE_DISMISSED_LS) || 0);
    if (dismissed >= info.latestCode) return;
    pendingUpdateInfo = info;
    $("updateVersionSubtitle").textContent = `v${info.currentVersion} → v${info.latestVersion}`;
    $("updateModalNotes").textContent = info.notes || "A newer version of the Dailies Android app is ready to install.";
    $("updateModalStatus").textContent = "";
    $("modalUpdateProgress").hidden = true;
    $("modalUpdateFill").style.width = "0%";
    $("updateNowBtn").disabled = false;
    $("updateNowBtn").textContent = "Update now";
    if (!modal.open) modal.showModal();
  };

  window.dailiesUpdateProgress = (pct) => {
    $("modalUpdateProgress").hidden = false;
    $("modalUpdateFill").style.width = `${pct}%`;
    $("updateModalStatus").textContent = `Downloading update… ${pct}%`;
  };

  window.dailiesUpdateStatus = (state, msg) => {
    $("updateModalStatus").textContent = msg || "";
    const btn = $("updateNowBtn");
    if (state === "downloading") {
      $("modalUpdateProgress").hidden = false;
      btn.disabled = true;
      btn.textContent = "Downloading…";
    } else if (state === "installing") {
      btn.disabled = false;
      btn.textContent = "Install again";
    } else {
      $("modalUpdateProgress").hidden = true;
      btn.disabled = false;
      btn.textContent = "Update now";
    }
  };

  const dismiss = () => {
    if (pendingUpdateInfo?.latestCode) {
      try { localStorage.setItem(UPDATE_DISMISSED_LS, String(pendingUpdateInfo.latestCode)); } catch {}
    }
    modal.close();
  };

  $("updateLaterBtn").addEventListener("click", dismiss);
  $("closeUpdateModal").addEventListener("click", dismiss);
  modal.addEventListener("click", (e) => { if (e.target === modal) dismiss(); });
  $("updateNowBtn").addEventListener("click", () => {
    if (!pendingUpdateInfo?.downloadUrl) return;
    NATIVE.downloadAndInstallUpdate(pendingUpdateInfo.downloadUrl);
  });

  setTimeout(() => {
    try { NATIVE.checkForUpdate(); } catch {}
  }, 1500);
}

buildList();
render();
initSync();
initAndroidUpdateCheck();
