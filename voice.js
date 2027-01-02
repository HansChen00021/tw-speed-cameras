// 語音播報。句子事先合成好，跟網頁一起存在手機裡：不用連網，也不會把位置傳出去。

const LIMITS = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 100, 110, 120];
const SPEEDS = [40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150]; // 車速提示
const AHEAD = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
export const CLIPS = ["start", "green", "fixed", "section", "mobile", "tech", "light", "noise", "air", "weigh", "park", "litter", "bike", "rail", "hov", "truck", "tax", "maybe", "over", "lost", "passed", "passzone", "avg", "zoneend", "slow", "quick", "ahead", "k1", "k2", "k3", "k4", "crash", "debris", "stuck", "works", "fog", "jam", "shoulder", "ban", "other", ...AHEAD.map((n) => `d${n}`), ...LIMITS.map((n) => `l${n}`), ...SPEEDS.map((n) => `s${n}`)];

const GAP = 0.05; // 每段之間停幾秒
const buffers = new Map();
let ctx = null;
let playing = [];

/** 要在點按時呼叫：iPhone 只准點過畫面之後才出聲。 */
export function unlock() {
  const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Audio) return;
  try {
    // 跟背景的神盾、音樂一起出聲，不要把它們停掉。
    if (navigator.audioSession) navigator.audioSession.type = "transient";
  } catch {
    // 舊版 iOS 沒有這個設定。
  }
  if (stuck) {
    ctx.close().catch(() => {}); // 壞掉的救不回來，換一個新的
    ctx = null;
    stuck = false;
    busyUntil = 0;
  }
  ctx ??= new Audio();
  resume();
  for (const name of CLIPS) load(name);
}

export const resume = () => ctx && ctx.state !== "running" && ctx.resume().catch(() => {});

/** 聲音放得出來嗎？iPhone 每次重新打開，都要點過一次畫面才行。 */
export const ready = () => !ctx || (ctx.state === "running" && !stuck);

let stuck = false; // 說是在播，其實沒聲音
let clock = 0;
let clockAt = 0;

/**
 * 每半秒看一次。來電、Siri、切到別的 App 之後，iPhone 可能把聲音停掉：能自己接回來就接回來；
 * 有時還會說「正在播」但時間不走，那要再點一次畫面才救得回來。
 */
export function check() {
  if (!ctx) return;
  resume();
  const now = performance.now();
  if (ctx.state === "running" && ctx.currentTime === clock) {
    if (now - clockAt > 1400) stuck = true;
    return;
  }
  stuck = false;
  clock = ctx.currentTime;
  clockAt = now;
}

function load(name) {
  if (!buffers.has(name)) {
    const job = fetch(`voice/${name}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((raw) => new Promise((ok, no) => ctx.decodeAudioData(raw, ok, no)));
    job.catch(() => buffers.delete(name)); // 下次再試
    buffers.set(name, job);
  }
  return buffers.get(name);
}

// 接近測速點的嗶聲：越近越密。用合成的，不用另外下載。
let pulse = null;
let timer = 0;
let busyUntil = 0; // 正在講話就先不嗶
const WAIT = 1500; // 毫秒；準備這麼久還沒好就不講了，距離已經不對
let asking = -WAIT; // 什麼時候開始準備要講的

/** 正在講話，或馬上要講。聲音還沒解鎖時，準備的那一步可能永遠不會結束，所以要看時間。 */
export const talking = () => performance.now() - asking < WAIT || (ctx?.state === "running" && ctx.currentTime < busyUntil);

const LOUD = { 2: 0.1, 1: 0.22, 3: 0.5 }; // 小、中、大；1 是中，因為以前只有開和關

/** close：0 剛進提醒距離，1 就在眼前；傳 null 停止。 */
export function approach(close, over = false, loud = 1) {
  pulse = close === null ? null : { gap: 1100 - 850 * Math.min(1, Math.max(0, close)), over, loud };
  if (pulse && !timer) beep();
}

function tone(at, over, loud) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const top = LOUD[loud] ?? LOUD[1];
  osc.frequency.value = over ? 1480 : 990;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(top, at + 0.008);
  gain.gain.setValueAtTime(top, at + 0.06);
  gain.gain.linearRampToValueAtTime(0, at + 0.08);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.09);
  return osc;
}

function beep() {
  timer = 0;
  if (!pulse) return;
  if (ctx?.state === "running" && ctx.currentTime >= busyUntil) tone(ctx.currentTime, pulse.over, pulse.loud);
  timer = setTimeout(beep, pulse.gap);
}

/** 依序播幾段；正在播的會停掉，因為新的比較要緊。回傳有沒有播出去。 */
export async function say(...names) {
  if (!ctx || stuck) return false;
  const asked = performance.now();
  asking = asked;
  try {
    const [parts] = await Promise.all([Promise.all(names.filter((n) => CLIPS.includes(n)).map(load)), resume()]);
    if (ctx.state !== "running" || performance.now() - asked > WAIT) return false; // 太晚講的距離是錯的，寧可不講
    hush();
    let when = ctx.currentTime + 0.03;
    playing = parts.map((buffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.connect(ctx.destination);
      s.start(when);
      when += buffer.duration + GAP;
      return s;
    });
    busyUntil = when;
    return true;
  } catch {
    return false; // 聲音出問題不能影響畫面。
  } finally {
    if (asking === asked) asking = -WAIT;
  }
}

/** 試聽：先講一句，再嗶幾聲，越來越密，最後是超速的高音。loud 是 0 就只講話。 */
export async function sample(names, loud) {
  if (!ctx) return;
  hush();
  await Promise.all([say(...names), resume()]);
  if (ctx.state !== "running") return;
  let at = Math.max(ctx.currentTime, busyUntil) + 0.1;
  for (const [gap, over] of loud ? [[0.7, false], [0.5, false], [0.35, false], [0.25, false], [0.25, true], [0.25, true], [0.25, true]] : []) {
    playing.push(tone(at, over, loud));
    at += gap;
  }
  busyUntil = at;
}

export function hush() {
  busyUntil = 0;
  for (const s of playing) {
    try {
      s.stop();
    } catch {
      // 還沒開始播的不用停。
    }
  }
  playing = [];
}

/** 「五百公尺，測速，限五十」；未確認的說「可能有」測速，只拍某種車道的先說車道。kind：fixed、section、mobile，或 engine.js 的 SPOTS。 */
export const warning = (metres, kind, limit, first) => [`d${Math.min(1000, Math.round(metres / 100) * 100)}`,
  ...(first ? [first] : []), kind, ...(LIMITS.includes(limit) ? [`l${limit}`] : [])];
