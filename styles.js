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
      <text class="cjk" x="200" y="361" font-size="16">km/h</text>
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
    return `<text class="cjk" x="4" y="24" font-size="21" style="text-anchor:start">km/h</text>${bars}${scale}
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
      <text class="cjk" x="200" y="300" font-size="25">km/h</text>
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
      <text class="cjk" x="200" y="274" font-size="19">km/h</text>`;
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
      <text class="cjk" x="200" y="153" font-size="19">km/h</text>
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
      <text class="cjk" x="98" y="329" font-size="20" style="fill:var(--bg)">km/h</text>`;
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
      <text class="cjk" x="200" y="266" font-size="19">km/h</text>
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
      <text class="cjk" x="200" y="274" font-size="21">km/h</text>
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

// 過年：國潮的樣子。五彩鞭炮跟著車速點亮，下面的小羊是 2027 年；背景（scene）是海浪、燈籠和煙火，都不會動。
// 底色用孔雀青不用大紅，免得和超速的紅色搞混。警示時背景收起來，只留錶盤。
const both = (f) => f(1) + f(-1); // 左右對稱
const HORN = "M17-31C24-48 51-45 49-25C47-10 30-13 33-24";
const LAMB = (() => {
  const dot = (x, y, r, color) => `<circle cx="${round(x)}" cy="${round(y)}" r="${r}" fill="${color}"/>`;
  const ring = (n, x, y, rx, ry, r, color) => Array.from({ length: n }, (_, i) => dot(x + Math.sin((i * 2 * Math.PI) / n) * rx, y - Math.cos((i * 2 * Math.PI) / n) * ry, r, color)).join("");
  const [wool, skin, dark, red, gold] = ["#fff6e4", "#ffdcc0", "#5a2a3a", "#f0424d", "#ffd24a"];
  const face = `<g class="calm"><g fill="none" stroke="${dark}" stroke-linecap="round"><path d="M6 2Q11-4 16 2M-6 2Q-11-4-16 2" stroke-width="3.2"/><path d="M-6 19Q-3 22.5 0 19Q3 22.5 6 19" stroke-width="2.4"/></g><path d="M-4.5 11H4.5Q3 16 0 16Q-3 16-4.5 11Z" fill="#e8596a"/></g>
    <g class="wow">${both((k) => `<g transform="scale(${k} 1)">${dot(11, 1, 6.4, "#fff")}${dot(11, 1.5, 3.4, dark)}${dot(12.3, 0, 1.2, "#fff")}</g>`)}<ellipse cx="0" cy="18" rx="5" ry="6.5" fill="${dark}"/><ellipse cx="0" cy="21" rx="3.2" ry="3" fill="#ff7a86"/></g>`;
  return `${both((k) => `<path transform="scale(${k} 1)" d="M26 0Q44-8 54 5Q42 17 25 12Z" fill="#ffc9a3"/>`)}
    ${ring(11, 0, -4, 31, 29, 13, wool)}<ellipse cx="0" cy="-4" rx="32" ry="30" fill="${wool}"/>
    <path d="M-23-6C-23-22 23-22 23-6C25 14 15 29 0 29C-15 29-25 14-23-6Z" fill="${skin}"/>${dot(-15, -19, 10, wool)}${dot(0, -22, 11.5, wool)}${dot(15, -19, 10, wool)}
    ${both((k) => `<g transform="scale(${k} 1)" fill="none" stroke-width="10"><path d="${HORN}" stroke="#ffb52e" stroke-linecap="round"/><path d="${HORN}" stroke="#e8761f" stroke-dasharray="2 8" stroke-dashoffset="-7"/></g>`)}
    ${dot(-16, 10, 4.8, "#ff9d9d")}${dot(16, 10, 4.8, "#ff9d9d")}${face}${ring(5, 0, -23, 5.2, 5.2, 3.8, red)}${dot(0, -23, 2.4, gold)}
    ${both((k) => `<path transform="scale(${k} 1)" d="M0 37C9 26 26 26 28 37C27 48 9 48 0 40Z" fill="${red}"/>`)}${dot(0, 38, 7, gold)}<path d="M-6 37.5H6M0 40V43" stroke="#a8501a" stroke-width="2"/>`;
})();

// 鞭炮的顏色：青、金、橘、紅、桃紅，越快越熱
const HEAT = [[46, 211, 183], [255, 205, 64], [255, 140, 60], [255, 77, 79], [255, 79, 163]];
const heat = (i) => {
  const t = (i / (CELLS - 1)) * (HEAT.length - 1), n = Math.min(t | 0, HEAT.length - 2);
  return `rgb(${HEAT[n].map((c, k) => Math.round(c + (HEAT[n + 1][k] - c) * (t - n))).join(" ")})`;
};

const rays = (n, a, b) => `<svg viewBox="-50 -50 100 100"><g fill="none" stroke-width="2.6" stroke-linecap="round">${Array.from({ length: n }, (_, i) => {
  const [c, s] = [Math.cos((i * 2 * Math.PI) / n), Math.sin((i * 2 * Math.PI) / n)];
  const at = (k) => `${round(c * k)} ${round(s * k)}`;
  return `<path d="M${at(12)}L${at(29)}" stroke="${a}"/><path d="M${at(36)}L${at(36.4)}" stroke="${b}" stroke-width="4.2"/>${i % 2 ? "" : `<path d="M${at(45)}L${at(45.4)}" stroke="${a}" stroke-width="3"/>`}`;
}).join("")}</g></svg>`;
/** 看起來亂、但每次都一樣的 0～1。 */
const scatter = (i, k) => (Math.sin(i * 127.1 + k * 311.7) * 43758.5453) % 1 * 0.5 + 0.5;
const many = (n, name, f) => Array.from({ length: n }, (_, i) => `<i class="${name}" style="${f(i, (k) => scatter(i + 1, k))}"></i>`).join("");

const SCENE = (() => {
  const wave = ([x, y, r, a, b]) => [[1, a], [0.78, b], [0.56, a], [0.34, "#ffc53d"]].map(([k, color]) => `<circle cx="${x}" cy="${y}" r="${round(r * k)}" fill="${color}"/>`).join("");
  const [red, pink, gold, jade, blue] = [["#e8343f", "#ff8a7a"], ["#ff5f9e", "#ffb3cf"], ["#ff9a2e", "#ffd98a"], ["#12a594", "#8fe6d4"], ["#3550d6", "#93a8ff"]];
  const tile = [[0, 62, 40, blue], [62, 82, 34, pink], [338, 82, 34, gold], [400, 62, 40, blue], [118, 104, 30, jade], [282, 104, 30, red],
    [30, 108, 36, red], [370, 108, 36, jade], [90, 128, 32, gold], [310, 128, 32, pink], [146, 134, 28, blue], [254, 134, 28, blue], [200, 140, 32, red], [0, 140, 34, gold], [400, 140, 34, gold]].map(([x, y, r, c]) => wave([x, y, r, ...c])).join("");
  const sea = `<svg viewBox="0 0 400 150"><g stroke="#fff3d0" stroke-width="2">${tile}</g></svg>`;
  const lamp = `<svg viewBox="0 0 80 190"><path d="M40 0V34M40 126V140" stroke="#ffc53d" stroke-width="2.500"/><ellipse cx="40" cy="80" rx="37" ry="40" fill="#e8343f"/>
    <path d="M40 40C14 48 14 112 40 120C66 112 66 48 40 40M40 40V120M3 80H77" fill="none" stroke="#ffc53d" stroke-width="2.200" opacity=".75"/><path d="M24 33H56V44H24ZM24 116H56V127H24Z" fill="#ffc53d"/><circle cx="40" cy="143" r="5" fill="#17a89c"/><path d="M34 149H46L49 188H31Z" fill="#ff7a4d"/><path d="M37 150L35.500 188M43 150L44.500 188" stroke="#ffc53d" stroke-width="1.800"/></svg>`;
  const fire = (i, [x, y, d, n, a, b, wx = x], t, wait) => `<i class="rise" style="--x:${x};--wx:${wx};--y:${y};--t:${t}s;--wait:${wait}s;--c:${a}"></i><i class="fire" style="--x:${x};--wx:${wx};--y:${y};--d:${d}vmin;--t:${t}s;--wait:${wait}s">${rays(n, a, b)}</i>`;
  const sky = [["24%", "20vmin", 34, 20, "#ff7fb0", "#ffd24a", "16%"], ["70%", "16vmin", 46, 26, "#ffc53d", "#ff7a4d", "83%"], ["47%", "34vmin", 28, 16, "#5fe3d0", "#ff7fb0", "24%"], ["86%", "40vmin", 26, 16, "#9fb0ff", "#ffd24a", "76%"], ["10%", "44vmin", 24, 14, "#ffb35c", "#5fe3d0", "7%"]];
  const big = [["14%", "22%", 62, 26, "var(--p1)", "var(--p2)"], ["84%", "24%", 66, 28, "var(--p2)", "var(--p3)"], ["50%", "13%", 46, 22, "var(--p3)", "var(--p1)"], ["6%", "52%", 50, 22, "var(--p2)", "var(--p1)"], ["94%", "50%", 52, 24, "var(--p1)", "var(--p3)"]];
  const fall = (r, lo, hi) => `--x:${round(r(1) * 104 - 2)}%;--t:${round(lo + r(2) * (hi - lo))}s;--wait:${round(-r(3) * hi)}s;--s:${round(0.7 + r(4) * 0.6)};--dx:${round(r(5) * 40 - 20)}vmin;--r:${round(360 + r(6) * 720)}deg`;
  return `<div class="idle">${sky.map((f, i) => fire(i, f, 4.5, -i * 1.9)).join("")}<i class="lamp l1">${lamp}</i><i class="lamp l2">${lamp}</i>
      <i class="sea back"><b>${sea.repeat(5)}</b></i><i class="sea"><b>${sea.repeat(5)}</b></i><i class="cover"></i>${many(12, "petal", (i, r) => fall(r, 7, 12))}</div>
    <div class="party">${big.map((f, i) => fire(i, f, 2.4, -i * 0.97)).join("")}${many(9, "gift", (i, r) => fall(r, 2.2, 3.8))}${many(12, "coin", (i, r) => fall(r, 1.8, 3.4))}</div>`;
})();

// 鞭炮炸開的火花，繞著錶盤一圈
const BANG = `<svg viewBox="-20 -20 40 40"><path d="${Array.from({ length: 20 }, (_, i) => `${i ? "L" : "M"}${at(i * 18, i % 2 ? 7 : i % 4 ? 14 : 19, 0).replace(/^(\S+)/, (x) => round(x - 200))}`).join("")}Z" fill="#ffe14a"/><circle r="6" fill="#fff"/></svg>`;
const bangs = Array.from({ length: 10 }, (_, i) => {
  const a = ((i * 97) % 264) - 132;
  return `<i class="bang" style="--a:${a}deg;--wait:${round(-i * 0.16)}s">${BANG}</i>`;
}).join("");

const year = {
  name: "過年",
  view: "0 4 400 392", // 圓心在正中間，旁邊會轉的才對得準
  angle: turn(132),
  scene: SCENE,
  over: `<i class="hand"><i class="spark">${BANG}</i></i>${bangs}${many(20, "bit", (i, r) => `--a:${i * 18 + round(r(1) * 14)}deg;--far:${round(150 + r(2) * 130)};--wait:${round(-(i % 2) * 0.7 - r(3) * 0.15)}s;--c:${["#ffd24a", "#ff7fb0", "#5fe3d0", "#fff", "#9fb0ff"][i % 5]}`)}<i class="lamb"><svg viewBox="-60 -56 120 110">${LAMB}</svg></i>`,
  draw(id, small) {
    const a = this.angle;
    const bangs = Array.from({ length: CELLS }, (_, i) =>
      `<g class="cell" style="--heat:${heat(i)}" transform="rotate(${round(a((i + 0.5) * STEP))} 200 200)"><g class="pop"><rect x="190" y="6" width="20" height="38" rx="3.500"/><path class="cap" d="M190 11H210V16H190ZM190 34H210V39H190Z"/></g></g>`).join("");
    return `<defs><linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop style="stop-color:var(--n1)"/><stop offset=".5" style="stop-color:var(--n2)"/><stop offset="1" style="stop-color:var(--n3)"/></linearGradient></defs>
      <path d="${arc(a(0), a(MAX), 153, 200)}" fill="none" stroke="var(--line)" stroke-width="3"/>${bangs}
      <text class="num" x="200" y="220" font-size="142" style="fill:url(#${id}n)"></text>
      <text class="cjk" x="200" y="252" font-size="19">km/h</text>${small ? `<g transform="translate(200 322)">${LAMB}</g>` : ""}`;
  },
};

/** 台灣本島的簡單輪廓（緯度、經度） */
export const TAIWAN = [[24.973, 121.014], [24.853, 120.916], [24.748, 120.903], [24.606, 120.723], [24.306, 120.546], [24.095, 120.4], [23.861, 120.252], [23.76, 120.17], [23.515, 120.119], [23.393, 120.15], [23.101, 120.035], [22.979, 120.177], [22.806, 120.204], [22.621, 120.257], [22.5, 120.38], [22.303, 120.642], [22.105, 120.716], [21.934, 120.711], [21.899, 120.865], [22.067, 120.892], [22.324, 120.892], [22.649, 121.022], [22.761, 121.177], [23.122, 121.412], [24.007, 121.647], [24.534, 121.876], [24.843, 121.828], [25.011, 122.007], [25.129, 121.924], [25.13, 121.742], [25.217, 121.702], [25.3, 121.537], [25.16, 121.4], [25.047, 121.061]];

// 地圖由 atlas.js 畫在背景，這裡只有左下角的車速；mini 是設定裡的小圖。
const map = {
  name: "地圖",
  view: "0 0 156 126",
  scene: '<canvas></canvas><i class="cover"></i><i class="rim"></i><canvas></canvas><nav><button>馬祖</button><button>金門</button><button>澎湖</button></nav><small>© OpenStreetMap contributors</small>',
  draw: () => `<text class="num" x="78" y="84" font-size="88"></text><text class="cjk" x="78" y="111" font-size="17">km/h</text>`,
  size: (s) => (s.length > 2 ? 74 : 88),
  mini: () => {
    const at = (lat, lon) => `${round(100 + (lon - 120.95) * 36)} ${round(76 - (lat - 23.6) * 39.500)}`;
    const dots = [[25.02, 121.5, "#cf1430"], [24.78, 121.05, "#7b3fd6"], [24.16, 120.68, "#cf1430"], [23.98, 121.55, "#2461c4"], [23.48, 120.44, "#d96a00"], [22.98, 120.24, "#0a7f69"], [22.63, 120.36, "#cf1430"]];
    return `<path d="M${TAIWAN.map(([lat, lon]) => at(lat, lon)).join("L")}Z" fill="var(--land)" stroke="var(--land)" stroke-width="3" stroke-linejoin="round"/>
      ${dots.map(([lat, lon, color]) => `<circle cx="${at(lat, lon).replace(" ", '" cy="')}" r="6.500" fill="${color}" stroke="var(--land)" stroke-width="2"/>`).join("")}`;
  },
};

/** 順序就是設定裡存的編號，要加新風格請接在後面。 */
export const STYLES = Object.entries({ race, lcd, sign, simple, tesla, f1, scifi, gta, map, year }).map(([key, s]) => Object.assign(s, { key }));

let drawn = 0;

/** 在 svg 裡畫出一種風格，回傳更新用的函式。small 是設定裡的小圖；hand 是 svg 外面、跟著車速轉的那一層。 */
export function gauge(svg, style, small = false, hand = null) {
  const tiny = small && style.mini;
  svg.setAttribute("viewBox", tiny ? "0 0 200 152" : style.view);
  svg.innerHTML = tiny ? tiny() : style.draw(`g${drawn++}`, small); // 漸層的名字每次都要不同，才不會用到別的錶盤的顏色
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
      if (hand) {
        hand.style.transform = `rotate(${round(style.angle(kmh))}deg)`;
        hand.style.opacity = kmh < 1 ? 0 : 1;
      }
      needle?.setAttribute("transform", `rotate(${round(style.angle(kmh))} 200 ${style.pivot})`);
      const n = Math.round(clamp(kmh) / step);
      for (let i = Math.min(n, lit); i < Math.max(n, lit); i++) cells[i]?.classList.toggle("on", i < n);
      lit = n;
    },
  };
}
