// 測速點比對：讀 CSV、判斷方向、找前方最近的測速點。不碰畫面。
// 有道路資料的測速點，看車是不是開在通往它的那條路上；沒有的用方向和角度判斷（跟安卓版相同）。

const D = "(東北|東南|西北|西南|[東西南北])";
// 方向字後面要是結尾、非中文字，或這些字，才不會把地名（例如「往東勢」）當成方向。
const END = "(?=$|[^\\u4e00-\\u9fff]|[方向車兼區及與東西南北])";
const BOTH = /[雙多]|相向|南北|北南|東西|西東/;
const ONE = [
  D + "[往向至]" + D + END,
  "(北)上",
  "(南)下",
  "往" + D + END,
  D + "向",
].map((s) => new RegExp(s, "g"));
// 兩個方向速限不同的寫法，例如「北向70南向60」。
const PER = new RegExp(D + "向(\\d{2,3})", "g");
const EACH = new RegExp(D, "g");
const TURN = new RegExp(`(?<from>${D}(?:[、及與]${D})*)[往向至](?<to>${D})${END}`, "g");
export const COMPASS = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];

/** 往前看多遠（公尺）。 */
export const AHEAD = 2000;
/** 聲音照相、停車格這些，近一點才提醒。 */
const SPOT = 200;
/** 幾公尺內算同一個路口。 */
const SAME = 150;
/** 高架和平面並排時，要多有把握才算。判斷成「不在這支的那一層」會不提醒，所以門檻高一點。 */
const HERE = 1.5;
const ELSE = -2;
/** 不抓超速的種類：代號和資料裡的寫法。自行車道和大貨車禁行的寫成科技執法，看內容分出來。 */
export const SPOTS = { light: "闖紅燈", noise: "聲音照相", air: "空品車辨", weigh: "動態地磅", park: "停車格車辨", litter: "亂丟垃圾監錄", tax: "欠稅車辨",
  bike: "自行車道", truck: "大貨車禁行", rail: "平交道", hov: "高乘載管制", tech: "科技執法" };
/** 會開單的路口：跟測速一樣，照選的距離提醒。 */
export const chosen = (p) => !p.spot || p.spot === "tech" || p.spot === "light";
/** 不是拍照的：平交道和高乘載，不跟旁邊的測速點合併，誰近先講誰。 */
const apart = (p) => p.spot === "rail" || p.spot === "hov";
const EARTH = 6371000;
const ROAD = 18; // 離道路中線多少公尺內算在路上，GPS 誤差另外加
const RAD = Math.PI / 180;
const STILL = 2; // 時速低於這個就當作停著
const MOVING = 4; // 停著時，連續兩筆到這個時速才算開動
const PUSH = 1.5; // 估車速時，假設車子每秒加減速大約這麼多（公尺/秒）

export function dist(lat1, lon1, lat2, lon2) {
  const x = (lon2 - lon1) * RAD * Math.cos(((lat1 + lat2) / 2) * RAD);
  return Math.hypot(x, (lat2 - lat1) * RAD) * EARTH;
}

export function bearing(lat1, lon1, lat2, lon2) {
  const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * RAD);
  return (Math.atan2(x, lat2 - lat1) / RAD + 360) % 360;
}

export function diff(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export class Engine {
  points = [];
  alert = 500; // 提前幾公尺提醒
  mobile = true; // 要不要提醒移動式
  spots = new Set(["tech", "light"]); // 要提醒哪幾種不抓超速的，種類見 SPOTS
  now = 0; // 現在幾點（毫秒），看時段用；沒給就用手機的時間
  weak = false; // 要不要提醒未確認的：舊名單和民眾回報
  rough = false; // 要不要提醒只知道大概位置的：只有路名、區域
  ride = "car"; // 車種：car 小客車、moto 機車、heavy 大型重機、all 全車種
  level = ""; // 上下兩層都有路的地方，人說自己在哪一層：up 高架或快速道路、down 平面道路；沒說就都提醒
  decked = false; // 附近有沒有上下兩層都有路的測速點
  zone = null; // 正在開的區間測速，GPS 斷了也留著
  ended = null; // 剛開完的區間：{ p, kmh, at }
  gate = null; // 快要開過的區間起點
  lit = new Map(); // 最近 3 秒在提醒的，和當時還有多遠
  told = new Map(); // 最近提醒過的，和當時的方向：同一個路口的另一種就不再提醒
  card = null; // 大字寫的那一支
  hot = null; // 因為超速放到大字的那一支
  busy = 0; // 最後一次提醒確認過的測速點，是什麼時候

  constructor() {
    this.reset();
  }

  reset() {
    this.has = false;
    this.anchored = false;
    this.head = -1; // 行車方向（度），還不知道時是 -1
    this.kmh = 0;
    this.rolling = false;
    this.quick = 0;
    this.lit = new Map();
    this.told = new Map();
    this.card = this.hot = null;
    this.trail = []; // 最近開過的幾十公尺，用來看有沒有在路口轉彎
    this.turned = -1e9; // 最後一次在路口轉彎是什麼時候
  }

  /** 收一筆定位。speed（公尺/秒）和 course（度）沒有時傳負值，改從位置估。 */
  take(lat, lon, speed, course, accuracy, ms) {
    const guess = this.track(lat, lon, accuracy, ms);
    const v = speed < 0 ? guess : speed;
    this.lat = lat;
    this.lon = lon;
    this.acc = accuracy;
    this.t = ms;
    this.has = true;
    this.kmh = this.settle(3.6 * v);

    if (course >= 0 && v > 1.5) {
      this.head = course;
      this.anchor();
    } else if (!this.anchored) {
      this.anchor();
    } else if (dist(this.aLat, this.aLon, lat, lon) > Math.max(15, accuracy)) {
      this.head = bearing(this.aLat, this.aLon, lat, lon);
      this.anchor();
    }
    this.corner();
    this.sides();
    this.measure();
  }

  // ---- 高架和平面並排：看得出來在哪一層，就不提醒另一層的 ----

  /** 40 公尺內轉了一個直角：是路口，匝道轉不了這麼急，所以現在在平面道路上。 */
  corner() {
    const { trail } = this;
    if (this.head < 0 || this.kmh < 9) return;
    const last = trail.at(-1);
    if (last && this.t - last.t > 4000) trail.length = 0;
    trail.push({ at: last && trail.length > 0 ? last.at + dist(last.lat, last.lon, this.lat, this.lon) : 0, lat: this.lat, lon: this.lon, head: this.head, t: this.t });
    while (trail.at(-1).at - trail[0].at > 70) trail.shift();
    const n = trail.length - 1;
    if (n < 4 || diff(trail[n].head, trail[n - 1].head) > 15) return; // 轉完了才看
    for (let i = n - 2; i > 0; i--) {
      if (trail[n - 1].at - trail[i].at > 40) return;
      if (diff(trail[i].head, trail[i - 1].head) <= 15 && diff(trail[i].head, trail[n].head) >= 65) {
        this.turned = this.t;
        trail.splice(0, n - 1);
        return;
      }
    }
  }

  /** 旁邊有另一層平行道路的測速點。 */
  flanked() {
    if (this.sideFrom !== this.points) {
      this.sideFrom = this.points;
      this.sided = this.points.filter((p) => p.roads?.some((road) => road.side));
    }
    return this.sided;
  }

  /**
   * 這幾秒比較貼近測速點那條路，還是旁邊另一層的。side.lean 正的是測速點那條，side.level：1 在、-1 不在、0 分不出來。
   * 分不出來就照樣提醒。經過匝道可能換層，除非看得出來還在哪一條，不然原本的判斷作廢。
   */
  sides() {
    if (this.head < 0 || this.kmh < 5) return;
    const blur = Math.max(7, this.acc * 0.8);
    for (const p of this.flanked()) {
      const far = dist(this.lat, this.lon, p.lat, p.lon) > AHEAD + 300;
      for (const { side, ...road } of p.roads) {
        if (!side) continue;
        let dt = (this.t - side.t) / 1000;
        if (far || !(dt >= 0 && dt < 20)) {
          side.lean = side.level = 0; // 太遠、斷訊太久、手機校時往回跳：重新看
          dt = 1;
        }
        side.t = this.t;
        if (far) continue;
        const own = this.off(p, road);
        let other = null;
        for (const r of side.roads) {
          const o = this.off(p, r);
          if (o && !(other?.off <= o.off)) other = { ...o, ramps: r.ramps };
        }
        if (!own || !other) continue;
        const lean = Math.max(-4, Math.min(4, (other.off ** 2 - own.off ** 2) / (2 * blur ** 2)));
        side.lean += (lean - side.lean) * (1 - Math.exp(-Math.min(dt, 5) / 5));
        const near = (list, at) => list.some((x) => Math.abs(x - at) < Math.max(25, this.kmh / 2));
        const join = near(other.ramps[0], other.at) || near(side.ramps[1], own.at); // 可以換到測速點那條
        const quit = near(side.ramps[0], own.at) || near(other.ramps[1], other.at); // 可以換到另一條
        if (this.t - this.turned < 4000 && !(side.up ? join : quit)) side.lean = side.up ? -3 : 3;
        if (side.up && side.lean < 0 && this.kmh > 80) side.lean = side.level = 0; // 平面道路開不了這麼快
        if (side.lean > HERE) side.level = 1;
        else if (side.lean < ELSE) side.level = -1;
        else if (side.level < 0 ? join || side.lean > 0 : quit) side.level = 0;
      }
    }
  }

  /** 離這條路多遠、在路上的哪裡；不是這個方向或太遠就是 null。 */
  off(p, { xs, ys, sum, dir }) {
    const k = Math.cos(p.lat * RAD) * RAD * EARTH;
    const x = (this.lon - p.lon) * k;
    const y = (this.lat - p.lat) * RAD * EARTH;
    let best = null;
    for (let i = 1; i < xs.length; i++) {
      if (diff(dir[i], this.head) > 50) continue;
      const dx = xs[i] - xs[i - 1];
      const dy = ys[i] - ys[i - 1];
      const len = sum[i] - sum[i - 1];
      const t = ((x - xs[i - 1]) * dx + (y - ys[i - 1]) * dy) / (len * len || 1);
      if ((t < 0 && i === 1) || (t > 1 && i === xs.length - 1)) continue; // 還沒到，或已經過了這條路的頭尾
      const u = Math.min(1, Math.max(0, t));
      const off = Math.hypot(xs[i - 1] + u * dx - x, ys[i - 1] + u * dy - y);
      if (off < 90 && !(best?.off <= off)) best = { off, at: sum[i - 1] + u * len };
    }
    return best;
  }

  /** 車在另一層，這一支拍不到。人按過「我在平面」「我在高架」的，以人說的為準。 */
  astray(p) {
    return !this.level && (p.via?.road.side?.level < 0 || (this.doubtful(p) && !this.told.has(p)));
  }

  /** 分不出在哪一層，又開得比高架那支的速限慢很多：多半在平面，真的在高架上也不會超速，快起來再提醒。 */
  doubtful(p) {
    const side = p.via?.road.side;
    return !!side && !side.level && side.up && this.limitOf(p) >= 70 && this.kmh < this.limitOf(p) - 15;
  }

  // ---- 區間測速：開過起點就開始算平均，到終點或離開這條路就結束 ----

  /** 算得出平均的區間起點：知道有多長，或終點在哪裡。 */
  starts() {
    if (this.from !== this.points) {
      this.from = this.points;
      this.gates = this.points.filter((p) => p.section && (p.len || p.to));
    }
    return this.gates;
  }

  measure() {
    if (this.zone) this.follow(this.zone);
    if (this.head < 0) return;
    const { gate } = this;
    if (gate && this.t - gate.t < 8000) {
      const d = dist(this.lat, this.lon, gate.p.lat, gate.p.lon);
      const off = diff(bearing(this.lat, this.lon, gate.p.lat, gate.p.lon), this.head);
      if (off > 90 && d * Math.sin(off * RAD) < 45 + this.acc) {
        const v = Math.max(this.kmh, gate.kmh, 10) / 3.6;
        // 一段接一段的：新的開始，前一段就到了。
        if (this.zone && !this.zone.doubt && this.zone.p !== gate.p && this.zone.left < 400) this.ended = { p: this.zone.p, kmh: this.mean(this.zone), at: this.t };
        if (d < v * 8 + 60) this.zone = { p: gate.p, at: this.t - (d / v) * 1000, d, near: 1e9, lat: this.lat, lon: this.lon, t: this.t, kmh: this.kmh, doubt: gate.doubt };
        this.gate = null;
        return;
      }
    }
    for (const p of this.starts()) {
      const d = dist(this.lat, this.lon, p.lat, p.lon);
      if (d > 300 || !this.wants(p)) continue;
      if (diff(bearing(this.lat, this.lon, p.lat, p.lon), this.head) >= 90) continue;
      // 沒寫方向的，要朝著終點開才算；出來的時候不算。
      if (p.heads ? !p.heads.some((h) => diff(h, this.head) <= 110) : !p.to || diff(bearing(p.lat, p.lon, p.to.lat, p.to.lon), this.head) > 90) continue;
      if (p.roads && (this.along(p) < 0 || (!this.level && p.via?.road.side?.level < 0))) continue;
      this.gate = { p, t: this.t, kmh: this.kmh, doubt: this.doubtful(p) }; // 不確定在不在這條路：先算著，快起來才顯示
      return;
    }
  }

  follow(z) {
    const dt = (this.t - z.t) / 1000;
    if (dt <= 0) return;
    const hop = dist(z.lat, z.lon, this.lat, this.lon);
    const { p } = z;
    // 平常用車速累計；GPS 斷過（隧道）就用前後兩點的直線距離補，再照這段路有多彎放大。
    const winding = p.len && p.to ? Math.min(2.5, Math.max(1, p.len / dist(p.lat, p.lon, p.to.lat, p.to.lon))) : 1;
    z.d += dt <= 3 ? ((z.kmh + this.kmh) / 7.2) * dt : hop > this.acc ? hop * winding : 0;
    [z.lat, z.lon, z.t, z.kmh] = [this.lat, this.lon, this.t, this.kmh];
    if (this.kmh >= this.limitOf(p) - 15) z.doubt = false;
    const straight = p.to ? dist(this.lat, this.lon, p.to.lat, p.to.lon) : 0;
    if (dt > 3 && p.len && p.to) z.d = Math.max(hop, Math.min(z.d, p.len - straight)); // 剩下的路至少有直線那麼長，開過的不會比這個多
    const len = p.len || straight + z.d;
    z.near = Math.min(z.near, p.to ? straight : 1e9);
    if ((dt <= 3 && hop > 300 + (this.kmh / 3.6) * dt * 2) || this.backtrack(z)) return (this.zone = null); // 位置跳走，或掉頭了
    z.left = Math.max(len - z.d, straight, 0);
    if (z.near < 120 ? straight > z.near + 20 : z.d >= len + (p.to ? 250 : 0)) {
      if (!z.doubt) this.ended = { p, kmh: this.mean(z), at: this.t };
      this.zone = null;
    } else if (straight > Math.max(0, len - z.d) + 400 + len * 0.05 // 直線都比剩下的路還遠：已經離開這條路
      || (z.d > 500 && dist(this.lat, this.lon, p.lat, p.lon) < 80) || dt > 1800 || this.t - z.at > 5400000) this.zone = null;
  }

  /** 掉頭沿原路往回開了嗎：每 50 公尺記一個腳印，連續踩到 4 個方向相反的舊腳印才算，髮夾彎不會誤判。 */
  backtrack(z) {
    z.steps ??= [];
    const last = z.steps.at(-1);
    if (last && z.d - last.d < 50) return false;
    const old = z.steps.some((s) => z.d - s.d > 100 && diff(s.head, this.head) > 150 && dist(s.lat, s.lon, this.lat, this.lon) < 35);
    z.back = old ? (z.back ?? 0) + 1 : 0;
    z.steps.push({ lat: this.lat, lon: this.lon, head: this.head, d: z.d });
    return z.back >= 4;
  }

  mean(z) {
    return (z.d / Math.max(1, (z.t - z.at) / 1000)) * 3.6;
  }

  /** 正在開的區間：平均車速、還剩幾公尺、要降到多少才不會超速（沒超速或來不及就是 0）。 */
  trip() {
    const z = this.zone;
    if (!z || !this.has || z.left === undefined || (z.doubt && !this.level)) return null;
    const lim = this.limitOf(z.p);
    const kmh = Math.round(this.mean(z));
    const over = lim > 0 && kmh > lim;
    const rest = ((z.d + z.left) / lim) * 3.6 - (z.t - z.at) / 1000; // 剩下的路最少要開幾秒
    const need = over && rest > 0 ? Math.floor((z.left / rest) * 3.6) : 0;
    return { p: z.p, lim, kmh, over, left: z.left, done: z.d / (z.d + z.left), need: need >= lim * 0.6 ? need : 0 };
  }

  /**
   * 從位置估車速（公尺/秒），卡爾曼濾波。停著時定位也會飄，要夠確定車在動才給數字，不然是 0。
   * px, py：估計的位置，離最新一筆定位幾公尺；vx, vy：速度；a, b, c：位置和速度有多不確定。
   */
  track(lat, lon, accuracy, ms) {
    const noise = Math.max(accuracy, 3) ** 2 / 2;
    const dt = this.has ? (ms - this.t) / 1000 : 0;
    if (!(dt > 0 && dt < 10)) {
      this.px = this.py = this.vx = this.vy = 0;
      this.unsure(noise);
      return 0;
    }
    const x = (lon - this.lon) * RAD * Math.cos(lat * RAD) * EARTH;
    const y = (lat - this.lat) * RAD * EARTH;
    const q = PUSH * PUSH * dt * dt;
    this.a += dt * (2 * this.b + dt * this.c) + (q * dt * dt) / 4;
    this.b += dt * this.c + (q * dt) / 2;
    this.c += q;
    const total = this.a + noise;
    const ex = x - this.px - this.vx * dt; // 跟預測的位置差多少
    const ey = y - this.py - this.vy * dt;
    if (ex * ex + ey * ey > 16 * total) {
      // 差太多是定位跳點，不是車在動：位置換過去，速度重新確認。
      this.px = this.py = 0;
      this.unsure(noise);
      return 0;
    }
    const k = this.a / total;
    const g = this.b / total;
    this.px = (k - 1) * ex;
    this.py = (k - 1) * ey;
    this.vx += g * ex;
    this.vy += g * ey;
    this.c -= g * this.b;
    this.b *= 1 - k;
    this.a *= 1 - k;
    const v = Math.hypot(this.vx, this.vy);
    return v > 2 * Math.sqrt(2 * this.c) ? v : 0;
  }

  unsure(noise) {
    this.a = noise;
    this.b = 0;
    this.c = 25;
  }

  /** 停著時的小雜訊顯示 0；開動之後，慢慢滑也照樣顯示。 */
  settle(kmh) {
    this.quick = kmh >= MOVING ? this.quick + 1 : 0;
    if (kmh < STILL) this.rolling = false;
    else if (kmh >= 10 || this.quick > 1) this.rolling = true;
    return this.rolling ? kmh : 0;
  }

  anchor() {
    this.aLat = this.lat;
    this.aLon = this.lon;
    this.anchored = true;
  }

  /** 照設定和時段，這一支現在要不要提醒 */
  wants(p, now = this.now || Date.now()) {
    if ((p.hint && !this.rough) || (p.end && new Date(now).toLocaleDateString("sv") >= p.end)) return false;
    return (!p.mobile || this.mobile) && (!p.spot || this.spots.has(p.spot)) && (!p.weak || this.weak) && !p.gone && !p.hold && !(this.level && p.deck && p.deck !== this.level) && this.fits(p) && (!p.when || p.when.some((w) => during(w, now)));
  }

  /**
   * 前方 2 公里內要注意的測速點；沒有就回傳最近的一支（ahead = false）。
   * on：已經進到提醒距離。rest：其他也在提醒的，近的在前，每一支各自提醒，不用等前一支開過。
   */
  find() {
    let near = null;
    let nearest = 1e12;
    const now = this.now || Date.now();
    const found = [];
    const vague = []; // 開在上面的大概位置
    this.decked = false;
    for (const p of this.points) {
      if (p.deck && !this.decked) this.decked = dist(this.lat, this.lon, p.lat, p.lon) < 3000;
      if (!this.wants(p, now)) continue;
      if (p.hint) {
        if (this.entered(p, now)) vague.push(p);
        continue;
      }
      if (p.spot === "rail" && !p.roads) continue; // 不知道哪條路跨過鐵軌，旁邊平行的路會誤報
      let d = Math.max(0, dist(this.lat, this.lon, p.lat, p.lon) - (p.wide || 0));
      const reach = this.reach(p);
      if (p.spot && d > reach) continue;
      if (d < nearest) [near, nearest] = [p, d];
      if (this.head < 0 || d > AHEAD) continue;
      if (p.roads) {
        d = this.along(p); // 沿著路還要開多遠
        if (d < 0 || d > (p.spot ? reach : AHEAD)) continue;
        if (this.astray(p)) {
          this.told.delete(p);
          continue;
        }
      } else {
        // 拍的是對向車道就跳過。
        if (p.heads && !p.heads.some((h) => diff(h, this.head) <= 110)) continue;
        // 越近，容許的夾角越大。
        const cone = d < 60 ? 100 : d < 200 ? 70 : d < 600 ? 45 : 30;
        if (diff(bearing(this.lat, this.lon, p.lat, p.lon), this.head) > cone) continue;
      }
      found.push({ p, d, ahead: true, inside: !!p.wide && d <= 0, on: d <= reach });
    }
    this.steady(found, now);
    const list = this.merge(found.sort((a, b) => a.d - b.d), now);
    const hit = this.pick(list) ?? (near && { p: near, d: nearest, ahead: false, inside: false, on: false });
    if (!hit) return null;
    hit.rest = hit.on ? list.filter((x) => x.on && x !== hit) : [];
    const hint = this.hinted(vague, hit, now);
    return hint ? { p: hint, d: 0, ahead: true, inside: true, on: true, rest: [] } : hit;
  }

  /** 這一種多近開始提醒。高乘載要早一點講，還來得及不上匝道。路口不知道是哪條路的，太早講常常是別條路的。 */
  reach(p) {
    if (!p.spot) return this.alert;
    if (chosen(p)) return p.roads ? this.alert : Math.min(this.alert, 300);
    return p.spot === "hov" ? 500 : SPOT;
  }

  /** 有多確定、多要緊：測速桿、移動式和只拍別的車道的、路口、未確認的。 */
  rank(p) {
    return p.weak ? 0 : p.spot ? 1 : p.mobile || this.aside(p) ? 2 : 3;
  }

  /** GPS 飄一下，正在提醒的會斷 1、2 秒：先接著提醒，畫面才不會一閃一閃。開過了或轉彎了就不留。 */
  steady(found, now) {
    for (const x of found) if (x.on) this.lit.set(x.p, { d: x.d, at: now, lat: this.lat, lon: this.lon, head: this.head });
    for (const [p, was] of this.lit) {
      if (was.at === now) continue;
      if (now - was.at > 3000 || diff(was.head, this.head) > 45 || !this.points.includes(p) || !this.wants(p, now) || this.astray(p)) {
        this.lit.delete(p);
        continue;
      }
      const d = was.d - dist(this.lat, this.lon, was.lat, was.lon);
      if (d <= 30) continue;
      const x = found.find((y) => y.p === p);
      if (x) x.on = true;
      else found.push({ p, d, ahead: true, inside: false, on: true });
    }
  }

  /** 同一個路口（150 公尺內）常有好幾筆，只留最要緊的那一筆。平交道和高乘載不是拍照的，各提醒各的。 */
  merge(found, now) {
    const list = [];
    for (const x of found) {
      const { p } = x;
      const rank = this.rank(p);
      const near = (q, far = SAME) => q !== p && dist(p.lat, p.lon, q.lat, q.lon) < far;
      if (apart(p)) {
        if (!list.some((y) => y.p.spot === p.spot && near(y.p, p.spot === "hov" ? 1500 : SAME))) list.push(x); // 一個交流道常有好幾個入口
        continue;
      }
      const better = found.find((y) => !apart(y.p) && this.rank(y.p) > rank && near(y.p));
      if (better) {
        better.on ||= x.on;
        continue;
      }
      // 剛提醒過、現在開過去了的也算，不然路口的另一種會突然冒出來。
      if ([...this.told].some(([q, was]) => !apart(q) && this.rank(q) > rank && near(q) && diff(was.head, this.head) < 90)) continue;
      // 一樣要緊的：速限不同的是兩支，很近的才算同一處。
      if (list.some((y) => !apart(y.p) && this.rank(y.p) === rank && !!y.p.section === !!p.section && near(y.p, this.limitOf(y.p) === this.limitOf(p) ? SAME : 50))) continue;
      list.push(x);
    }
    for (const x of list) if (x.on) this.told.set(x.p, { at: now, head: this.head });
    for (const [q, was] of this.told) if (now - was.at > 300000 || dist(this.lat, this.lon, q.lat, q.lon) > 1000) this.told.delete(q);
    return list;
  }

  /** 大字寫哪一支：最近的。未確認的和整段路的讓其他的先；正在超速的那支，紅色警示不能被蓋掉。 */
  pick(list) {
    const on = list.filter((x) => x.on).sort((a, b) => (a.p.weak ? 1 : 0) - (b.p.weak ? 1 : 0) || a.inside - b.inside || a.d - b.d);
    if (!on.length) {
      this.card = this.hot = null;
      return list[0] ?? null;
    }
    const fast = on.find((x) => this.limitOf(x.p) > 0 && !this.aside(x.p) && this.kmh > this.limitOf(x.p));
    if (fast) this.hot = fast.p;
    else if (this.hot && this.kmh < this.limitOf(this.hot) - 3) this.hot = null; // 已經慢下來，回到最近的那支
    let main = on.find((x) => x.p === this.hot);
    if (!main) {
      this.hot = null;
      main = on[0];
      const same = on.find((x) => x.p === this.card);
      if (same && !same.inside && !same.p.weak === !main.p.weak && same.d - main.d < 20) main = same; // 差不多遠的，不要換來換去
    }
    this.card = main.p;
    return main;
  }

  /** 大概位置的提醒 15 秒。正在提醒、快要提醒或剛提醒完確認過的測速點時先等一等，不然藍色和黃色會輪流閃。 */
  hinted(vague, hit, now) {
    if (hit.on) {
      this.busy = now;
      for (const p of vague) if (p.from) p.from = 1; // 亮到一半被蓋掉的，不再回來
      return null;
    }
    const on = vague.find((p) => p.from);
    if (on) return on;
    const soon = hit.ahead && hit.d <= this.reach(hit.p) + (this.kmh / 3.6) * 15;
    if (!vague.length || soon || now - this.busy < 5000) return null;
    for (const p of vague) p.from = now; // 同時開在好幾個裡面，只算一次
    return vague[0];
  }

  /** 只知道在哪條路、哪一帶：開在裡面，而且這一趟還沒提醒滿 15 秒。離開兩分鐘以上再進來才重新算。 */
  entered(p, now) {
    if (this.head < 0 || dist(this.lat, this.lon, p.lat, p.lon) > p.wide + 60) return false;
    if (p.roads ? this.along(p) < 0 : p.heads && !p.heads.some((h) => diff(h, this.head) <= 75)) return false;
    if (!(now - p.last < 120000)) p.from = 0;
    p.last = now;
    return !p.from || now - p.from < 15000;
  }

  /** 車在通往這支測速點的路上時，回傳還要開幾公尺；不在就回傳 -1。一長段路的算到開頭，已經在裡面是 0。 */
  along(p) {
    const k = Math.cos(p.lat * RAD) * RAD * EARTH;
    const x = (this.lon - p.lon) * k;
    const y = (this.lat - p.lat) * RAD * EARTH;
    let best = Math.min(ROAD + this.acc, 45); // 路有寬度，GPS 也有誤差
    let left = -1;
    for (const road of p.roads) {
      const { xs, ys, sum, dir, long } = road;
      for (let i = 1; i < xs.length; i++) {
        if (diff(dir[i], this.head) > 50) continue;
        const dx = xs[i] - xs[i - 1];
        const dy = ys[i] - ys[i - 1];
        const len = sum[i] - sum[i - 1];
        const t = Math.min(1, Math.max(0, ((x - xs[i - 1]) * dx + (y - ys[i - 1]) * dy) / (len * len || 1)));
        const off = Math.hypot(xs[i - 1] + t * dx - x, ys[i - 1] + t * dy - y);
        if (off < best) {
          best = off;
          left = Math.max(0, sum[i - 1] + t * len - long);
          p.via = { road, at: sum[i - 1] + t * len }; // 地圖用來標出要開的路
        }
      }
    }
    return left;
  }

  /** 這種車會不會遇到：只抓別種車的點，和這種車不能走的路，都不提醒。 */
  fits(p) {
    if (p.lane === "moto" && (this.ride === "car" || this.ride === "heavy")) return false;
    if (p.only === "truck") return this.spots.has("truck");
    if (this.ride === "all") return true;
    if (this.ride === "car") return !p.only;
    if (this.ride === "heavy") return p.only !== "two" && p.road !== "free"; // 大型重機比照小型車，但不能上國道
    return !p.road;
  }

  /** 拍的是這種車平常不走的車道：照樣提醒，但不用這個速限判斷超速。 */
  aside(p) {
    return p.lane === "slow" ? this.ride === "car" || this.ride === "heavy" : p.lane === "fast" && this.ride === "moto";
  }

  limitOf(p) {
    if (!p.per || this.head < 0) return p.lim;
    let best = p.per[0];
    for (const one of p.per) if (diff(one[0], this.head) < diff(best[0], this.head)) best = one;
    return best[1];
  }
}

const angle = (s) => Math.max(0, COMPASS.indexOf(s)) * 45;

/** 把「北往南」「南下車道」這類文字轉成行車方向；雙向或看不懂就回傳 null。 */
export function heads(s) {
  if (!s || !trim(s) || BOTH.test(s)) return null;
  const out = [];
  for (const one of ONE) {
    s = s.replace(one, (all, a, b) => {
      const h = angle(typeof b === "string" ? b : a);
      if (!out.includes(h)) out.push(h);
      return " ";
    });
  }
  return out.length ? out : null;
}

function perDirection(s) {
  const out = [...(s || "").matchAll(PER)].map((m) => [angle(m[1]), Number(m[2])]);
  return out.length ? out : null;
}

const trim = (s) => s.replace(/^[\0- ]+|[\0- ]+$/g, "");

export function table(s) {
  const out = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i <= s.length; i++) {
    const end = i === s.length;
    const c = end ? "\n" : s[i];
    if (quoted && !end) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(trim(cell));
      cell = "";
    } else if (c === "\n" || c === "\r") {
      row.push(trim(cell));
      cell = "";
      if (row.some(Boolean)) out.push(row);
      row = [];
    } else {
      cell += c;
    }
  }
  return out;
}

const number = (s) => (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s || "") ? Number(s) : NaN);

/** 讀 cameras.csv。讀不懂的列略過；找不到經緯度欄位就回傳空清單。 */
// 機車不能走的國道和快速道路，大型重機只有國道不能走。地址寫的是路口、側車道、高架下這種平面道路就不算。
const FAST = /國道|高速公路|快速?道路|快速公路|中投公路|環東大道|高架道|市民大道高架|環河高架|[台臺]\s*(?:62甲|(?:2己|6[1234568]|7[2468]|8[2468])(?![\d甲乙]))/;
const BESIDE = /[路街巷段線]口|側車道|慢車道|專用道|便道|橋下|下方|道路?下[方（(]|高架下|橋墩|匝道口|[東西]側|[路街段][與、/]|與[^，（(]{1,12}[路街線]|\d號[前對旁]|往.{0,8}快速|[左右]轉/;
const LEVEL = /[台臺]\s*(?:61|8[246])(?!\d)|西濱/; // 有平面路段、機車可能走得到的快速公路，速限 90 以上才算

/** 在國道上是 free，在快速道路上是 fast，都不是就空的。 */
function roadOf(addr, limit) {
  const s = addr.replace(/國道\s*\S號/g, "國道");
  if (!FAST.test(s) || BESIDE.test(s) || (LEVEL.test(s) && limit < 90 && !s.includes("高架"))) return "";
  return /國道|高速公路/.test(s) && !/國道\s*[3三]\s*號?甲/.test(addr) ? "free" : "fast"; // 國道3甲是快速公路
}

/** 測速點寫明只拍哪種車道：slow 慢車道、fast 快車道、moto 機車道。只是順便寫慢車道速限的不算。 */
function laneOf(addr, dir, limit) {
  const s = (addr + dir).replace(/(?:機[/／]?)?慢車道(?:速限|限速)/g, "");
  if (/(?<!慢)機車道|機慢車專用/.test(s)) return "moto";
  const slow = /慢車道/.test(s) && limit <= 60;
  const fast = /快(?:車道|、慢車道)/.test(s);
  return slow === fast ? "" : slow ? "slow" : "fast";
}

// 「51.1K至53.9K」「110k+960m至蘇澳鎮台9線108k+224m」「177至168.1公里」
const UNIT = "\\s*(?:k(?:\\+([\\d.]+)m?)?|公里)?";
const SPAN = new RegExp(`(\\d+(?:\\.\\d+)?)${UNIT}(?:主線|[\\u4e00-\\u9fff]{2,4}路口)?\\s*[至~-]\\s*(?:[\\u4e00-\\u9fff]{0,6}台\\d+[甲乙丙丁戊]?線)?(\\d+(?:\\.\\d+)?)${UNIT}`, "i");
const plain = (s) => s.normalize("NFKC").replaceAll("臺", "台");

/** 區間測速寫的里程：{ from, to, len }，前兩個是公里，len 是公尺；沒寫就是 undefined。 */
export function span(addr) {
  const s = plain(addr);
  const m = SPAN.exec(s);
  const km = (a, b) => Number(a) + Number(b ?? 0) / 1000;
  const [from, to] = m && /k|公里/i.test(m[0]) ? [km(m[1], m[2]), km(m[3], m[4])] : [];
  const said = /起點,\s*([\d.]+)\s*公里/.exec(s)?.[1];
  const len = from === undefined ? Number(said ?? 0) * 1000 : Math.abs(to - from) * 1000;
  return { from, to, len: len >= 300 && len <= 20000 ? Math.round(len) : 0 };
}

/** 是同一條路嗎：省道、市道、縣道看編號，其他看路名。 */
const roadsIn = (s) => plain(s).match(/台\d+[甲乙丙丁戊]?|[市縣]道?\d{3}|[\u4e00-\u9fff]{2}(?:路|隧道|大橋)/g)?.map((x) => x.replace(/^[市縣]道?/, "")) ?? [];

/** 幫每個區間起點找終點：名單上的終點，或對向的起點。里程要對得上，沒寫里程的看距離。 */
function pair(points, ends) {
  const starts = points.filter((p) => p.section && !p.spot);
  const spots = [...starts.map((p) => ({ p, lat: p.lat, lon: p.lon, at: span(p.addr).from, on: roadsIn(p.addr) })),
    ...ends.map((e) => ({ ...e, at: span(e.addr).to, on: roadsIn(e.addr) }))];
  for (const p of starts) {
    const { to, len } = span(p.addr);
    if (len) p.len = len;
    const on = roadsIn(p.addr);
    let best = 1e9;
    for (const e of spots) {
      if (e.p === p || !on.some((r) => e.on.includes(r))) continue;
      const d = dist(p.lat, p.lon, e.lat, e.lon);
      const known = to !== undefined && e.at !== undefined;
      if (known ? Math.abs(e.at - to) > 0.6 : !len || d < len * 0.6) continue;
      if (d < Math.max(200, len * 0.25) || d > len * 1.05 + 200) continue;
      if (p.heads && !p.heads.some((h) => diff(h, bearing(p.lat, p.lon, e.lat, e.lon)) <= 100)) continue;
      const score = known ? Math.abs(e.at - to) * 1000 : 600 + Math.abs(len - d);
      if (score < best) [best, p.to] = [score, { lat: e.lat, lon: e.lon }];
    }
  }
}

/** 只知道大概位置的狀態。 */
export const HINTS = ["只有路段", "區域", "位置只能參考"];

export function parse(text) {
  const [header, ...rows] = table(text.replace(/^\ufeff/, ""));
  if (!header) return [];
  const col = (name) => header.findIndex((h) => h.toLowerCase() === name);
  const at = Object.fromEntries(
    ["longitude", "latitude", "limit", "direct", "cityname", "address", "type", "item", "confidence", "source_type", "start_date", "hours", "end_date", "status"].map((k) => [k, col(k)]));
  if (at.longitude < 0 || at.latitude < 0) return [];
  const out = [];
  const ends = [];
  for (const row of rows) {
    const get = (k) => row[at[k]] ?? "";
    let lon = number(get("longitude"));
    let lat = number(get("latitude"));
    if (lon < 60 && lat > 100) [lon, lat] = [lat, lon]; // 經緯度填反了
    if (!(lon >= 116 && lon <= 123 && lat >= 20 && lat <= 27)) continue;
    const city = get("cityname");
    const addr = get("address");
    const p = point(lat, lon, Number(/\d{2,3}/.exec(get("limit"))?.[0] ?? 0), get("direct"),
      addr.startsWith(city) ? addr : city + addr);
    const type = get("type");
    if (type.includes("終點")) { // 只是區間測速的終點，不提醒，算平均車速用
      ends.push({ lat, lon, addr });
      continue;
    }
    const status = get("status");
    p.hint = HINTS.includes(status) ? status : ""; // 只知道在哪條路、哪一帶
    p.weak = status ? status === "未確認" : get("confidence") === "低" || get("source_type").includes("民眾"); // 舊名單和民眾回報的，不一定還在
    p.end = get("end_date"); // 這天起停用
    p.spot = spotOf(type, get("item"), addr);
    p.when = hoursOf(get("hours"));
    p.only = p.spot !== "tech" ? "" : only(get("item"), (s) => s.includes("機車")) ? (get("item").includes("兩段式") ? "two" : "moto") : only(get("item"), (s) => s.includes("大型車")) ? "truck" : ""; // 只抓某一種車
    p.road = p.only || ["air", "bike"].includes(p.spot) ? "" : roadOf(p.addr, p.lim);
    p.lane = laneOf(addr, p.dir, p.lim);
    p.start = get("start_date"); // 這天才開始開罰，之前只是宣導
    p.doubt = get("item").includes("未確認有鏡頭");
    if (p.spot) {
      if (p.spot === "tech" && !p.hint && parked(get("item"))) continue;
      p.lim = 0; // 不抓超速
      p.per = null;
      p.section = false;
      p.heads = turns(p.dir);
      if (p.lane !== "moto") p.lane = "";
    }
    p.section ||= type.includes("區間");
    p.mobile = type.includes("移動"); // 警察常架設的地點，不一定有人在
    out.push(p);
  }
  pair(out, ends);
  return out;
}

export function point(lat, lon, lim, dir, addr) {
  return { lat, lon, lim, dir, addr, heads: heads(dir), per: perDirection(dir), section: (dir + addr).includes("區間") };
}

/** 資料裡的類型 → SPOTS 的代號；測速的回傳空字串。 */
export function spotOf(type, item = "", addr = "") {
  if (type === SPOTS.tech && (item + addr).includes(SPOTS.bike)) return "bike";
  if (type === SPOTS.tech && only(item, (s) => TRUCK.test(s) || PARKED.test(s)) && TRUCK.test(item)) return "truck";
  return Object.keys(SPOTS).find((k) => type.includes(SPOTS[k].slice(0, 4))) ?? "";
}

const TRUCK = /貨車|砂石車|聯結車|禁行車種/;
const PARKED = /^(?!.*公車).*(停車|違停|臨停)/; // 公車站區的另外算：在站牌前臨停會拍
const only = (item, test) => {
  const all = item.split(/[、,，;；/\s]+/).filter(Boolean);
  return all.length > 0 && all.every(test);
};

/** 只抓違規停車的，開車經過不用提醒。 */
const parked = (item) => only(item, (s) => PARKED.test(s));

/** 「平日 07:00-09:00 17:00-19:00」→ 時段；沒寫就回傳 null，整天都算。 */
function hoursOf(s) {
  if (!s) return null;
  const spans = [...s.matchAll(/(\d\d):(\d\d)-(\d\d):(\d\d)/g)].map((m) => [m[1] * 60 + +m[2], m[3] * 60 + +m[4]]);
  return [{ days: s.includes("平日") ? [1, 2, 3, 4, 5] : null, spans }];
}

/** 臺灣時間的 [日期, 星期幾, 幾分]，手機設成別的時區也對。 */
function clock(ms) {
  const t = new Date(ms + 288e5);
  return [t.toISOString().slice(0, 10), t.getUTCDay(), t.getUTCHours() * 60 + t.getUTCMinutes()];
}

export function during(w, ms) {
  const [date, day, at] = clock(ms);
  if (w.days && !w.days.includes(day)) return false;
  if ((w.from && date < w.from) || (w.to && date > w.to) || w.skip?.includes(date)) return false;
  return !w.spans.length || w.spans.some(([a, b]) => at >= a && at < b);
}

/** 讀 hov.json：高乘載管制時段裡，每個要管制的交流道入口是一個點，路線已經附在裡面。 */
export function carpool(data) {
  const out = data.ramps.map((r) => ({
    ...point(r.lat, r.lon, 0, "", `國${r.road} ${r.way} ${r.name}`), spot: "hov", heads: null, per: null, section: false, when: [], own: r.routes }));
  for (const w of data.windows) {
    const when = { from: w.from, to: w.to, days: w.day === undefined ? null : [w.day], skip: w.skip, spans: [[w.start * 60, w.end * 60]] };
    for (const i of w.ramps) out[i].when.push(when);
  }
  return out;
}

/** 今天起最近的一次管制，給設定頁寫：{from, to, day, start, end, road, way}。 */
export function nextCarpool(data, ms) {
  const [date] = clock(ms);
  return data.windows.filter((w) => w.to >= date).sort((a, b) => a.from.localeCompare(b.from))[0] ?? data.windows.find((w) => w.day !== undefined);
}

/** 路口的方向常是轉彎，例如「西往北」是從西邊來、往北轉。來的方向和去的方向都算，寧可多提醒。 */
function turns(s) {
  const out = new Set();
  for (const { groups: { from, to } } of (s ?? "").matchAll(TURN)) {
    for (const [d] of from.matchAll(EACH)) out.add((angle(d) + 180) % 360);
    out.add(angle(to));
  }
  return out.size ? [...out] : BOTH.test(s) ? null : heads(s);
}

/** 一條路線 → 每個點離測速點幾公尺、從起點開了幾公尺、往測速點的方向。 */
function line(p, k, q) {
  const road = { xs: [], ys: [], sum: [], dir: [] };
  for (let i = 0, lat = 0, lon = 0; i < q.length; i += 2) {
    lat += q[i];
    lon += q[i + 1];
    const n = road.xs.push((lon / 1e5 - p.lon) * k) - 1;
    road.ys.push((lat / 1e5 - p.lat) * RAD * EARTH);
    const dx = n ? road.xs[n - 1] - road.xs[n] : 0;
    const dy = n ? road.ys[n - 1] - road.ys[n] : 0;
    road.sum.push(n ? road.sum[n - 1] + Math.hypot(dx, dy) : 0);
    road.dir.push((Math.atan2(dx, dy) / RAD + 360) % 360);
  }
  return road;
}

/**
 * 把 roads.json 接到測速點上。每條路從測速點往回走，數字是起點和每一步的差，單位 0.00001 度。
 * 只知道大概位置的，鍵值前面加「~」，路線是整條路；查不到路線的用半徑。
 * 鍵值前面加「|」的是旁邊另一層的平行道路：每條路線一份 [是不是高架, 可以換層的地方, [可以換層的地方, 路線]…]。
 * 公告是一長段路的，鍵值前面加「=」的記著每條路有幾公尺屬於這一段；p.wide 是離中間點最遠的距離。
 */
export function join(points, roads) {
  for (const p of points) {
    const key = `${p.hint ? "~" : ""}${p.spot ? "+" : ""}${p.lat},${p.lon},${p.dir}`;
    const list = p.own ?? roads[key];
    const long = roads["=" + key];
    p.wide = p.hint ? (p.hint === "只有路段" ? 300 : 500) : 0;
    p.deck = ["down", "up"][roads["^" + key]] ?? ""; // 上下兩層都有平行的路，這一支在哪一層
    if (!Array.isArray(list)) {
      p.roads = null;
      continue;
    }
    const k = Math.cos(p.lat * RAD) * RAD * EARTH;
    const beside = roads["|" + key];
    p.roads = list.map((q, which) => {
      const road = { ...line(p, k, q), long: long?.[which] ?? 0, side: null };
      const n = road.sum.length - 1;
      if (p.hint) road.long = road.sum[n];
      if (long || p.hint) for (let i = 0; i <= n; i++) if (road.sum[i] <= road.long) p.wide = Math.max(p.wide, Math.hypot(road.xs[i], road.ys[i]));
      if (beside?.[which]) {
        const [up, ramps, ...others] = beside[which];
        road.side = { up: !!up, ramps, roads: others.map(([at, r]) => ({ ...line(p, k, r), ramps: at })), lean: 0, level: 0, t: 0 };
      }
      return road;
    });
  }
}

/** 用太陽高度判斷天黑了沒。 */
export function dark(lat, lon, ms) {
  const t = new Date(ms);
  const day = Math.floor((ms - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000) + 1;
  const decl = -23.44 * Math.cos(((2 * Math.PI) / 365) * (day + 10)) * RAD;
  const hour = (t.getUTCMinutes() / 60 + t.getUTCHours() + lon / 15 - 12) * 15 * RAD;
  const phi = lat * RAD;
  return Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hour) < -0.015;
}

// ---- 示範行車：從北緯 24.2 度往南開 ----

const PACE = [
  [0, 71], [400, 71], [520, 57], [760, 58], [1200, 92], [1950, 97], [2120, 88],
  [2400, 88], [3000, 66], [3450, 58], [3650, 48], [3900, 46], [4600, 71],
];

export const south = (m) => 24.2 - m / EARTH / RAD;

export function pace(m) {
  for (let i = 1; i < PACE.length; i++) {
    if (m <= PACE[i][0]) {
      const [a, b] = [PACE[i - 1], PACE[i]];
      return a[1] + ((b[1] - a[1]) * (m - a[0])) / (b[0] - a[0]);
    }
  }
  return 71;
}

export const demo = () => [
  point(south(700), 120.5, 60, "北往南", "示範路段一"),
  { ...point(south(1400), 120.5, 0, "北往南", "示範路口一"), spot: "light" },
  { ...point(south(2300), 120.5, 90, "北往南(區間測速)", "示範路段二"), len: 850 },
  { ...point(south(3200), 120.5, 0, "北往南", "示範路口二"), spot: "tech" },
  { ...point(south(3800), 120.5, 50, "南北雙向", "示範路段三"), deck: "down" },
  { ...point(south(4400), 120.5, 60, "北往南", "示範路段四"), weak: true },
];
