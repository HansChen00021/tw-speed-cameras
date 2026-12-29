// 測速點比對：讀 CSV、判斷方向、找前方最近的測速點。規則跟安卓版相同，不碰畫面。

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
const COMPASS = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];

/** 往前看多遠（公尺）。 */
export const AHEAD = 2000;
const EARTH = 6371000;
const RAD = Math.PI / 180;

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

  constructor() {
    this.reset();
  }

  reset() {
    this.has = false;
    this.anchored = false;
    this.head = -1; // 行車方向（度），還不知道時是 -1
    this.kmh = 0;
  }

  /** 收一筆定位。speed（公尺/秒）和 course（度）沒有時傳負值，改用位移推算。 */
  take(lat, lon, speed, course, accuracy, ms) {
    let v = speed;
    if (speed < 0) {
      const dt = this.has ? (ms - this.t) / 1000 : 0;
      v = dt > 0.4 && dt < 10 && accuracy < 50 ? dist(this.lat, this.lon, lat, lon) / dt : this.kmh / 3.6;
    }
    this.lat = lat;
    this.lon = lon;
    this.acc = accuracy;
    this.t = ms;
    this.has = true;
    this.kmh = 3.6 * v < 2 ? 0 : 3.6 * v;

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
    for (const p of this.points) {
      const d = dist(this.lat, this.lon, p.lat, p.lon);
      if (d < nearest) {
        nearest = d;
        near = p;
      }
      if (this.head < 0 || d > AHEAD || d >= nearestAhead) continue;
      // 拍的是對向車道就跳過。
      if (p.heads && !p.heads.some((h) => diff(h, this.head) <= 110)) continue;
      // 越近，容許的夾角越大。
      const cone = d < 60 ? 100 : d < 200 ? 70 : d < 600 ? 45 : 30;
      if (diff(bearing(this.lat, this.lon, p.lat, p.lon), this.head) <= cone) {
        nearestAhead = d;
        front = p;
      }
    }
    if (!near) return null;
    return front ? { p: front, d: nearestAhead, ahead: true } : { p: near, d: nearest, ahead: false };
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
    ["longitude", "latitude", "limit", "direct", "cityname", "address", "type"].map((k) => [k, col(k)]));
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
    p.section ||= get("type").includes("區間");
    out.push(p);
  }
  return out;
}

export function point(lat, lon, lim, dir, addr) {
  return { lat, lon, lim, dir, addr, heads: heads(dir), per: perDirection(dir), section: (dir + addr).includes("區間") };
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
  point(south(2300), 120.5, 90, "北往南(區間測速)", "示範路段二"),
  point(south(3800), 120.5, 50, "南北雙向", "示範路段三"),
];
