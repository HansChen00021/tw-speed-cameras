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
const COMPASS = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];

/** 往前看多遠（公尺）。 */
export const AHEAD = 2000;
/** 科技執法和闖紅燈照相多在市區路口，近一點才提醒。 */
export const SPOT = 200;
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
  spots = true; // 要不要提醒科技執法和闖紅燈
  weak = false; // 要不要提醒未確認的：舊名單和民眾回報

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
    this.seen = null; // 最近提醒過的測速點，和當時的方向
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

  /** 前方 2 公里內最近的測速點；沒有就回傳最近的一支（ahead = false）。 */
  find() {
    let nearest = 1e12;
    let nearestAhead = 1e12;
    let near = null;
    let front = null;
    let maybe = null; // 移動式另外記，固定的優先
    let maybeAhead = 1e12;
    let spot = null; // 科技執法和闖紅燈，測速優先
    let spotAhead = SPOT;
    let rough = null; // 未確認的，其他的都優先
    let roughAhead = 1e12;
    const keep = (p, d) => {
      if (p.weak) {
        if (d < roughAhead) [rough, roughAhead] = [p, d];
      } else if (p.spot) {
        if (d < spotAhead) [spot, spotAhead] = [p, d];
      } else if (p.mobile) {
        if (d < maybeAhead) [maybe, maybeAhead] = [p, d];
      } else if (d < nearestAhead) [front, nearestAhead] = [p, d];
    };
    for (const p of this.points) {
      if (p.mobile && !this.mobile) continue;
      if (p.spot && !this.spots) continue;
      if (p.weak && !this.weak) continue;
      const d = dist(this.lat, this.lon, p.lat, p.lon);
      if (p.spot && d > SPOT) continue;
      if (d < nearest) {
        nearest = d;
        near = p;
      }
      if (this.head < 0 || d > AHEAD || (d >= (p.weak ? roughAhead : p.spot ? spotAhead : p.mobile ? maybeAhead : nearestAhead) && !p.roads)) continue;
      if (p.roads) {
        const left = this.along(p); // 沿著路還要開多遠
        if (left >= 0 && left <= (p.spot ? SPOT : AHEAD)) keep(p, left);
        continue;
      }
      // 拍的是對向車道就跳過。
      if (p.heads && !p.heads.some((h) => diff(h, this.head) <= 110)) continue;
      // 越近，容許的夾角越大。
      const cone = d < 60 ? 100 : d < 200 ? 70 : d < 600 ? 45 : 30;
      if (diff(bearing(this.lat, this.lon, p.lat, p.lon), this.head) <= cone) {
        keep(p, d);
      }
    }
    // 移動式後面 300 公尺內就有固定的，只提醒固定的那支。
    if (maybe && !(front && nearestAhead <= Math.max(this.alert, maybeAhead + 300))) {
      front = maybe;
      nearestAhead = maybeAhead;
    }
    if (front && !front.mobile && nearestAhead <= this.alert) this.seen = { p: front, head: this.head };
    if (spot && !(front && nearestAhead <= Math.max(this.alert, spotAhead + 300)) && !this.covered(spot)) {
      front = spot;
      nearestAhead = spotAhead;
    }
    if (rough && !(front && nearestAhead <= Math.max(this.alert, roughAhead + 300)) && !this.covered(rough)) {
      front = rough;
      nearestAhead = roughAhead;
    }
    if (!near) return null;
    return front ? { p: front, d: nearestAhead, ahead: true } : { p: near, d: nearest, ahead: false };
  }

  /** 同一個路口的測速點剛提醒過，就不另外提醒。 */
  covered(spot) {
    const { seen } = this;
    return !!seen && dist(spot.lat, spot.lon, seen.p.lat, seen.p.lon) < 100 && diff(seen.head, this.head) < 90;
  }

  /** 車在通往這支測速點的路上時，回傳還要開幾公尺；不在就回傳 -1。 */
  along(p) {
    const k = Math.cos(p.lat * RAD) * RAD * EARTH;
    const x = (this.lon - p.lon) * k;
    const y = (this.lat - p.lat) * RAD * EARTH;
    let best = Math.min(ROAD + this.acc, 45); // 路有寬度，GPS 也有誤差
    let left = -1;
    for (const { xs, ys, sum, dir } of p.roads) {
      for (let i = 1; i < xs.length; i++) {
        if (diff(dir[i], this.head) > 50) continue;
        const dx = xs[i] - xs[i - 1];
        const dy = ys[i] - ys[i - 1];
        const len = sum[i] - sum[i - 1];
        const t = Math.min(1, Math.max(0, ((x - xs[i - 1]) * dx + (y - ys[i - 1]) * dy) / (len * len || 1)));
        const off = Math.hypot(xs[i - 1] + t * dx - x, ys[i - 1] + t * dy - y);
        if (off < best) {
          best = off;
          left = sum[i - 1] + t * len;
        }
      }
    }
    return left;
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

function table(s) {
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
export function parse(text) {
  const [header, ...rows] = table(text.replace(/^\ufeff/, ""));
  if (!header) return [];
  const col = (name) => header.findIndex((h) => h.toLowerCase() === name);
  const at = Object.fromEntries(
    ["longitude", "latitude", "limit", "direct", "cityname", "address", "type", "item", "confidence", "source_type"].map((k) => [k, col(k)]));
  if (at.longitude < 0 || at.latitude < 0) return [];
  const out = [];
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
    if (/聲音|終點/.test(type)) continue; // 不抓超速，或只是區間測速的終點
    p.weak = get("confidence") === "低" || get("source_type").includes("民眾"); // 舊名單和民眾回報的，不一定還在
    p.spot = type.includes("科技") ? "tech" : type.includes("闖紅燈") ? "light" : "";
    if (p.spot) {
      if (parked(get("item"))) continue;
      p.lim = 0; // 不抓超速
      p.per = null;
      p.section = false;
      p.heads = turns(p.dir);
    }
    p.section ||= type.includes("區間");
    p.mobile = type.includes("移動"); // 警察常架設的地點，不一定有人在
    out.push(p);
  }
  return out;
}

export function point(lat, lon, lim, dir, addr) {
  return { lat, lon, lim, dir, addr, heads: heads(dir), per: perDirection(dir), section: (dir + addr).includes("區間") };
}

/** 只抓違規停車或大貨車禁行的，開車經過不用提醒。 */
function parked(item) {
  const all = item.split(/[、,，;；/\s]+/).filter(Boolean);
  return all.length > 0 && all.every((s) => /停車|禁行|貨車|砂石車/.test(s) && !/行駛|轉彎/.test(s));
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

/** 把 roads.json 接到測速點上。每條路從測速點往回走，數字是起點和每一步的差，單位 0.00001 度。 */
export function join(points, roads) {
  for (const p of points) {
    const list = roads[`${p.spot ? "+" : ""}${p.lat},${p.lon},${p.dir}`];
    if (!Array.isArray(list)) {
      p.roads = null;
      continue;
    }
    p.roads = list.map((q) => {
      const k = Math.cos(p.lat * RAD) * RAD * EARTH;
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
  point(south(2300), 120.5, 90, "北往南(區間測速)", "示範路段二"),
  { ...point(south(3200), 120.5, 0, "北往南", "示範路口二"), spot: "tech" },
  point(south(3800), 120.5, 50, "南北雙向", "示範路段三"),
  { ...point(south(4400), 120.5, 60, "北往南", "示範路段四"), weak: true },
];
