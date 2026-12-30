// 語音播報。句子事先合成好，跟網頁一起存在手機裡：不用連網，也不會把位置傳出去。

const LIMITS = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 100, 110, 120];
const AHEAD = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
export const CLIPS = ["start", "fixed", "section", "mobile", "tech", "light", "noise", "air", "weigh", "park", "litter", "bike", "rail", "hov", "truck", "tax", "maybe", "over", "lost", "passed", "passzone", ...AHEAD.map((n) => `d${n}`), ...LIMITS.map((n) => `l${n}`)];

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
  ctx ??= new Audio();
  resume();
  for (const name of CLIPS) load(name);
}

export const resume = () => ctx && ctx.state !== "running" && ctx.resume().catch(() => {});

/** 聲音放得出來嗎？iPhone 每次重新打開，都要點過一次畫面才行。 */
export const ready = () => !ctx || ctx.state === "running";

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

/** 依序播幾段；正在播的會停掉，因為新的比較要緊。 */
export async function say(...names) {
  if (!ctx) return;
  const asked = performance.now();
  try {
    const [parts] = await Promise.all([Promise.all(names.filter((n) => CLIPS.includes(n)).map(load)), resume()]);
    if (ctx.state !== "running" || performance.now() - asked > 1500) return; // 太晚講的距離是錯的，寧可不講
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
  } catch {
    // 聲音出問題不能影響畫面。
  }
}

export function hush() {
  for (const s of playing) {
    try {
      s.stop();
    } catch {
      // 還沒開始播的不用停。
    }
  }
  playing = [];
}

/** 「五百公尺，測速，限五十」；未確認的說「可能有」測速。kind：fixed、section、mobile，或 engine.js 的 SPOTS。 */
export const warning = (metres, kind, limit, weak) => [`d${Math.min(1000, Math.round(metres / 100) * 100)}`,
  ...(weak ? ["maybe"] : []), kind, ...(LIMITS.includes(limit) ? [`l${limit}`] : [])];
