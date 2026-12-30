// 測速點在地圖上的圖示：主畫面的地圖和 map.html 共用。

// 顏色和形狀都不同，縮得很小也分得出來。後面的畫在上面。
export const KINDS = {
  只有路段: { color: "#66707c", shape: "rough", glyph: "段" },
  區域: { color: "#66707c", shape: "rough", glyph: "區", name: "整個區域" },
  位置只能參考: { color: "#66707c", shape: "rough", glyph: "約" },
  平交道: { color: "#4a4f57", shape: "diamond", glyph: "平" },
  高乘載: { color: "#4a4f57", shape: "square", glyph: "乘", name: "高乘載管制" },
  停車格車辨: { color: "#8a6d3b", shape: "diamond", glyph: "停" },
  欠稅車辨: { color: "#8a6d3b", shape: "square", glyph: "稅" },
  亂丟垃圾監錄: { color: "#8a6d3b", shape: "diamond", glyph: "丟" },
  自行車道: { color: "#3b8f3e", shape: "diamond", glyph: "單" },
  聲音照相: { color: "#66707c", shape: "diamond" },
  空品車辨: { color: "#3b8f3e", shape: "square", glyph: "空" },
  動態地磅: { color: "#4a4f57", shape: "square", glyph: "磅" },
  大貨車禁行: { color: "#4a4f57", shape: "square", glyph: "貨" },
  科技執法: { color: "#2461c4", shape: "square" },
  闖紅燈: { color: "#0a7f69", shape: "square" },
  移動: { color: "#7b3fd6", shape: "circle", name: "移動測速" },
  區間終點: { color: "#d96a00", shape: "ring", name: "區間終點" },
  固定: { color: "#cf1430", shape: "circle", name: "固定測速" },
  區間: { color: "#d96a00", shape: "circle", name: "區間測速" },
};
export const ORDER = ["固定", "區間", "區間終點", "移動", "科技執法", "闖紅燈", "平交道", "聲音照相", "大貨車禁行", "動態地磅", "空品車辨", "欠稅車辨", "停車格車辨", "亂丟垃圾監錄", "自行車道"];
export const nameOf = (k) => KINDS[k]?.name ?? k;

/** 畫一個圖示。size 是直徑；夠大才畫裡面的數字和圖案。 */
export function mark(c, kind, limit, x, y, size, outline) {
  const { color, shape, glyph } = KINDS[kind], r = size / 2, big = size >= 16;
  const path = (r) => {
    c.beginPath();
    if (shape === "square") c.roundRect(x - r * .92, y - r * .92, r * 1.84, r * 1.84, r * .4);
    else if (shape === "diamond") { c.moveTo(x, y - r * 1.12); c.lineTo(x + r * 1.12, y); c.lineTo(x, y + r * 1.12); c.lineTo(x - r * 1.12, y); c.closePath(); }
    else c.arc(x, y, r, 0, 7);
  };
  if (shape === "rough") { // 不知道確切位置的：空心虛線圈，跟真的有一支的分得開
    path(r); c.fillStyle = outline; c.globalAlpha *= .8; c.fill(); c.globalAlpha /= .8;
    const ink = /^#fff/i.test(outline) ? color : "#b4bcc7"; // 夜間底色深，線要亮才看得到
    path(r * .92); c.strokeStyle = ink; c.lineWidth = Math.max(1, size * .08);
    if (big) c.setLineDash([size * .16, size * .1]);
    c.stroke(); c.setLineDash([]);
    if (big) { c.fillStyle = ink; c.textAlign = "center"; c.textBaseline = "alphabetic"; c.font = `700 ${r * .98}px sans-serif`; c.fillText(glyph, x, y + r * .36); }
    return;
  }
  path(r + Math.max(.8, size * .05)); c.fillStyle = outline; c.fill();
  path(r); c.fillStyle = color; c.fill();
  if (shape === "ring" || (shape === "circle" && big)) { c.beginPath(); c.arc(x, y, r * (big ? .74 : .5), 0, 7); c.fillStyle = "#fff"; c.fill(); }
  if (!big) return;
  c.fillStyle = shape === "circle" ? "#171a20" : shape === "ring" ? color : "#fff";
  c.textAlign = "center"; c.textBaseline = "alphabetic";
  if (shape === "ring") { c.font = `700 ${r}px sans-serif`; c.fillText("終", x, y + r * .37); return; }
  if (shape === "circle" && limit) { const s = String(limit); c.font = `700 ${r * (s.length > 2 ? .82 : 1.06)}px Overpass`; c.fillText(s, x, y + r * (s.length > 2 ? .29 : .37)); return; }
  if (glyph) { c.font = `700 ${r * .98}px sans-serif`; c.fillText(glyph, x, y + r * .36); return; }
  if (kind === "闖紅燈") { for (const [i, a] of [[-1, 1], [0, .45], [1, .45]]) { c.globalAlpha *= a; c.beginPath(); c.arc(x, y + i * r * .52, r * .2, 0, 7); c.fill(); c.globalAlpha /= a; } return; }
  if (kind === "聲音照相") { c.fillRect(x - r * .5, y - r * .2, r * .16, r * .4); c.fillRect(x - r * .2, y - r * .5, r * .16, r); c.fillRect(x + r * .1, y - r * .32, r * .16, r * .64); c.fillRect(x + r * .4, y - r * .14, r * .16, r * .28); return; }
  c.beginPath(); c.roundRect(x - r * .56, y - r * .32, r * .74, r * .64, r * .14); c.fill(); // 攝影機
  c.beginPath(); c.moveTo(x + r * .26, y - r * .04); c.lineTo(x + r * .58, y - r * .28); c.lineTo(x + r * .58, y + r * .28); c.lineTo(x + r * .26, y + r * .04); c.fill();
}
// 每種圖示只畫一次，之後重複貼上，五千多個點拖動才不會頓。
const stamps = new Map();
export function stamp(kind, limit, size, dpr, night) {
  const key = `${kind}|${size < 16 ? 0 : limit}|${size}|${dpr}|${night}`;
  let c = stamps.get(key);
  if (!c) {
    const side = Math.ceil(size * 1.4) + 2;
    c = document.createElement("canvas"); c.width = c.height = side * dpr; c.side = side;
    const g = c.getContext("2d"); g.scale(dpr, dpr); mark(g, kind, limit, side / 2, side / 2, size, night ? "#17181b" : "#fff");
    stamps.set(key, c);
  }
  return c;
}
export const sizeAt = (z) => [5, 5, 6, 8, 11, 16, 21, 26, 30, 34][Math.max(0, Math.min(9, Math.round(z) - 7))];

/** engine.js 的測速點 → 上面的種類 */
const SPOT = { tech: "科技執法", light: "闖紅燈", noise: "聲音照相", air: "空品車辨", weigh: "動態地磅", park: "停車格車辨", litter: "亂丟垃圾監錄", bike: "自行車道", rail: "平交道", hov: "高乘載", truck: "大貨車禁行", tax: "欠稅車辨" };
export const kindOf = (p) => p.hint || (p.spot ? SPOT[p.spot] : p.section ? "區間" : p.mobile ? "移動" : "固定");
