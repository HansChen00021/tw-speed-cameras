import { AHEAD, Engine, SPOTS, bearing, carpool, dark, demo, diff, dist, join, nextCarpool, pace, parse, reachOf, south } from "./engine.js";
import { MAX, STYLES, gauge } from "./styles.js";
import { Atlas, loadBase } from "./atlas.js";
import { nameOf } from "./marks.js";
import { hush, ready, resume, say, unlock, warning } from "./voice.js";

const LOST = 6000; // GPS 超過這麼久沒有新位置，就清掉車速和距離
const FRESH = 60 * 60 * 1000; // 多久檢查一次有沒有新的測速點
const RETRY = 15 * 60 * 1000;
const OLD = 7 * 24 * 60 * 60 * 1000;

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
let lostAt = 0;

const GPS = { enableHighAccuracy: true, maximumAge: 0 };

function tell(a, b) {
  problem = a;
  hint = b;
}

function startGps() {
  stopGps();
  tell("", ""); // 沒訊號只看左上角的圖示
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
    if (!got) tell("定位不夠準", "請到「設定 › 隱私權與安全性 › 定位服務 › Safari 網站」打開「精確位置」。");
    render();
    return;
  }
  got = now;
  lostAt = 0;
  const known = (v) => (typeof v === "number" && v >= 0 ? v : -1);
  engine.take(c.latitude, c.longitude, known(c.speed), known(c.heading), c.accuracy, time);
  render();
}

function failed(e) {
  if (mode !== "gps") return;
  answered = e.code !== 1;
  if (e.code === 1) {
    store.set("used", 0); // 下次打開先停在開始畫面
    leave();
    warn("沒有定位權限。請到 iPhone「設定 › 隱私權與安全性 › 定位服務」，確認已經打開，再把「Safari 網站」設成「使用 App 期間」，並打開「精確位置」。回來再按「開始」。");
  }
}

function checkGps(now) {
  if (got && now - got > LOST) {
    got = 0;
    lostAt = now;
    engine.reset();
    tell("", "");
  }
  // 等紅燈時 iPhone 偶爾也會停一下，久一點才出聲。
  if (lostAt && now - lostAt > 9000) {
    lostAt = 0;
    speak("lost");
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

const TAP = "點一下畫面，保持常亮";

function wakeNote(now) {
  if (!canWake) return "自動鎖定請設成「永不」";
  if (wake) darkSince = 0;
  else darkSince ||= now;
  return darkSince && now - darkSince > 3000 ? TAP : "";
}

// 自動開始時還沒點過畫面，iPhone 不准出聲；提示點一下。
let muteSince = 0;

function muted(now) {
  if (mode !== "gps" || !store.get("voice", 1) || ready()) muteSince = 0;
  else muteSince ||= now;
  return muteSince > 0 && now - muteSince > 800;
}

// ---- 測速點 ----

const FILE = "cameras.csv";
const OTHERS = "others.csv"; // 科技執法和闖紅燈照相；沒有也能用
const OSM = "cameras-osm.csv"; // OpenStreetMap 民眾標記的，授權不同所以分開放；沒有也能用
const CROSS = "crossings-osm.csv"; // 平交道，也是 OpenStreetMap 的
const HOV = "hov.json"; // 高乘載管制：每天從高速公路局的公告整理，日期時段都在裡面
const OWN = "own.csv"; // 自己匯入的，只存在這支手機
const ROADS = "roads.json"; // 每支測速點前面 2 公里的路線；沒有也能用，只是判斷比較粗
let loading = false;
let tried = 0;
let checked = 0;
let note = "";

const openStore = () => caches.open("cameras");

async function loadSaved() {
  try {
    const r = await (await openStore()).match(ROADS);
    if (r) roads = await r.json();
  } catch {
    // 沒有路線資料就用方向和角度判斷。
  }
  try {
    const r = await (await openStore()).match(HOV);
    if (r) hov = await r.json();
  } catch {
    // 沒有就不提醒高乘載。
  }
  for (const name of Object.keys(more)) {
    try {
      const r = await (await openStore()).match(name);
      if (r) more[name] = parse(await r.text());
    } catch {
      // 沒有就只提醒測速點。
    }
  }
  try {
    const r = await (await openStore()).match(FILE);
    if (r) use(parse(await r.text()), Number(r.headers.get("x-date")));
  } catch {
    // 讀不到就等下載。
  }
}

let roads = {};
let hov = { windows: [], ramps: [] };
const more = { [OTHERS]: [], [OSM]: [], [CROSS]: [], [OWN]: [] };
let count = { sure: 0, spots: 0, rest: 0, rail: 0, weak: 0 };

function use(points, at) {
  saved = points;
  dataAt = at;
  mount();
}

function mount() {
  const all = [...saved, ...Object.values(more).flat(), ...carpool(hov)];
  join(all, roads);
  const many = (test) => all.filter(test).length - more[OWN].filter(test).length;
  count = { sure: many((p) => !p.weak && !p.spot), spots: many((p) => !p.weak && COMMON.includes(p.spot)), rest: many((p) => !p.weak && EXTRAS.includes(p.spot)), rail: more[CROSS].length, weak: many((p) => p.weak) };
  if (mode !== "demo") engine.points = all;
}

/** 路線資料抓不到或壞掉都不算錯，沿用上一份。 */
async function updateRoads() {
  try {
    const r = await fetch(ROADS, { cache: "no-cache", signal: AbortSignal.timeout(30000) });
    if (!r.ok) return;
    const text = await r.text();
    const next = JSON.parse(text);
    if (Object.keys(next).length < 300) return;
    roads = next;
    mount();
    await (await openStore()).put(ROADS, new Response(text));
  } catch {
    // 下次更新再試。
  }
}

async function updateHov() {
  try {
    const r = await fetch(HOV, { cache: "no-cache", signal: AbortSignal.timeout(30000) });
    if (!r.ok) return;
    const text = await r.text();
    const next = JSON.parse(text);
    carpool(next); // 格式不對會在這裡出錯，就沿用上一份
    hov = next;
    mount();
    mark();
    await (await openStore()).put(HOV, new Response(text));
  } catch {
    // 下次更新再試。
  }
}

/** 科技執法、民眾標記的也一樣，抓不到就沿用。 */
async function updateMore(name, least) {
  try {
    const r = await fetch(name, { cache: "no-cache", signal: AbortSignal.timeout(30000) });
    if (!r.ok) return;
    const text = await r.text();
    const next = parse(text);
    if (!text.endsWith("\n") || next.length < least || next.length < more[name].length * 0.7) return;
    more[name] = next;
    mount();
    await (await openStore()).put(name, new Response(text));
  } catch {
    // 下次更新再試。
  }
}

function maybeUpdate(now) {
  if (style.key === "map" && !mapAt && now - mapTried > RETRY) prepare();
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
    updateRoads();
    updateMore(OTHERS, 300);
    updateMore(OSM, 50);
    updateMore(CROSS, 100);
    updateHov();
    try {
      await (await openStore()).put(FILE, new Response(text, { headers: { "x-date": at } }));
    } catch {
      // 手機空間不足或無痕模式：這次照樣能用，只是存不下來。
    }
    if (byHand) toast(`測速點已更新，共 ${comma(count.sure)} 個`);
  } catch (e) {
    if (e.message !== "連不到網路") note = saved.length ? `更新失敗，沿用 ${day(dataAt)} 的測速點` : "測速點下載失敗";
    if (byHand) toast(`更新失敗：${e.message}`);
  }
  clearTimeout(timer);
  loading = false;
  render();
}

/** 匯入自己的檔案：只在手機裡讀、只存在手機裡。Excel 存的 Big5 也讀得懂。 */
async function bring(file) {
  const raw = await file.arrayBuffer();
  let s;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    s = new TextDecoder("big5").decode(raw);
  }
  const points = parse(s);
  if (!points.length) return toast("讀不到測速點，要有 Longitude 和 Latitude 欄位的 CSV");
  more[OWN] = points;
  mount();
  render();
  try {
    await (await openStore()).put(OWN, new Response(s));
    toast(`已匯入 ${comma(points.length)} 個，只存在這支手機`);
  } catch {
    toast(`已匯入 ${comma(points.length)} 個，但手機存不下來，關掉就沒了`);
  }
}

async function forget() {
  more[OWN] = [];
  mount();
  render();
  await (await openStore()).delete(OWN);
  toast("已移除自己匯入的檔案");
}

const comma = (n) => n.toLocaleString("en-US");

/** 今年的寫「12/29」，不是今年就帶年份。 */
function day(ms) {
  const d = new Date(ms);
  const s = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === new Date().getFullYear() ? s : `${d.getFullYear()}/${s}`;
}

const when = (ms) => `${day(ms)} ${new Date(ms).toTimeString().slice(0, 5)}`;

function dataLabel() {
  if (!saved.length) return loading ? "正在下載測速點" : "尚無測速點，請連上網路";
  return Date.now() - dataAt > OLD ? `測速點是 ${day(dataAt)} 的，可能過期` : `測速點 ${day(dataAt)} 更新`;
}

// ---- 車種：決定「更多提醒」有哪些開關、預設開不開 ----

const RIDES = ["car", "moto", "heavy", "all"];
const CARS = [
  { mobile: 1, spots: 1, rail: 1, hov: 1, noise: 0, other: 0, weak: 0 }, // 小客車
  { mobile: 1, spots: 1, rail: 1, moto: 1, noise: 0, other: 0, weak: 0 }, // 機車
  { mobile: 1, spots: 1, rail: 1, moto: 1, noise: 0, other: 0, weak: 0 }, // 重機
  { mobile: 1, spots: 1, rail: 1, hov: 1, moto: 1, truck: 1, weigh: 1, noise: 0, other: 0, weak: 0 }, // 全車種
];
/** 每個開關管哪幾種點（代號見 engine.js 的 SPOTS）。移動測速和未確認的另外判斷。 */
const KINDS = { spots: ["tech", "light"], rail: ["rail"], hov: ["hov"], moto: ["air", "bike"], truck: ["truck"], weigh: ["weigh"], noise: ["noise"], other: ["park", "tax", "litter"] };
const car = () => (CARS[store.get("car", 0)] ? store.get("car", 0) : 0);
const keep = (id) => (car() ? `${RIDES[car()]}-${id}` : id); // 每種車分開記
// 舊版的停車格、欠稅、亂丟垃圾各有一個開關，開過的就把「其他照相」打開。
if (store.get("other", -1) < 0 && KINDS.other.some((k) => store.get(k, 0) === 1)) store.set("other", 1);
// 舊版開過大貨車或地磅的，改成全車種，其他開關照舊。
if (store.get("car", -1) < 0 && (store.get("truck", 0) === 1 || store.get("weigh", 0) === 1)) {
  for (const id in CARS[3]) if (store.get(id, -1) >= 0) store.set(`all-${id}`, store.get(id, 0));
  store.set("car", 3);
}
/** 這個開關現在是不是開的；這種車沒有的開關一律算關。 */
const wants = (id) => id in CARS[car()] && store.get(keep(id), CARS[car()][id]) === 1;

// ---- 畫面 ----

let dial;
let style;

function dress(index) {
  style = STYLES[index] ?? STYLES[0];
  $("drive").dataset.style = style.key;
  dial = gauge($("dial"), style);
  $("scene").innerHTML = style.scene ?? "";
  dial.point(shown);
  layout();
  if (style.key === "map") {
    atlas.start($("scene"));
    prepare();
  } else atlas.stop();
  roam();
}

// ---- 地圖風格 ----

const atlas = new Atlas(room, () => {
  roam();
  render();
});
let mapAt = 0; // 手機裡的道路檔是什麼時候下載的
let mapping = false;
let mapTried = 0;

/** 地圖沒被卡片擋住的範圍。橫式有提醒時，右半邊是卡片。 */
function room() {
  const clear = $("drive").classList.contains("clear");
  const g = $("gauge").getBoundingClientRect();
  const dial = $("dial").getBoundingClientRect();
  const wide = $("drive").classList.contains("wide");
  const right = clear || !wide ? innerWidth : g.right;
  const whole = wide ? { left: dial.right + 8, right: right - 8, top: 14, bottom: innerHeight - 20 } : { left: 8, right: right - 8, top: 60, bottom: dial.top - 8 };
  const cards = [$("dial"), $("whole"), $("head"), ...(clear ? [] : [$("panel")])];
  return { left: 0, right, top: Math.max(g.top, 48), bottom: g.bottom, card: dial.right, whole, busy: cards.map((x) => x.getBoundingClientRect()) };
}

function roam() {
  $("drive").classList.toggle("roam", atlas.free);
  $("whole").setAttribute("aria-label", atlas.free ? "回到車子的位置" : "看全台");
}

async function prepare() {
  if (mapping) return;
  mapping = true;
  mapAt = await loadBase(mapAt, (base) => atlas.use(base), () => {
    mapTried = Date.now();
    render();
  });
  mapping = false;
  if (style.key === "map") render();
}

// 風格按鈕：直接畫出那種風格的小錶盤。
for (const box of document.querySelectorAll(".looks")) {
  STYLES.forEach((look, i) => {
    const b = document.createElement("button");
    b.dataset.style = look.key;
    b.innerHTML = '<svg class="gauge" aria-hidden="true"></svg>';
    b.append(look.name);
    const mini = gauge(b.firstChild, look, true);
    mini.number("72");
    mini.point(72);
    mini.limit(90);
    mini.ahead(160, "90");
    b.onclick = () => {
      store.set("style", i);
      dress(i);
      mark();
      if (look.key === "map" && opened) closeSheet(); // 直接看到主畫面變成地圖
      render();
    };
    box.append(b);
  });
}

let night = false;
let nightAt = 0;
let shown = 0;
let frame = 0;
let last = 0;
let sweepUntil = 0;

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
  let weak = false;
  let a = problem;
  let b = hint;
  if (engine.has) {
    engine.alert = store.get("alert", 500);
    engine.ride = RIDES[car()];
    engine.mobile = wants("mobile");
    engine.weak = wants("weak");
    engine.spots = new Set(Object.keys(KINDS).filter(wants).flatMap((id) => KINDS[id]));
    hit = engine.find();
    if (!hit) {
      a = "只顯示車速";
      b = "連上網路後會自動下載測速點。";
    } else if (!hit.ahead) {
      hit = null; // 前面沒有就什麼都不寫，錶盤移到正中間
      a = b = "";
    }
  }
  if (hit) {
    const limit = engine.limitOf(hit.p);
    const { spot } = hit.p;
    weak = hit.p.weak;
    zone = limit;
    if (hit.d <= reach(hit.p)) state = limit > 0 && engine.kmh > limit ? "over" : "near";
    const metres = hit.d < 995;
    text("limit", limit > 0 ? String(limit) : "？");
    $("limit").setAttribute("font-size", limit > 99 ? 40 : 47);
    $("sign").dataset.kind = spot || "speed"; // 科技執法和闖紅燈沒有速限，牌子換成圖案
    const [lead, name] = { fixed: ["前方", "固定測速"], section: ["前方", "區間測速"], mobile: ["常有", "移動測速"], }[kindOf(hit.p)]
      ?? ["前方", SPOTS[spot].replace("亂丟", "")];
    const words = hit.p.doubt ? "未確認有鏡頭" : (weak ? "可能有" : soon(hit.p) ? "宣導中" : lead) + name; // 還沒開罰的寫宣導中
    text("lead", words);
    $("lead").classList.toggle("long", words.length > 6); // 多一個字，字要小一點才放得下
    text("dist", hit.inside ? "路段中" : metres ? String(Math.round(hit.d / 10) * 10) : (hit.d / 1000).toFixed(1));
    text("unit", hit.inside ? "" : metres ? "公尺" : "公里");
    $("card").toggleAttribute("data-inside", hit.inside);
    $("bar").firstElementChild.style.transform = `scaleX(${Math.max(0, 1 - hit.d / (spot ? reachOf(hit.p) : AHEAD))})`;
  }
  if (atlas.picked && state === "calm") {
    hit = null; // 在地圖上點了哪一支，先看那一支；有提醒時還是提醒優先
    [a, b] = about(atlas.picked);
  }
  $("card").hidden = !hit;
  $("msg").hidden = !!hit;
  $("drive").classList.toggle("clear", !hit && !a);
  text("m1", a);
  text("m2", b);
  dial.number(String(Math.round(engine.kmh))); // 沒訊號時引擎已經清掉，顯示 0
  dial.limit(zone);
  dial.ahead(hit && !hit.p.spot ? hit.d : -1, $("limit").textContent);
  signal();
  const sleepy = mode === "gps" ? wakeNote(now) : "";
  const mute = muted(now);
  const stale = !saved.length || note || now - dataAt > OLD;
  icon("busy", loading || (mapping && style.key === "map"));
  icon("net", !loading, stale, note || dataLabel());
  icon("sound", store.get("voice", 1), mute, mute ? "還沒有聲音，點一下畫面開啟" : "語音已開啟");
  icon("lock", !!sleepy, true, sleepy);
  text("top", mode === "demo" ? "示範行車" : "");
  text("ready", saved.length ? `${comma(count.sure)} 個測速點，${day(dataAt)} 更新` : dataLabel());
  text("data", loading ? "正在更新" : [saved.length ? `共 ${comma(count.sure)} 個${count.spots ? `，另有科技執法和闖紅燈 ${comma(count.spots)} 個` : ""}${count.rest ? `、其他執法 ${comma(count.rest)} 個` : ""}${count.rail ? `、平交道 ${comma(count.rail)} 個` : ""}${count.weak ? `、未確認 ${comma(count.weak)} 個` : ""}，${when(dataAt)} 更新` : dataLabel(),
    note, saved.length && now - dataAt > OLD ? "可能過期" : ""].filter(Boolean).join("。"));
  text("awake", sleepy && `螢幕會自動鎖定：${sleepy}`);

  text("mine", more[OWN].length ? `自己匯入 ${comma(more[OWN].length)} 個，只存在這支手機` : "");
  $("forget").hidden = !more[OWN].length;
  if (root.dataset.state !== state) root.dataset.state = state;
  root.toggleAttribute("data-weak", weak && state === "near"); // 未確認的用藍色；超速一樣變紅
  if (state !== "calm") tempo(1 - hit.d / reach(hit.p));
  root.toggleAttribute("data-night", night);
  atlas.update({ demo: mode === "demo", has: engine.has, lat: engine.lat, lon: engine.lon, head: engine.head, kmh: engine.kmh, points: engine.points, state: weak && state === "near" ? "weak" : state, night, target: hit, wants: (p) => engine.wants(p, now), hidden: !mode || (opened && !$("sheet").classList.contains("glide")) });
  // 狀態列和畫面外的底色：行車時跟著風格，開始畫面和設定用自己的。
  const front = opened ? $("sheet") : mode ? $("drive") : $("start");
  const bg = getComputedStyle(front).getPropertyValue("--bg").trim();
  const theme = document.querySelector("meta[name=theme-color]");
  if (theme.content !== bg) {
    theme.content = root.style.background = bg;
    if (mode && state === "calm") {
      try {
        localStorage.setItem("bg", bg); // 給 early.js
      } catch {
        // 無痕模式存不了，沒關係。
      }
    }
    $("strip").hidden = light(bg) < 0.3;
  }
  const clips = [...pass(state === "calm" ? null : hit, now), ...(hit && state !== "calm" ? announce(hit, state, now) : [])];
  if (clips.length) speak(...clips);
  frame ||= requestAnimationFrame(turn);
  if (board && mode === "gps" && state !== "calm" && engine.kmh >= 10 && hit.p !== boardFrom) {
    closeBoard(); // 正在看全部的地圖，前方有新的提醒：回到車速表
    closeSheet();
  }
}

/** 左上角的 GPS 訊號格：誤差 10 公尺內滿格。 */
/** 左上角的狀態圖示。todo：要使用者處理的，會閃。示範行車時都不顯示。 */
function icon(id, show, todo = false, label = "") {
  const svg = $(id);
  svg.style.display = show && mode !== "demo" ? "" : "none";
  svg.classList.toggle("todo", !!todo);
  if (label) svg.setAttribute("aria-label", label);
}

function signal() {
  const svg = $("gps");
  svg.style.display = mode === "demo" ? "none" : "";
  const n = !engine.has ? 0 : engine.acc <= 10 ? 4 : engine.acc <= 25 ? 3 : engine.acc <= 80 ? 2 : 1;
  svg.querySelectorAll(".bar").forEach((b, i) => b.classList.toggle("on", i < n));
  svg.querySelector(".none").style.display = n ? "none" : "";
  svg.classList.toggle("todo", !n); // 閃爍：現在的 0 是沒訊號，不是停車
  svg.setAttribute("aria-label", n ? `GPS 誤差 ${Math.round(engine.acc)} 公尺` : "等待 GPS");
}

/** #rrggbb 有多亮，0–1。 */
const light = (hex) => [1, 3, 5].reduce((sum, i, n) => sum + (parseInt(hex.slice(i, i + 2), 16) / 255) * [0.3, 0.59, 0.11][n], 0);

function turn(t) {
  // 按「開始」時指針掃一圈，跟車子發動一樣；一有真的車速就停。
  const goal = engine.has ? engine.kmh : t < sweepUntil ? MAX : 0;
  shown += (goal - shown) * (1 - 0.86 ** (Math.min(t - last, 100) / 16.7));
  last = t;
  const moving = Math.abs(goal - shown) > 0.05 || t < sweepUntil;
  if (!moving) shown = goal;
  dial.point(shown);
  frame = moving ? requestAnimationFrame(turn) : 0;
}

/** 越接近測速點，警示動畫越快：從 1 倍到 1.6 倍，每秒最多閃不到 2 次。 */
function tempo(close) {
  const rate = Math.round((1 + 0.6 * Math.max(0, close)) * 10) / 10;
  for (const a of ["fx", "scene"].flatMap((id) => $(id).getAnimations?.({ subtree: true }) ?? [])) {
    if (a.effect.getComputedTiming().iterations === Infinity && a.playbackRate !== rate) a.updatePlaybackRate(rate);
  }
}

// iPhone 的 Safari 26 以後，網址列浮在網頁上面。固定定位的畫面只畫到網址列上方，後面會空一塊；一般的網頁內容才會畫過去。
// 所以在 Safari 分頁裡改用一般內容，往下多畫 tail 這麼高墊在網址列後面，按鈕和數字用 --below 留在上方。
const floating = !standalone && !!ios && Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 26;
let tail = 0;

/** 依畫面大小決定直式或橫式，並把右側（下方）的字放到最大。 */
function layout() {
  tail = floating && innerHeight > innerWidth ? Math.min(320, Math.max(0, screen.height - innerHeight)) : 0;
  root.toggleAttribute("data-tail", tail > 0);
  root.style.setProperty("--full", `${innerHeight + tail}px`);
  if (atlas.tail !== tail) {
    atlas.tail = tail;
    atlas.fit();
  }
  // 舊的主畫面圖示：iPhone 少算時間列的高度，網頁停在螢幕底部上方，就不用再避開底部橫條。
  const inset = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0;
  const short = standalone && inset("--top") ? Math.max(screen.width, screen.height) - innerHeight : 0;
  if (tail) root.style.setProperty("--below", `${tail}px`);
  else if (innerHeight > innerWidth && short > 0 && short <= 100) root.style.setProperty("--below", `${Math.max(0, inset("--bottom") - short)}px`);
  else root.style.removeProperty("--below");
  const css = getComputedStyle($("drive"));
  const w = innerWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const h = innerHeight + tail - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
  const wide = w > h * 1.15;
  $("drive").classList.toggle("wide", wide);
  $("drive").classList.toggle("tall", h > w * 1.9);
  const width = wide ? ((w - 24) * 1) / 2.05 : w;
  const height = wide ? h - 64 : h * 0.35;
  const unit = `${Math.min(width / 360, height / 222, 2)}px`;
  root.style.setProperty("--u", unit);
  root.style.setProperty("--w", unit); // 特斯拉的卡片要內縮，另外算 --u
  const g = $("gauge"); // 警示動畫從錶盤中心散開
  if (g.offsetWidth) {
    root.style.setProperty("--cx", `${g.offsetLeft + g.offsetWidth / 2}px`);
    root.style.setProperty("--cy", `${g.offsetTop + g.offsetHeight / 2}px`);
  }
}

// ---- 語音 ----

const AGAIN = 3 * 60 * 1000; // 同一個地方多久之內不重講
const NAG = 10000; // 一直超速，多久再講一次
let told = [];
let overAt = 0;

const speak = (...clips) => store.get("voice", 1) && say(...clips);

const COMMON = ["tech", "light"]; // 科技執法和闖紅燈共用一個開關
const SAFE = ["rail", "hov"]; // 不是拍照的，預設提醒
const EXTRAS = ["truck", "noise", "air", "weigh", "tax", "park", "litter", "bike"]; // 開小客車預設不提醒的種類
const soon = (p) => !!p.start && p.start > new Date().toLocaleDateString("sv"); // 還沒到開罰日
const kindOf = (p) => p.spot || (p.mobile ? "mobile" : p.section ? "section" : "fixed");
const group = (p) => (p.weak ? "weak" : [...SAFE, "truck"].includes(p.spot) ? p.spot : p.spot ? "spot" : kindOf(p)); // 同一個路口常同時有科技執法和闖紅燈，只講一次
const reach = (p) => (p.spot ? reachOf(p) : store.get("alert", 500)); // 多近開始提醒
const same = (p, q) => p === q || (group(p) === group(q) && dist(p.lat, p.lon, q.lat, q.lon) < 150);

let alerted = null; // 正在提醒的測速點，和最後看到時還有多遠

/** 開過測速點講一聲。中途轉走、GPS 中斷，或同一處還有另一筆沒過，都不講。 */
function pass(hit, now) {
  const was = alerted;
  if (hit) alerted = { p: hit.p, d: hit.d, at: now };
  if (!was || (hit && same(hit.p, was.p))) return [];
  if (!engine.has || now - was.at > 5000) {
    if (!hit) alerted = null;
    return [];
  }
  const p = was.p;
  const soon = Math.max(60, (engine.kmh / 3.6) * 3); // 3 秒內開得到，才算是開過去的
  const away = dist(engine.lat, engine.lon, p.lat, p.lon);
  const behind = away < 30 || diff(bearing(engine.lat, engine.lon, p.lat, p.lon), engine.head) > 60;
  if (was.d > soon || away > soon + 60) {
    if (!hit) alerted = null;
    return [];
  }
  if (!behind) return []; // 只是 GPS 飄了一下，等下一筆
  if (!hit) alerted = null;
  if (p.mobile || p.spot || p.weak) return []; // 移動式和未確認的不一定在，路口又太多，過了不用講
  const known = told.find((t) => t.kind === group(p) && dist(t.lat, t.lon, p.lat, p.lon) < 150);
  if (known?.passed) return [];
  if (known) known.passed = true;
  return [p.section ? "passzone" : "passed"];
}

/** 進入提醒距離講一次；超速時馬上講，還沒降下來就每 10 秒再講。回傳要播的句子。 */
function announce({ p, d }, state, now) {
  const limit = engine.limitOf(p);
  told = told.filter((t) => now - t.at < AGAIN);
  // 同一根桿子常有兩筆資料，離得近、內容一樣的當作同一個。
  const known = told.some((t) => t.kind === group(p) && t.limit === limit && dist(t.lat, t.lon, p.lat, p.lon) < (p.spot === "hov" ? 1500 : 150)); // 一個交流道常有好幾個入口
  const over = state === "over" && (!known || now - overAt > NAG);
  if (over) overAt = now;
  if (p.wide) for (const t of told) if (t.lat === p.lat && t.lon === p.lon) t.at = now; // 一長段路開到底只講一次
  if (!known) {
    told.push({ lat: p.lat, lon: p.lon, kind: group(p), limit, at: now });
    return [...warning(d, kindOf(p), limit, p.weak), ...(over ? ["over"] : [])];
  }
  return over ? ["over", `l${limit}`] : [];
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

function enter(next, tapped = true) {
  mode = next;
  store.set("used", 1);
  $("start").hidden = true;
  $("drive").hidden = false;
  $("sheet").hidden = true;
  opened = false;
  if (!store.get("swiped", 0)) toast("往右滑，打開設定");
  warn("");
  layout();
  keepAwake();
  unlock();
  told = [];
  overAt = 0;
  clearInterval(driving);
  if (mode === "demo") {
    stopGps();
    engine.points = demo();
    demoAt = 60;
    driving = setInterval(drive, 200);
    drive();
  } else {
    mount();
    navigator.storage?.persist?.().catch(() => {});
    startGps();
    if (tapped) speak("start");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) sweepUntil = performance.now() + 700;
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
  stopGps();
  letSleep();
  hush();
  mount();
  $("drive").hidden = $("sheet").hidden = true;
  opened = false;
  $("start").hidden = false;
  render();
}

/** 切到別的 App 就停；回來重新定位、重新常亮，不沿用離開前的數字。 */
function visible() {
  if (document.hidden) {
    hush();
    if (mode === "gps") {
      stopGps();
      tell("", "");
      render();
    }
  } else if (mode) {
    if (mode === "gps") startGps();
    keepAwake();
    resume();
  }
}

function tick() {
  if (document.hidden) return;
  const now = Date.now();
  if (mode === "gps") checkGps(now);
  keepAwake();
  maybeUpdate(now);
  render();
}

const USUAL = { alert: 500, night: 0, car: 0 };

function mark() {
  for (const box of document.querySelectorAll(".pick")) {
    const value = store.get(box.dataset.key, USUAL[box.dataset.key]);
    for (const b of box.children) b.setAttribute("aria-pressed", Number(b.value) === value);
  }
  $("voice").setAttribute("aria-checked", store.get("voice", 1) === 1);
  const names = [];
  for (const id of ["mobile", ...Object.keys(KINDS), "weak"]) {
    $(id).setAttribute("aria-checked", wants(id));
    $(id).parentElement.hidden = !(id in CARS[car()]);
    if (wants(id)) names.push($(`${id}-name`).firstChild.data);
  }
  text("more-on", names.join("、") || "全部關閉");
  const w = nextCarpool(hov, Date.now());
  const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8)}`;
  text("hov-when", w ? `${w.from ? md(w.from) + (w.to > w.from ? `–${md(w.to)}` : "") : `每週${"日一二三四五六"[w.day]}`} ${w.start}–${w.end} 時，國${w.road}${w.way}` : "目前沒有公告");
  for (const b of document.querySelectorAll(".looks button")) b.setAttribute("aria-pressed", b.dataset.style === style.key);
  const row = document.querySelector("#start .looks"); // 選到的風格捲到中間
  const on = row.querySelector("[aria-pressed=true]");
  row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
}

// ---- 設定頁：往右滑出來，往左滑回去 ----

let opened = false;
let drag = null;

function peek() {
  if (!$("sheet").hidden) return;
  mark();
  unfold(false);
  text("demo", mode === "demo" ? "回到 GPS" : "看示範行車");
  $("sheet").hidden = false;
  $("body").scrollTop = 0;
  where();
}

/** 把設定頁移到定位：x 是離完全打開還差多少，0 是全開。 */
function slide(x, glide) {
  $("sheet").classList.toggle("glide", glide && !matchMedia("(prefers-reduced-motion: reduce)").matches);
  $("sheet").style.transform = x ? `translateX(${x}px)` : "";
}

function openSheet() {
  $("toast").hidden = true;
  if ($("sheet").hidden) {
    peek();
    slide(-innerWidth, false);
    $("sheet").offsetWidth; // 先排好位置，下一步才有滑動效果
  }
  opened = true;
  store.set("swiped", 1);
  slide(0, true);
  render();
}

function closeSheet() {
  opened = false;
  slide(-innerWidth, true);
  setTimeout(() => {
    if (!opened && !drag) $("sheet").hidden = true;
  }, 260);
  render();
}

for (const page of [$("drive"), $("sheet")]) {
  page.addEventListener("pointerdown", (e) => {
    if (e.isPrimary && e.button === 0) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, on: false };
  });
  page.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.hypot(dx, dy) < 12) return;
      // 只認橫向，而且要往有頁面的那一邊；直的留給捲動。
      if (Math.abs(dx) < Math.abs(dy) * 1.3 || (opened ? dx > 0 : dx < 0)) {
        drag = null;
        return;
      }
      drag.on = true;
      page.setPointerCapture(e.pointerId);
      peek();
    }
    slide(opened ? Math.min(0, dx) : Math.min(0, dx - innerWidth), false);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { on, x, at } = drag;
    drag = null;
    if (!on) return;
    const far = Math.abs(e.clientX - x);
    const quick = far > 40 && far / Math.max(1, e.timeStamp - at) > 0.4;
    const flip = e.type === "pointerup" && (far > innerWidth * 0.3 || quick);
    if (flip !== opened) openSheet();
    else closeSheet();
    addEventListener("click", stopClick, { capture: true, once: true }); // 滑完不要順便按到按鈕
    setTimeout(() => removeEventListener("click", stopClick, { capture: true }), 50);
  };
  page.addEventListener("pointerup", end);
  page.addEventListener("pointercancel", end);
}

function stopClick(e) {
  e.stopPropagation();
  e.preventDefault();
}

$("go").onclick = () => enter("gps");
$("try").onclick = () => enter("demo");
$("menu").onclick = openSheet;
$("close").onclick = closeSheet;
$("demo").onclick = () => enter(mode === "demo" ? "gps" : "demo");
$("stop").onclick = leave;
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const [file] = $("file").files;
  $("file").value = ""; // 同一個檔案改過後可以再選一次
  if (file) await bring(file).catch(() => toast("這個檔案打不開"));
};
$("forget").onclick = forget;

// ---- 在地圖上看全部：有搜尋和篩選的 map.html，蓋在設定上面，定位和語音照常 ----

let board = null;
let boardFrom = null; // 打開時就在提醒的那一支，不用為了它關掉

function openBoard() {
  board = document.createElement("iframe");
  board.title = "全台測速地圖";
  board.src = "map.html";
  board.toggleAttribute("data-night", night);
  board.addEventListener("load", trim);
  board.addEventListener("leave", closeBoard);
  boardFrom = root.dataset.state === "calm" ? null : engine.find()?.p;
  $("board").replaceChildren(board);
  $("board").hidden = false;
  board.focus();
}

function closeBoard() {
  board = null;
  $("board").hidden = true;
  $("board").replaceChildren(); // 地圖很吃記憶體，看完就丟掉
}

/** 瀏海和底部橫條的寬度，裡面那一頁自己量不到。 */
function trim() {
  const inner = board?.contentDocument?.documentElement;
  const css = getComputedStyle(root);
  for (const side of ["top", "bottom", "left", "right"]) {
    inner?.style.setProperty(`--${side}`, (side === "bottom" && css.getPropertyValue("--below")) || css.getPropertyValue(`--${side}`) || "0px");
  }
}
$("show").onclick = openBoard;

$("whole").onclick = () => (atlas.free ? atlas.follow() : atlas.whole());

// 地圖上的手指：兩指縮放和移動；自己拖著看的時候一指也能移動，點一下看是哪一支。
// 一指往右滑永遠是打開設定，所以往右拖不算移動地圖（由下面設定頁的手勢先判斷）。
const fingers = new Map();
let still = null;
let tapped = { at: 0 };
$("scene").addEventListener("click", (e) => {
  if (style.key === "map" && e.target.localName === "button") atlas.visit(e.target.textContent);
});
$("scene").addEventListener("pointerdown", (e) => {
  if (style.key !== "map" || e.target.localName === "button") return;
  if (e.isPrimary) fingers.clear(); // iPhone 有時不說手指離開了，別把新的當成第二指
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size > 1) {
    if (drag?.on) closeSheet();
    drag = null;
    e.stopPropagation();
  }
  still = fingers.size === 1 ? { x: e.clientX, y: e.clientY } : null;
});
$("scene").addEventListener("pointermove", (e) => {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  const old = [...fingers.values()].map((q) => ({ ...q }));
  [f.x, f.y] = [e.clientX, e.clientY];
  const now = [...fingers.values()];
  if (still && Math.hypot(f.x - still.x, f.y - still.y) > 8) still = null;
  if (now.length === 2) {
    const [a, b] = [old, now].map(([p, q]) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, d: Math.hypot(p.x - q.x, p.y - q.y) }));
    atlas.zoom(b.x, b.y, a.d / Math.max(1, b.d));
    atlas.move((a.x - b.x) * atlas.view.mpp, (a.y - b.y) * atlas.view.mpp);
  } else if (now.length === 1 && atlas.free && !still && !drag) atlas.move((old[0].x - f.x) * atlas.view.mpp, (old[0].y - f.y) * atlas.view.mpp);
});
for (const name of ["pointerup", "pointercancel"]) {
  addEventListener(name, (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (name === "pointerup" && still && (atlas.free || !atlas.car)) { // 跟車時點到沒有作用
      const twice = e.timeStamp - tapped.at < 350 && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) < 40;
      tapped = twice ? { at: 0 } : { at: e.timeStamp, x: e.clientX, y: e.clientY };
      if (twice) atlas.closer(e.clientX, e.clientY);
      else if (atlas.free) atlas.pick(e.clientX, e.clientY);
    }
    still = null;
  }, { capture: true });
}
$("scene").addEventListener("wheel", (e) => {
  if (style.key !== "map") return;
  e.preventDefault();
  atlas.zoom(e.clientX, e.clientY, 2 ** (clampWheel(e.deltaY) / 300));
}, { passive: false });
const clampWheel = (d) => Math.max(-240, Math.min(240, d));

/** 在地圖上點到的那一支：是什麼、在哪裡。 */
function about({ kind, limit, p }) {
  return [`${nameOf(kind)}${limit ? `，限 ${limit}` : ""}${p.weak || p.doubt ? "（未確認）" : ""}`, p.addr + (p.dir && !p.addr.includes(p.dir) ? `，${p.dir}` : "")];
}
$("update").onclick = () => (navigator.onLine ? update(true) : toast("沒有網路"));
for (const box of document.querySelectorAll(".pick")) {
  box.onclick = (e) => {
    if (!e.target.value) return;
    store.set(box.dataset.key, e.target.value);
    nightAt = 0;
    mark();
    render();
  };
}

function unfold(open) {
  $("more").setAttribute("aria-expanded", open);
  $("rest").hidden = !open;
}
$("more").onclick = () => unfold($("rest").hidden);

for (const id of ["mobile", ...Object.keys(KINDS), "weak"]) {
  $(id).onclick = () => {
    store.set(keep(id), wants(id) ? 0 : 1);
    mark();
    render();
  };
}

$("voice").onclick = () => {
  store.set("voice", 1 - store.get("voice", 1));
  hush();
  speak("start");
  mark();
};

// 橫式的左邊分類：點了捲到那一段，捲動時標出現在看的是哪一段。
const parts = [...$("body").children];
for (const part of parts) {
  const b = document.createElement("button");
  b.append(part.dataset.name);
  b.onclick = () => {
    $("body").scrollTop = part.offsetTop;
    where(part);
  };
  $("side").append(b);
}

function where(part) {
  const top = $("body").scrollTop + 40;
  const now = part ?? parts.findLast((x) => x.offsetTop <= top) ?? parts[0];
  parts.forEach((x, i) => $("side").children[i].setAttribute("aria-current", x === now));
}
$("body").addEventListener("scroll", () => where(), { passive: true });

document.addEventListener("visibilitychange", visible);
addEventListener("pageshow", (e) => e.persisted && visible());
document.addEventListener("pointerup", () => {
  keepAwake();
  if (!mode) return;
  resume();
  if (muteSince) speak("start"); // 剛打開聲音，說一句讓人知道有聲音了
  muteSince = 0;
});
addEventListener("online", () => {
  tried = mapTried = 0;
  maybeUpdate(Date.now());
});
addEventListener("resize", () => {
  layout();
  atlas.fit();
  trim();
});
new ResizeObserver(layout).observe(document.body);
addEventListener("scroll", () => tail && scrollY > 0 && scrollTo(0, 0)); // 多畫的那一段不給捲

$("install").hidden = standalone;
if (!("geolocation" in navigator)) warn("這個瀏覽器不支援定位，請改用 Safari 打開。");
else if (!canWake) warn("這支 iPhone 的系統版本不能自動保持常亮。行車前請到「設定 › 螢幕顯示與亮度 › 自動鎖定」選「永不」。");
dress(store.get("style", 0));
mark();
// 用過一次以後，打開就用上次的設定直接開始；第一次才停在開始畫面說明定位。
if (store.get("used", 0)) enter("gps", false);
else $("start").hidden = false;
render();
await loadSaved();
maybeUpdate(Date.now());
render();
setInterval(tick, 500);
const updating = Boolean(navigator.serviceWorker?.controller);
navigator.serviceWorker?.addEventListener("controllerchange", () => {
  if (updating && !store.get("used", 0)) location.reload(); // 還在第一次的開始畫面就直接換上，其他時候下次打開再換
});
navigator.serviceWorker?.register("sw.js").catch(() => {});
