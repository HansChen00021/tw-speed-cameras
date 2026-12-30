// 錶盤的各種風格。這裡只管畫；車速、速限和顏色狀態由 app.js 給。

export const MAX = 140;
const STEP = 5;
const CELLS = MAX / STEP;

const clamp = (v) => Math.min(Math.max(v, 0), MAX);
const turn = (sweep) => (v) => -sweep + (clamp(v) / MAX) * 2 * sweep;
const round = (n) => Math.round(n * 100) / 100;

function at(deg, r, cy) {
  const a = (deg * Math.PI) / 180;
  return `${round(200 + Math.sin(a) * r)} ${round(cy - Math.cos(a) * r)}`;
}

const line = (deg, r1, r2, cy, color, width) =>
  `<path d="M${at(deg, r1, cy)}L${at(deg, r2, cy)}" stroke="var(--${color})" stroke-width="${width}"/>`;

const arc = (a, b, r, cy) => `M${at(a, r, cy)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${at(b, r, cy)}`;

const steps = (f, by = STEP) => Array.from({ length: MAX / by + 1 }, (_, i) => f(i * by)).join("");

function numeral(deg, r, cy, size, v) {
  const [x, y] = at(deg, r, cy).split(" ").map(Number);
  return `<text x="${x}" y="${round(y + size * 0.35)}" font-size="${size}">${v}</text>`;
}

// 競技：實體指針的賽車儀表，白天白底、夜間黑底。外圈的三角標出速限。
const race = {
  name: "競技",
  view: "4 0 392 392",
  angle: turn(120),
  draw() {
    const a = this.angle;
    return `<circle cx="200" cy="196" r="190" fill="var(--face)" stroke="var(--rim)" stroke-width="8"/>
      <circle cx="200" cy="196" r="185" fill="none" stroke="var(--rim2)" stroke-width="1.5"/>
      <path class="zone" fill="none" stroke="var(--zone)" stroke-width="10"/>
      ${steps((v) => (v % 20 ? v % 10 ? line(a(v), 180, 168, 196, "soft", 2.5) : line(a(v), 180, 160, 196, "ink", 4)
        : line(a(v), 180, 152, 196, "ink", 7) + numeral(a(v), 127, 196, 31, v)))}
      <text class="num" x="200" y="335" font-size="98"></text>
      <text class="cjk" x="200" y="361" font-size="16">公里 / 小時</text>
      <g class="needle"><path d="M200 22L206.5 196L204 240H196L193.5 196Z" fill="var(--needle)"/></g>
      <circle cx="200" cy="196" r="19" fill="var(--rim)"/><circle cx="200" cy="196" r="7" fill="var(--rim2)"/>
      <path class="bug" d="M200 33L189 10H211Z" fill="var(--zone)" stroke="var(--face)" stroke-width="3"/>`;
  },
  zone(limit) {
    return arc(this.angle(limit), this.angle(MAX), 175, 196);
  },
  pivot: 196,
};

// 數位：八〇年代的液晶儀表，白天像計算機的反射液晶，夜間像螢光管。沒亮的筆畫也看得到。
const lcd = {
  name: "數位",
  view: "0 0 400 366",
  draw() {
    const bars = Array.from({ length: CELLS }, (_, i) => {
      const h = round(18 + 86 * (i / (CELLS - 1)) ** 1.7);
      return `<rect class="cell" x="${round(4 + i * 14.05)}" y="${round(112 - h)}" width="11" height="${h}"/>`;
    }).join("");
    const scale = steps((v) => (v === MAX ? "" : // 最後一格放不下 140
      `<text x="${round(4 + (v / STEP) * 14.05)}" y="135" font-size="18"${v ? "" : ' style="text-anchor:start"'}>${v}</text>`), 20);
    return `<text class="cjk" x="4" y="24" font-size="21" style="text-anchor:start">公里 / 小時</text>${bars}${scale}
      <text class="ghost" x="398" y="362" font-size="212">888</text><text class="num" x="398" y="362" font-size="212"></text>`;
  },
};

// 路牌：高速公路指示牌的綠底白字，一圈車道線跟著車速變長。
const sign = {
  name: "路牌",
  view: "0 0 400 366",
  angle: turn(135),
  draw() {
    const a = this.angle;
    const dash = Array.from({ length: CELLS }, (_, i) =>
      `<path class="cell" d="${arc(a(i * STEP) + 1.4, a((i + 1) * STEP) - 1.4, 178, 200)}" fill="none" stroke-width="30"/>`).join("");
    return `${dash}<text class="num" x="200" y="252" font-size="158"></text>
      <text class="cjk" x="200" y="300" font-size="25">公里 / 小時</text>
      <text x="92" y="362" font-size="24">0</text><text x="306" y="362" font-size="24">${MAX}</text>`;
  },
};

// 簡潔：第一版的樣子。
const simple = {
  name: "簡潔",
  view: "0 -3 400 366",
  angle: turn(135),
  draw() {
    const a = this.angle;
    return `${steps((v) => (v % 20 ? v % 10 ? line(a(v), 184, 175, 200, "soft", 2) : line(a(v), 184, 168, 200, "ink", 3)
      : line(a(v), 184, 160, 200, "ink", 5) + numeral(a(v), 138, 200, 22, v)))}
      <path class="zone" fill="none" stroke="var(--zone)" stroke-width="12"/>
      <path class="needle" d="M200 11L210 47H190Z" fill="var(--needle)" stroke="var(--bg)" stroke-width="7" paint-order="stroke"/>
      <text class="num" x="200" y="238" font-size="122"></text>
      <text class="cjk" x="200" y="274" font-size="19">公里 / 小時</text>`;
  },
  zone(limit) {
    return arc(this.angle(limit), this.angle(MAX), 191, 200);
  },
  pivot: 200,
};

// 特斯拉：車機螢幕的樣子。上面是車速，下面從車後看出去，前方有測速點時，速限牌從遠處靠過來。
const HORIZON = 196; // 路面消失點的高度
const spot = (x, z) => { // 路面上的一點：往右幾公尺、往前幾公尺
  const k = 12 / (z + 12);
  return `${round(200 + x * 74 * k)} ${round(HORIZON + 204 * k)}`;
};
const strip = (x, w, z1, z2) => `M${spot(x - w, z1)}L${spot(x - w, z2)}L${spot(x + w, z2)}L${spot(x + w, z1)}Z`;

const tesla = {
  name: "特斯拉",
  view: "0 0 400 400",
  draw(id) {
    const fade = (name, stops, x2 = 0) => `<linearGradient id="${id}${name}" x1="0" y1="0" x2="${x2}" y2="${1 - x2}">${stops.map(([at, color, o]) =>
      `<stop offset="${at}" style="stop-color:var(--${color});stop-opacity:${o}"/>`).join("")}</linearGradient>`;
    const dashes = Array.from({ length: 9 }, (_, i) => strip(-1.8, 0.07, i * 10 + 1, i * 10 + 6) + strip(1.8, 0.07, i * 10 + 1, i * 10 + 6)).join("");
    const car = `<g transform="translate(200 382)">
      <ellipse cx="0" cy="-3" rx="80" ry="13" fill="url(#${id}s)"/>
      <path d="M-62-26H-42V0Q-42 5-47 5H-56Q-62 5-62-1ZM62-26H42V0Q42 5 47 5H56Q62 5 62-1Z" fill="var(--tyre)"/>
      <path d="M-60-68Q-70-71-71-65Q-71-60-62-60ZM60-68Q70-71 71-65Q71-60 62-60Z" fill="var(--car2)"/>
      <path d="M-34-101Q0-109 34-101C44-90 53-73 58-57C64-50 67-41 67-30V-15Q67-6 58-6H-58Q-67-6-67-15V-30C-67-41-64-50-58-57C-53-73-44-90-34-101Z" fill="url(#${id}b)"/>
      <path d="M-30-97Q0-103 30-97C38-87 45-73 49-60Q0-54-49-60C-45-73-38-87-30-97Z" fill="url(#${id}g)"/>
      <path d="M-57-53Q0-46 57-53L55-49Q0-42-55-49Z" fill="#fff" opacity=".55"/>
      <path d="M-65-40C-57-45-43-45-31-42L-34-35C-45-37-55-36-62-31ZM65-40C57-45 43-45 31-42L34-35C45-37 55-36 62-31Z" fill="var(--tail)"/>
      <path d="M-31-42L-34-35H34L31-42Z" fill="var(--car2)" opacity=".5"/>
      <rect x="-17" y="-32" width="34" height="11" rx="2" fill="var(--plate)"/>
      <path d="M-52-14H52L46-3H-46Z" fill="var(--tyre)"/></g>`;
    return `<defs>${fade("r", [[0, "road", 0], [0.35, "road", 1], [0.8, "road", 1], [1, "road", 0]])}${fade("p", [[0, "path", 0], [0.25, "path", 0.5], [0.85, "path", 0.9], [1, "path", 0]])}
        ${fade("l", [[0, "lane", 0], [0.2, "lane", 1], [0.85, "lane", 1], [1, "lane", 0]])}${fade("b", [[0, "car", 1], [0.55, "car", 1], [1, "car2", 1]])}${fade("g", [[0, "glass2", 1], [1, "glass", 1]])}
        <radialGradient id="${id}s"><stop offset=".5" stop-opacity=".42"/><stop offset="1" stop-opacity="0"/></radialGradient></defs>
      <text class="num" x="200" y="122" font-size="156"></text>
      <text class="cjk" x="200" y="153" font-size="19">公里 / 小時</text>
      <path d="M62 173H338" stroke="var(--line)" stroke-width="5" stroke-linecap="round"/>
      <path class="zone" fill="none" stroke="var(--zone)" stroke-width="5" stroke-linecap="round" opacity=".5"/>
      <path class="run" pathLength="1" d="M62 173H338" stroke="var(--path)" stroke-width="5" stroke-linecap="round"/>
      <path class="bug" d="M0 163V183" stroke="var(--zone)" stroke-width="5" stroke-linecap="round"/>
      <path d="${strip(0, 14, 0, 200)}" fill="url(#${id}r)"/>
      <path d="${dashes}${strip(-5.4, 0.08, 0, 160)}${strip(5.4, 0.08, 0, 160)}" fill="url(#${id}l)"/>
      <path d="${strip(0, 0.62, 0, 130)}" fill="url(#${id}p)"/>
      <g class="post"><path d="M0 0V-84" stroke="var(--soft)" stroke-width="6"/>
        <circle cx="0" cy="-112" r="42" fill="#fff"/><circle cx="0" cy="-112" r="34" fill="#fff" stroke="#c8102e" stroke-width="9"/>
        <text x="0" y="-98" font-size="38" style="fill:#171a20"></text></g>
      ${car}`;
  },
  // 照真的比例，遠處會小到看不見，所以放大一點
  post(metres) {
    const k = 260 / (260 + metres);
    return `translate(${round(206 + 142 * k)} ${round(HORIZON + 8 + 168 * k)}) scale(${round(0.9 * k)})`;
  },
  zone(limit) {
    return `M${this.x(limit)} 173H338`;
  },
  bug(limit) {
    return `translate(${this.x(limit)} 0)`;
  },
  x: (kmh) => round(62 + (clamp(kmh) / MAX) * 276),
};

// F1：方向盤上的換檔燈，每 10 公里亮一顆。不用紅燈和黃燈，免得和提醒的顏色搞混。
const f1 = {
  name: "F1",
  view: "0 0 400 344",
  step: 10,
  size: (s) => (s.length > 2 ? 144 : 196), // 字很寬，三位數要縮小才放得下
  draw() {
    const x = (i) => 25 + i * 26.92;
    const lamps = Array.from({ length: MAX / 10 }, (_, i) =>
      `<circle class="cell led${i < 5 ? 1 : i < 10 ? 2 : 3}" cx="${round(x(i))}" cy="32" r="10.5"/>`).join("");
    const scale = Array.from({ length: MAX / 20 }, (_, i) =>
      `<text x="${round(x(i * 2 + 1))}" y="86" font-size="19">${i * 20 + 20}</text>`).join("");
    const flag = Array.from({ length: 24 }, (_, i) => // 終點旗：兩排方格，隔一格塗一格
      i % 2 === (i / 12 | 0) ? "" : `<path d="M${202 + (i % 12) * 16} ${306 + (i / 12 | 0) * 16}h16v16h-16z"/>`).join("");
    return `<rect x="0" y="6" width="400" height="52" rx="14" fill="var(--rim)"/>${lamps}${scale}
      <text class="num" transform="translate(196 262) skewX(-9)" x="0" y="0" font-size="196"></text>
      <g transform="translate(52 0) skewX(-9)"><path d="M0 306H190V338H0Z" fill="var(--ink)"/><g fill="var(--ink)">${flag}</g></g>
      <text class="cjk" x="98" y="329" font-size="20" style="fill:var(--bg)">公里 / 小時</text>`;
  },
};

// 科幻：太空船的抬頭顯示。外圈光片跟著車速展開，內圈兩個環隨車速反向轉。
const scifi = {
  name: "科幻",
  view: "4 2 392 340",
  angle: turn(135),
  draw() {
    const a = this.angle;
    const blades = Array.from({ length: CELLS }, (_, i) => {
      const [p, q] = [a(i * STEP) + 1.1, a((i + 1) * STEP) - 1.1];
      return `<path class="cell" d="M${at(p, 194, 200)}L${at(q, 194, 200)}L${at(q - 5, 160, 200)}L${at(p - 5, 160, 200)}Z"/>`;
    }).join("");
    const notch = `M${at(0, 198, 200)}L${at(-5.6, 154, 200)}`;
    const ring = (r, list, width, color) => list.map(([p, q]) =>
      `<path d="${arc(p, q, r, 200)}" fill="none" stroke="var(--${color})" stroke-width="${width}"/>`).join("");
    return `${blades}${steps((v) => numeral(a(v), 141, 200, 19, v), 20)}
      <g class="spin">${ring(119, [[-60, 38], [60, 158], [180, 278]], 5, "soft")}</g>
      <g class="back">${ring(110, [[-20, 10], [70, 100], [160, 190], [250, 280]], 9, "line")}</g>
      <text class="num" x="200" y="230" font-size="104"></text>
      <text class="cjk" x="200" y="266" font-size="19">公里 / 小時</text>
      <g class="bug"><path d="${notch}" stroke="var(--bg)" stroke-width="13"/><path d="${notch}" stroke="var(--zone)" stroke-width="6"/></g>`;
  },
  pivot: 200,
};

// GTA6：夕陽漸層、白色大數字，上面六顆白色通緝星。前方有測速點時才有星星，超過速限每 10 公里亮一顆。
// 背景（scene）的顏色和棕櫚樹在 index.html，都不會動。
const star = (x, y, r) => `<path class="star" d="M${Array.from({ length: 10 }, (_, i) => {
  const a = (i * Math.PI) / 5, k = i % 2 ? r * 0.46 : r;
  return `${round(x + Math.sin(a) * k)} ${round(y - Math.cos(a) * k)}`;
}).join("L")}Z"/>`;

// 棕櫚樹：每片葉子是一條往下垂的弧線，兩側排滿細葉
const PALM = (() => {
  const top = [60, 60];
  const leaves = [[-178, 52], [-158, 60], [-132, 54], [-108, 44], [-74, 46], [-48, 56], [-22, 60], [-2, 50], [160, 40], [20, 38]].map(([deg, len]) => {
    const a = (deg * Math.PI) / 180;
    const spine = (t) => [top[0] + Math.cos(a) * len * t, top[1] + Math.sin(a) * len * t * (1 - t * 0.35) + 34 * t * t];
    let d = "";
    for (let k = 1; k <= 9; k++) {
      const t = k / 9, [x, y] = spine(t), [x0, y0] = spine(t - 0.13), size = 17 * Math.sin(Math.PI * (0.16 + t * 0.72));
      const out = Math.cos(a) * size * 0.55;
      d += `M${round(x0)} ${round(y0)}L${round(x)} ${round(y)}L${round(x + out)} ${round(y + size)}Z`; // 下側
      d += `M${round(x0)} ${round(y0)}L${round(x)} ${round(y)}L${round(x + out * 1.5)} ${round(y - size * 0.3)}Z`; // 上側
    }
    return d;
  }).join("");
  return `<svg viewBox="0 0 120 170"><path d="M55 170C61 132 62 98 57 60H63C70 98 71 132 66 170Z"/><path d="${leaves}"/><circle cx="57" cy="64" r="3.5"/><circle cx="64" cy="65" r="3.5"/></svg>`;
})();

const gta = {
  name: "GTA6",
  view: "0 0 400 336",
  scene: `<i class="beam"></i><i class="cover"></i><i class="palm left">${PALM}</i><i class="palm right">${PALM}</i>`,
  draw() {
    const stars = [0, 1, 2, 3, 4, 5].map((i) => star(100 + i * 40, 26, 16)).join("");
    return `<g class="stars">${stars}</g><text class="num" x="200" y="236" font-size="196"></text>
      <text class="cjk" x="200" y="274" font-size="21">公里 / 小時</text>
      <path d="M56 306H344" stroke="var(--off)" stroke-width="8" stroke-linecap="round"/>
      <path class="zone" fill="none" stroke="var(--zone)" stroke-width="8" stroke-linecap="round" opacity=".6"/>
      <path class="run" pathLength="1" d="M56 306H344" stroke="var(--path)" stroke-width="8" stroke-linecap="round"/>
      <path class="bug" d="M0 296V316" stroke="var(--zone)" stroke-width="5" stroke-linecap="round"/>`;
  },
  zone(limit) {
    return `M${this.x(limit)} 306H344`;
  },
  bug(limit) {
    return `translate(${this.x(limit)} 0)`;
  },
  x: (kmh) => round(56 + (clamp(kmh) / MAX) * 288),
};

/** 台灣本島的簡單輪廓（緯度、經度） */
export const TAIWAN = [[24.973, 121.014], [24.853, 120.916], [24.748, 120.903], [24.606, 120.723], [24.306, 120.546], [24.095, 120.4], [23.861, 120.252], [23.76, 120.17], [23.515, 120.119], [23.393, 120.15], [23.101, 120.035], [22.979, 120.177], [22.806, 120.204], [22.621, 120.257], [22.5, 120.38], [22.303, 120.642], [22.105, 120.716], [21.934, 120.711], [21.899, 120.865], [22.067, 120.892], [22.324, 120.892], [22.649, 121.022], [22.761, 121.177], [23.122, 121.412], [24.007, 121.647], [24.534, 121.876], [24.843, 121.828], [25.011, 122.007], [25.129, 121.924], [25.13, 121.742], [25.217, 121.702], [25.3, 121.537], [25.16, 121.4], [25.047, 121.061]];

// 地圖由 atlas.js 畫在背景，這裡只有左下角的車速；mini 是設定裡的小圖。
const map = {
  name: "地圖",
  view: "0 0 156 126",
  scene: '<canvas></canvas><i class="cover"></i><i class="rim"></i><canvas></canvas><nav><button>馬祖</button><button>金門</button><button>澎湖</button></nav><small>© OpenStreetMap contributors</small>',
  draw: () => `<text class="num" x="78" y="84" font-size="88"></text><text class="cjk" x="78" y="111" font-size="17">公里 / 小時</text>`,
  size: (s) => (s.length > 2 ? 74 : 88),
  mini: () => {
    const at = (lat, lon) => `${round(100 + (lon - 120.95) * 36)} ${round(76 - (lat - 23.6) * 39.500)}`;
    const dots = [[25.02, 121.5, "#cf1430"], [24.78, 121.05, "#7b3fd6"], [24.16, 120.68, "#cf1430"], [23.98, 121.55, "#2461c4"], [23.48, 120.44, "#d96a00"], [22.98, 120.24, "#0a7f69"], [22.63, 120.36, "#cf1430"]];
    return `<path d="M${TAIWAN.map(([lat, lon]) => at(lat, lon)).join("L")}Z" fill="var(--land)" stroke="var(--land)" stroke-width="3" stroke-linejoin="round"/>
      ${dots.map(([lat, lon, color]) => `<circle cx="${at(lat, lon).replace(" ", '" cy="')}" r="6.500" fill="${color}" stroke="var(--land)" stroke-width="2"/>`).join("")}`;
  },
};

/** 順序就是設定裡存的編號，要加新風格請接在後面。 */
export const STYLES = Object.entries({ race, lcd, sign, simple, tesla, f1, scifi, gta, map }).map(([key, s]) => Object.assign(s, { key }));

let drawn = 0;

/** 在 svg 裡畫出一種風格，回傳更新用的函式。small 是設定裡的小圖。 */
export function gauge(svg, style, small = false) {
  const tiny = small && style.mini;
  svg.setAttribute("viewBox", tiny ? "0 0 200 152" : style.view);
  svg.innerHTML = tiny ? tiny() : style.draw(`g${drawn++}`); // 漸層的名字每次都要不同，才不會用到別的錶盤的顏色
  const find = (c) => svg.querySelector(c);
  const [num, zone, needle, bug, run, spin, back, post] = [".num", ".zone", ".needle", ".bug", ".run", ".spin", ".back", ".post"].map(find);
  const cells = [...svg.querySelectorAll(".cell")];
  const stars = [...svg.querySelectorAll(".star")];
  const step = style.step ?? STEP;
  let lit = 0;
  let limit = -1;
  return {
    number(s) {
      if (!num || num.textContent === s) return;
      num.textContent = s;
      if (style.size) num.setAttribute("font-size", style.size(s));
    },
    limit(v) {
      if (v === limit) return;
      limit = v;
      const on = v > 0 && v < MAX;
      cells.forEach((c, i) => c.classList.toggle("past", on && i * step >= v));
      if (zone) on ? zone.setAttribute("d", style.zone(v)) : zone.removeAttribute("d");
      if (bug) {
        bug.style.display = on ? "" : "none";
        if (on) bug.setAttribute("transform", style.bug?.(v) ?? `rotate(${style.angle(v)} 200 ${style.pivot})`);
      }
    },
    /** 前方測速點還有幾公尺，沒有就給 -1。只有特斯拉風格會畫出來。 */
    ahead(metres, sign) {
      if (!post) return;
      post.style.display = metres < 0 ? "none" : "";
      if (metres < 0) return;
      post.setAttribute("transform", style.post(metres));
      post.lastElementChild.textContent = sign;
    },
    point(kmh) {
      const over = limit > 0 ? Math.ceil((kmh - limit) / 10) : 0;
      stars.forEach((s, i) => s.classList.toggle("on", i < over));
      if (run) run.style.strokeDasharray = `${round((clamp(kmh) / MAX) * 100) / 100} 2`;
      spin?.setAttribute("transform", `rotate(${round(kmh * 1.5)} 200 200)`);
      back?.setAttribute("transform", `rotate(${round(-kmh)} 200 200)`);
      needle?.setAttribute("transform", `rotate(${round(style.angle(kmh))} 200 ${style.pivot})`);
      const n = Math.round(clamp(kmh) / step);
      for (let i = Math.min(n, lit); i < Math.max(n, lit); i++) cells[i]?.classList.toggle("on", i < n);
      lit = n;
    },
  };
}
