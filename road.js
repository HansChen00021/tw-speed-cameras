// 前面的路長什麼樣子：用手機裡的全台道路檔，對出車在哪條路，再沿著路往前走，算出彎道、路口和市區還是郊外。
// 座標跟地圖風格一樣（公尺，x 往東、y 往南），角度是弧度，0 往北、順時針。
import { spot } from "./atlas.js";

const AHEAD = 950; // 往前看幾公尺
const BEHIND = 70;
const BOX = 1600; // 一次整理車子周圍多大的範圍
const MOVE = 450; // 離整理的中心這麼遠就重新整理
const CELL = 80;
const NEAR = 35; // GPS 離路多遠內才算在那條路上
const LEFT = 24; // 離正在走的路這麼遠，就重新找
const SNAP = 9; // 道路檔存的時候會少幾公尺的細節，兩條路差這麼多以內當作接在一起
const WIDE = [0, 0, 11, 9, 6.5, 0, 4.5, 3.5]; // 各級道路的路口，從中心到邊緣幾公尺
const RAD = Math.PI / 180;

const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const way = (ax, ay, bx, by) => Math.atan2(bx - ax, ay - by);

/** 一條要走的路：沿路每個轉角，和轉角前後多長在轉。 */
class Path {
  constructor(pts, kind) {
    const p = tidy(pts);
    this.kind = kind;
    this.xs = p.map((q) => q[0]);
    this.ys = p.map((q) => q[1]);
    this.sum = [0];
    this.turn = []; // [從幾公尺, 到幾公尺, 轉多少]
    const n = p.length;
    const dir = [];
    for (let i = 1; i < n; i++) {
      this.sum.push(this.sum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
      dir.push(way(...p[i - 1], ...p[i]));
    }
    this.first = dir[0];
    // 道路檔把彎道存成折線，彎越緩、線段越長；轉角前後這樣攤開，差不多就是原本的弧。
    for (let i = 1; i < n - 1; i++) {
      const by = wrap(dir[i] - dir[i - 1]);
      if (Math.abs(by) < 0.004) continue;
      const a = Math.min((this.sum[i] - this.sum[i - 1]) / 2, (this.sum[i + 1] - this.sum[i]) / 2, (kind > 5 ? 13 : 22) / Math.abs(by), 120);
      this.turn.push([this.sum[i] - a, this.sum[i] + a, by]);
    }
    this.end = this.sum[n - 1];
    this.at = 1;
    this.mark = 0; // at 加上這個是累計的里程，換一條路也接著算
    this.cross = [];
  }

  /** 走到 s 公尺時車頭朝哪裡。 */
  /** 前後這一段平均每公里轉多少（弧度）。 */
  bends() {
    const from = Math.max(0, this.at - 300), to = Math.min(this.end, this.at + 500);
    let sum = 0;
    for (const [a, b, by] of this.turn) if (b > from && a < to) sum += Math.abs(by);
    return to - from > 200 ? (sum / (to - from)) * 1000 : 0;
  }

  head(s) {
    let h = this.first;
    for (const [a, b, by] of this.turn) {
      if (s <= a) break;
      const t = s >= b ? 1 : (s - a) / (b - a);
      h += by * t * t * (3 - 2 * t);
    }
    return h;
  }

  spot(s) {
    let i = 1;
    while (i < this.sum.length - 1 && this.sum[i] < s) i++;
    const t = (s - this.sum[i - 1]) / (this.sum[i] - this.sum[i - 1]);
    return [this.xs[i - 1] + (this.xs[i] - this.xs[i - 1]) * t, this.ys[i - 1] + (this.ys[i] - this.ys[i - 1]) * t];
  }

  /** 離 (x, y) 最近的是幾公尺處、差多遠；只看 near 前後 span 公尺。 */
  find(x, y, near, span) {
    let best = null;
    for (let i = 1; i < this.sum.length; i++) {
      if (this.sum[i] < near - span || this.sum[i - 1] > near + span) continue;
      const q = foot(x, y, this.xs[i - 1], this.ys[i - 1], this.xs[i], this.ys[i]);
      if (!best || q.off < best.off) best = { off: q.off, s: this.sum[i - 1] + q.t * (this.sum[i] - this.sum[i - 1]) };
    }
    return best;
  }
}

function foot(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, size = dx * dx + dy * dy;
  const t = size ? clamp(((x - ax) * dx + (y - ay) * dy) / size, 0, 1) : 0;
  return { t, off: Math.hypot(x - ax - dx * t, y - ay - dy * t) };
}

/** 拿掉太近的點和幾乎沒有彎的點，接起來的地方才不會扭一下。 */
function tidy(p) {
  const near = [p[0]];
  for (const q of p.slice(1)) if (Math.hypot(q[0] - near.at(-1)[0], q[1] - near.at(-1)[1]) > 1) near.push(q);
  if (near.length < 3) return near;
  const keep = new Set([0, near.length - 1]);
  const todo = [[0, near.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    let far = 4, at = 0;
    for (let i = a + 1; i < b; i++) {
      const { off } = foot(...near[i], ...near[a], ...near[b]);
      if (off > far) far = off, at = i;
    }
    if (at) keep.add(at), todo.push([a, at], [at, b]);
  }
  return near.filter((_, i) => keep.has(i));
}

export class Way {
  base = null;
  path = null;
  city = 0; // 0 郊外、1 市區
  turned = 0; // 換過幾次路，畫面看這個慢慢換過去

  use(base) {
    if (base.kind.length < 1000) return; // 還沒下載，只有簡單的輪廓
    this.base = base;
    this.mid = null;
    this.drop();
  }

  drop() {
    if (this.path) this.turned++;
    this.path = null;
  }

  // ---- 車子周圍的路 ----

  around(x, y) {
    if (this.mid && Math.hypot(x - this.mid[0], y - this.mid[1]) < MOVE) return;
    const { box, kind, from, xy } = this.base;
    this.mid = [x, y];
    this.cells = new Map();
    this.segs = []; // [第幾條線, 這一段的頭在 xy 的哪裡]
    for (let i = 0; i < kind.length; i++) {
      const q = i * 4;
      if (kind[i] < 0 || box[q] > x + BOX || box[q + 2] < x - BOX || box[q + 1] > y + BOX || box[q + 3] < y - BOX) continue;
      for (let j = from[i]; j < from[i + 1] - 2; j += 2) {
        const [ax, ay, bx, by] = [xy[j], xy[j + 1], xy[j + 2], xy[j + 3]];
        if (Math.min(ax, bx) > x + BOX || Math.max(ax, bx) < x - BOX || Math.min(ay, by) > y + BOX || Math.max(ay, by) < y - BOX) continue;
        const n = this.segs.push([i, j]) - 1;
        const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)) || 1;
        let last = NaN;
        for (let k = 0; k <= steps; k++) {
          const key = Math.floor((ax + ((bx - ax) * k) / steps) / CELL) * 1e5 + Math.floor((ay + ((by - ay) * k) / steps) / CELL);
          if (key === last) continue;
          last = key;
          const c = this.cells.get(key);
          if (c) c.at(-1) !== n && c.push(n);
          else this.cells.set(key, [n]);
        }
      }
    }
  }

  near(x, y, r) {
    const out = new Set();
    for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++)
      for (let b = Math.floor((y - r) / CELL); b <= Math.floor((y + r) / CELL); b++) for (const n of this.cells.get(a * 1e5 + b) ?? []) out.add(n);
    return out;
  }

  // ---- 對出車在哪條路 ----

  match(x, y, head, kmh, high) {
    const { xy, kind } = this.base;
    let best = null;
    for (const n of this.near(x, y, NEAR)) {
      const [i, j] = this.segs[n];
      const { t, off } = foot(x, y, xy[j], xy[j + 1], xy[j + 2], xy[j + 3]);
      if (off > NEAR) continue;
      const turn = head === null ? 0 : wrap(way(xy[j], xy[j + 1], xy[j + 2], xy[j + 3]) - head);
      const back = Math.abs(turn) > Math.PI / 2;
      const miss = Math.abs(back ? wrap(turn + Math.PI) : turn) / RAD;
      if (miss > 50) continue;
      const k = kind[i];
      const fast = k < 2;
      let cost = off + miss * 0.35;
      if (high === true && !fast && k !== 5) cost += 40;
      if (high === false && fast) cost += 40;
      if (k > 5 && kmh > 60) cost += 12;
      if (k === 5) cost += 4;
      if (k === this.path?.kind) cost -= 8; // 高架和平面疊在一起時，別一直跳
      if (!best || cost < best.cost) best = { cost, i, j, t, back };
    }
    return best;
  }

  /** 從那一段往前、往後走，接成一條路。 */
  lay({ i, j, t, back }) {
    const { xy } = this.base;
    const x = xy[j] + (xy[j + 2] - xy[j]) * t, y = xy[j + 1] + (xy[j + 3] - xy[j + 1]) * t;
    const rear = this.walk(i, back ? j : j + 2, back ? 2 : -2, x, y, BEHIND).reverse();
    const pts = [...rear, ...this.walk(i, back ? j + 2 : j, back ? -2 : 2, x, y, AHEAD).slice(1)];
    return this.build(pts, this.base.kind[i], [x, y]);
  }

  build(pts, kind, at) {
    const path = new Path(pts, kind);
    if (path.sum.length < 2) return null;
    path.at = path.find(...at, 0, 1e9).s;
    if (kind > 1 && kind !== 5) path.cross = this.crossings(path);
    return path;
  }

  /** 沿著第 i 條線，從 (x, y) 往 step 的方向走 far 公尺；接不下去就找最直的那條。 */
  walk(i, j, step, x, y, far) {
    const { xy, from, kind, name } = this.base;
    const pts = [[x, y]];
    const used = new Set([i]);
    let gone = 0;
    let dir = null;
    for (let n = 0; n < 400 && gone < far; n++) {
      const next = j + step;
      const own = next >= from[i] && next < from[i + 1];
      const [px, py] = pts.at(-1);
      const turn = own ? wrap(way(px, py, xy[next], xy[next + 1]) - (dir ?? way(px, py, xy[next], xy[next + 1]))) : Math.PI;
      // 有名字的路照著走；沒名字的存檔時會在路口亂接，轉太多就看有沒有更直的。
      if (dir !== null && (!own || (Math.abs(turn) > 0.45 && !(kind[i] < 5 && name[i])))) {
        const other = this.onward(px, py, dir, i, used, own ? Math.abs(turn) - 0.35 : 1.3);
        if (other) {
          ({ i, j, step } = other);
          used.add(i);
          continue;
        }
      }
      if (!own) {
        if (dir === null) break;
        pts.push([px + Math.sin(dir) * (far - gone), py - Math.cos(dir) * (far - gone)]); // 不知道會轉哪邊，先畫直的
        break;
      }
      const long = Math.hypot(xy[next] - px, xy[next + 1] - py);
      if (long > 0.5) {
        dir = way(px, py, xy[next], xy[next + 1]);
        pts.push([xy[next], xy[next + 1]]);
        gone += long;
      }
      j = next;
    }
    return pts;
  }

  onward(x, y, dir, mine, used, most) {
    const { xy, from, kind, name } = this.base;
    let best = null;
    for (const n of this.near(x, y, SNAP)) {
      const [i, j] = this.segs[n];
      if (i === mine || used.has(i)) continue;
      const { t, off } = foot(x, y, xy[j], xy[j + 1], xy[j + 2], xy[j + 3]);
      if (off > SNAP) continue;
      const h = way(xy[j], xy[j + 1], xy[j + 2], xy[j + 3]);
      const long = Math.hypot(xy[j + 2] - xy[j], xy[j + 3] - xy[j + 1]);
      for (const step of [2, -2]) {
        const rest = step > 0 ? long * (1 - t) : long * t;
        if (rest < 12 && (step > 0 ? j + 4 >= from[i + 1] : j - 2 < from[i])) continue; // 這頭已經到底了
        const turn = Math.abs(wrap(h + (step > 0 ? 0 : Math.PI) - dir));
        if (turn > most) continue;
        const cost = turn + Math.abs(kind[i] - kind[mine]) * 0.1 + off * 0.02 - (name[i] && name[i] === name[mine] ? 0.3 : 0);
        if (!best || cost < best.cost) best = { cost, i, j: step > 0 ? j : j + 2, step };
      }
    }
    return best;
  }

  /** 這條路上的路口：在幾公尺處、哪一邊有路、多寬。高架和匝道只是從上面經過，不算。 */
  crossings(path) {
    const { xy, from, kind } = this.base;
    const found = [];
    const seen = new Set();
    for (let k = 1; k < path.sum.length; k++) {
      const [ax, ay, bx, by] = [path.xs[k - 1], path.ys[k - 1], path.xs[k], path.ys[k]];
      const long = path.sum[k] - path.sum[k - 1];
      const dx = (bx - ax) / long, dy = (by - ay) / long;
      const mine = new Set();
      for (let m = 0; m <= long + 39; m += 40) for (const n of this.near(ax + dx * Math.min(m, long), ay + dy * Math.min(m, long), 30)) mine.add(n);
      for (const n of mine) {
        const [i, j] = this.segs[n];
        const w = WIDE[kind[i]];
        if (!w || seen.has(n * 1000 + k)) continue;
        seen.add(n * 1000 + k);
        // 換到這條路的座標：u 往前、v 往右
        const u0 = (xy[j] - ax) * dx + (xy[j + 1] - ay) * dy, v0 = -(xy[j] - ax) * dy + (xy[j + 1] - ay) * dx;
        const u1 = (xy[j + 2] - ax) * dx + (xy[j + 3] - ay) * dy, v1 = -(xy[j + 2] - ax) * dy + (xy[j + 3] - ay) * dx;
        if (Math.abs(v1 - v0) < Math.abs(u1 - u0) * 0.45 || Math.abs(v1 - v0) < 2) continue; // 差不多平行
        const head = j === from[i], tail = j + 4 >= from[i + 1];
        let t = v0 / (v0 - v1);
        if (t < 0 || t > 1) {
          // 沒碰到，但線的一頭就停在路邊，也是接上來的
          if (head && Math.abs(v0) < SNAP && Math.abs(v0) < Math.abs(v1)) t = 0;
          else if (tail && Math.abs(v1) < SNAP && Math.abs(v1) < Math.abs(v0)) t = 1;
          else continue;
        }
        const u = u0 + (u1 - u0) * t;
        if (u < -SNAP || u > long + SNAP) continue;
        let side = 0;
        for (const [v, end] of [[v0, head], [v1, tail]]) if (!end || Math.abs(v) > SNAP) side |= v > 0 ? 2 : 1;
        found.push({ s: path.sum[k - 1] + u, w, side, kind: kind[i], hits: [[i, j, t]] });
      }
    }
    found.sort((p, q) => p.s - q.s);
    const out = [];
    for (const c of found) {
      const b = out.at(-1);
      if (b && c.s - c.w - b.s - b.w < 9) { // 隔一點點的併成一個大路口，例如有分隔島的大馬路
        const a = Math.min(b.s - b.w, c.s - c.w), z = Math.max(b.s + b.w, c.s + c.w);
        Object.assign(b, { s: (a + z) / 2, w: (z - a) / 2, side: b.side | c.side, kind: Math.min(b.kind, c.kind) });
        b.hits.push(...c.hits);
      } else out.push(c);
    }
    return out;
  }

  /** 正在路口轉彎：接到轉進去的那條路，畫面跟著彎過去。 */
  veer(head) {
    const { path } = this;
    const { xy, kind } = this.base;
    const now = path.head(path.at);
    const by = wrap(head - now);
    let best = null;
    for (const c of path.cross) {
      if (c.s + c.w < path.at - 25 || c.s - c.w > path.at + 25) continue;
      if (!(c.side & (by > 0 ? 2 : 1))) continue;
      for (const [i, j, t] of c.hits) {
        const h = way(xy[j], xy[j + 1], xy[j + 2], xy[j + 3]);
        const s = path.find(xy[j] + (xy[j + 2] - xy[j]) * t, xy[j + 1] + (xy[j + 3] - xy[j + 1]) * t, c.s, c.w + 20)?.s ?? c.s; // 大馬路有好幾條，轉進離現在最近的那條
        for (const step of [2, -2]) {
          const turn = wrap(h + (step > 0 ? 0 : Math.PI) - now);
          if (turn * by <= 0 || Math.abs(turn) < 0.5 || Math.abs(turn) > 2.6) continue;
          const miss = Math.abs(Math.abs(turn) - Math.max(Math.abs(by), 1.2)) + Math.abs(s - path.at - 6) * 0.03;
          if (!best || miss < best.miss) best = { miss, s, i, j, t, step };
        }
      }
    }
    if (!best) return null;
    const { s, i, j, t, step } = best;
    const x = xy[j] + (xy[j + 2] - xy[j]) * t, y = xy[j + 1] + (xy[j + 3] - xy[j + 1]) * t;
    const on = this.walk(i, step > 0 ? j : j + 2, step, x, y, AHEAD);
    if (on.length < 2 || Math.hypot(on.at(-1)[0] - x, on.at(-1)[1] - y) < 15) return null;
    const from = Math.max(0, Math.min(path.at, s) - BEHIND);
    const pts = [path.spot(from)];
    for (let k = 0; k < path.sum.length && path.sum[k] < s - 5; k++) if (path.sum[k] > from + 1) pts.push([path.xs[k], path.ys[k]]);
    const next = this.build([...pts, ...on], kind[i], on[0]);
    if (!next) return null;
    const corner = next.at;
    next.at = Math.max(1, corner + (path.at - s));
    next.mark = path.mark + path.at - next.at;
    return next;
  }

  density(x, y) {
    const { xy, kind } = this.base;
    let sum = 0;
    for (const n of this.near(x, y, 250)) {
      const [i, j] = this.segs[n];
      if (kind[i] < 3 || kind[i] === 5) continue;
      const mx = (xy[j] + xy[j + 2]) / 2 - x, my = (xy[j + 1] + xy[j + 3]) / 2 - y;
      if (mx * mx + my * my < 62500) sum += Math.min(300, Math.hypot(xy[j + 2] - xy[j], xy[j + 3] - xy[j + 1]));
    }
    return clamp((sum - 700) / 1500, 0, 1);
  }

  // ---- 每一筆新位置 ----

  /** high：在高架、國道上 true，在平面 false，不知道 null。 */
  take({ lat, lon, head, kmh, t }, high = null, here = null) {
    const blind = !(head >= 0); // 還沒開動，不知道朝哪裡：先看最近的是什麼路
    if (!this.base || (blind && this.path)) return;
    if (t === this.t) return;
    const gap = t - (this.t ?? t);
    this.t = t;
    const { x, y } = here ?? spot(lat, lon);
    const dir = blind ? null : (here?.head ?? head) * RAD;
    const far = this.x === undefined ? 1e9 : Math.hypot(x - this.x, y - this.y);
    Object.assign(this, { x, y });
    if (kmh < 5 && this.path && far < 30) return; // 停著，方向不準
    this.around(x, y);
    let { path } = this;
    if (path && (far > 400 || gap > 60000)) path = null;
    if (path) {
      const q = path.find(x, y, path.at, 60 + far);
      let turn = 9; // 車頭方向常常晚一秒，所以前後 25 公尺內對得上就好
      if (q) for (let m = -30; m <= 20; m += 5) turn = Math.min(turn, Math.abs(wrap(path.head(q.s + m) - dir)));
      if (q && q.off < LEFT && turn < 0.3) this.miss = 0;
      else if (q && q.off < LEFT && turn < 1.9 && kmh > 7 && Math.abs(wrap(path.head(path.at) - dir)) > 0.3) {
        const next = this.veer(dir);
        if (next) {
          this.path = next;
          this.turned++;
          this.miss = 0;
          next.to = clamp(next.find(x, y, next.at, 60)?.s ?? next.at, next.at - 40, next.at + 40);
          return;
        }
        this.miss = (this.miss ?? 0) + 1;
      } else this.miss = (this.miss ?? 0) + 1;
      if (q) path.to = q.s;
      const wrong = high === null ? false : high ? path.kind > 1 && path.kind !== 5 : path.kind < 2;
      if (wrong) this.miss++;
      const short = path.end - path.to < AHEAD - 250; // 快走完了，往前再接
      if (this.miss < 2 && !short) return;
    }
    const m = this.match(x, y, dir, kmh, high);
    const next = m && this.lay(m);
    if (!next) {
      if (!path || this.miss > 4) this.drop();
      return;
    }
    next.to = next.at;
    this.city = this.density(x, y);
    const bends = next.bends();
    this.narrow = this.city < 0.3 && kmh < 75 && bends > (this.narrow ? 1.2 : 1.8); // 彎多的省道、縣道是雙線山路
    // 還是同一條路，只是往前接長：里程接著算，兩邊的房子才不會換。
    const same = path && this.miss < 2 && Math.abs(wrap(next.head(next.at) - path.head(path.to))) < 0.25;
    if (same) next.at = Math.max(1, next.to + (path.at - path.to));
    if (path) next.mark = path.mark + path.at - next.at;
    if (!same) this.turned++;
    this.path = next;
    this.miss = 0;
  }
}
