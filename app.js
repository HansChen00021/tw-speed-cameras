import { AHEAD, Engine, dark, demo, pace, parse, south } from "./engine.js";

const LOST = 6000; // GPS 超過這麼久沒有新位置，就清掉車速和距離
const RESUME = 15 * 60 * 1000; // Safari 在背景把網頁收掉，這段時間內回來會自動接著跑
const FRESH = 60 * 60 * 1000; // 多久檢查一次有沒有新的測速點
const RETRY = 15 * 60 * 1000;
const OLD = 7 * 24 * 60 * 60 * 1000;
const MAX = 140;

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const engine = new Engine();
const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;

const store = {
  get(key, fallback) {
    try {
      return Number(localStorage.getItem(key) ?? fallback);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // 無痕模式存不了設定，照樣能用。
    }
  },
};

let mode = ""; // ""：開始畫面，"gps"，"demo"
let saved = [];
let dataAt = 0;

// ---- 定位 ----

let watch = null;
let watchAt = 0;
let got = 0; // 最後一次收到新位置的時間，0 表示沒有可用的位置
let stamp = 0;
let polled = 0;
let answered = false; // 使用者回答過定位詢問了沒
let problem = "";
let hint = "";

const GPS = { enableHighAccuracy: true, maximumAge: 0 };

function say(a, b) {
  problem = a;
  hint = b;
}

function startGps() {
  stopGps();
  say("正在定位", "跳出詢問時請按「允許」。到天空開闊的地方會比較快。");
  listen();
  render();
}

function listen() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watchAt = polled = Date.now();
  watch = navigator.geolocation.watchPosition(fix, failed, GPS);
}

function stopGps() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  got = stamp = 0;
  engine.reset();
}

function fix({ coords: c, timestamp }) {
  answered = true;
  if (mode !== "gps" || document.hidden) return;
  const now = Date.now();
  // 有些 iOS 版本給的時間戳記不對，差太多就用手機時鐘。
  const time = Math.abs(now - timestamp) < 86400000 ? timestamp : now;
  // iPhone 有時先給一筆舊位置，或重複給同一筆，都不能當成現在的位置。
  if (timestamp === stamp || now - time > LOST) return;
  stamp = timestamp;
  if (!(c.accuracy <= 500)) {
    if (!got) say("定位不夠準", "請到「設定 › 隱私權與安全性 › 定位服務 › Safari 網站」打開「精確位置」。");
    render();
    return;
  }
  got = now;
  const known = (v) => (typeof v === "number" && v >= 0 ? v : -1);
  engine.take(c.latitude, c.longitude, known(c.speed), known(c.heading), c.accuracy, time);
  render();
}

function failed(e) {
  if (mode !== "gps") return;
  answered = e.code !== 1;
  if (e.code === 1) {
    leave();
    warn("沒有定位權限。請到 iPhone「設定 › 隱私權與安全性 › 定位服務」，確認已經打開，再把「Safari 網站」設成「使用 App 期間」，並打開「精確位置」。回來再按「開始」。");
  } else if (!got) {
    say("收不到 GPS", "確認「定位服務」有打開。到天空開闊的地方會自動恢復。");
    render();
  }
}

function checkGps(now) {
  if (got && now - got > LOST) {
    got = 0;
    engine.reset();
    say("GPS 中斷", "隧道或地下道裡常見，訊號回來會自動恢復。");
  }
  const quiet = now - Math.max(got, watchAt);
  if (!answered && quiet < 60000) return; // 還在等使用者按「允許」，別再跳一次詢問
  if (quiet > 10000) {
    listen(); // iPhone 從背景回來後，舊的定位有時不會再動
  } else if (quiet > 2500 && now - polled > 2500) {
    polled = now; // 停車時 iPhone 可能不主動回報，問一次才知道是停著還是斷訊
    navigator.geolocation.getCurrentPosition(fix, () => {}, { ...GPS, timeout: 5000 });
  }
}

// ---- 螢幕常亮 ----

const ios = /iPhone OS (\d+)_(\d+)/.exec(navigator.userAgent);
// iOS 18.4 之前，從主畫面打開的網頁要求常亮不會生效。
const canWake = "wakeLock" in navigator && !(standalone && ios && Number(ios[1]) + Number(ios[2]) / 10 < 18.4);
let wake = null;
let asking = false;
let darkSince = 0;

async function keepAwake() {
  if (!mode || wake || asking || document.hidden || !("wakeLock" in navigator)) return;
  asking = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    lock.addEventListener("release", () => {
      if (wake === lock) wake = null;
    });
    if (mode) wake = lock;
    else lock.release();
  } catch {
    // 省電模式，或還沒碰過畫面；下次點畫面或下一秒再試。
  }
  asking = false;
}

function letSleep() {
  wake?.release();
  wake = null;
}

function wakeNote(now) {
  if (!canWake) return "請把 iPhone 的自動鎖定設成「永不」";
  if (wake) darkSince = 0;
  else darkSince ||= now;
  return darkSince && now - darkSince > 3000 ? "點一下畫面，螢幕才會保持常亮" : "";
}

// ---- 測速點 ----

const FILE = "cameras.csv";
let loading = false;
let tried = 0;
let checked = 0;
let note = "";

const openStore = () => caches.open("cameras");

async function loadSaved() {
  try {
    const r = await (await openStore()).match(FILE);
    if (r) use(parse(await r.text()), Number(r.headers.get("x-date")));
  } catch {
    // 讀不到就等下載。
  }
}

function use(points, at) {
  saved = points;
  dataAt = at;
  if (mode !== "demo") engine.points = saved;
}

function maybeUpdate(now) {
  if (loading || !navigator.onLine || now - checked < FRESH || now - tried < RETRY) return;
  update(false);
}

async function update(byHand) {
  if (loading) return;
  loading = true;
  tried = Date.now();
  note = "";
  render();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 30000);
  try {
    let r;
    let raw;
    try {
      r = await fetch(FILE, { cache: "no-cache", signal: abort.signal });
      raw = await r.arrayBuffer();
    } catch {
      throw new Error("連不到網路");
    }
    if (!r.ok) throw new Error(`網站沒有回應（${r.status}）`);
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      throw new Error("檔案內容不對");
    }
    if (!text.endsWith("\n")) throw new Error("檔案不完整");
    const points = parse(text);
    if (!points.length) throw new Error("檔案內容不對");
    if (points.length < 300 || points.length < saved.length * 0.7) {
      throw new Error(`筆數不正常，只有 ${points.length} 筆`);
    }
    const at = Date.parse(r.headers.get("last-modified")) || Date.now();
    use(points, at);
    checked = Date.now();
    try {
      await (await openStore()).put(FILE, new Response(text, { headers: { "x-date": at } }));
    } catch {
      // 手機空間不足或無痕模式：這次照樣能用，只是存不下來。
    }
    if (byHand) toast(`測速點已更新，共 ${points.length.toLocaleString("en-US")} 個`);
  } catch (e) {
    if (e.message !== "連不到網路") note = saved.length ? `更新失敗，沿用 ${day(dataAt)} 的測速點` : "測速點下載失敗";
    if (byHand) toast(`更新失敗：${e.message}`);
  }
  clearTimeout(timer);
  loading = false;
  render();
}

/** 今年的寫「12/29」，不是今年就帶年份。 */
function day(ms) {
  const d = new Date(ms);
  const s = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === new Date().getFullYear() ? s : `${d.getFullYear()}/${s}`;
}

function dataLabel() {
  if (!saved.length) return loading ? "正在下載測速點" : "尚無測速點，請連上網路";
  return Date.now() - dataAt > OLD ? `測速點是 ${day(dataAt)} 的，可能過期` : `測速點 ${day(dataAt)} 更新`;
}

// ---- 畫面 ----

const spin = (kmh) => -135 + (Math.min(Math.max(kmh, 0), MAX) / MAX) * 270;
const at = (deg, r) => [Math.sin((deg * Math.PI) / 180) * r + 200, -Math.cos((deg * Math.PI) / 180) * r + 200];

for (let v = 0; v <= MAX; v += 5) {
  const major = v % 20 === 0;
  const mid = v % 10 === 0;
  const [x1, y1] = at(spin(v), 184);
  const [x2, y2] = at(spin(v), major ? 160 : mid ? 168 : 175);
  const [x, y] = at(spin(v), 138);
  $("ticks").insertAdjacentHTML("beforeend",
    `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="var(--${mid ? "ink" : "soft"})" stroke-width="${major ? 5 : mid ? 3 : 2}"/>` +
    (major ? `<text x="${x}" y="${y + 7.5}" font-size="22">${v}</text>` : ""));
}

let night = false;
let nightAt = 0;
let shown = 0;
let frame = 0;
let last = 0;

function text(id, s) {
  if ($(id).textContent !== s) $(id).textContent = s;
}

function render() {
  const now = Date.now();
  const choice = store.get("night", 0);
  if (choice) night = choice === 2;
  else if (!nightAt || now - nightAt > 60000 || now < nightAt) {
    const here = engine.has && mode === "gps";
    night = dark(here ? engine.lat : 23.8, here ? engine.lon : 121, now);
    nightAt = now;
  }

  let state = "calm";
  let zone = 0;
  let hit = null;
  let a = problem;
  let b = hint;
  if (engine.has) {
    hit = engine.find();
    if (!hit) {
      a = "只顯示車速";
      b = "連上網路後會自動下載測速點。";
    } else if (!hit.ahead && engine.head >= 0) {
      // 知道方向、前面卻沒有：過了的和對向的都不要留在畫面上。
      hit = null;
      a = "前方 2 公里沒有測速點";
      b = "";
    }
  }
  if (hit) {
    const limit = engine.limitOf(hit.p);
    if (hit.ahead) {
      zone = limit;
      if (hit.d <= store.get("alert", 500)) state = limit > 0 && engine.kmh > limit ? "over" : "near";
    }
    const metres = hit.d < 995;
    text("limit", limit > 0 ? String(limit) : "？");
    $("limit").setAttribute("font-size", limit > 99 ? 40 : 47);
    text("lead", hit.ahead ? (hit.p.section ? "前方區間測速" : "前方固定測速") : "最近的測速點");
    text("dist", metres ? String(Math.round(hit.d / 10) * 10) : (hit.d / 1000).toFixed(hit.d < 9950 ? 1 : 0));
    text("unit", metres ? "公尺" : "公里");
    text("addr", hit.p.dir ? `${hit.p.addr}，${hit.p.dir}` : hit.p.addr);
    $("bar").firstElementChild.style.transform = `scaleX(${hit.ahead ? Math.max(0, 1 - hit.d / AHEAD) : 0})`;
  }
  $("card").hidden = !hit;
  $("msg").hidden = !!hit;
  text("m1", a);
  text("m2", b);
  text("num", engine.has ? String(Math.round(engine.kmh)) : "--");
  text("top", mode === "demo" ? "示範行車" : !engine.has ? "等待 GPS"
    : engine.acc > 80 ? "GPS 訊號弱" : `GPS 誤差 ${Math.round(engine.acc)} 公尺`);
  text("sub", mode === "demo" ? "模擬資料，不是真的測速點"
    : (mode && wakeNote(now)) || (loading ? "正在更新測速點" : note || dataLabel()));
  text("ready", saved.length ? `${saved.length.toLocaleString("en-US")} 個測速點，${day(dataAt)} 更新` : dataLabel());
  text("data", dataLabel());

  if (zone > 0 && zone < MAX) {
    const [x1, y1] = at(spin(zone), 191);
    const [x2, y2] = at(spin(MAX), 191);
    $("zone").setAttribute("d", `M${x1} ${y1}A191 191 0 ${spin(MAX) - spin(zone) > 180 ? 1 : 0} 1 ${x2} ${y2}`);
  } else {
    $("zone").removeAttribute("d");
  }
  if (root.dataset.state !== state) root.dataset.state = state;
  root.toggleAttribute("data-night", night);
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
  const theme = document.querySelector("meta[name=theme-color]");
  if (theme.content !== bg) theme.content = bg;
  frame ||= requestAnimationFrame(turn);
}

function turn(t) {
  const goal = engine.has ? engine.kmh : 0;
  shown += (goal - shown) * (1 - 0.86 ** (Math.min(t - last, 100) / 16.7));
  last = t;
  const moving = Math.abs(goal - shown) > 0.05;
  if (!moving) shown = goal;
  $("needle").setAttribute("transform", `rotate(${spin(shown)} 200 200)`);
  frame = moving ? requestAnimationFrame(turn) : 0;
}

/** 依畫面大小決定直式或橫式，並把右側（下方）的字放到最大。 */
function layout() {
  const css = getComputedStyle($("drive"));
  const w = innerWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const h = innerHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
  const wide = w > h * 1.15;
  $("drive").classList.toggle("wide", wide);
  const width = wide ? ((w - 24) * 1) / 2.05 : w;
  const height = wide ? h - 64 : h * 0.35;
  root.style.setProperty("--u", `${Math.min(width / 360, height / 222, 2)}px`);
}

let toasting;
function toast(s) {
  text("toast", s);
  $("toast").hidden = false;
  clearTimeout(toasting);
  toasting = setTimeout(() => ($("toast").hidden = true), 4000);
}

function warn(s) {
  text("warn", s);
  $("warn").hidden = !s;
}

// ---- 開始、切換、結束 ----

let demoAt = 0;
let driving;

function enter(next) {
  mode = next;
  $("start").hidden = true;
  $("drive").hidden = false;
  $("sheet").hidden = true;
  warn("");
  layout();
  keepAwake();
  clearInterval(driving);
  if (mode === "demo") {
    store.set("run", 0);
    stopGps();
    engine.points = demo();
    demoAt = 60;
    driving = setInterval(drive, 200);
    drive();
  } else {
    engine.points = saved;
    store.set("run", Date.now());
    navigator.storage?.persist?.().catch(() => {});
    startGps();
  }
}

function drive() {
  const v = pace(demoAt) / 3.6;
  demoAt = (demoAt + 0.2 * v) % 4590;
  engine.take(south(demoAt), 120.5, v, 180, 5, Date.now());
  render();
}

function leave() {
  mode = "";
  clearInterval(driving);
  store.set("run", 0);
  stopGps();
  letSleep();
  engine.points = saved;
  $("drive").hidden = $("sheet").hidden = true;
  $("start").hidden = false;
  render();
}

/** 切到別的 App 就停；回來重新定位、重新常亮，不沿用離開前的數字。 */
function visible() {
  if (document.hidden) {
    if (mode === "gps") {
      store.set("run", Date.now());
      stopGps();
      say("正在定位", "回到這個畫面後會自動恢復。");
      render();
    }
  } else if (mode) {
    if (mode === "gps") startGps();
    keepAwake();
  }
}

function tick() {
  if (document.hidden) return;
  const now = Date.now();
  if (mode === "gps") {
    checkGps(now);
    if (now - store.get("run", 0) > 5000) store.set("run", now);
  }
  keepAwake();
  maybeUpdate(now);
  render();
}

function openSheet() {
  for (const box of document.querySelectorAll(".pick")) {
    const value = store.get(box.dataset.key, box.dataset.key === "alert" ? 500 : 0);
    for (const b of box.children) b.setAttribute("aria-pressed", Number(b.value) === value);
  }
  text("demo", mode === "demo" ? "回到 GPS" : "看示範行車");
  $("sheet").hidden = false;
  $("sheet").scrollTop = 0;
}

$("go").onclick = () => enter("gps");
$("try").onclick = () => enter("demo");
$("menu").onclick = openSheet;
$("close").onclick = () => ($("sheet").hidden = true);
$("demo").onclick = () => enter(mode === "demo" ? "gps" : "demo");
$("stop").onclick = leave;
$("update").onclick = () => (navigator.onLine ? update(true) : toast("沒有網路"));
for (const box of document.querySelectorAll(".pick")) {
  box.onclick = (e) => {
    if (!e.target.value) return;
    store.set(box.dataset.key, e.target.value);
    nightAt = 0;
    render();
    openSheet();
  };
}

document.addEventListener("visibilitychange", visible);
addEventListener("pageshow", (e) => e.persisted && visible());
document.addEventListener("pointerup", keepAwake);
addEventListener("online", () => {
  tried = 0;
  maybeUpdate(Date.now());
});
addEventListener("resize", layout);
new ResizeObserver(layout).observe(document.body);

$("install").hidden = standalone;
if (!("geolocation" in navigator)) warn("這個瀏覽器不支援定位，請改用 Safari 打開。");
else if (!canWake) warn("這支 iPhone 的系統版本不能自動保持常亮。行車前請到「設定 › 螢幕顯示與亮度 › 自動鎖定」選「永不」。");
layout();
render();
await loadSaved();
// 行車中 Safari 把背景的網頁收掉重開時，直接接著跑，不用再按一次「開始」。
if (Date.now() - store.get("run", 0) < RESUME) enter("gps");
maybeUpdate(Date.now());
render();
setInterval(tick, 500);
const updating = Boolean(navigator.serviceWorker?.controller);
navigator.serviceWorker?.addEventListener("controllerchange", () => {
  if (updating && !mode) location.reload(); // 有新版而且還沒開始行車，就直接換上
});
navigator.serviceWorker?.register("sw.js").catch(() => {});
