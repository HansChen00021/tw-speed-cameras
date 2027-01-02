// 紅燈還有幾秒：照臺北市的時制表推算（signals.json，格式見 camera-sync/signals/pack.py）。
// 表上的時間不一定跟路口一樣，所以每次停紅燈起步都在背後對一次，對得上才顯示。
import { bearing, diff, dist } from "./engine.js";

const NEAR = 90; // 停下來時，路口最多在前面幾公尺
const SIDE = 28; // 路口中心最多偏旁邊幾公尺
const SHUT = 5; // 剩這幾秒就收起來，請駕駛看燈
const SETTLE = 300; // 換時段後，路口要幾輪才會對齊，這幾秒不算也不顯示
const WAIT = 6; // 至少停這麼久才算停紅燈
const PAUSE = 2; // 綠燈這麼多秒了還沒動，才提醒
const SHOW = 6; // 提醒的圖示留幾秒
const SLACK = 5; // 起步時間跟推算的差這麼多秒以內算對得上
const DAZE = 25; // 晚這麼多秒以內，可能只是發呆或前面的車不動，不能說時制表不準
const KEEP = 400; // 記住最近幾次對時
export const NEED = 3; // 對上幾次才開始顯示
const SIZE = 250; // 一格大約 400 公尺

/** 畫面上寫幾秒；快綠燈了就收起來，是 0。 */
export const countdown = (left) => (Math.round(left) > SHUT ? Math.round(left) : 0);

export class Lights {
  cells = new Map();
  size = 0;
  wait = null; // 正在停的紅燈
  went = null; // 起步了，等開過路口才算數

  /** log：最近的對時結果 [路口, 起步比推算的晚幾秒, 哪一天]，只存在手機。 */
  constructor(log = [], save = () => {}) {
    this.log = log.filter((x) => Array.isArray(x) && typeof x[0] === "string" && Number.isFinite(x[1])).slice(-KEEP);
    this.save = save;
    this.judge();
  }

  load({ v, at }) {
    if (v !== 1 || !Array.isArray(at)) throw new Error("signals");
    const cells = new Map();
    for (const [lat, lon, dirs, days, times, plans] of at) {
      const key = Math.floor(lat * SIZE) * 1e5 + Math.floor(lon * SIZE);
      const s = { id: `${lat},${lon}`, lat, lon, dirs, days, plans, times: times?.map((t) => t.split(" ").filter(Boolean).map((x) => [x.slice(0, 2) * 3600 + x.slice(2, 4) * 60, x.slice(4)])) };
      if (cells.has(key)) cells.get(key).push(s);
      else cells.set(key, [s]);
    }
    this.cells = cells;
    this.size = at.length;
  }

  /** 車頭前面最近的路口：{ s, d 公尺, i 第幾個方向 }。最近的那個沒有資料就不猜後面的。 */
  front(lat, lon, head) {
    const x = Math.floor(lat * SIZE);
    const y = Math.floor(lon * SIZE);
    let best = null;
    for (let a = x - 1; a <= x + 1; a++)
      for (let b = y - 1; b <= y + 1; b++)
        for (const s of this.cells.get(a * 1e5 + b) ?? []) {
          const r = dist(lat, lon, s.lat, s.lon);
          if (r > NEAR + SIDE) continue;
          const t = ((bearing(lat, lon, s.lat, s.lon) - head) * Math.PI) / 180;
          const d = r * Math.cos(t);
          if (d < 0 || d > NEAR || Math.abs(r * Math.sin(t)) > SIDE || (best && best.d <= d)) continue;
          best = { s, d };
        }
    if (!best?.s.dirs) return null;
    const turn = best.s.dirs.map((k, i) => [diff(k, head), i]).sort((p, q) => p[0] - q[0]);
    if (turn[0][0] > 40 || (turn[1] && turn[1][0] - turn[0][0] < 20)) return null; // 圖跟真的路差一點沒關係，分不出是哪一條就不猜
    return { ...best, i: turn[0][1] };
  }

  /** 這一刻的時制：{ cycle, green, sec 今天第幾秒, from, to 這個時段的起訖 } */
  plan(s, ms) {
    const local = ms / 1000 + 28800; // 臺灣時間
    const day = (Math.floor(local / 86400) + 3) % 7; // 0 是星期一
    const sec = ((local % 86400) + 86400) % 86400;
    const list = s.times[s.days[day]] ?? [];
    let k = -1;
    while (k + 1 < list.length && list[k + 1][0] <= sec) k++;
    const p = k < 0 ? null : s.plans[list[k][1]];
    if (!p) return null;
    let from = list[k][0]; // 前一段用同一個時制就沒有換
    for (let j = k; j > 0 && list[j - 1][1] === list[k][1]; j--) from = list[j - 1][0];
    const eve = s.times[s.days[(day + 6) % 7]] ?? [];
    const fresh = from > 0 || eve.at(-1)?.[1] !== list[k][1]; // 剛換時制，要過一下才準；半夜十二點也可能換
    return { cycle: p[0], green: p[1], sec, from, fresh, to: list[k + 1]?.[0] ?? 86400 };
  }

  /** 還要幾秒才綠燈；0 是現在就是綠燈，null 是不知道。 */
  left({ s, i }, ms) {
    const p = this.plan(s, ms);
    const w = p?.green[i];
    if (!w || (p.fresh && p.sec - p.from < SETTLE)) return null;
    let best = Infinity;
    for (const [a, long] of w) {
      const gone = (((p.sec - a) % p.cycle) + p.cycle) % p.cycle;
      if (gone < long) return 0;
      best = Math.min(best, p.cycle - gone);
    }
    return p.sec + best > p.to ? null : best;
  }

  /** 起步比綠燈晚幾秒（負的是早）；看最近的那次綠燈。 */
  late({ s, i }, ms) {
    const p = this.plan(s, ms);
    const w = p?.green[i];
    if (!w || (p.fresh && p.sec - p.from < SETTLE) || p.to - p.sec < 20) return null;
    return w.map(([a]) => ((((p.sec - a + p.cycle / 2) % p.cycle) + p.cycle) % p.cycle) - p.cycle / 2).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  }

  /** 每筆定位都要餵。回傳要顯示的秒數，0 是不顯示。 */
  take({ lat, lon, head, kmh, t }, high = false) {
    if (this.seen && !(t - this.seen >= 0 && t - this.seen < 10000)) this.wait = this.went = null; // 中斷過就不知道什麼時候起步的
    this.seen = t;
    if (!this.size || head < 0 || high) {
      this.wait = this.went = null;
      return 0;
    }
    if (kmh) {
      if (this.wait) {
        if (t - this.wait.at >= WAIT * 1000) this.went = { ...this.wait, go: t };
        this.wait = null;
      }
      this.pass(lat, lon, t);
      return 0;
    }
    this.went = null; // 只是往前挪一點，又停了
    if (!this.wait) {
      const f = this.front(lat, lon, head);
      if (f) this.wait = { ...f, at: t, lat, lon };
    }
    return this.shown(t);
  }

  shown(t) {
    const { wait } = this;
    if (!wait || t - wait.at < 1500 || !this.trust(wait.s.id, t)) return 0;
    const left = this.left(wait, t);
    if (left) wait.green = t + (left + this.bias) * 1000; // 看過紅燈，才知道什麼時候變綠
    return countdown(left && left + this.bias);
  }

  /**
   * 綠燈了還沒動：0 不用提醒，2 剛要提醒，1 提醒過了、圖示還留著。
   * 不能紅燈就叫人走：同一個路口最近都對得上、至少兩次才提醒；前面有車要多等，這裡起步偏晚的也多等。
   */
  ring(t) {
    const { wait } = this;
    if (!wait?.green || t - this.seen > 10000 || !this.trust(wait.s.id, t)) return 0;
    const here = this.clear((x) => x[0] === wait.s.id).slice(-3);
    if (here.length < 2 || !here.every((x) => this.fits(x))) return 0;
    const slow = here.map((x) => x[1] - this.bias);
    const late = (t - wait.green) / 1000 - PAUSE - Math.max(0, wait.d - 15) / 6 - Math.max(0, ...slow);
    if (late < 0 || late > SHOW) return 0;
    const first = !(Math.abs(wait.rang - wait.green) < 5000);
    wait.rang = wait.green;
    return first ? 2 : 1;
  }

  /** 開過路口了：起步的時間跟推算的對不對。前面有車會晚一點，離路口越遠越晚。 */
  pass(lat, lon, t) {
    const { went } = this;
    if (!went) return;
    const far = dist(went.lat, went.lon, lat, lon);
    if (t - went.go > 45000) this.went = null;
    if (far < went.d + 5) return;
    this.went = null;
    if (dist(lat, lon, went.s.lat, went.s.lon) > 30) return; // 轉進別的地方了
    const late = this.late(went, went.go);
    if (late === null) return;
    this.log.push([went.s.id, Math.round(late - 2 - Math.max(0, went.d - 15) / 6), Math.floor((t / 1000 + 28800) / 86400)]);
    this.log = this.log.slice(-KEEP);
    this.judge();
    this.save(this.log);
  }

  /**
   * 看最近 10 次對得怎麼樣。bias：整個城市的鐘都差一樣多時，差幾秒；good：對上幾次，最多算到 NEED；share：對上的比例。
   * 先當作沒有差；差得很一致才校正。
   */
  judge() {
    const last = this.log.slice(-10).map((x) => x[1]);
    const near = (b) => last.filter((x) => Math.abs(x - b) <= SLACK);
    this.bias = 0;
    let hit = near(0);
    for (const b of last) if (near(b).length >= 4 && near(b).length >= last.length * 0.6 && near(b).length > hit.length) hit = near(b);
    if (hit.length >= 4) {
      const mid = [...hit].sort((a, b) => a - b)[hit.length >> 1];
      if (Math.abs(mid) >= 3) this.bias = mid; // 一兩秒是前面的車起步慢，不算
    }
    this.share = last.length ? near(this.bias).length / last.length : 0;
    this.good = Math.min(this.share >= 0.6 ? NEED : NEED - 1, near(this.bias).length);
  }

  fits(x) {
    return Math.abs(x[1] - this.bias) <= SLACK;
  }

  /** 對不對得上看得出來的那幾次；晚一點才起步的兩邊都有可能，不算。 */
  clear(test) {
    return this.log.filter((x) => test(x) && !(x[1] - this.bias > SLACK && x[1] - this.bias <= DAZE));
  }

  trust(id, t) {
    const day = Math.floor((t / 1000 + 28800) / 86400);
    const today = this.clear((x) => x[2] === day).slice(-2);
    if (today.length === 2 && !today.some((x) => this.fits(x))) return false; // 今天都對不上，可能是假日
    const here = this.clear((x) => x[0] === id).at(-1);
    return here ? this.fits(here) && this.share >= 0.4 : this.good >= NEED;
  }
}
