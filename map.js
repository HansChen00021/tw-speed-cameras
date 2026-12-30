// 全台測速地圖：把測速、科技執法、平交道的每一點畫在地圖上。不取用定位。
import { spotOf, table } from "./engine.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const comma = (n) => n.toLocaleString("en-US");
const night = { 1: false, 2: true }[localStorage.getItem("night")] ?? matchMedia("(prefers-color-scheme: dark)").matches;
if (night) document.documentElement.dataset.night = "";
document.querySelector("[name=theme-color]").content = night ? "#17181b" : "#ffffff";

// 顏色和形狀都不同，縮得很小也分得出來。後面的畫在上面。
const KINDS = {
  平交道: { color: "#4a4f57", shape: "diamond", glyph: "平" },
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
const ORDER = ["固定", "區間", "區間終點", "移動", "科技執法", "闖紅燈", "平交道", "聲音照相", "大貨車禁行", "動態地磅", "空品車辨", "欠稅車辨", "停車格車辨", "亂丟垃圾監錄", "自行車道"];
const nameOf = (k) => KINDS[k]?.name ?? k;

// ---------------------------------------------------------------- 圖示

const outline = night ? "#17181b" : "#fff";
/** 畫一個圖示。size 是直徑；夠大才畫裡面的數字和圖案。 */
function mark(c, kind, limit, x, y, size) {
  const { color, shape, glyph } = KINDS[kind], r = size / 2, big = size >= 16;
  const path = (r) => {
    c.beginPath();
    if (shape === "square") c.roundRect(x - r * .92, y - r * .92, r * 1.84, r * 1.84, r * .4);
    else if (shape === "diamond") { c.moveTo(x, y - r * 1.12); c.lineTo(x + r * 1.12, y); c.lineTo(x, y + r * 1.12); c.lineTo(x - r * 1.12, y); c.closePath(); }
    else c.arc(x, y, r, 0, 7);
  };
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
function stamp(kind, limit, size, dpr) {
  const key = `${kind}|${size < 16 ? 0 : limit}|${size}|${dpr}`;
  let c = stamps.get(key);
  if (!c) {
    const side = Math.ceil(size * 1.4) + 2;
    c = el("canvas", { width: side * dpr, height: side * dpr }); c.side = side;
    const g = c.getContext("2d"); g.scale(dpr, dpr); mark(g, kind, limit, side / 2, side / 2, size);
    stamps.set(key, c);
  }
  return c;
}
const sizeAt = (z) => [5, 5, 6, 8, 11, 16, 21, 26, 30, 34][Math.max(0, Math.min(9, Math.round(z) - 7))];

// ---------------------------------------------------------------- 資料

const world = (lat, lon) => { const p = L.CRS.EPSG3857.latLngToPoint(L.latLng(lat, lon), 0); return [p.x, p.y]; };
const plain = (s) => s.toLowerCase().replaceAll("台", "臺").replace(/\s+/g, "");

async function rows(file) {
  const r = await fetch(file, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${file} ${r.status}`);
  const [head, ...body] = table((await r.text()).replace(/^\ufeff/, ""));
  return body.map((b) => Object.fromEntries(head.map((h, i) => [h, b[i] ?? ""])));
}

function point(r) {
  const lat = Number(r.Latitude), lon = Number(r.Longitude);
  const place = [r.CityName, r.RegionName].filter((s, i, a) => s && !r.Address.startsWith(s) && a.indexOf(s) === i).join("");
  const [x, y] = world(lat, lon);
  return { lat, lon, x, y, kind: { bike: "自行車道", truck: "大貨車禁行" }[spotOf(r.type, r.item ?? "", r.Address)] ?? r.type, limit: Number(r.limit) || 0, place, title: place + r.Address, r,
    weak: r.confidence === "低" || r.source_type.includes("民眾"), text: plain(r.CityName + r.RegionName + r.Address) };
}

let points = [], shown = [], group = [], at = 0;
const review = { sets: {}, on: "", list: [], i: -1 }; // 要核對的座標，只有本地有
const off = new Set(JSON.parse(localStorage.getItem("mapoff") || "[]"));
let words = [];

function filter() {
  shown = points.filter((p) => !off.has(p.kind) && !(p.weak && off.has("未確認")) && words.every((w) => p.text.includes(w)));
  $("n").textContent = points.length ? `${comma(shown.length)} 個` : "";
  layer.draw();
}

// ---------------------------------------------------------------- 地圖

const saved = /^#(\d+(?:\.\d+)?)\/([\d.]+)\/([\d.]+)$/.exec(location.hash);
const map = L.map("map", { zoomControl: false, attributionControl: true, minZoom: 6, maxZoom: 18, zoomSnap: .5, maxBounds: [[19, 115], [28, 126]], maxBoundsViscosity: .8 });
map.attributionControl.setPrefix(false);
if (!matchMedia("(pointer: coarse)").matches) L.control.zoom({ position: "bottomright", zoomInTitle: "放大", zoomOutTitle: "縮小" }).addTo(map);
if (saved) map.setView([saved[2], saved[3]], Number(saved[1]));
else map.fitBounds([[21.88, 119.95], [25.32, 122.02]], { paddingTopLeft: innerWidth < 900 ? [0, 110] : [0, 0], animate: false });
L.tileLayer("https://wmts.nlsc.gov.tw/wmts/EMAP01/default/GoogleMapsCompatible/{z}/{y}/{x}", { maxZoom: 18, attribution:
  '底圖 <a href="https://maps.nlsc.gov.tw/">內政部國土測繪中心</a>，測速點<a href="https://github.com/HansChen00021/tw-speed-cameras/blob/main/LICENSE.md">資料來源</a>，部分 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' }).addTo(map);

// 五千多個點直接畫在一張畫布上。四邊多畫一圈，拖動時整張跟著地圖移動，拖出這一圈才重畫。
const PAD = 160;
const Points = L.Layer.extend({
  onAdd() {
    this.canvas = L.DomUtil.create("canvas", "leaflet-zoom-animated", map.getPanes().overlayPane);
    this.canvas.style.pointerEvents = "none";
    map.on("move", this.move, this).on("moveend resize zoomend", this.later, this).on("zoomanim", this.zoom, this);
    this.draw();
  },
  move() {
    const d = map.containerPointToLayerPoint([-PAD, -PAD]).subtract(this.corner);
    if (map.getZoom() !== this.z || Math.max(Math.abs(d.x), Math.abs(d.y)) > PAD) this.later();
  },
  later() { this.wait ??= requestAnimationFrame(() => { this.wait = null; this.draw(); }); },
  zoom(e) {
    const k = map.getZoomScale(e.zoom, this.z);
    L.DomUtil.setTransform(this.canvas, map._latLngBoundsToNewLayerBounds(this.box, e.zoom, e.center).min, k);
  },
  /** 點在畫面上的位置 */
  to(p) { const k = 2 ** map.getZoom(), o = map.getPixelBounds().min; return [p.x * k - o.x, p.y * k - o.y]; },
  draw() {
    if (!this.canvas) return;
    const size = map.getSize(), dpr = Math.min(3, devicePixelRatio || 1), c = this.canvas.getContext("2d");
    const w = size.x + PAD * 2, h = size.y + PAD * 2;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      Object.assign(this.canvas, { width: Math.round(w * dpr), height: Math.round(h * dpr) });
      Object.assign(this.canvas.style, { width: `${w}px`, height: `${h}px` });
    }
    this.z = map.getZoom();
    this.box = L.latLngBounds(map.containerPointToLatLng([-PAD, -PAD]), map.containerPointToLatLng([size.x + PAD, size.y + PAD]));
    this.corner = map.containerPointToLayerPoint([-PAD, -PAD]);
    L.DomUtil.setPosition(this.canvas, this.corner);
    c.setTransform(dpr, 0, 0, dpr, PAD * dpr, PAD * dpr); c.clearRect(-PAD, -PAD, w, h);
    const k = 2 ** this.z, { x: ox, y: oy } = map.getPixelBounds().min, d = sizeAt(this.z);
    for (const p of shown) {
      const x = p.x * k - ox, y = p.y * k - oy;
      if (x < -PAD - 20 || y < -PAD - 20 || x > size.x + PAD + 20 || y > size.y + PAD + 20) continue;
      c.globalAlpha = p.weak ? .45 : 1;
      const s = stamp(p.kind, p.limit, d, dpr);
      c.drawImage(s, x - s.side / 2, y - s.side / 2, s.side, s.side);
    }
    c.globalAlpha = 1;
    pairs(c, k, ox, oy);
    const p = group[at];
    if (p) {
      const [x, y] = this.to(p), s = Math.max(d, 22);
      mark(c, p.kind, p.limit, x, y, s);
      c.beginPath(); c.arc(x, y, s / 2 + 5, 0, 7); c.lineWidth = 3; c.strokeStyle = night ? "#f2f3f5" : "#171a20"; c.stroke();
    }
  },
});
const layer = new Points().addTo(map);
map.on("moveend", () => { const c = map.getCenter(); history.replaceState(null, "", `#${map.getZoom()}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}`); });
map.on("click", (e) => {
  const { x, y } = e.containerPoint, reach = Math.max(sizeAt(map.getZoom()) / 2 + 6, 14);
  const near = (list, to = layer.to) => list.map((p) => { const [a, b] = to(p); return [Math.hypot(a - x, b - y), p]; }).filter(([d]) => d <= reach).sort((a, b) => a[0] - b[0]);
  const pair = near(review.list)[0];
  if (pair) return showPair(review.list.indexOf(pair[1]));
  const hit = near(shown);
  if (!hit.length) return shut();
  const [d0, first] = hit[0], [fx, fy] = layer.to(first);
  // 疊在一起的一次列出來，用箭頭切換
  show(hit.filter(([, p]) => { const [a, b] = layer.to(p); return Math.hypot(a - fx, b - fy) < 9; }).map(([, p]) => p), 0);
});

// ---------------------------------------------------------------- 詳細資料

function shut() { group = []; review.i = -1; $("card").hidden = true; layer.draw(); }
$("shut").onclick = shut;

function fact(name, ...value) { if (value.some((v) => v)) $("facts").append(el("dt", { textContent: name }), el("dd", {}, ...value)); }
const link = (href, textContent) => el("a", { href, textContent, target: "_blank", rel: "noopener" });
function steps(i, n, go) {
  if (n < 2) return [];
  const b = (label, text, d) => el("button", { className: "step", ariaLabel: label, textContent: text, onclick: () => go((i + d + n) % n) });
  return [b("上一個", "‹", -1), el("output", { textContent: `${i + 1} / ${n}` }), b("下一個", "›", 1)];
}
function card(kind, limit, weak, small, title) {
  const c = $("mark").getContext("2d"); c.clearRect(0, 0, 144, 144); c.globalAlpha = weak ? .55 : 1; mark(c, kind, limit, 72, 72, 120); c.globalAlpha = 1;
  $("kind").textContent = small; $("where").textContent = title; $("facts").replaceChildren(); $("go").replaceChildren(); $("card").hidden = false; $("card").scrollTop = 0;
}

function show(list, i) {
  group = list; at = i; review.i = -1;
  const p = list[i], r = p.r;
  card(p.kind, p.limit, p.weak, nameOf(p.kind) + (p.weak ? "，未確認" : ""), p.title);
  fact("速限", p.limit ? `${p.limit} 公里` : "");
  fact("方向", r.direct);
  fact("取締", r.item);
  fact("時段", r.hours);
  const today = new Date().toLocaleDateString("sv");
  fact("開罰", r.start_date ? `${r.start_date} 起${r.start_date > today ? "，現在是宣導期" : ""}` : "");
  fact("單位", [r.DeptNm, r.BranchNm].filter(Boolean).join(" "));
  fact("座標", r.approx ? "由地址推算，可能差幾十公尺" : "");
  const urls = r.source_url.split(" ").filter(Boolean);
  fact("來源", urls[0] ? link(urls[0], r.source) : r.source, `，可信度${r.confidence}`);
  $("go").append(...steps(i, list.length, (n) => show(list, n)), link(`https://www.google.com/maps?q=${p.lat},${p.lon}`, "Google 地圖"),
    link(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat},${p.lon}`, "街景"));
  layer.draw();
}

// ---------------------------------------------------------------- 要核對的座標（只有自己電腦上的版本有這兩份清單）

function pairs(c, k, ox, oy) {
  for (const [i, p] of review.list.entries()) {
    const a = [p.x * k - ox, p.y * k - oy], b = p.to && [p.to.x * k - ox, p.to.y * k - oy], on = i === review.i;
    c.lineWidth = on ? 3 : 1.5; c.strokeStyle = c.fillStyle = night ? "#f2f3f5" : "#171a20"; c.setLineDash([6, 4]);
    if (b) { c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); }
    c.setLineDash([]);
    for (const [q, t] of [[a, "A"], [b, "B"]]) if (q) {
      const r = on ? 13 : 8;
      c.beginPath(); c.arc(...q, r, 0, 7); c.fillStyle = t === "A" ? "#171a20" : "#ffd23f"; c.fill(); c.lineWidth = 2; c.strokeStyle = "#fff"; c.stroke();
      c.fillStyle = t === "A" ? "#fff" : "#171a20"; c.font = `700 ${r * 1.2}px Overpass`; c.textAlign = "center"; c.textBaseline = "alphabetic"; c.fillText(t, q[0], q[1] + r * .42);
    }
  }
}
function showPair(i) {
  group = []; review.i = i;
  const p = review.list[i], box = L.latLngBounds([[p.lat, p.lon], [p.to?.lat ?? p.lat, p.to?.lon ?? p.lon]]);
  card(p.kind, p.limit, false, `${review.on}，${nameOf(p.kind)}`, p.title);
  for (const [name, value] of p.facts) fact(name, value);
  const both = [["A", p], ["B", p.to]].filter(([, q]) => q);
  $("go").append(...steps(i, review.list.length, showPair), ...both.map(([t, q]) => link(`https://www.google.com/maps?q=${q.lat},${q.lon}`, `地圖 ${t}`)));
  const wide = innerWidth >= 900;
  map.fitBounds(box, { maxZoom: 17, paddingTopLeft: [60, wide ? 60 : 150], paddingBottomRight: wide ? [420, 60] : [60, $("card").offsetHeight + 40] });
  layer.draw();
}
function pairOf(kind, title, a, b, facts, limit = 0) {
  const at = ([lat, lon]) => { const [x, y] = world(Number(lat), Number(lon)); return { lat: Number(lat), lon: Number(lon), x, y }; };
  return { ...at(a), to: b[0] ? at(b) : null, kind: KINDS[kind] ? kind : "固定", title, facts, limit };
}
async function loadReview() {
  const [confirm, doubt] = await Promise.all(["confirm.csv", "suspicious.csv"].map((f) => rows(f).catch(() => [])));
  const far = (r) => (r.相差公尺 ? `${comma(Number(r.相差公尺))} 公尺` : "");
  review.sets.座標請確認 = confirm.map((r) => pairOf(r.類型, r.縣市 + r.鄉鎮市區 + r.地點, [r.現在緯度, r.現在經度], [r.附加檔緯度, r.附加檔經度],
    [["A", `現在的座標，${r.現在落在 || "不確定在哪一區"}`], ["B", `附加檔的座標，${r.附加檔落在 || "不確定在哪一區"}`], ["相差", far(r)], ["建議", r.建議], ["依據", r.里程牌旁證]]));
  review.sets.可疑座標 = doubt.map((r) => pairOf(r.type, r.CityName + r.RegionName + r.Address, [r.Latitude, r.Longitude], [r.參考Latitude, r.參考Longitude],
    [["問題", r.問題], ["A", `現在的座標${r.座標實際位置 ? `，${r.座標實際位置}` : ""}`], ["B", r.參考Latitude ? `參考位置，${r.參考來源}` : ""], ["相差", far(r)]], Number(r.limit) || 0));
}

// ---------------------------------------------------------------- 篩選和搜尋

function buttons() {
  const count = (test) => comma(points.filter(test).length);
  const button = (label, n, pressed, icon, onclick) => {
    const b = el("button", { className: icon ? "kind" : "check", onclick }, ...(icon ? [icon] : []), el("b", { textContent: label }), el("span", { textContent: n }));
    b.setAttribute("aria-pressed", pressed);
    return b;
  };
  const icon = (kind, limit, faint) => { const c = el("canvas", { width: 60, height: 60 }), g = c.getContext("2d"); g.globalAlpha = faint ? .45 : 1; mark(g, kind, limit, 30, 30, 52); return c; };
  const flip = (k) => { off.has(k) ? off.delete(k) : off.add(k); localStorage.setItem("mapoff", JSON.stringify([...off])); shut(); buttons(); filter(); };
  $("kinds").replaceChildren(
    ...ORDER.map((k) => button(nameOf(k), count((p) => p.kind === k), !off.has(k), icon(k, { 固定: 50, 區間: 70, 移動: 50 }[k]), () => flip(k))),
    button("未確認", count((p) => p.weak), !off.has("未確認"), icon("固定", 50, true), () => flip("未確認")),
    ...Object.entries(review.sets).filter(([, l]) => l.length).map(([name, list]) => button(name, list.length, review.on === name, null, () => {
      const on = review.on === name;
      review.on = on ? "" : name; review.list = on ? [] : list; shut(); buttons();
      if (!on) showPair(0);
    })));
}
let typing;
$("q").oninput = () => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    words = $("q").value.split(/[\s,，、]+/).map(plain).filter(Boolean);
    shut(); filter();
    if (!shown.length) return;
    if (words.length) map.fitBounds(L.latLngBounds(shown.map((p) => [p.lat, p.lon])), { maxZoom: 16, paddingTopLeft: [40, innerWidth < 900 ? 140 : 40], paddingBottomRight: [40, 40] });
  }, 250);
};
$("q").onkeydown = (e) => { if (e.key === "Enter") $("q").blur(); };

// ---------------------------------------------------------------- 開始

try {
  const [a, b, c, d] = await Promise.all([rows("cameras.csv"), rows("others.csv"), rows("cameras-osm.csv"), rows("crossings-osm.csv").catch(() => []), document.fonts.load("700 16px Overpass", "50").catch(() => {}),
    ["localhost", "127.0.0.1"].includes(location.hostname) ? loadReview() : 0]);
  const rank = Object.keys(KINDS);
  points = [...a, ...b, ...c, ...d].filter((r) => KINDS[r.type] && Number(r.Latitude)).map(point)
    .sort((p, q) => q.weak - p.weak || rank.indexOf(p.kind) - rank.indexOf(q.kind));
  $("say").hidden = true;
  buttons(); filter();
} catch {
  $("say").textContent = "讀不到測速點，連上網路後重新整理";
}
