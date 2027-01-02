// 國道即時路況：手機自己算在哪條國道、幾公里處，再跟交通部的全國道資料比對。位置不會傳出去。
// 路段線形是 freeway.json，格式見 camera-sync/freeway.py。
import { diff, dist } from "./engine.js";

const CELL = 250; // 一格大約 400 公尺
const WIDE = 45; // 離線形幾公尺內才算在那條路上
const CLOSE = 14; // 平均離這麼近才可能在國道上
const APART = 4; // 比旁邊的平面道路近這麼多公尺，才分得出來
const SURE = 500; // 連續開這麼多公尺才認定
const QUICK = 75; // 平面道路很少開到這麼快
const ALONE = 40; // 平面道路都在這麼多公尺外，就不用看車速，塞車也認得出來
const CREEP = 15;
const RUSH = 92; // 兩條幾乎疊在一起，就要開到這麼快才算
const GONE = 600; // 離開線形這麼多公尺就當作下國道了
const EDGE = 30; // 離開線形這麼多公尺就當作進匝道了
const CRUISE = 70; // 比這個慢，可能在匝道上了
const FAR = 5000; // 前方幾公尺內的才看
const SLOW = 40; // 車速低於這個算塞車，跟高速公路局的分級一樣
const MUST = Math.PI / 180;

/** 各種狀況最早在幾公尺前用講的。 */
const SAY = { jam: 4000, shoulder: 1000 };
/** 紀錄超過幾小時沒更新就不看；施工常常好幾天才更新一次。 */
const OLD = { works: 72, shoulder: 20, fog: 12 };

export const WORDS = { crash: "事故", debris: "散落物", stuck: "故障車", works: "施工", fog: "濃霧", jam: "塞車", shoulder: "開放路肩", ban: "管制", other: "異常" };

const DIGITS = "〇一二三四五六七八九";
const number = (s) => {
  const [a, b] = s.includes("十") ? s.split("十") : ["", s];
  return s.includes("十") ? (DIGITS.indexOf(a || "一") || 1) * 10 + (b ? DIGITS.indexOf(b) : 0) : DIGITS.indexOf(b);
};

/** 「國道一號」「國道3甲」→ 1、3A。高架和平面里程一樣，當成同一條。 */
export function roadOf(name) {
  const m = /國道(?:第)?\s*([0-9]+|[一二三四五六七八九十]+)\s*(?:號)?\s*(甲)?/.exec(name ?? "");
  return m ? `${Number(m[1]) || number(m[1])}${m[2] ? "A" : ""}` : "";
}

const kmOf = (s) => {
  const m = /(\d+)\s*K\s*\+?\s*(\d*)/i.exec(s ?? "");
  return m ? Number(m[1]) + Number(m[2] || 0) / 1000 : NaN;
};

function kindOf(type, text) {
  for (const [word, kind] of [["路肩事件", "shoulder"], ["開放路肩", "shoulder"], ["散落物", "debris"], ["故障車", "stuck"], ["事故", "crash"], ["濃霧", "fog"], ["施工", "works"]]) if (text.includes(word)) return kind;
  return { 1: "crash", 2: "works", 3: "", 4: "ban", 5: "", 6: "other", 8: "other" }[type] ?? ""; // 壅塞看車速；下雨看得到，不講
}

/** 交通部的道路事件 → 我們要的。看不懂的那一筆跳過，不影響別筆。 */
export function events(json, now) {
  if (!Array.isArray(json?.LiveEvents)) throw new Error("events");
  const out = [];
  for (const x of json.LiveEvents) {
    const at = x?.Location?.FreeExpressHighway;
    const road = roadOf(at?.Road);
    const way = { 南: "S", 北: "N", 東: "E", 西: "W" }[at?.Direction?.[0]];
    const kind = kindOf(x?.EventType, String(x?.Description ?? ""));
    const a = kmOf(at?.StartKM);
    const z = kmOf(at?.EndKM);
    const age = (now - Date.parse(x?.LastUpdateTime)) / 3600000;
    if (!road || !way || !kind || Number.isNaN(a) || !(age < (OLD[kind] ?? 6))) continue;
    const note = kind === "other" ? (/-([^-]{2,6})$/.exec(x.Description)?.[1] ?? "") : ""; // 少見的狀況直接寫出來，例如「機車誤闖」
    out.push({ id: String(x.EventID), note, road, way, kind, a, z: Number.isNaN(z) ? a : z, side: /^(LS|RS)(,(LS|RS))*$/.test(String(x.Impact?.BlockedLanes ?? "")) });
  }
  return out;
}

/** 各路段現在的車速：路段代號 → 時速。 */
export function speeds(json) {
  if (!Array.isArray(json?.LiveTraffics)) throw new Error("speeds");
  const out = new Map();
  for (const x of json.LiveTraffics) if (x.TravelSpeed > 0 && x.TravelSpeed < 200) out.set(x.SectionID, x.TravelSpeed);
  return out;
}

export class Freeway {
  parts = [];
  cells = new Map();
  chains = new Map();
  at = null; // 正在跟的那條：{ key, km, off, run, miss, fast, ok… }
  events = [];
  speeds = new Map();
  spedAt = 0;
  eventsAt = 0;
  said = new Map(); // 講過的

  load({ v, s, n: sides = [] }) {
    if (v !== 1 || !Array.isArray(s)) throw new Error("freeway");
    const parts = [];
    const cells = new Map();
    const chains = new Map();
    for (const [id, name, way, a, z, , flat] of [...s, ...sides.map((flat) => ["", "", "", 0, 0, 0, flat])]) {
      const pts = [];
      for (let i = 0, lat = 0, lon = 0; i < flat.length; i += 2) pts.push((lat += flat[i]) / 1e5, (lon += flat[i + 1]) / 1e5);
      const sum = [0];
      const n = parts.length;
      for (let j = 2; j < pts.length; j += 2) {
        sum.push(sum.at(-1) + dist(pts[j - 2], pts[j - 1], pts[j], pts[j + 1]));
        for (let x = Math.floor(Math.min(pts[j - 2], pts[j]) * CELL); x <= Math.floor(Math.max(pts[j - 2], pts[j]) * CELL); x++)
          for (let y = Math.floor(Math.min(pts[j - 1], pts[j + 1]) * CELL); y <= Math.floor(Math.max(pts[j - 1], pts[j + 1]) * CELL); y++) {
            const k = x * 1e5 + y;
            if (cells.has(k)) cells.get(k).push([n, j]);
            else cells.set(k, [[n, j]]);
          }
      }
      const key = name.replace("H", "") + way;
      const part = { id, key, a, z, pts, sum };
      parts.push(part);
      if (!key) continue; // 平面道路只拿來比遠近
      if (chains.has(key)) chains.get(key).push(part);
      else chains.set(key, [part]);
    }
    for (const c of chains.values()) c.sort((p, q) => (p.z > p.a ? p.a - q.a : q.a - p.a));
    Object.assign(this, { parts, cells, chains });
  }

  /** 附近方向對得上的國道，一條一筆：離線形幾公尺 off、幾公里處 km。代號是空的是平面道路，不分方向。 */
  near(lat, lon, head) {
    const found = new Map();
    const m = MUST * 6371000;
    const k = m * Math.cos(lat * MUST);
    const reach = WIDE / m;
    for (let x = Math.floor((lat - reach) * CELL); x <= Math.floor((lat + reach) * CELL); x++)
      for (let y = Math.floor((lon - reach * 1.1) * CELL); y <= Math.floor((lon + reach * 1.1) * CELL); y++)
        for (const [n, j] of this.cells.get(x * 1e5 + y) ?? []) {
          const { key, a, z, pts, sum } = this.parts[n];
          const ax = (pts[j - 1] - lon) * k;
          const ay = (pts[j - 2] - lat) * m;
          const dx = (pts[j + 1] - lon) * k - ax;
          const dy = (pts[j] - lat) * m - ay;
          const len = Math.hypot(dx, dy);
          if (!len) continue;
          const along = Math.min(len, Math.max(0, -(ax * dx + ay * dy) / len));
          const off = Math.hypot(ax + (dx * along) / len, ay + (dy * along) / len);
          if (off > WIDE || found.get(key)?.off <= off) continue;
          const turn = diff((Math.atan2(dx, dy) / MUST + 360) % 360, head);
          if ((key ? turn : Math.min(turn, 180 - turn)) > 30) continue;
          found.set(key, { off, km: a + ((z - a) * (sum[j / 2 - 1] + along)) / sum.at(-1) });
        }
    return found;
  }

  /** 每一筆新位置。high：路網判斷在高架、國道上 true，在平面 false，不知道 null。 */
  take({ lat, lon, head, kmh, t }, high = null) {
    if (!this.parts.length || !(head >= 0)) return;
    const was = this.at;
    const gap = was ? t - was.t : 0;
    if (was && gap <= 0) return;
    const moved = was ? dist(was.lat, was.lon, lat, lon) : 0;
    const found = this.near(lat, lon, head);
    const side = found.get("")?.off ?? WIDE; // 最近的平面道路
    found.delete("");
    const same = was && found.get(was.key);
    const real = was && gap < 600000 && moved < 50 * (gap / 1000) + 200; // 隧道、切出去再回來也接得上
    if (same && real) {
      const keep = Math.exp(-moved / 300);
      const back = same.km;
      this.at = { ...was, km: back, off: was.off * keep + same.off * (1 - keep), side: was.side * keep + side * (1 - keep), run: was.run + moved, miss: 0, top: Math.max(was.top, kmh), low: high === false ? was.low + moved : 0 };
    } else if (was?.ok && real && was.miss + moved < GONE) this.at = { ...was, miss: was.miss + moved };
    else {
      const best = [...found].sort((p, q) => p[1].off - q[1].off)[0];
      this.at = best ? { key: best[0], km: best[1].km, off: best[1].off, side, run: 0, miss: 0, top: kmh, low: 0, ok: false } : null;
    }
    const now = this.at;
    if (!now) return;
    Object.assign(now, { lat, lon, t, kmh });
    const clear = now.side - now.off; // 比平面道路近多少
    if (!now.ok) now.ok = now.off <= CLOSE && high !== false && ((now.top >= (now.side > ALONE ? CREEP : clear > APART ? QUICK : RUSH) && now.run >= SURE) || (high === true && now.run >= 200));
    else if (now.low > SURE || clear < -APART || now.off > CLOSE * 2) Object.assign(now, { ok: false, run: 0, top: 0 });
  }

  get on() {
    return !!this.at?.ok;
  }

  /** 確定現在就在主線上。出口匝道常常貼著主線走一大段，從位置看不出來，但一定會慢下來；側車道要比主線遠得多才分得清楚。 */
  get main() {
    const { at } = this;
    return this.on && at.miss <= EDGE && at.kmh >= CRUISE && at.off < CLOSE && at.side - at.off > 2 * APART;
  }

  /** 前面 5 公里內的狀況，近的在前：{ id, kind, d 公尺, inside 已經在裡面, left 還有多長 }。 */
  ahead(now) {
    const { at } = this;
    if (!at?.ok || at.miss > 150) return [];
    const chain = this.chains.get(at.key);
    const up = chain[0].z > chain[0].a ? 1000 : -1000;
    const out = [];
    for (const e of this.events) {
      if (e.road + e.way !== at.key) continue;
      const [a, z] = [(e.a - at.km) * up, (e.z - at.km) * up].sort((p, q) => p - q);
      if (a > FAR || z < 0) continue;
      out.push({ id: e.id, kind: e.kind, note: e.note, side: e.side, d: Math.max(0, a), inside: a <= 0, left: z });
    }
    const jam = at.kmh >= 50 && now - this.spedAt < 900000 ? this.jam(chain, at.km, up) : null; // 自己已經慢下來就不用講
    if (jam) out.push(jam);
    return out.sort((p, q) => (p.kind === "shoulder") - (q.kind === "shoulder") || p.d - q.d);
  }

  jam(chain, km, up) {
    let hit = null;
    for (const p of chain) {
      const v = this.speeds.get(p.id);
      const a = (p.a - km) * up;
      const z = (p.z - km) * up;
      if (z < 300 || a > FAR || !v || v >= SLOW) continue;
      // 高架和平面並排時分不出你在哪一層，兩層都塞才講。
      if (chain.some((q) => q !== p && (q.a - km) * up < z - 100 && (q.z - km) * up > a + 100 && !(this.speeds.get(q.id) < SLOW))) continue;
      if (!hit) hit = { id: `jam${Math.round(p.a)}`, kind: "jam", d: Math.max(0, a), inside: a <= 0, left: z, km: p.a };
      else if (a < hit.left + 100) hit.left = Math.max(hit.left, z);
    }
    return hit;
  }

  /** 該講的那一個，沒有就是 null。回傳後要真的講出去了才呼叫 told()。 */
  say(list, now) {
    return list.find((x) => {
      if (x.d > (SAY[x.kind] ?? 3000) || (x.inside && x.left < 500)) return false;
      if (x.side && x.kind !== "crash") return false; // 只占路肩：看圖示就好
      if (x.kind !== "jam") return !this.said.has(x.id);
      for (const [id, s] of this.said) if (id.startsWith("jam") && now - s.at < 1200000 && Math.abs(s.km - x.km) < 8) return false;
      return true;
    }) ?? null;
  }

  told(x, now) {
    this.said.set(x.id, { at: now, km: x.km });
  }

  /** 要播的幾段：「前方兩公里」「有事故」。 */
  clips(x) {
    return [...(x.inside ? ["ahead"] : x.d >= 950 ? [`k${Math.min(4, Math.round(x.d / 1000))}`] : ["ahead", `d${Math.max(1, Math.round(x.d / 100)) * 100}`]), x.kind];
  }
}
