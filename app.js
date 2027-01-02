import { AHEAD, COMPASS, Engine, SPOTS, bearing, carpool, chosen, dark, demo, diff, dist, heads, join, netOf, nextCarpool, pace, parse, south } from "./engine.js";
import { MAX, STYLES, gauge } from "./styles.js";
import { Drive } from "./drive.js";
import { Lights, NEED, countdown } from "./lights.js";
import { Freeway, WORDS, events, speeds } from "./freeway.js";
import { Atlas, loadBase, trailAt } from "./atlas.js";
import { Way } from "./road.js";
import { nameOf } from "./marks.js";
import { approach, check, hush, ready, resume, sample, say, talking, unlock, warning } from "./voice.js";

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
  drop(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // 同上。
    }
  },
};

/** 存在這支手機裡的清單：自己存的測速點、按過「這裡沒有」的。 */
const list = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? [];
    } catch {
      return [];
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 無痕模式存不了，這次照樣有效。
    }
  },
};

let mode = ""; // "gps" 或 "demo"；打開後馬上就是 "gps"
let saved = [];
let dataAt = 0;

// ---- 定位 ----

let watch = null;
let watchAt = 0;
let got = 0; // 最後一次收到新位置的時間，0 表示沒有可用的位置
let stamp = 0;
let polled = 0;
let answered = false; // 使用者回答過定位詢問了沒
let blocked = false; // 沒有定位權限，或不支援定位：等人點畫面或回到這裡再試，不要一直跳詢問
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
  blocked = !("geolocation" in navigator);
  if (blocked) tell("不支援定位", "請用 Safari 打開。");
  else if (store.get("used", 0)) tell("", ""); // 沒訊號只看左上角的圖示
  else tell("請允許定位", "位置不會上傳。");
  if (!blocked) listen();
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
  const known = (v) => (typeof v === "number" && v >= 0 ? v : -1);
  if (got && engine.murky(known(c.speed), c.accuracy)) return;
  told = told.filter((t) => !t.guess || now - t.said < 15000); // 推算時講的可能太早，真的快到了再講一次
  for (const t of told) t.guess = false;
  if (!got) {
    tell("", "");
    store.set("used", 1);
  }
  got = now;
  lostAt = 0;
  engine.take(c.latitude, c.longitude, known(c.speed), known(c.heading), c.accuracy, time);
  lights.take(engine, upstairs());
  freeway.take(engine, decks());
  engine.free = freeway.main && decks() !== false; // 在國道上就不理平面道路的測速
  render();
}

function failed(e) {
  if (mode !== "gps") return;
  answered = e.code !== 1;
  if (e.code === 1) {
    blocked = true;
    tell("沒有定位權限", "請到「設定 › 隱私權與安全性 › 定位服務 › Safari 網站」選「使用 App 期間」，打開「精確位置」。");
    render();
  }
}

function checkGps(now) {
  if (got && now - got > LOST && !engine.dive(now - got)) {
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
  if (blocked) return;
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

const REST = 15 * 60 * 1000; // 停這麼久就不再強制亮著
const DARK = 30 * 60 * 1000; // 沒有 GPS 要更久：可能只是塞在隧道裡，也可能停進地下室了
let movedAt = 0; // 最後一次在動，或有人碰畫面
const resting = (now) => mode === "gps" && now - movedAt > (engine.has ? REST : DARK);

async function keepAwake() {
  if (resting(Date.now())) return letSleep();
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

const TAP = "點一下畫面";

function wakeNote(now) {
  if (!canWake) return "「設定 › 螢幕顯示與亮度 › 自動鎖定」選「永不」";
  if (wake) darkSince = 0;
  else darkSince ||= now;
  if (resting(now)) return "開車前點一下畫面";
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
const HINT = "map-only.csv"; // 只知道路名或大範圍的；沒有也能用
const OWN = "own.csv"; // 自己匯入的，只存在這支手機
const ROADS = "roads.json"; // 每支測速點前面 2 公里的路線；沒有也能用，只是判斷比較粗
const WAY = "freeway.json"; // 國道的線形和里程，用來對即時路況
const SIGNALS = "signals.json"; // 臺北市的紅綠燈時制；人在附近才下載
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
      const s = r && (await r.text());
      if (s) more[name] = parse(s);
      if (s && name === OWN) ownText = s;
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
const more = { [OTHERS]: [], [OSM]: [], [CROSS]: [], [HINT]: [], [OWN]: [] };
let ownText = ""; // 自己匯入的原文，備份時一起帶走
let fresh = null; // 剛存的先不提醒，開遠了才算
let pinned = [];
let count = { sure: 0, spots: 0, rest: 0, rail: 0, weak: 0, hint: 0 };

function use(points, at) {
  saved = points;
  dataAt = at;
  mount();
}

function mount() {
  const all = [...saved, ...Object.values(more).flat(), ...carpool(hov), ...mine.map(mineAt)];
  join(all, roads);
  engine.net = netOf(roads);
  for (const p of all) {
    p.gone = gone.some((g) => sameSpot(g, p));
    p.hold = !!p.mine && p.mine === fresh;
  }
  pinned = all.filter((p) => p.mine);
  const many = (test) => all.filter((p) => !p.hint && test(p)).length - more[OWN].filter((p) => !p.hint && test(p)).length;
  count = { sure: many((p) => !p.weak && !p.spot && !p.mine), spots: many((p) => !p.weak && COMMON.includes(p.spot)), rest: many((p) => !p.weak && EXTRAS.includes(p.spot)), rail: more[CROSS].length, weak: many((p) => p.weak), hint: more[HINT].length };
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

// 紅燈還有幾秒：對時的結果只存在這支手機
const lights = new Lights(list.get("lights"), (log) => list.set("lights", log));
const reds = () => store.get("red", 1) === 1;
let redAt = 0; // 最後一次下載成功
let redTried = 0;
let redBusy = false;

async function updateRed(now) {
  if (redBusy || mode !== "gps" || !engine.has || !reds() || Math.abs(engine.lat - 25.08) > 0.16 || Math.abs(engine.lon - 121.56) > 0.15) return;
  redBusy = true;
  try {
    if (!lights.size) {
      const r = await (await openStore()).match(SIGNALS);
      if (r) lights.load(await r.json());
    }
  } catch {
    // 存的壞了就重新下載。
  }
  try {
    if (navigator.onLine && now - redAt > FRESH && now - redTried > RETRY) {
      redTried = now;
      const r = await fetch(SIGNALS, { cache: "no-cache", signal: AbortSignal.timeout(30000) });
      if (r.ok) {
        const text = await r.text();
        lights.load(JSON.parse(text));
        redAt = now;
        await (await openStore()).put(SIGNALS, new Response(text));
      }
    }
  } catch {
    // 下次再試，先用上一份。
  }
  redBusy = false;
}

// 國道即時路況：在國道上才去問交通部，問的是全國道，不會把你的位置傳出去
const freeway = new Freeway();
const live = () => store.get("live", 1) === 1;
const TDX = "https://tdx.transportdata.tw/api/basic/";
const DAY = 20; // 沒有帳號，交通部一天只讓問這麼多次
let wayAt = 0; // 路段線形最後一次下載成功
let wayTried = 0;
let wayBusy = false;
let liveAt = 0; // 路況最後一次更新
let liveNext = 0;
let liveBusy = false;
let liveDone = ""; // 哪一天問完了

async function updateWay(now) {
  if (wayBusy || mode !== "gps" || !engine.has || !live()) return;
  if (freeway.parts.length && (!navigator.onLine || now - wayAt < 24 * FRESH || now - wayTried < RETRY)) return;
  if (!freeway.parts.length && now - wayTried < 60000) return;
  wayBusy = true;
  try {
    if (!freeway.parts.length) {
      const r = await (await openStore()).match(WAY);
      if (r) freeway.load(await r.json());
    }
  } catch {
    // 存的壞了就重新下載。
  }
  try {
    wayTried = now;
    if (navigator.onLine) {
      const r = await fetch(WAY, { cache: "no-cache", signal: AbortSignal.timeout(30000) });
      if (r.ok) {
        const text = await r.text();
        freeway.load(JSON.parse(text));
        wayAt = now;
        await (await openStore()).put(WAY, new Response(text));
      }
    }
  } catch {
    // 下次再試，先用上一份。
  }
  wayBusy = false;
}

/** 今天問過幾次。一天只有 20 次，前半小時問得勤，之後慢慢問。 */
const asked = () => {
  const [d, n] = list.get("asked");
  return d === today() ? n : 0;
};
const today = () => new Date().toISOString().slice(0, 10); // 交通部早上 8 點重新算次數

async function ask(path) {
  list.set("asked", [today(), asked() + 1]);
  const r = await fetch(`${TDX}${path}?%24format=JSON`, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) });
  if (r.status === 429) liveDone = today();
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

async function updateLive(now) {
  if (liveBusy || mode !== "gps" || !live() || !freeway.on || !navigator.onLine || now < liveNext || liveDone === today() || asked() >= DAY) return;
  liveBusy = true;
  const n = asked();
  liveNext = now + (n < 8 ? 6 : 10) * 60000;
  const jobs = [["v2/Road/Traffic/Live/Freeway", (j) => {
    freeway.speeds = speeds(j);
    freeway.spedAt = Date.parse(j.SrcUpdateTime) || now;
  }]];
  if (n < 10 || now - freeway.eventsAt > 15 * 60000) jobs.unshift(["v1/Traffic/RoadEvent/LiveEvent/Freeway", (j) => {
    freeway.events = events(j, now);
    freeway.eventsAt = now;
  }]);
  for (const r of await Promise.allSettled(jobs.map(async ([path, use]) => use(await ask(path))))) {
    if (r.status === "fulfilled") liveAt = now;
    else liveNext = Math.min(liveNext, now + 2 * 60000); // 沒問到，兩分鐘後再試
  }
  liveBusy = false;
}

/** 小牌子：國道路況，或前方的科技執法、闖紅燈，近的那一個。{ 圖示 kind, 字 a, b, 要講的 say }。 */
function outlook(now) {
  const mild = engine.has ? engine.mild : null;
  const road = traffic(now);
  if (!mild || (road && road.d < mild.d)) return road;
  return { kind: mild.p.spot, a: called(mild.p), b: metres(mild.d).join(" "), say: road?.say };
}

function traffic(now) {
  if (!live()) return null;
  const all = mode === "demo" ? demoRoad() : engine.has && !engine.dark ? freeway.ahead(now) : [];
  if (!all.length) return null;
  const x = all[0];
  const far = (m) => (m >= 950 ? `${(m / 1000).toFixed(1)} 公里` : `${Math.max(1, Math.round(m / 50)) * 50} 公尺`);
  return { d: x.d, kind: x.kind, a: x.note || WORDS[x.kind], b: x.inside ? (x.left > 300 ? `剩 ${far(x.left)}` : "") : far(x.d), say: freeway.say(all, now) };
}

// LED 倒數的點陣，每個數字 5×7
const DOTS = ["0e11131519110e", "040c040404040e", "0e11010204081f", "0e11010601110e", "02060a121f0202", "1f101e0101110e", "0608101e11110e", "1f010204080808", "0e11110e11110e", "0e11110f01020c"];

/** 紅燈剩幾秒：畫成 LED 點陣；綠燈寫字。 */
function countdownTo(s) {
  if ($("red-n").textContent === s) return;
  text("red-n", s);
  const n = /^\d+$/.test(s) ? s : "";
  $("red-led").setAttribute("viewBox", `0 0 ${n.length * 36 - 6 || 1} 42`);
  $("red-led").innerHTML = [...n].map((c, i) => Array.from({ length: 35 }, (_, k) => {
    const row = parseInt(DOTS[c].substr((k / 5 | 0) * 2, 2), 16);
    const on = row >> (4 - k % 5) & 1;
    return `<circle class="${on ? "on" : "off"}" cx="${i * 36 + 3 + k % 5 * 6}" cy="${3 + (k / 5 | 0) * 6}" r="${on ? 3 : 1.8}"/>`;
  }).join("")).join("");
}

/** 綠燈了還沒動：2 剛要提醒，1 圖示還留著，0 不用。 */
function beckon(now) {
  if (!engine.has || engine.kmh || !reds()) return 0;
  if (mode !== "demo") return lights.ring(now);
  if (!demoGreen || now < demoGreen + 3000) return 0;
  const first = demoRang !== demoGreen;
  demoRang = demoGreen;
  return first ? 2 : 1;
}

/** 在高架、快速道路或匝道上：下面路口的紅綠燈跟你無關。 */
function upstairs() {
  let sum = 0;
  for (const [id, x] of engine.lane?.on ?? []) if (engine.lane.net.kind(id >> 1)) sum += x.p;
  return sum > 0.5;
}

/** 路網認得出來的話：在高架、國道上 true，在平面 false；不確定是 null。 */
function decks() {
  let up = 0;
  let down = 0;
  for (const [id, x] of engine.lane?.on ?? []) if (engine.lane.net.kind(id >> 1)) up += x.p;
    else down += x.p;
  return up > 0.9 ? true : down > 0.9 ? false : null;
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
  updateRed(now);
  updateWay(now);
  updateLive(now);
  if ((style.key === "map" || style.key === "tesla") && !mapAt && now - mapTried > RETRY) prepare();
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
    updateMore(HINT, 50);
    updateHov();
    try {
      await (await openStore()).put(FILE, new Response(text, { headers: { "x-date": at } }));
    } catch {
      // 手機空間不足或無痕模式：這次照樣能用，只是存不下來。
    }
    if (byHand) toast(`已更新，${comma(count.sure)} 個`);
  } catch (e) {
    if (e.message !== "連不到網路") note = saved.length ? `更新失敗，沿用 ${day(dataAt)}` : "下載失敗";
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
  if (!points.length) return toast("要有 Longitude 和 Latitude 欄位");
  more[OWN] = points;
  ownText = s;
  mount();
  render();
  try {
    await (await openStore()).put(OWN, new Response(s));
    toast(`已匯入 ${comma(points.length)} 個`);
  } catch {
    toast(`已匯入 ${comma(points.length)} 個，手機存不下，關掉就沒了`);
  }
}

async function forget() {
  more[OWN] = [];
  ownText = "";
  mount();
  render();
  await (await openStore()).delete(OWN);
  toast("已移除");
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
  if (!saved.length) return loading ? "下載中" : "沒有測速點，請連網";
  return Date.now() - dataAt > OLD ? `${day(dataAt)} 的資料，太舊了` : `${day(dataAt)} 更新`;
}

// ---- 自己存的點、隱藏誤報：都只留在這支手機 ----

let mine = list.get("mine"); // { lat, lon, head, lim, at, near }
let gone = list.get("gone"); // { lat, lon, kind, dir, name, at }

const mineAt = (m) => ({ lat: m.lat, lon: m.lon, lim: m.lim, dir: `往${way(m.head)}`, addr: m.near, heads: [m.head], per: null, section: false, mobile: false, weak: false, spot: "", lane: "", road: "", only: "", mine: m });
const way = (h) => COMPASS[Math.round(h / 45) % 8];

/** 同一種、同方向、80 公尺內的算同一支：每天更新的資料，位置可能差一點。 */
function sameSpot(g, p) {
  if (g.kind !== kindOf(p) || dist(g.lat, g.lon, p.lat, p.lon) > 80) return false;
  const [a, b] = [heads(g.dir), p.heads];
  return g.dir === p.dir || !a || !b || a.some((x) => b.some((y) => diff(x, y) < 90));
}

function changed() {
  list.set("mine", mine);
  list.set("gone", gone);
  mount();
  book();
  render();
}

/** 看到新的測速，存下現在的位置和方向。 */
function keepHere() {
  if (engine.dark) return toast("沒有 GPS，不能存");
  if (!engine.has || engine.head < 0) return toast("開動後才能存");
  if (mode === "demo") return toast("示範不會存");
  let near = null;
  let best = 1e9;
  for (const p of saved) {
    const d = dist(engine.lat, engine.lon, p.lat, p.lon);
    if (d < best) [near, best] = [p, d];
  }
  const m = { lat: engine.lat, lon: engine.lon, head: Math.round(engine.head), lim: 0, at: Date.now(), near: best < 3000 ? `${near.addr.slice(0, 18)}附近` : "" };
  mine = [...mine, m];
  fresh = m;
  changed();
  toast("已存", () => {
    mine = mine.filter((x) => x !== m);
    changed();
  });
}

/** 按「這裡沒有」：以後不再提醒這一支；自己存的就刪掉。 */
function dismiss(p) {
  if (mode === "demo") return toast("示範不會存");
  const before = [mine, gone];
  if (p.mine) mine = mine.filter((m) => m !== p.mine);
  else gone = [...gone, { lat: p.lat, lon: p.lon, kind: kindOf(p), dir: p.dir, name: `${p.spot ? SPOTS[p.spot] : p.section ? "區間測速" : p.mobile ? "移動測速" : "固定測速"}${p.lim ? `，限 ${p.lim}` : ""}`, addr: p.addr, at: Date.now() }];
  lately = null;
  alerted.clear();
  changed();
  toast("不再提醒", () => {
    [mine, gone] = before;
    changed();
  });
}

// ---- 備份與還原：自己存的點、不提醒的、匯入的檔案和設定，放進一個檔案，由人決定存到哪裡 ----

const APP = "tw-speed-cameras";
const bit = (v) => v === 0 || v === 1;
const between = (a, b) => (v) => Number.isFinite(v) && v >= a && v <= b;
const words = (v, most = 120) => (typeof v === "string" ? v.slice(0, most) : "");

/** 每個設定和它合理的值。 */
const settings = () => ({
  style: (v) => Number.isInteger(v) && v >= 0 && v < STYLES.length, alert: (v) => [0, 300, 500, 1000].includes(v), night: (v) => [0, 1, 2].includes(v), car: (v) => [0, 1, 2, 3].includes(v),
  voice: bit, weak: bit, rough: bit, beep: (v) => [0, 1, 2, 3].includes(v), quiet: bit, fast: (v) => v === 0 || between(40, 150)(v),
  ...Object.fromEntries(RIDES.flatMap((ride, i) => Object.keys(CARS[i]).map((id) => [i ? `${ride}-${id}` : id, bit]))),
});

async function backup() {
  const set = {};
  for (const [key, fits] of Object.entries(settings())) {
    const v = store.get(key, NaN);
    if (fits(v)) set[key] = v;
  }
  const name = `測速速度盤備份-${new Date().toLocaleDateString("sv")}.json`;
  const file = new File([JSON.stringify({ app: APP, at: Date.now(), mine, gone, own: ownText, set })], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] }); // iPhone 會跳出分享選單，選「儲存到檔案」
    } catch (e) {
      if (e.name === "AbortError") return; // 自己按了取消
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast("已備份");
}

/** 跟現在的合在一起，不會蓋掉手機裡已經有的點。每一筆都檢查過才收。 */
async function restore(file) {
  const data = JSON.parse(file.size < 2e7 ? await file.text() : "");
  if (data?.app !== APP) throw new Error("不是備份檔");
  const rows = (v) => (Array.isArray(v) ? v.slice(0, 5000) : []).filter((x) => x && between(20, 27)(x.lat) && between(116, 123)(x.lon));
  const near = (a, b) => Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
  const kinds = ["fixed", "section", "mobile", ...Object.keys(SPOTS)];
  const at = (x) => (between(0, 8e15)(x.at) ? x.at : Date.now());
  const add = rows(data.mine).filter((x) => between(0, 360)(x.head) && !mine.some((m) => near(m, x) && diff(m.head, x.head) < 1))
    .map((x) => ({ lat: x.lat, lon: x.lon, head: x.head, lim: between(0, 150)(x.lim) ? x.lim : 0, at: at(x), near: words(x.near) }));
  const hide = rows(data.gone).filter((x) => kinds.includes(x.kind) && !gone.some((g) => near(g, x) && g.kind === x.kind && g.dir === x.dir))
    .map((x) => ({ lat: x.lat, lon: x.lon, kind: x.kind, dir: words(x.dir), name: words(x.name), addr: words(x.addr), at: at(x) }));
  const own = !ownText && typeof data.own === "string" && parse(data.own).length ? data.own : "";
  const before = [mine, gone, {}];
  for (const [key, fits] of Object.entries(settings())) {
    const v = data.set?.[key];
    if (!fits(v)) continue;
    before[2][key] = store.get(key, NaN);
    store.set(key, v);
  }
  if (own) await bring(new File([own], OWN));
  const apply = () => {
    dress(store.get("style", 0));
    nightAt = 0;
    changed();
    mark();
  };
  mine = [...mine, ...add];
  gone = [...gone, ...hide];
  apply();
  toast(`已還原${add.length ? `、自存 ${add.length} 個` : ""}${hide.length ? `、不提醒 ${hide.length} 個` : ""}${own ? "、匯入的檔案" : ""}`, () => {
    [mine, gone] = before;
    for (const [key, v] of Object.entries(before[2])) Number.isNaN(v) ? store.drop(key) : store.set(key, v);
    if (own) forget();
    apply();
  });
}

/** 設定頁的清單。 */
function book() {
  const row = (name, small, ...buttons) => {
    const line = document.createElement("div");
    line.className = "line";
    const words = document.createElement("h3");
    const note = document.createElement("small");
    note.append(small);
    words.append(name, note);
    line.append(words, ...buttons);
    return line;
  };
  const button = (name, run) => {
    const b = document.createElement("button");
    b.className = "tiny";
    b.append(name);
    b.onclick = run;
    return b;
  };
  $("book").replaceChildren(
    ...mine.map((m) => {
      const pick = document.createElement("select");
      pick.setAttribute("aria-label", "速限");
      for (const v of [0, 30, 40, 50, 60, 70, 80, 90, 100, 110]) pick.append(new Option(v ? `限 ${v}` : "速限？", v, false, v === m.lim));
      pick.onchange = () => {
        mine = mine.map((x) => (x === m ? { ...m, lim: Number(pick.value) } : x));
        changed();
      };
      return row(`往${way(m.head)}`, `${when(m.at)}${m.near && `，${m.near}`}`, pick, button("刪除", () => {
        mine = mine.filter((x) => x !== m);
        changed();
      }));
    }),
    ...gone.map((g) => row(`不提醒 ${g.name}`, g.addr, button("恢復", () => {
      gone = gone.filter((x) => x !== g);
      changed();
    }))));
  $("book").previousElementSibling.hidden = mine.length + gone.length > 0;
}

// ---- 車種：決定「更多提醒」有哪些開關、預設開不開 ----

const RIDES = ["car", "moto", "heavy", "all"];
const CARS = [
  { mobile: 1, spots: 1, rail: 1, hov: 1, noise: 0, other: 0 }, // 小客車
  { mobile: 1, spots: 1, rail: 1, moto: 1, noise: 0, other: 0 }, // 機車
  { mobile: 1, spots: 1, rail: 1, moto: 1, noise: 0, other: 0 }, // 重機
  { mobile: 1, spots: 1, rail: 1, hov: 1, moto: 1, truck: 1, weigh: 1, noise: 0, other: 0 }, // 全車種
];
/** 每個開關管哪幾種點（代號見 engine.js 的 SPOTS）。移動測速另外判斷。 */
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

/** 未確認的點要不要加入地圖和提醒；這個和下一個都不分車種。 */
if (store.get("weak", -1) < 0 && RIDES.some((r) => store.get(`${r}-weak`, 0) === 1)) store.set("weak", 1); // 舊版每種車分開記
const maybe = () => store.get("weak", 0) === 1;
/** 只知道路段或區域的要不要加入地圖和提醒。 */
const rough = () => store.get("rough", 1) === 1;

// ---- 畫面 ----

let dial;
let style;
const view = new Drive(); // 特斯拉風格的實景
view.way = new Way();

// ---- 特斯拉風格的車牌：只存在這支手機 ----

const plate = () => String(list.get("plate")[0] ?? "");

/** 只留英文、數字和一槓；沒打槓就補在英文和數字中間。 */
function tidy(s) {
  const t = s.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return t.replace(/^([A-Z]{2,3})(\d{3,4})$/, "$1-$2").replace(/^(\d{3,4})([A-Z]{2,3})$/, "$1-$2").slice(0, 8);
}

function engrave() {
  view.plate = plate() || "SENTRA";
  for (const t of $("dial").querySelectorAll(".plate")) t.textContent = view.plate;
  view.letter();
}

$("plate").oninput = () => {
  list.set("plate", [tidy($("plate").value)]);
  engrave();
};
$("plate").onchange = () => {
  $("plate").value = plate();
};
$("plate").onkeydown = (e) => {
  if (e.key === "Enter") $("plate").blur();
};

function dress(index) {
  style = STYLES[index] ?? STYLES[0];
  $("drive").dataset.style = style.key;
  view.stop();
  for (const part of ["scene", "over"]) $(part).innerHTML = style[part] ?? "";
  dial = gauge($("dial"), style, false, $("over").querySelector(".hand"));
  dial.point(shown);
  $("drive").classList.toggle("real", style.key === "tesla" && view.start($("scene")));
  if (style.key === "tesla") {
    engrave();
    prepare();
  }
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
  mapAt = await loadBase(mapAt, (base) => {
    atlas.use(base);
    view.way.use(base);
  }, () => {
    mapTried = Date.now();
    render();
  });
  mapping = false;
  if (style.key === "map" || style.key === "tesla") render();
}

/** 特斯拉風格：前面的路、路口的紅綠燈、國道的路況。 */
function survey(now, wait, go) {
  if (style.key !== "tesla") return;
  const demo = mode === "demo";
  if (engine.has) view.way.take(engine, demo ? false : decks(), demo ? trailAt(engine.lat) : null);
  let light = null;
  if (engine.has && !engine.dark && reds()) {
    const text = go ? "go" : wait ? String(wait) : "";
    if (demo) light = HALT + 12 > demoAt ? { d: HALT + 12 - demoAt, text } : null;
    else if (!upstairs()) {
      const f = lights.wait ?? (engine.head >= 0 ? lights.front(engine.lat, engine.lon, engine.head) : null);
      light = f && { d: f.d, text };
    }
  }
  const x = traffic(now);
  view.more(light, x && x.d > 0 && x.d < 650 ? { d: x.d, text: x.a } : null);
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
let rush = 0; // 指針現在往哪邊轉、轉多快
const GLIDE = 0.3; // 秒；指針和數字花多久跟上
const steady = matchMedia("(prefers-reduced-motion: reduce)"); // 手機設了「減少動態效果」
let frame = 0;
let last = 0;
let sweepUntil = 0;

function text(id, s) {
  if ($(id).textContent !== s) $(id).textContent = s;
}

function limited(limit) { // 限速牌的數字，三位數要小一點才放得進圈裡
  text("limit", limit > 0 ? String(limit) : "？");
  $("limit").setAttribute("font-size", limit > 99 ? 38 : 50);
  $("limit").setAttribute("y", limit > 99 ? 72.5 : 76.5);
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
  let trip = null;
  let aside = false;
  if (engine.has) {
    engine.alert = reachNow();
    engine.ride = RIDES[car()];
    engine.mobile = wants("mobile");
    engine.weak = maybe();
    engine.rough = rough();
    engine.soft = SOFT;
    engine.spots = new Set(Object.keys(KINDS).filter(wants).flatMap((id) => KINDS[id]));
    hit = engine.find();
    if (!hit) {
      a = "只顯示車速";
      b = "沒有測速點，請連網";
    } else if (!hit.ahead) {
      hit = null; // 前面沒有就什麼都不寫，錶盤移到正中間
      a = b = "";
    }
    trip = engine.trip();
    if (trip && hit && (hit.p.hint || !hit.on)) hit = null; // 還沒到下一支，先看平均
    if (hit) trip = null;
  }
  if (trip) {
    a = b = "";
    zone = trip.lim;
    state = trip.over ? "over" : Math.round(engine.kmh) > trip.lim ? "near" : "calm";
    limited(trip.lim);
    $("sign").dataset.kind = "speed";
    text("lead", trip.need ? `平均，降到 ${trip.need}` : trip.over ? "平均太快" : "區間平均");
    $("lead").classList.toggle("long", trip.need > 0);
    text("dist", String(trip.kmh));
    text("unit", trip.left < 995 ? `剩 ${Math.round(trip.left / 10) * 10} 公尺` : `剩 ${(trip.left / 1000).toFixed(1)} 公里`);
    $("bar").firstElementChild.style.transform = `scaleX(${trip.done})`;
  }
  if (hit) {
    const limit = engine.limitOf(hit.p);
    const { spot } = hit.p;
    weak = hit.p.weak || !!hit.p.hint;
    aside = engine.aside(hit.p); // 拍的是別的車道：提醒，但不變紅
    zone = aside ? 0 : limit;
    if (hit.on) state = !aside && limit > 0 && !engine.dark && Math.round(engine.kmh) > limit ? "over" : "near";
    limited(limit);
    $("sign").dataset.kind = spot || "speed"; // 科技執法和闖紅燈沒有速限，牌子換成圖案
    const words = called(hit.p);
    text("lead", words);
    $("lead").classList.toggle("long", words.length > 6); // 多一個字，字要小一點才放得下
    aim(hit, spot ? engine.reach(hit.p) : AHEAD);
    if (hit.inside) {
      text("dist", hit.loose ? "前方" : { 只有路段: "這條路" }[hit.p.hint] ?? (hit.p.hint ? "這一帶" : "路段中"));
      text("unit", "");
    }
    afar();
  }
  if (atlas.picked && state === "calm") {
    hit = trip = null; // 在地圖上點了哪一支，先看那一支；有提醒時還是提醒優先
    [a, b] = about(atlas.picked);
  }
  const list = hit?.on ? [hit, ...hit.rest] : []; // 正在提醒的每一支，第一個是大字那支
  const next = list.find((x) => x !== hit && !x.inside);
  text("next", next ? `${next.d >= hit.d ? "接著" : "還有"} ${metres(next.d).join(" ")} ${called(next.p)}${!next.p.spot && engine.limitOf(next.p) > 0 && !engine.aside(next.p) ? ` ${engine.limitOf(next.p)}` : ""}` : "");
  $("next").hidden = !next;
  showing = hit?.p ?? trip?.p ?? null;
  facing = state === "calm" ? [] : list.length ? list.map((x) => x.p) : [showing];
  if (hushed && showing && hushedNear(showing)) hushed.at = now;
  else if (hushed && now - hushed.at > AGAIN) hushed = null;
  $("card").toggleAttribute("data-hush", !!showing && hushedNear(showing));
  $("card").toggleAttribute("data-inside", !!hit?.inside);
  $("card").toggleAttribute("data-trip", !!trip);
  if (!hit) roll.p = null;
  seat(!hit && !trip, !hit && !trip && !a);
  $("drive").classList.toggle("halt", engine.has && !engine.kmh); // 真的停著；沒訊號不算，隧道裡車還在開
  const wait = !engine.has || engine.kmh || !reds() ? 0 : mode === "demo" ? countdown((demoGreen - now) / 1000) : lights.shown(now);
  const go = wait ? 0 : beckon(now);
  $("red").hidden = !wait && !go;
  $("red").toggleAttribute("data-go", go > 0);
  if (wait || go) countdownTo(go ? "綠燈" : String(wait));
  survey(now, wait, go);
  const road = wait || go ? null : outlook(now);
  $("road").hidden = !road;
  $("card").classList.toggle("full", !!road && !$("next").hidden);
  if (road) {
    const home = $("card").hidden ? $("drive") : $("card"); // 有測速卡片就是卡片的最後一列
    if ($("road").parentElement !== home) home.append($("road"));
    $("road").dataset.kind = road.kind;
    $("road").classList.toggle("long", road.a.length + road.b.length > 8);
    text("road-a", road.a);
    if ($("road-b").textContent !== road.b) $("road-b").innerHTML = road.b.replace(/[\d.]+/, "<em>$&</em>"); // 數字大，單位小
  }
  text("m1", a);
  text("m2", b);
  dial.number(digits());
  dial.limit(zone);
  dial.ahead(hit && !hit.p.spot ? hit.d : -1, $("limit").textContent);
  view.ahead(hit && !hit.p.spot && !hit.inside ? hit.p : null, hit?.d, $("limit").textContent);
  signal();
  const sleepy = mode === "gps" ? wakeNote(now) : "";
  const mute = muted(now);
  const stale = !saved.length || note || now - dataAt > OLD;
  icon("busy", loading || (mapping && (style.key === "map" || style.key === "tesla")));
  icon("net", !loading, stale, note || dataLabel());
  icon("sound", store.get("voice", 1), mute, mute ? "還沒有聲音，點一下畫面開啟" : "語音已開啟");
  icon("lock", !!sleepy, true, sleepy);
  text("top", mode === "demo" ? "示範" : "");
  text("clock", new Date(now).toTimeString().slice(0, 5));
  text("data-now", loading ? "更新中" : stale && saved.length ? "該更新了" : saved.length ? `${comma(count.sure)} 個` : "");
  text("data", loading ? "更新中" : [saved.length ? `${comma(count.sure)} 個 · ${when(dataAt)}` : dataLabel(), note, saved.length && now - dataAt > OLD ? "太舊了" : ""].filter(Boolean).join("，"));
  text("awake", sleepy && `螢幕會自己關，${sleepy}`);

  text("mine", more[OWN].length ? `已匯入 ${comma(more[OWN].length)} 個` : "");
  $("forget").hidden = !more[OWN].length;
  if (root.dataset.state !== state) root.dataset.state = state;
  root.toggleAttribute("data-weak", weak && state === "near"); // 未確認的用藍色；超速一樣變紅
  if (state !== "calm") tempo(hit ? 1 - hit.d / reach(hit.p) : 0);
  tools(state !== "calm" && hit ? hit : engine.has ? engine.mild : null, now);
  if (hud) reflect(hit, trip, state, road);
  root.toggleAttribute("data-night", night);
  view.head = engine.has ? engine.head : -1;
  view.wake();
  atlas.update({ demo: mode === "demo", has: engine.has, lat: engine.lat, lon: engine.lon, head: engine.head, kmh: engine.kmh, points: engine.points, state: weak && state === "near" ? "weak" : state, night, target: hit, wants: (p) => engine.wants(p, now), maybe: maybe(), rough: rough(), hidden: !mode || (opened && !$("sheet").classList.contains("glide")) });
  // 狀態列和畫面外的底色：行車時跟著風格，設定用自己的。
  const front = opened ? $("sheet") : hud ? $("hud") : $("drive");
  const bg = getComputedStyle(front).getPropertyValue("--bg").trim().replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
  const theme = document.querySelector("meta[name=theme-color]");
  if (theme.content !== bg) {
    theme.content = root.style.background = bg;
    if (mode && state === "calm" && !hud) {
      try {
        localStorage.setItem("bg", bg); // 給 early.js
      } catch {
        // 無痕模式存不了，沒關係。
      }
    }
    $("strip").hidden = light(bg) < 0.3;
    $("strip").style.setProperty("--shade", bg.slice(1).match(/../g)?.map((c) => Math.round(parseInt(c, 16) * 0.12)).join(" ") ?? "0 0 0"); // 用同色系的深色
  }
  const clips = list.length ? announce(list, state, now) : trip ? average(trip, now) : [];
  const past = pass(list, now);
  if (past.length) owed = { clips: past, at: now };
  if (engine.ended) {
    const { p, kmh } = engine.ended;
    if ((!hit || state === "calm") && !hushedNear(p) && !(quiet() && kmh <= engine.limitOf(p))) clips.push("zoneend");
    toast(`平均 ${Math.round(engine.ended.kmh)}`);
    engine.ended = null;
  }
  const step = climb(now, state === "over");
  if (step && !clips.length && !talking() && (!store.get("voice", 1) || ready())) clips.push(`s${step}`);
  const climbed = clips.includes(`s${step}`) && passedStep(step, now);
  if (go === 2 && !quiet()) clips.push("green");
  const say = road?.say;
  if (say && !clips.length && !(hit?.on && !hit.inside && hit.d < 300) && !quiet() && state !== "over" && !talking() && (!store.get("voice", 1) || ready())) {
    freeway.told(say, now); // 測速先講，路況等它講完
    clips.push(...freeway.clips(say));
  }
  if (owed && (state === "over" || now - owed.at > 4000)) owed = null; // 「通過」不急：等上一句講完，太晚就不講了
  if (owed && (clips.length || !talking())) {
    clips.unshift(...owed.clips);
    owed = null;
  }
  if (clips.length) {
    const latest = told.at(-1);
    speak(...clips)?.then?.((done) => {
      if (!done && say) freeway.said.delete(say.id);
      if (!done && climbed) climbed();
      if (!done && latest?.at === now) told = told.filter((t) => t !== latest); // 沒播出去，下一次再講
    });
  }
  chirp(list, state, now);
  frame ||= requestAnimationFrame(turn);
  if (faced && facing.some(met)) facedAt = now;
  else if (now - facedAt > 10000) faced = null;
  if (opened && !drag && mode === "gps" && facing.some((p) => !met(p)) && engine.kmh >= 10) {
    if (board) closeBoard(); // 開車時正在看設定或全部的地圖，前方有新的提醒：回到車速表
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
  const n = !engine.has || engine.dark ? 0 : engine.acc <= 10 ? 4 : engine.acc <= 25 ? 3 : engine.acc <= 80 ? 2 : 1;
  svg.querySelectorAll(".bar").forEach((b, i) => b.classList.toggle("on", i < n));
  svg.querySelector(".none").style.display = n ? "none" : "";
  svg.classList.toggle("todo", !n); // 閃爍：現在的 0 是沒訊號，不是停車
  svg.setAttribute("aria-label", n ? `GPS 誤差 ${Math.round(engine.acc)} 公尺` : "等待 GPS");
}

/** #rrggbb 有多亮，0–1。 */
const light = (hex) => [1, 3, 5].reduce((sum, i, n) => sum + (parseInt(hex.slice(i, i + 2), 16) / 255) * [0.3, 0.59, 0.11][n], 0);

function turn(t) {
  // 打開時指針掃一圈，跟車子發動一樣；一有真的車速就停。
  const goal = engine.dark ? 0 : engine.has ? engine.kmh : t < sweepUntil ? MAX : 0;
  const s = Math.min(t - last, 100) / 1000;
  last = t;
  // 定位一秒才來一次，中間用彈簧補：加速時數字一格一格連續跑，不會一次跳好幾公里。
  const x = (2 / GLIDE) * s;
  const pull = ((2 / GLIDE) * (shown - goal) + rush) * s;
  const ease = 1 / (1 + x + 0.48 * x * x + 0.235 * x ** 3);
  rush = (rush - (2 / GLIDE) * pull) * ease;
  shown = goal + (shown - goal + pull) * ease;
  const moving = Math.abs(goal - shown) > 0.05 || Math.abs(rush) > 0.5 || t < sweepUntil;
  if (!moving || steady.matches) [shown, rush] = [goal, 0];
  dial.point(shown);
  dial.number(digits());
  if (hud) text("hud-kmh", digits());
  const rolling = afar(t, s);
  const pace = engine.dark ? engine.kmh : shown; // 隧道裡不知道車速，路照樣往前跑
  if (view.kmh !== pace) {
    view.kmh = pace;
    view.wake();
  }
  frame = moving || rolling ? requestAnimationFrame(turn) : 0;
}

/** 畫面上的車速。沒訊號時引擎已經清掉，顯示 0；剛有訊號時直接顯示對的，等指針追上了，數字才跟著指針跑。 */
let caught = false;
function digits() {
  if (engine.dark) return "--";
  if (!engine.has) caught = false;
  else if (Math.round(shown) === Math.round(engine.kmh)) caught = true;
  return String(caught ? Math.max(0, Math.round(shown)) : Math.round(engine.kmh));
}

// 畫面上的距離：兩次定位之間，照接近的速度繼續倒數。只影響畫面，提醒和語音還是看定位。
const roll = { p: null, d: 0, to: 0, v: 0, at: 0, fix: 0, all: 1 };
function aim(hit, all) {
  const at = performance.now();
  const v = engine.kmh / 3.6;
  roll.all = all;
  roll.inside = hit.inside;
  if (roll.p !== hit.p) Object.assign(roll, { p: hit.p, d: hit.d, to: hit.d, v, at, fix: engine.t, seen: Infinity });
  else if (roll.fix !== engine.t) {
    const s = (at - roll.at) / 1000;
    if (s > 0.1) roll.v = Math.min(Math.max(0, (roll.to - hit.d) / s), v * 1.2); // 彎路上，直線接近得比車速慢
    Object.assign(roll, { to: hit.d, at, fix: engine.t });
  }
}

/** 把距離寫上去。回傳還要不要繼續倒數。 */
function afar(t = performance.now(), s = 0) {
  if (!roll.p) return false;
  const goal = Math.max(0, roll.to - roll.v * Math.min(Math.max(0, t - roll.at) / 1000, 1.5)); // 定位停了就不再猜
  roll.d = s ? Math.max(0, goal + (roll.d - roll.v * s - goal) * Math.exp(-s / 0.3)) : roll.d;
  if (steady.matches || Math.abs(roll.d - goal) > 60) roll.d = goal;
  $("bar").firstElementChild.style.transform = `scaleX(${Math.max(0, 1 - roll.d / roll.all).toFixed(4)})`;
  if (roll.inside) return false;
  if (roll.d < roll.seen || roll.d > roll.seen + 15) roll.seen = roll.d; // 誤差十幾公尺內不往回跳
  const [num, unit] = metres(roll.seen);
  text("dist", num);
  text("unit", unit);
  if (hud && !$("hud-limit").hidden) text("hud-text", num + unit);
  return engine.kmh > 0 && !steady.matches;
}

/** 卡片出現、換下一支、滑走。gone：沒有要提醒的；clear：下面什麼都不用寫。 */
let parting = 0; // 正在滑走
let parted = false; // 滑完了，等著收起來
let seated = null; // 卡片上是哪一支
let seatedAt = 0;
function seat(gone, clear) {
  const [card, drive] = [$("card"), $("drive")];
  const now = performance.now();
  if (!gone && parting) {
    clearTimeout(parting);
    parting = 0;
  } else if (gone && !card.hidden && !parting && !parted && clear && !steady.matches) {
    parting = setTimeout(() => {
      parting = 0;
      parted = true;
      render();
    }, 280);
  } else if (!gone && !card.hidden && seated && showing && !same(seated, showing) && now - seatedAt > 2500 && !steady.matches) {
    card.animate?.([{ transform: "translateY(28px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 340, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  if (!gone && seated !== showing) [seated, seatedAt] = [showing, now];
  const slide = style.key === "map" && !steady.matches && card.hidden !== (gone && !parting); // 地圖的車速表是被卡片頂上去的
  const top = slide && $("dial").getBoundingClientRect().top;
  parted = false;
  drive.toggleAttribute("data-part", !!parting);
  card.hidden = gone && !parting;
  $("msg").hidden = !card.hidden;
  drive.classList.toggle("clear", clear);
  if (!slide) return;
  const by = top - $("dial").getBoundingClientRect().top;
  if (Math.abs(by) > 4) $("dial").animate?.([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 360, easing: "cubic-bezier(.4, 0, .2, 1)" });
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
  const band = innerHeight > innerWidth && short > 0 && short <= 100;
  root.toggleAttribute("data-loose", band && performance.now() > 2500); // 過了兩秒還沒補滿，換個方式再試
  if (tail) root.style.setProperty("--below", `${tail}px`);
  else if (band) root.style.setProperty("--below", `${Math.max(0, inset("--bottom") - short)}px`);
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
    root.style.setProperty("--ds", `${Math.min(g.offsetWidth / 400, g.offsetHeight / 392)}px`); // 錶盤的一格有多大，疊在上面的裝飾用
  }
}

// ---- 語音 ----

const AGAIN = 3 * 60 * 1000; // 同一個地方多久之內不重講
const TWIN = 50; // 公尺；同一種、同方向、這麼近的就是同一處，速限寫得不一樣也只播一次
const NAG = 10000; // 一直超速，多久再講一次
let told = [];
let overAt = 0;

const speak = (...clips) => store.get("voice", 1) && say(...clips);

const COMMON = ["tech", "light"]; // 科技執法和闖紅燈共用一個開關
const SOFT = new Set(COMMON); // 不是測速，只顯示小牌子：不變黃、不出聲
const SAFE = ["rail", "hov"]; // 不是拍照的，預設提醒
const EXTRAS = ["truck", "noise", "air", "weigh", "tax", "park", "litter", "bike"]; // 開小客車預設不提醒的種類
const soon = (p) => !!p.start && p.start > new Date().toLocaleDateString("sv"); // 還沒到開罰日
const kindOf = (p) => p.spot || (p.mobile ? "mobile" : p.section ? "section" : "fixed");
const group = (p) => (p.hint ? "rough" : p.weak ? "weak" : [...SAFE, "truck"].includes(p.spot) ? p.spot : p.spot ? "spot" : kindOf(p)); // 同一個路口常同時有科技執法和闖紅燈，只講一次
const reach = (p) => engine.reach(p); // 多近開始提醒

/** 「自動」的語音：[車速, 公尺]，開越快，越早開始講、講越多次，大約提早 36 秒。 */
const STEPS = [[80, 800], [50, 500], [30, 300], [0, 100]];
const firstStep = () => STEPS.find(([kmh]) => engine.kmh >= kmh)[1];

/** 提前幾公尺提醒。選「自動」就看車速，畫面最少 300 公尺。正在提醒時只會變遠：踩了煞車，提醒也不會中途消失。 */
let early = 500;
function reachNow() {
  const want = Math.max(300, firstStep());
  early = store.get("alert", 0) || (facing.some(chosen) ? Math.max(early, want) : want);
  return early;
}
const same = (p, q) => p === q || (group(p) === group(q) && dist(p.lat, p.lon, q.lat, q.lon) < 150);

let showing = null; // 卡片上的那一支
let facing = []; // 正在提醒的每一支
let faced = null; // 打開設定時就在提醒的，不用為了它關掉；離開 10 秒後就不算了
let facedAt = 0;
const met = (p) => !!faced?.some((q) => same(p, q));

/** 卡片上寫的名稱。問號是不確定有沒有；還沒開罰的寫宣導。 */
function called(p) {
  const name = p.mine ? "自存測速"
    : engine.aside(p) ? (p.lane === "slow" ? "慢車道測速" : "快車道測速")
    : { fixed: "固定測速", section: "區間測速", mobile: "移動測速" }[kindOf(p)] ?? SPOTS[p.spot].replace("亂丟", "").replace("管制", "");
  return p.doubt || p.weak || p.hint ? `${name}？` : soon(p) ? `宣導 ${name}` : name;
}

const metres = (d) => (d < 995 ? [String(Math.round(d / 10) * 10), "公尺"] : [(d / 1000).toFixed(1), "公里"]);

// 點一下卡片：這一支先不出聲，畫面照樣變色。開過去 3 分鐘後忘掉。
let hushed = null;
const hushedNear = (p) => !!hushed && (same(p, hushed.p) || (!SAFE.includes(p.spot) && dist(p.lat, p.lon, hushed.p.lat, hushed.p.lon) < 150));

/** 「沒超速就不出聲」：只管知道速限的測速點，平交道和科技執法照常。 */
const quiet = () => store.get("quiet", 0) === 1;
const calmly = (p, fast) => quiet() && !fast && !p.spot && engine.limitOf(p) > 0;

let owed = null; // 還沒講的「通過」
const alerted = new Map(); // 正在提醒的測速點，和最後看到時還有多遠
let twin = null; // 緊接在剛開過的那支後面、同一處的另一筆：不再重新嗶一次

/** 開過測速點講一聲。中途轉走、GPS 中斷，或同一處還有另一筆沒過，都不講。 */
function pass(list, now) {
  for (const x of list) {
    if (!alerted.has(x.p)) for (const p of alerted.keys()) if (group(p) === group(x.p) && dist(x.p.lat, x.p.lon, p.lat, p.lon) <= TWIN) twin = { p: x.p, at: now };
    alerted.set(x.p, { d: x.d, at: now });
  }
  const clips = [];
  for (const [p, was] of alerted) {
    if (list.some((x) => x.p === p)) continue;
    const soon = Math.max(60, (engine.kmh / 3.6) * 3); // 3 秒內開得到，才算是開過去的
    const away = dist(engine.lat, engine.lon, p.lat, p.lon);
    if (!engine.has || engine.dark || now - was.at > 5000 || was.d > soon || away > soon + 60 || list.some((x) => same(x.p, p))) {
      alerted.delete(p);
      continue;
    }
    if (away >= 30 && diff(bearing(engine.lat, engine.lon, p.lat, p.lon), engine.head) <= 60) continue; // 只是 GPS 飄了一下，等下一筆
    alerted.delete(p);
    if (p.mobile || p.spot || p.weak || p.hint || hushedNear(p)) continue; // 移動式和未確認的不一定在，路口又太多，過了不用講
    const known = told.find((t) => t.kind === group(p) && dist(t.lat, t.lon, p.lat, p.lon) < 150);
    if (known?.passed || (!known && quiet())) continue; // 前面沒出聲的，過了也不用講
    if (known) known.passed = true;
    if (!clips.length) clips.push(p.section ? "passzone" : "passed");
  }
  return clips;
}

/** 每一支進到提醒距離各講一次，近的先；上一句還沒講完就等一下，再講當時的距離。超速馬上講，還沒降下來就每 10 秒再講。回傳要播的句子。
 *  「自動」時，最近的那支每到 500、300、100 公尺再報一次距離；不確定在哪裡的和不是測速的只講一次。 */
function announce(list, state, now) {
  if (store.get("voice", 1) && !ready()) return []; // 現在放不出聲音，先不算講過，接回來再講
  told = told.filter((t) => now - t.at < AGAIN);
  for (const { p } of list) if (p.wide) for (const t of told) if (t.lat === p.lat && t.lon === p.lon) t.at = now; // 一長段路開到底只講一次
  for (const [i, { p, d }] of [list[0], ...list.slice(1).sort((a, b) => a.d - b.d)].entries()) {
    const fast = !i && state === "over";
    if (hushedNear(p) || calmly(p, fast)) continue;
    const limit = engine.limitOf(p);
    // 同一根桿子常有兩筆資料，離得近、內容一樣的當作同一個。
    // 開過去又迴轉回來的，要再講
    const known = told.find((t) => t.kind === group(p) && !(now - t.seen > 8000 && diff(t.head, engine.head) > 120) && (p.hint && now - t.at < 60000 || dist(t.lat, t.lon, p.lat, p.lon) < (t.limit !== limit ? TWIN : p.spot === "hov" ? 1500 : 150))); // 一個交流道常有好幾個入口；一條路常有好幾筆大概位置
    if (known) Object.assign(known, { seen: now, head: engine.head });
    const auto = !store.get("alert", 0) && !p.spot && !p.hint;
    const step = auto ? STEPS.findLast(([, m]) => d <= m)?.[1] ?? 1000 : 0; // 已經進到哪一段
    if (!known && auto && !fast && d > firstStep()) continue; // 開得慢，近一點再講
    if (known && auto && !i && step < known.step && d >= 50 && !talking()) {
      known.step = step;
      Object.assign(known, { said: now, guess: !!engine.dark });
      const again = fast && now - overAt > NAG / 2;
      if (again) overAt = now;
      return [`d${Math.max(100, Math.round(d / 100) * 100)}`, ...(again ? ["over"] : [])];
    }
    const close = auto && !i && STEPS.some(([, m]) => m < d && d - m < (engine.kmh / 3.6) * 3); // 馬上要報距離了，「已超速」跟那句一起講
    const over = fast && (!known || (now - overAt > NAG && !close));
    if (!over && (known || talking())) continue;
    if (over) overAt = now;
    if (known) return ["over", `l${limit}`];
    told.push({ lat: p.lat, lon: p.lon, kind: group(p), limit, at: now, said: now, seen: now, head: engine.head, guess: !!engine.dark, step });
    return [...warning(d, kindOf(p), limit, p.weak || p.hint ? "maybe" : engine.aside(p) ? { slow: "slow", fast: "quick" }[p.lane] : ""), ...(over ? ["over"] : [])];
  }
  return [];
}

/** 區間平均超過速限就講，還沒降下來每 20 秒再講。 */
let avgAt = 0;
function average(trip, now) {
  if (!trip.over || hushedNear(trip.p) || now - avgAt < 20000) return [];
  avgAt = now;
  return ["avg"];
}

/** 車速提示，跟測速點無關：從設定的車速開始，每快 10 公里講一次。回傳現在該講哪一段，不用講是 0。 */
const TOP = 150;
const firstSpeed = () => store.get("fast", quiet() ? 0 : 110);
let stepped = 0; // 講到哪一段了
let fastFrom = 0;
let fastAt = -Infinity; // 上次講是什麼時候；用來閃數字
let steps = new Map(); // 每一段上次什麼時候講的
function climb(now, over) {
  const from = firstSpeed();
  root.toggleAttribute("data-fast", now - fastAt < 3000);
  if (!from) return (stepped = 0);
  if (!engine.has || engine.dark) return (fastFrom = 0);
  const kmh = Math.round(engine.kmh); // 跟畫面上的數字一樣
  const step = kmh < from ? 0 : Math.min(TOP, from + Math.floor((kmh - from) / 10) * 10);
  while (stepped && kmh < stepped - 5) stepped = stepped - 10 < from ? 0 : stepped - 10; // 慢下來 5 公里以上，再衝上去才會再講
  if (step <= stepped) return (fastFrom = 0);
  fastFrom ||= now;
  if (over || now - (steps.get(step) ?? -Infinity) < 30000) stepped = step; // 正在講「已超速」，或剛剛才講過，就不再講
  return step > stepped && now - fastFrom >= 1200 ? step : 0; // 要兩筆定位都這麼快才算
}

/** 這一段講了。回傳的函式用來反悔：沒播出去就當作沒講過。 */
function passedStep(step, now) {
  const before = stepped;
  stepped = step;
  fastAt = now;
  fastFrom = 0;
  steps.set(step, now);
  return () => {
    if (stepped === step) stepped = before;
    steps.delete(step);
  };
}

/** 嗶聲：測速點最後 200 公尺才開始；超速的話，一進提醒距離就開始。停著不嗶。 */
function chirp(list, state, now) {
  const over = state === "over";
  const soft = (p) => p.spot || p.weak || p.hint || engine.aside(p) || (!over && (p.mobile || (p === twin?.p && now - twin.at < 30000))) || hushedNear(p) || calmly(p, over);
  const hit = (over ? list.slice(0, 1) : list).find((x) => !x.inside && (over || x.d <= 200) && !soft(x.p));
  approach(hit && engine.kmh >= 5 && store.get("beep", 1) ? 1 - hit.d / (over ? reach(hit.p) : 200) : null, over, store.get("beep", 1));
}

let toasting;
/** undo：給一個「復原」按鈕。 */
function toast(s, undo) {
  text("toast", s);
  if (undo) {
    const b = document.createElement("button");
    b.append("復原");
    b.onclick = () => {
      $("toast").hidden = true;
      undo();
    };
    $("toast").append(b);
  }
  $("toast").hidden = false;
  clearTimeout(toasting);
  toasting = setTimeout(() => ($("toast").hidden = true), undo ? 7000 : 4000);
}

// ---- 右上角的按鈕：存點、「這裡沒有」 ----

let lately = null; // 正在提醒或剛開過的那一支，8 秒內按「這裡沒有」都算它

function tools(hit, now) {
  if (hit && hit.p.spot !== "hov") lately = { p: hit.p, at: now };
  if (lately && now - lately.at > 8000) lately = null;
  if (fresh && (!engine.has || dist(engine.lat, engine.lon, fresh.lat, fresh.lon) > 300)) fresh = null;
  for (const p of pinned) p.hold = p.mine === fresh;
  $("keep").toggleAttribute("data-gone", !!lately);
  $("keep").setAttribute("aria-label", lately ? "這裡沒有，不再提醒" : "存下這裡的測速點");
}

// ---- HUD：夜間把手機平放在儀表板上，畫面上下顛倒，從擋風玻璃看是正的 ----

let hud = false;

function project(on) {
  hud = on;
  $("hud").hidden = !on;
  if (on) toast("頂端朝擋風玻璃，點一下離開");
  render();
}

function reflect(hit, trip, state, road) {
  $("hud").dataset.state = state;
  text("hud-kmh", digits());
  const show = trip || (hit && state !== "calm");
  $("hud-row").hidden = !show && !road;
  if (!show) {
    $("hud-limit").hidden = true;
    if (road) text("hud-text", `${road.a} ${road.b}`);
    return;
  }
  const sign = $("sign").dataset.kind === "speed" ? $("limit").textContent : "";
  $("hud-limit").hidden = !sign;
  text("hud-limit", sign);
  text("hud-text", sign ? `${trip ? "平均 " : ""}${$("dist").textContent}${trip ? "" : $("unit").textContent}` : $("lead").textContent);
}

// ---- 開始、切換 ----

const HALT = 170; // 示範：一開始先停一次紅燈，停在第幾公尺
const RED = 12000; // 停下來時還剩多久綠燈
const DAZE = 5500; // 綠燈後發呆多久才開走，示範「綠燈了」的提醒
let demoAt = 0;
let demoV = 0;
let demoGreen = 0; // 什麼時候綠燈；還沒停下來是 0
let demoRang = 0; // 綠燈提醒過哪一次
let driving;

function enter(next, tapped = true) {
  mode = next;
  movedAt = Date.now();
  $("drive").hidden = false;
  $("sheet").hidden = true;
  opened = false;
  if (!store.get("swiped", 0)) toast(store.get("used", 0) ? "往右滑：設定" : "點一下開聲音，往右滑是設定");
  layout();
  keepAwake();
  unlock();
  told = [];
  overAt = avgAt = stepped = fastFrom = 0;
  fastAt = -Infinity;
  steps = new Map();
  engine.zone = engine.ended = engine.gate = lately = hushed = null;
  clearInterval(driving);
  if (mode === "demo") {
    stopGps();
    tell("", "");
    demoAt = 60;
    demoV = pace(demoAt) / 3.6;
    rewind();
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

/** 示範的路況：前面有一個事故，假的。 */
function demoRoad() {
  const d = HALT + 2000 - demoAt;
  return d > 0 && d < 1990 ? [{ id: "demo", kind: "crash", d, inside: false, left: d }] : [];
}

/** 示範從頭開始：停紅燈那一段先不放測速點，紅燈秒數才會是大的。 */
function rewind() {
  demoGreen = 0;
  freeway.said.delete("demo");
  engine.points = reds() ? demo().slice(4) : demo();
}

function drive() {
  const now = Date.now();
  let v = Math.min(pace(demoAt) / 3.6, demoV + 0.5);
  const left = HALT - demoAt;
  if (reds() && left > 0 && !(demoGreen && now >= demoGreen + DAZE)) {
    v = left < 0.5 ? 0 : Math.min(v, Math.max(0.5, Math.sqrt(5 * left)));
    if (!v) demoGreen ||= now + RED;
  } else if (engine.points.length < 6) engine.points = demo();
  demoV = v;
  demoAt += 0.2 * v;
  if (demoAt >= 4590) {
    demoAt -= 4590; // 再來一次
    rewind();
  }
  engine.take(south(demoAt), 120.5, v, 180, 5, now);
  render();
}

/** 切到別的 App 就停；回來重新定位、重新常亮，不沿用離開前的數字。 */
function visible() {
  if (document.hidden) {
    hush();
    approach(null);
    if (mode === "gps") {
      stopGps();
      list.set("lane", engine.past); // 網頁被 iPhone 收掉再打開，也接得回剛才那條路
      tell("", "");
      render();
    }
  } else if (mode) {
    view.wake(true);
    movedAt = Date.now();
    if (mode === "gps") startGps();
    keepAwake();
    resume();
  }
}

function tick() {
  if (document.hidden) return;
  const now = Date.now();
  if (mode === "gps") checkGps(now);
  if (engine.has && engine.kmh >= 3) movedAt = now;
  check();
  keepAwake();
  maybeUpdate(now);
  render();
}

const USUAL = { alert: 0, night: 0, car: 0, beep: 1 };

function mark() {
  for (const box of document.querySelectorAll(".pick")) {
    const value = store.get(box.dataset.key, USUAL[box.dataset.key]);
    for (const b of box.children) b.setAttribute("aria-pressed", Number(b.value) === value);
  }
  $("voice").setAttribute("aria-checked", store.get("voice", 1) === 1);
  $("reds").setAttribute("aria-checked", reds());
  text("red-when", lights.good < NEED ? `臺北市，對時 ${lights.good}/${NEED}` : "臺北市");
  $("live").setAttribute("aria-checked", live());
  text("live-when", liveDone === today() || asked() >= DAY ? "今天的次數用完了" : liveAt ? `${new Date(liveAt).toTimeString().slice(0, 5)} 更新` : "上國道才更新");
  text("what-now", document.querySelector(`.pick[data-key=car] button[value="${car()}"]`)?.textContent.trim() ?? "");
  $("weak").setAttribute("aria-checked", maybe());
  $("rough").setAttribute("aria-checked", rough());
  $("quiet").setAttribute("aria-checked", quiet());
  const from = firstSpeed();
  text("fast", from ? String(from) : "關");
  text("fast-when", from ? [from, from + 10, from + 20].filter((v) => v <= TOP).join("、") + (from + 20 < TOP ? "…" : "") : "");
  book();
  for (const id of ["mobile", ...Object.keys(KINDS)]) {
    $(id).setAttribute("aria-checked", wants(id));
    $(id).parentElement.hidden = !(id in CARS[car()]);
  }
  const w = nextCarpool(hov, Date.now());
  const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8)}`;
  text("hov-when", w ? `${w.from ? md(w.from) + (w.to > w.from ? `–${md(w.to)}` : "") : `每週${"日一二三四五六"[w.day]}`} ${w.start}–${w.end} 時，國${w.road}${w.way}` : "");
  for (const b of document.querySelectorAll(".looks button")) b.setAttribute("aria-pressed", b.dataset.style === style.key);
  $("plate").parentElement.hidden = style.key !== "tesla";
  if (document.activeElement !== $("plate")) $("plate").value = plate();
}

// ---- 設定頁：往右滑出來，往左滑回去 ----

let opened = false;
let drag = null;

function peek() {
  if (!$("sheet").hidden) return;
  mark();
  text("demo", mode === "demo" ? "GPS" : "示範");
  $("sheet").hidden = false;
  leaf("main");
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
  if (!opened) [faced, facedAt] = [facing, Date.now()];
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
    if (e.target.closest?.("#sheet .looks")) return; // 風格那一排自己會左右滑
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
        if (opened && dx > Math.abs(dy) * 1.3 && !$("back").hidden && innerWidth < 640) { // 點進去的那幾頁，往右滑是返回
          leaf("main", -1);
          addEventListener("click", stopClick, { capture: true, once: true });
          setTimeout(() => removeEventListener("click", stopClick, { capture: true }), 400);
        }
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

$("menu").onclick = openSheet;
$("close").onclick = closeSheet;
$("demo").onclick = () => enter(mode === "demo" ? "gps" : "demo");
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const [file] = $("file").files;
  $("file").value = ""; // 同一個檔案改過後可以再選一次
  if (file) await bring(file).catch(() => toast("這個檔案打不開"));
};
$("forget").onclick = forget;
$("backup").onclick = backup;
$("restore").onclick = () => $("saved").click();
$("saved").onchange = async () => {
  const [file] = $("saved").files;
  $("saved").value = "";
  if (file) await restore(file).catch(() => toast("這不是備份檔"));
};
$("fragile").hidden = standalone;

// ---- 在地圖上看全部：有搜尋和篩選的 map.html，蓋在設定上面，定位和語音照常 ----

let board = null;

function openBoard() {
  board = document.createElement("iframe");
  board.title = "全台測速地圖";
  board.src = "map.html";
  board.toggleAttribute("data-night", night);
  board.addEventListener("load", trim);
  board.addEventListener("leave", closeBoard);
  [faced, facedAt] = [facing, Date.now()];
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
  return [`${nameOf(kind)}${limit ? `，限 ${limit}` : ""}${p.hint ? "（大概位置）" : p.weak || p.doubt ? "（未確認）" : ""}`, p.addr + (p.dir && !p.addr.includes(p.dir) ? `，${p.dir}` : "")];
}
$("update").onclick = () => (navigator.onLine ? update(true) : toast("沒有網路"));
for (const box of document.querySelectorAll(".pick")) {
  box.onclick = (e) => {
    if (!e.target.value) return;
    store.set(box.dataset.key, e.target.value);
    nightAt = 0;
    mark();
    render();
    if (box.dataset.key === "beep") sample([], store.get("beep", 1)); // 選了就聽得到多大聲
  };
}

for (const id of ["mobile", ...Object.keys(KINDS)]) {
  $(id).onclick = () => {
    store.set(keep(id), wants(id) ? 0 : 1);
    mark();
    render();
  };
}

for (const [id, on] of [["weak", maybe], ["rough", rough]]) {
  $(id).onclick = () => {
    store.set(id, on() ? 0 : 1);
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

$("reds").onclick = () => {
  store.set("red", reds() ? 0 : 1);
  mark();
  render();
};

$("live").onclick = () => {
  store.set("live", live() ? 0 : 1);
  mark();
  render();
};

$("quiet").onclick = () => {
  store.set("quiet", 1 - store.get("quiet", 0));
  mark();
  render();
};

// 剛打開時點畫面是為了開聲音、保持常亮，那一下不能當成要靜音。
let meant = true;
$("card").addEventListener("pointerdown", () => {
  meant = ready() && !(canWake && darkSince && Date.now() - darkSince > 3000);
});
$("card").onclick = () => {
  if (!meant || !showing || !(store.get("voice", 1) || store.get("beep", 1))) return;
  const off = hushedNear(showing);
  hushed = off ? null : { p: showing, at: Date.now() };
  if (!off) hush();
  toast(off ? "出聲" : "這一支不出聲");
  render();
};

$("hear").onclick = () => {
  const [talk, loud] = [store.get("voice", 1), store.get("beep", 1)];
  if (!talk && !loud) return toast("聲音都關了");
  sample(talk ? warning(500, "fixed", 50) : [], loud);
  toast("沒聲音？關掉靜音模式");
};

for (const b of document.querySelectorAll(".step button")) {
  b.onclick = () => {
    const now = firstSpeed();
    const next = now ? now + Number(b.value) : b.value > 0 ? 110 : 0; // 從「關」按加號，先到 110
    store.set("fast", next < 40 ? 0 : Math.min(TOP, next));
    stepped = fastFrom = 0;
    steps.clear();
    unlock();
    if (firstSpeed()) speak(`s${firstSpeed()}`); // 念出來，停車就能先聽
    mark();
    render();
  };
}

$("keep").onclick = () => (lately ? dismiss(lately.p) : keepHere());
$("project").onclick = () => {
  closeSheet();
  project(true);
};
$("hud").onclick = () => project(false);

// 設定分成幾頁：直式從第一頁點進去，橫式左邊就有分類。
const leaves = [...$("body").children];
for (const page of leaves) {
  const b = document.createElement("button");
  b.append(page.dataset.name);
  b.onclick = () => leaf(page.dataset.leaf);
  $("side").append(b);
}
for (const b of document.querySelectorAll("[data-to]")) b.onclick = () => leaf(b.dataset.to, 1);
$("back").onclick = () => leaf("main", -1);

/** 翻到哪一頁。way：1 點進去，-1 回來，0 不用動畫。 */
function leaf(name, way = 0) {
  leaves.forEach((page, i) => {
    page.hidden = page.dataset.leaf !== name;
    $("side").children[i].setAttribute("aria-current", !page.hidden);
  });
  const page = leaves.find((x) => !x.hidden);
  const main = name === "main";
  $("back").hidden = main;
  text("title", main || innerWidth >= 640 ? "設定" : page.dataset.name);
  $("body").scrollTop = main && way < 0 ? leftAt : 0;
  if (main) {
    const row = page.querySelector(".looks");
    const now = row.querySelector("[aria-pressed=true]");
    if (now && !way) row.scrollLeft = now.offsetLeft - row.offsetLeft - (row.clientWidth - now.offsetWidth) / 2; // 選到的風格捲到中間
  }
  if (way && !steady.matches) page.animate?.([{ transform: `translateX(${way * 48}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" });
}
let leftAt = 0; // 第一頁捲到哪裡，回來時接著看
$("body").addEventListener("scroll", () => $("back").hidden && (leftAt = $("body").scrollTop), { passive: true });

if (list.get("lane").on) engine.past = list.get("lane");
document.addEventListener("visibilitychange", visible);
addEventListener("pageshow", (e) => e.persisted && visible());
document.addEventListener("pointerup", (e) => {
  movedAt = Date.now();
  if (blocked && mode === "gps" && !e.target.closest("button, #sheet")) startGps();
  keepAwake();
  if (!mode) return;
  unlock();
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
addEventListener("scroll", () => (tail || root.hasAttribute("data-loose")) && scrollY > 0 && scrollTo(0, 0)); // 多畫的那一段不給捲
if (standalone) setTimeout(layout, 2600);

$("install").hidden = standalone;
dress(store.get("style", 0));
mark();
enter("gps", false); // 打開就直接開始
render();
await loadSaved();
maybeUpdate(Date.now());
render();
setInterval(tick, 500);
const updating = Boolean(navigator.serviceWorker?.controller);
navigator.serviceWorker?.addEventListener("controllerchange", () => {
  if (updating && !store.get("used", 0)) location.reload(); // 還沒定位成功過就直接換上，其他時候下次打開再換
});
navigator.serviceWorker?.register("sw.js").catch(() => {});
