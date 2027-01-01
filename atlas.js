// 主畫面的地圖：道路檔存在手機裡，畫面全部在手機上畫，位置不會送出去。
// 平常跟著車走、車頭朝上；按「全台」或用兩指縮放，就能自己拖著看。map.html 的底圖也是用這裡的 paint 和 write 畫的。
import { south } from "./engine.js";
import { kindOf, sizeAt, stamp } from "./marks.js";
import { TAIWAN } from "./styles.js";

const RAD = Math.PI / 180;
const KX = 111320 * Math.cos(24 * RAD); // 一度經度幾公尺
const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / RAD;
const toX = (lon) => (lon - 121) * KX;
const toY = (lat) => (merc(23.7) - merc(lat)) * KX;
export const spot = (lat, lon) => ({ x: toX(lon), y: toY(lat) });
export const perPixel = (zoom) => (KX * 360) / 256 / 2 ** zoom; // 網路地圖的縮放級數 → 一個像素幾公尺
const WHOLE = [toX(119.95), toY(25.35), toX(122.05), toY(21.85)]; // 看全台時的範圍：本島
const EDGE = [toX(118.1), toY(26.45), toX(122.1), toY(21.8)]; // 可以拖到的範圍，含金門和馬祖
const ISLES = { 馬祖: [26.13, 119.88, 26.25, 120.02], 金門: [24.38, 118.2, 24.53, 118.49], 澎湖: [23.5, 119.45, 23.7, 119.7] }; // 主要的島：南、西、北、東

// 道路等級：0 國道、1 快速道路、2 省道、3 縣道、4 區道、5 匝道、6 一般道路、7 巷弄
const SEEN = [1e9, 1e9, 420, 90, 26, 12, 7, 4.5]; // 一個像素超過這麼多公尺，就不畫這一級
const WIDE = [9, 8, 7.5, 6.5, 5.2, 4.5, 3.6, 2.8]; // 一像素 1.5 公尺時的線寬
const NAMED = [40, 40, 30, 9, 4];

const DAY = { sea: "#c5d9e8", land: "#e7eae5", edge: "#bcc4c8", road: ["#6c8fc4", "#8fabd3", "#fff", "#fff", "#fff", "#fff", "#fff", "#f8f9f7"], ink: "#2a2f37", halo: "#f4f6f3" };
const DARK = { sea: "#08131c", land: "#2a2f36", edge: "#1b1f24", road: ["#5c82c4", "#5474a8", "#6c7585", "#606978", "#555d6a", "#555d6a", "#4a515c", "#404650"], ink: "#e9ecf0", halo: "#20242a" };
// 接近變黃、超速變紅、未確認的是藍色：整張地圖一起換色，跟其他風格一樣。
const TINT = {
  near: [["multiply", "#ffcf33", "#1b1708", "#ffe27a"], ["screen", "#5a4100", "#ffe9a3", "#4a3500"]],
  over: [["multiply", "#ee3350", "#fff", "#a50d26"], ["screen", "#8a0a1f", "#fff", "#7a0a1c"]],
  weak: [["multiply", "#7fb4ff", "#0a2550", "#bcd9ff"], ["screen", "#10397c", "#dcebff", "#10336b"]],
};

// 示範行車開的路：臺北市民大道，每 4,590 公尺重來一次。
const TRAIL = [25.05058, 121.50708, 25.04994, 121.51146, 25.04888, 121.51532, 25.04848, 121.5177, 25.04792, 121.52138, 25.04764, 121.52492, 25.04734, 121.52616, 25.04638, 121.52914, 25.04492, 121.53484, 25.0448, 121.5357, 25.04452, 121.54024, 25.04454, 121.54156, 25.04504, 121.54578, 25.04506, 121.5466, 25.04432, 121.55352, 25.04444, 121.55466, 25.04512, 121.55792, 25.04518, 121.55874, 25.0451, 121.56194, 25.04478, 121.56392, 25.04474, 121.56478, 25.04536, 121.56658, 25.04558, 121.56696, 25.04788, 121.56848];
const trail = [];
for (let i = 0; i < TRAIL.length; i += 2) {
  const x = toX(TRAIL[i + 1]), y = toY(TRAIL[i]), b = trail.at(-1);
  trail.push({ x, y, m: b ? b.m + Math.hypot(x - b.x, y - b.y) * 0.993 : 0 }); // 0.993：臺北的一公尺在這張地圖上長一點
}
function onTrail(m) {
  const i = Math.max(1, Math.min(trail.length - 1, trail.findIndex((q) => q.m >= m)));
  const [a, b] = [trail[i - 1], trail[i]], t = (m - a.m) / (b.m - a.m);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, head: (Math.atan2(b.x - a.x, a.y - b.y) / RAD + 360) % 360 };
}
export const trailAt = (lat) => onTrail(metres(lat));
const metres = (lat) => (24.2 - lat) / (24.2 - south(1)); // 示範路線上的緯度 → 開了幾公尺

/** 解開 map-base.bin（格式見 camera-sync/roads/base.py）。壞掉的檔案會丟出錯誤。 */
export function decode(buffer) {
  const bytes = new Uint8Array(buffer);
  const size = new DataView(buffer).getUint32(0, true);
  const { unit, names, groups, places } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size)));
  let i = 4 + size;
  const num = () => {
    let v = 0;
    for (let s = 0; ; s += 7) {
      const b = bytes[i++];
      v |= (b & 127) << s;
      if (b < 128) return (v >>> 1) ^ -(v & 1);
      if (b === undefined) throw new Error("地圖檔不完整");
    }
  };
  const total = groups.reduce((n, g) => n + g[2], 0);
  const base = { names, places: places.map(([name, small, lat, lon]) => ({ name, small, x: toX(lon), y: toY(lat) })),
    xy: new Float32Array(bytes.length - i), from: new Uint32Array(total + 1), kind: new Int8Array(total), name: new Uint16Array(total), box: new Float32Array(total * 4) };
  let n = 0, at = 0;
  for (const [kind, name, lines] of groups) {
    for (let k = 0; k < lines; k++, n++) {
      let lat = 0, lon = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      base.kind[n] = kind;
      base.name[n] = name;
      for (let left = num(); left > 0; left--) {
        lat += num();
        lon += num();
        const x = toX(lon * unit), y = toY(lat * unit);
        base.xy[at++] = x;
        base.xy[at++] = y;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      base.from[n + 1] = at;
      base.box.set([x0, y0, x1, y1], n * 4);
    }
  }
  if (i !== bytes.length || total < 1000) throw new Error("地圖檔不完整");
  base.xy = base.xy.slice(0, at);
  return base;
}

const FILE = "map-base.bin";
/** 道路檔約 2.7 MB，用到地圖才下載，存在手機裡；一個月換一次新的。at 是手上這份什麼時候下載的，傳回新的時間。 */
export async function loadBase(at, use, downloading) {
  const open = () => caches.open("cameras");
  try {
    const r = at ? null : await (await open()).match(FILE);
    if (r) {
      use(decode(await r.arrayBuffer()));
      at = Number(r.headers.get("x-date")) || 1;
    }
  } catch {
    // 存的那份壞了，重新下載。
  }
  if (Date.now() - at > 30 * 86400000 && navigator.onLine) {
    downloading();
    try {
      const r = await fetch(FILE, { cache: "no-cache", signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error(String(r.status));
      const data = await r.arrayBuffer();
      use(decode(data)); // 檔案不完整會在這裡出錯，就沿用上一份
      at = Date.now();
      await (await open()).put(FILE, new Response(data, { headers: { "x-date": at } }));
    } catch {
      // 先用簡單的輪廓，下次再試。
    }
  }
  return at;
}

/** 道路檔還沒下載時，只有簡單的台灣輪廓。 */
function rough() {
  const xy = new Float32Array(TAIWAN.flatMap(([lat, lon]) => [toX(lon), toY(lat)]));
  return { names: [], places: [], xy, from: new Uint32Array([0, xy.length]), kind: new Int8Array([-1]), name: new Uint16Array(1), box: new Float32Array(WHOLE) };
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const turnTo = (a, b) => ((b - a + 540) % 360) - 180; // 從 a 轉到 b 最短要轉幾度

export class Atlas {
  base = rough();
  points = [];
  source = null;
  free = false; // 自己拖著看，不跟著車
  picked = null;
  touched = 0;
  car = null; // 車在哪裡；GPS 中斷時留在原地變灰色
  view = null; // 錨點（車的位置，或全台檢視的畫面中心）對到地圖的哪裡
  state = "";
  tint = 0;

  /** area() 回報地圖沒被卡片擋住的範圍（whole 是看全台時用的），changed() 在自己拖動和跟車之間切換時呼叫。 */
  constructor(area, changed) {
    this.area = area;
    this.changed = changed;
  }

  start(scene) {
    this.stop();
    [this.low, this.top] = scene.querySelectorAll("canvas");
    this.scene = scene;
    this.sheet = document.createElement("canvas");
    this.labels = [];
    this.painted = null;
    this.fit();
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.scene = this.low = this.top = this.sheet = this.painted = null;
    this.free = false;
    this.picked = null;
  }

  use(base) {
    this.base = base;
    this.painted = null;
    this.wake();
  }

  /** 畫面大小變了 */
  fit() {
    if (!this.scene) return;
    [this.w, this.h] = [innerWidth, innerHeight + (this.tail || 0)];
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    for (const c of [this.low, this.top]) Object.assign(c, { width: Math.round(this.w * this.dpr), height: Math.round(this.h * this.dpr) });
    const diag = Math.hypot(this.w, this.h);
    this.side = Math.ceil(diag * 1.4);
    this.fine = Math.min(this.dpr, 3600 / this.side);
    this.sheet.width = this.sheet.height = Math.round(this.side * this.fine);
    this.painted = null;
    if (!this.car && !this.free) this.view = null;
    this.wake();
  }

  /** 每次有新的位置或狀態就呼叫。 */
  update({ demo, has, lat, lon, head, kmh, points, state, night, target, wants, maybe, rough, hidden }) {
    if (!this.scene) return;
    const now = performance.now();
    if (points !== this.source || demo !== this.demo) {
      this.source = points;
      this.demo = demo;
      this.car = null;
      this.points = points.map((p) => ({ ...(demo ? onTrail(metres(p.lat)) : { x: toX(p.lon), y: toY(p.lat) }), p, kind: kindOf(p), limit: p.spot ? 0 : p.lim }));
      if (demo) this.free = false;
    }
    if (has) {
      const at = demo ? onTrail(metres(lat)) : { x: toX(lon), y: toY(lat), head };
      const far = !this.car || Math.hypot(at.x - this.car.x, at.y - this.car.y) > 400;
      const turn = at.head >= 0 ? at.head : (this.car?.head ?? -1);
      this.fix = { x: at.x, y: at.y, head: turn, v: kmh > 5 ? kmh / 3.6 : 0, at: this.fix?.x === at.x && this.fix?.y === at.y ? this.fix.at : now };
      if (far) {
        this.car = { x: at.x, y: at.y, head: turn };
        if (!this.free) this.jump();
      }
    } else if (this.fix) this.fix.v = 0;
    this.lost = !has;
    this.kmh = kmh;
    this.wants = wants;
    if (maybe !== this.maybe || rough !== this.rough) this.picked = null;
    this.maybe = maybe; // 未確認和大概位置的點，打開開關才畫
    this.rough = rough;
    this.hidden = hidden;
    if (night !== this.night) {
      this.night = night;
      this.painted = null;
    }
    if (state !== "calm") this.tone = state;
    this.state = state;
    this.target = target;
    // 有提醒，或開車時放著不碰，就自己回到車子的位置。
    if (this.free && this.car && !this.lost && (state !== "calm" || (kmh > 10 && now - this.touched > 15000))) this.follow();
    this.wake();
  }

  follow() {
    this.free = false;
    this.picked = null;
    this.jump();
    this.changed();
  }

  /** 看全台 */
  whole() {
    this.free = true;
    this.touched = performance.now();
    this.jump();
    this.changed();
  }

  /** 看離島：主要的島剛好放滿畫面 */
  visit(name) {
    const [s, w, n, e] = ISLES[name], r = this.area().whole;
    this.whole();
    this.picked = null;
    this.view = { ax: (r.left + r.right) / 2, ay: (r.top + r.bottom) / 2, x: toX((w + e) / 2), y: (toY(s) + toY(n)) / 2, mpp: Math.max((toX(e) - toX(w)) / (r.right - r.left), (toY(s) - toY(n)) / (r.bottom - r.top)), rot: 0 };
  }

  /** 差太遠就直接換過去，淡入，不用慢慢飛。 */
  jump() {
    this.view = this.glide = null;
    if (!this.scene) return;
    this.scene.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
    this.wake();
  }

  wake() {
    if (this.scene && !this.frame) this.frame = requestAnimationFrame((t) => this.draw(t));
  }

  /** 要看到的樣子：錨點在畫面哪裡、對到地圖哪裡、多大、轉幾度。 */
  goal() {
    const a = this.area();
    const ax = Math.max((a.left + a.right) / 2, a.card + 26); // 車子不能被車速卡片蓋住
    if (this.free && this.view) return { ...this.view };
    if (this.free || !this.car) {
      const [x0, y0, x1, y1] = WHOLE, r = a.whole;
      return { ax: (r.left + r.right) / 2, ay: (r.top + r.bottom) / 2, x: (x0 + x1) / 2, y: (y0 + y1) / 2, mpp: Math.max((x1 - x0) / (r.right - r.left), (y1 - y0) / (r.bottom - r.top)), rot: 0 };
    }
    const ay = a.top + (a.bottom - a.top) * (this.state === "calm" ? 0.72 : 0.84);
    // 平常看前面 12 秒的路；有提醒時放大到剛好看得到那一支。
    const ahead = this.state === "calm" || !this.target ? clamp(this.kmh * 12, 420, 1500) : clamp(this.target.d * 1.3, 260, 1500);
    return { ax, ay, x: this.car.x, y: this.car.y, mpp: ahead / (ay - a.top), rot: Math.max(0, this.car.head) };
  }

  /** 地圖座標 → 畫面座標 */
  to(x, y) {
    const { view: v, cos, sin } = this, dx = (x - v.x) / v.mpp, dy = (y - v.y) / v.mpp;
    return [v.ax + dx * cos + dy * sin, v.ay - dx * sin + dy * cos];
  }

  /** 畫面座標 → 地圖座標 */
  from(sx, sy) {
    const { view: v, cos, sin } = this, dx = (sx - v.ax) * v.mpp, dy = (sy - v.ay) * v.mpp;
    return [v.x + dx * cos - dy * sin, v.y + dx * sin + dy * cos];
  }

  draw(t) {
    this.frame = 0;
    if (!this.scene || this.hidden) return;
    const gap = t - (this.last ?? 0);
    if (gap < 30) return this.wake(); // 每秒 30 張就很順，手機也比較不燙
    const dt = Math.min(gap, 200) / 1000;
    this.last = t;
    const near = (tau) => 1 - Math.exp(-dt / tau);
    let busy = false;

    if (this.car && this.fix) {
      // GPS 一秒才一筆，中間照車速往前推，車子才不會一格一格跳。
      const { car, fix } = this, run = fix.v * Math.min(1.5, (performance.now() - fix.at) / 1000);
      const gx = fix.x + Math.sin(fix.head * RAD) * run - car.x, gy = fix.y - Math.cos(fix.head * RAD) * run - car.y;
      car.x += gx * near(0.22);
      car.y += gy * near(0.22);
      if (car.head < 0) car.head = fix.head;
      const bend = fix.head < 0 ? 0 : turnTo(car.head, fix.head);
      car.head = car.head < 0 ? -1 : (car.head + bend * near(0.35) + 360) % 360;
      busy = Math.hypot(gx, gy) > 0.3 || Math.abs(bend) > 0.3 || fix.v > 0;
    }
    const goal = this.goal(), view = (this.view ??= goal);
    if (!this.free && this.car) {
      Object.assign(view, { ax: goal.ax, x: goal.x, y: goal.y, rot: goal.rot });
      view.ay += (goal.ay - view.ay) * near(0.3);
      view.mpp *= (goal.mpp / view.mpp) ** near(0.5);
      busy ||= Math.abs(goal.ay - view.ay) > 0.5 || Math.abs(goal.mpp / view.mpp - 1) > 0.005;
    } else if (!this.free) Object.assign(view, goal);
    else if (this.glide) {
      const g = this.glide, k = near(0.11);
      view.x += (g.x - view.x) * k;
      view.y += (g.y - view.y) * k;
      view.mpp *= (g.mpp / view.mpp) ** k;
      if (Math.abs(g.mpp / view.mpp - 1) < 0.01 && Math.hypot(g.x - view.x, g.y - view.y) < view.mpp) this.glide = null;
      else busy = true;
    }
    this.scene.classList.toggle("far", (this.free || !this.car) && view.mpp > 300); // 看得到全台時才放離島的按鈕
    this.cos = Math.cos(view.rot * RAD);
    this.sin = Math.sin(view.rot * RAD);
    const want = this.state === "calm" ? 0 : 1;
    this.tint += (want - this.tint) * near(0.16);
    if (Math.abs(want - this.tint) < 0.02) this.tint = want;
    else busy = true;

    // 車頭朝上會一直轉，所以先把這一帶畫成一張北方朝上的大圖，每一格只要轉和移。
    const [mx, my] = this.from(this.w / 2, this.h / 2), old = this.painted;
    const ratio = old ? old.mpp / view.mpp : 0;
    const reach = Math.hypot(this.w, this.h) / 2;
    if (!old || ratio > 1.7 || ratio < 0.72 || Math.max(Math.abs(mx - old.x), Math.abs(my - old.y)) / view.mpp + reach > (this.side / 2) * ratio) {
      const lead = this.free || !this.car ? 0 : this.side * 0.12 * view.mpp; // 往前多畫一點，可以撐比較久
      this.paint(mx + this.sin * lead, my - this.cos * lead, view.mpp);
    }
    const c = this.low.getContext("2d"), { dpr, painted: p } = this, k = p.mpp / view.mpp;
    const [px, py] = this.to(p.x, p.y);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = (this.night ? DARK : DAY).sea;
    c.fillRect(0, 0, this.w, this.h);
    c.translate(px, py);
    c.rotate(-view.rot * RAD);
    c.drawImage(this.sheet, (-this.side / 2) * k, (-this.side / 2) * k, this.side * k, this.side * k);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [mode, color] = TINT[this.tone]?.[this.night ? 1 : 0] ?? [];
    if (this.tint && mode) {
      c.globalCompositeOperation = mode;
      c.globalAlpha = this.tint;
      c.fillStyle = color;
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = "source-over";
      c.globalAlpha = 1;
    }
    busy = this.overlay(t, near(0.12)) || busy;
    if (busy || this.state !== "calm") this.wake();
  }

  /** 把 (cx, cy) 附近畫成一張大圖，並挑出可以寫路名的位置。 */
  paint(cx, cy, mpp) {
    const { base, side } = this, { xy, from, kind, name, box } = base;
    const look = this.night ? DARK : DAY, g = this.sheet.getContext("2d"), half = side / 2, R = half * mpp;
    const X = (x) => (x - cx) / mpp + half, Y = (y) => (y - cy) / mpp + half;
    this.painted = { x: cx, y: cy, mpp };
    g.setTransform(this.fine, 0, 0, this.fine, 0, 0);
    g.fillStyle = look.sea;
    g.fillRect(0, 0, side, side);
    const paths = SEEN.map((max) => (mpp <= max ? new Path2D() : null)), land = new Path2D(), named = [];
    for (let n = 0; n < kind.length; n++) {
      const k = kind[n], path = k < 0 ? land : paths[k], b = n * 4;
      if (!path || box[b] > cx + R || box[b + 2] < cx - R || box[b + 1] > cy + R || box[b + 3] < cy - R) continue;
      let lx = X(xy[from[n]]), ly = Y(xy[from[n] + 1]);
      path.moveTo(lx, ly);
      for (let i = from[n] + 2, end = from[n + 1]; i < end; i += 2) {
        const x = X(xy[i]), y = Y(xy[i + 1]);
        if (i < end - 2 && Math.abs(x - lx) + Math.abs(y - ly) < 1.2) continue; // 比一個像素還短，看不出來
        path.lineTo(x, y);
        lx = x;
        ly = y;
      }
      if (k < 0) path.closePath();
      else if (name[n] && mpp <= NAMED[k]) named.push(n);
    }
    g.fillStyle = look.land;
    g.fill(land);
    g.lineCap = g.lineJoin = "round";
    const wide = WIDE.map((w) => w * clamp((1.5 / mpp) ** 0.55, 0.16, 1.7));
    for (let k = 7; k >= 0; k--) {
      if (!paths[k] || wide[k] < 2.2) continue;
      g.strokeStyle = look.edge;
      g.lineWidth = wide[k] + 2;
      g.stroke(paths[k]);
    }
    for (let k = 7; k >= 0; k--) {
      if (!paths[k]) continue;
      g.strokeStyle = wide[k] < 2.2 && k > 1 ? look.edge : look.road[k]; // 太細就沒有邊框，用深一點的顏色
      g.lineWidth = Math.max(wide[k], k < 2 ? 1.6 : 0.8);
      g.stroke(paths[k]);
    }

    // 路名：沿著路每隔一段放一個，位置固定，地圖轉動時才不會亂跳。
    const old = new Map(this.labels.map((q) => [q.key, q.alpha])), gap = 2 ** Math.round(Math.log2(240 * mpp));
    this.labels = [];
    for (const n of named) {
      let left = gap / 2, j = 0, long = 0;
      const put = (x, y) => {
        const key = `${n}|${gap}|${j++}`;
        this.labels.push({ key, text: base.names[name[n] - 1], size: kind[n] < 3 ? 15 : 14, rank: kind[n], x, y, alpha: old.get(key) ?? 0 });
      };
      for (let i = from[n] + 2; i < from[n + 1]; i += 2) {
        const dx = xy[i] - xy[i - 2], dy = xy[i + 1] - xy[i - 1], d = Math.hypot(dx, dy);
        for (; left <= d; left += gap) put(xy[i - 2] + (dx * left) / d, xy[i - 1] + (dy * left) / d);
        left -= d;
        long += d;
      }
      if (!j && long > 80 * mpp) {
        const m = from[n] + 2 * Math.floor((from[n + 1] - from[n]) / 4);
        put(xy[m], xy[m + 1]);
      }
    }
    if (mpp > 9) for (const q of base.places) if (!q.small || mpp < 130) this.labels.push({ key: q.name, text: q.name, size: q.small ? 14 : 18, rank: q.small ? 1.5 : -1, x: q.x, y: q.y, alpha: old.get(q.name) ?? 0 });
    this.labels = this.labels.filter((q) => Math.abs(q.x - cx) < R && Math.abs(q.y - cy) < R).sort((a, b) => a.rank - b.rank);
  }

  /** 寫地名和路名：字永遠是正的，會疊到的就先不寫。taken 是已經有圖示的地方。 */
  write(c, step, taken) {
    const look = this.night ? DARK : DAY, tone = this.tint > 0.5 && TINT[this.tone]?.[this.night ? 1 : 0];
    const said = [];
    for (const r of this.area().busy) taken.push([r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]);
    if (this.car) {
      const [x, y] = this.to(this.car.x, this.car.y);
      taken.push([x - 26, y - 30, x + 26, y + 26]);
    }
    let busy = false;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    c.strokeStyle = tone ? tone[3] : look.halo;
    c.fillStyle = tone ? tone[2] : look.ink;
    for (const q of this.labels) {
      const [x, y] = this.to(q.x, q.y), wide = (q.wide ??= q.text.length * q.size * 0.5 + 6), tall = q.size * 0.7;
      let show = x > wide && x < this.w - wide && y > 60 && y < this.h - 20;
      show &&= !taken.some((r) => x + wide > r[0] && x - wide < r[2] && y + tall > r[1] && y - tall < r[3]);
      show &&= !said.some((s) => s.text === q.text && Math.hypot(s.x - x, s.y - y) < 260);
      if (show) {
        taken.push([x - wide - 6, y - tall - 4, x + wide + 6, y + tall + 4]);
        said.push({ text: q.text, x, y });
      }
      if (!show && !q.alpha) continue;
      q.alpha = clamp(q.alpha + ((show ? 1.2 : -0.2) - q.alpha) * step, 0, 1);
      if (q.alpha !== (show ? 1 : 0)) busy = true;
      c.globalAlpha = q.alpha;
      c.font = `600 ${q.size}px -apple-system, "PingFang TC", "Noto Sans TC", "Noto Sans CJK TC", sans-serif`;
      c.lineWidth = 4;
      c.strokeText(q.text, x, y);
      c.fillText(q.text, x, y);
    }
    c.globalAlpha = 1;
    return busy;
  }

  /** 測速點、地名和車子 */
  overlay(t, step) {
    const c = this.top.getContext("2d"), { dpr, view, w, h } = this;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const zoom = Math.log2((KX * 360) / 256 / view.mpp), size = this.free || !this.car ? sizeAt(zoom) : 30;
    const hit = this.state !== "calm" && this.target?.p, r = Math.hypot(w, h) * view.mpp;
    if (hit) this.lane(c);
    let aim = null;
    const taken = [];
    for (const q of this.points) {
      if (this.off(q.p) || Math.abs(q.x - view.x) > r || Math.abs(q.y - view.y) > r) continue;
      const on = this.wants(q.p);
      if (!on && !this.free) continue; // 開車時只畫會提醒的
      const [x, y] = this.to(q.x, q.y);
      if (x < -20 || x > w + 20 || y < -20 || y > h + 20) continue;
      if (size > 16) taken.push([x - size / 2, y - size / 2, x + size / 2, y + size / 2]);
      if (q.p === hit) aim = [q, x, y];
      else this.icon(c, q, x, y, size, q.p.hint || (on && !q.p.weak) ? 1 : 0.5);
    }
    const busy = this.write(c, step, taken);
    if (this.picked) {
      const [x, y] = this.to(this.picked.x, this.picked.y);
      c.beginPath();
      c.arc(x, y, size * 0.5 + 7, 0, 7);
      c.lineWidth = 4;
      c.strokeStyle = this.night ? "#fff" : "#171a20";
      c.stroke();
      this.icon(c, this.picked, x, y, Math.max(size, 21), 1);
    }
    if (aim) {
      const [q, x, y] = aim, beat = (t / 1400) % 1;
      c.beginPath();
      c.arc(x, y, 24 + beat * 34, 0, 7);
      c.lineWidth = 4;
      c.globalAlpha = 1 - beat;
      c.strokeStyle = this.state === "near" ? "#e0112f" : "#fff";
      c.stroke();
      c.globalAlpha = 1;
      this.icon(c, q, x, y, 44, 1);
    }
    if (!this.car) return busy;
    const [x, y] = this.to(this.car.x, this.car.y), body = this.lost ? "#7b818a" : this.state === "near" ? "#d3122f" : "#2b62e0"; // 接近時只有紅和黃
    c.save();
    c.translate(x, y);
    c.shadowColor = "rgb(0 0 0 / .35)";
    c.shadowBlur = 8;
    c.beginPath();
    if (this.car.head < 0) c.arc(0, 0, 11, 0, 7);
    else {
      c.rotate((this.car.head - view.rot) * RAD);
      const s = this.free ? 0.8 : 1.25;
      c.moveTo(0, -20 * s);
      c.lineTo(15 * s, 16 * s);
      c.lineTo(0, 8 * s);
      c.lineTo(-15 * s, 16 * s);
      c.closePath();
    }
    c.lineJoin = "round";
    c.lineWidth = 7;
    c.strokeStyle = "#fff";
    c.stroke();
    c.shadowColor = "transparent";
    c.fillStyle = body;
    c.fill();
    c.restore();
    return busy;
  }

  icon(c, q, x, y, size, alpha) {
    const s = stamp(q.kind, q.limit, size, this.dpr, !!this.night);
    c.globalAlpha = alpha;
    c.drawImage(s, x - s.side / 2, y - s.side / 2, s.side, s.side);
    c.globalAlpha = 1;
  }

  /** 從車子到前方那一支，把要開的路標出來。 */
  lane(c) {
    const { p, d } = this.target;
    let line = [];
    if (this.demo) {
      const end = metres(p.lat);
      line = [onTrail(end), ...trail.filter((q) => q.m < end && q.m > end - d).reverse()];
    } else if (p.via) {
      const { road, at } = p.via, s = KX / (111195 * Math.cos(p.lat * RAD)), x = toX(p.lon), y = toY(p.lat);
      for (let i = 0; i < road.xs.length && road.sum[i] < at; i++) line.push({ x: x + road.xs[i] * s, y: y - road.ys[i] * s });
    }
    if (!line.length) return;
    c.beginPath();
    c.moveTo(...this.to(this.car.x, this.car.y));
    for (const q of line.reverse()) c.lineTo(...this.to(q.x, q.y));
    c.lineCap = c.lineJoin = "round";
    const light = this.state === "over" || this.night;
    for (const [wide, color] of [[13, light ? "rgb(0 0 0 / .4)" : "rgb(255 255 255 / .8)"], [8, light ? "#fff" : "#1b1708"]]) {
      c.lineWidth = wide;
      c.strokeStyle = color;
      c.stroke();
    }
  }

  // ---- 手指：兩指縮放，自己拖著看的時候一指移動 ----

  /** 點兩下：把那個地方移到中間並放大 */
  closer(sx, sy) {
    this.picked = null;
    this.take();
    this.changed();
    const [x, y] = this.from(sx, sy);
    this.glide = { x: clamp(x, EDGE[0], EDGE[2]), y: clamp(y, EDGE[1], EDGE[3]), mpp: Math.max(0.6, this.view.mpp / 3) };
    this.wake();
  }

  /** 開始自己拖著看：從現在的畫面接手，北方朝上。 */
  take() {
    this.glide = null;
    if (!this.view) return;
    this.touched = performance.now();
    if (this.free) return;
    const [x, y] = this.from(this.w / 2, this.h / 2);
    this.free = true;
    this.view = { ax: this.w / 2, ay: this.h / 2, x, y, mpp: this.view.mpp, rot: 0 };
    [this.cos, this.sin] = [1, 0];
    this.changed();
  }

  /** 以畫面上的 (sx, sy) 為中心放大或縮小。 */
  zoom(sx, sy, by) {
    this.take();
    const v = this.view, [x, y] = this.from(sx, sy);
    v.mpp = clamp(v.mpp * by, 0.4, 1100);
    const [nx, ny] = this.from(sx, sy);
    this.move(x - nx, y - ny);
  }

  move(dx, dy) {
    this.glide = null;
    const v = this.view;
    v.x = clamp(v.x + dx, EDGE[0], EDGE[2]);
    v.y = clamp(v.y + dy, EDGE[1], EDGE[3]);
    this.touched = performance.now();
    this.wake();
  }

  /** 點一下：選最近的測速點，點空白處取消。 */
  off(p) {
    return (p.weak && !this.maybe) || (p.hint && !this.rough);
  }

  pick(sx, sy) {
    let best = 26;
    this.picked = null;
    for (const q of this.points) {
      if (this.off(q.p)) continue;
      const [x, y] = this.to(q.x, q.y), d = Math.hypot(x - sx, y - sy);
      if (d < best) [best, this.picked] = [d, q];
    }
    this.touched = performance.now();
    this.changed();
    this.wake();
  }
}
