// 全台測速地圖：把測速、科技執法、平交道的每一點畫在地圖上。不取用定位。
// 底圖跟「地圖」風格是同一份道路檔、同一種畫法，存在手機裡，不連別的網站。
import { Atlas, loadBase, perPixel, spot } from "./atlas.js";
import { HINTS, spotOf, table } from "./engine.js";
import { KINDS, ORDER, mark, nameOf, sizeAt, stamp } from "./marks.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const comma = (n) => n.toLocaleString("en-US");
const night = "night" in document.documentElement.dataset;
const wide = () => matchMedia("(min-width: 900px) and (min-height: 500px)").matches; // 電腦：清單在左邊
const flat = () => matchMedia("(min-width: 560px) and (max-height: 499px)").matches; // 手機橫拿
const low = () => { try { return parseFloat(getComputedStyle(parent.document.documentElement).getPropertyValue("--below")) || 0; } catch { return 0; } }; // 底部被 Safari 網址列蓋住多少
if (frameElement) { // 從設定打開的：回到設定，不換網頁
  $("back").ariaLabel = "回到設定";
  $("back").onclick = (e) => { e.preventDefault(); frameElement.dispatchEvent(new Event("leave")); };
}
document.querySelector("[name=theme-color]").content = night ? "#17181b" : "#ffffff";
const outline = night ? "#17181b" : "#fff";

// ---------------------------------------------------------------- 資料

const world = (lat, lon) => { const p = L.CRS.EPSG3857.latLngToPoint(L.latLng(lat, lon), 0); return [p.x, p.y]; };
const plain = (s) => s.toLowerCase().replaceAll("台", "臺").replace(/\s+/g, "");

async function rows(file) {
  let r = await fetch(file, { cache: "no-cache" }).catch(() => null);
  if (!r?.ok) r = await self.caches?.open("cameras").then((c) => c.match(file)) ?? r; // 沒網路：用車速表存在手機裡的
  if (!r?.ok) throw new Error(`${file} ${r?.status}`);
  const [head, ...body] = table((await r.text()).replace(/^\ufeff/, ""));
  return body.map((b) => Object.fromEntries(head.map((h, i) => [h, b[i] ?? ""])));
}

function point(r) {
  const lat = Number(r.Latitude), lon = Number(r.Longitude);
  const place = [r.CityName, r.RegionName].filter((s, i, a) => s && !r.Address.startsWith(s) && a.indexOf(s) === i).join("");
  const [x, y] = world(lat, lon);
  return { lat, lon, x, y, kind: HINTS.includes(r.status) ? r.status : { bike: "自行車道", truck: "大貨車禁行" }[spotOf(r.type, r.item ?? "", r.Address)] ?? r.type, limit: Number(r.limit) || 0, place, title: place + r.Address, r,
    hint: HINTS.includes(r.status), weak: r.status ? r.status === "未確認" : r.confidence === "低" || r.source_type.includes("民眾"), area: plain(r.CityName + r.RegionName) + (r.CityName === "連江縣" ? "馬祖" : ""), text: plain(r.CityName + r.RegionName + r.Address) + (r.CityName === "連江縣" ? "馬祖" : "") };
}

let points = [], shown = [], group = [], at = 0;
const review = { sets: {}, on: "", list: [], i: -1 }; // 要核對的座標，只有本地有
const off = new Set(JSON.parse(localStorage.getItem("mapoff") || "[]"));
const WEAK = "未確認", ROUGH = "大概位置"; // ROUGH：只有路段、區域、位置只能參考，合成一顆按鈕
// 這兩種跟著設定的開關：沒打開就先不畫，在這裡按只是暫時看。
for (const [name, on] of [[WEAK, localStorage.getItem("weak") === "1"], [ROUGH, localStorage.getItem("rough") !== "0"]]) on ? off.delete(name) : off.add(name);
let words = [];

function filter() {
  shown = points.filter((p) => !off.has(p.hint ? ROUGH : p.kind) && !(p.weak && off.has(WEAK)) && words.every((w) => p.text.includes(w)));
  $("n").textContent = points.length ? `${comma(shown.length)} 個` : "";
  layer.draw();
}

// ---------------------------------------------------------------- 地圖

const saved = /^#(\d+(?:\.\d+)?)\/([\d.]+)\/([\d.]+)$/.exec(location.hash);
const map = L.map("map", { zoomControl: false, attributionControl: true, minZoom: 6, maxZoom: 18, zoomSnap: .5, maxBounds: [[20, 116.5], [27.8, 124]], maxBoundsViscosity: .8 });
map.attributionControl.setPrefix(false);
if (!matchMedia("(pointer: coarse)").matches) L.control.zoom({ position: "bottomright", zoomInTitle: "放大", zoomOutTitle: "縮小" }).addTo(map);
if (saved) map.setView([saved[2], saved[3]], Number(saved[1]));
else map.fitBounds([[21.88, 119.95], [25.32, 122.02]], { paddingTopLeft: wide() ? [0, 0] : [0, 110], paddingBottomRight: [0, low()], animate: false });
map.attributionControl.addAttribution('道路 © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>，測速點<a href="https://github.com/HansChen00021/tw-speed-cameras/blob/main/LICENSE.md">資料來源</a>');

// 底圖：畫一張比畫面大一圈的，拖出這一圈或縮放完才重畫；縮放的途中先把舊的放大縮小。
const paper = Object.assign(new Atlas(() => ({ busy: [] }), () => {}), { night, labels: [], cos: 1, sin: 0 });
const Ground = L.Layer.extend({
  onAdd() {
    this.canvas = L.DomUtil.create("canvas", "leaflet-zoom-animated", map.getPanes().tilePane);
    map.on("move", this.move, this).on("zoomend resize", this.draw, this).on("zoomanim", this.zoom, this);
    this.draw();
  },
  move() {
    const k = map.getZoomScale(map.getZoom(), this.z), a = map.latLngToContainerPoint(this.corner), { x, y } = map.getSize(), side = paper.side * k;
    if (k > 1.9 || k < .6 || (k === 1 && (a.x > 0 || a.y > 0 || a.x + side < x || a.y + side < y))) this.draw();
    else L.DomUtil.setTransform(this.canvas, map.latLngToLayerPoint(this.corner), k);
  },
  zoom(e) { L.DomUtil.setTransform(this.canvas, map._latLngToNewLayerPoint(this.corner, e.zoom, e.center), map.getZoomScale(e.zoom, this.z)); },
  draw() {
    const size = map.getSize(), side = Math.max(size.x, size.y) + 320, fine = Math.min(devicePixelRatio || 1, 2, 3600 / side), px = Math.round(side * fine);
    if (this.canvas.width !== px) Object.assign(this.canvas, { width: px, height: px });
    Object.assign(this.canvas.style, { width: `${side}px`, height: `${side}px` });
    const at = [Math.round((size.x - side) / 2), Math.round((size.y - side) / 2)], mid = map.containerPointToLatLng([at[0] + side / 2, at[1] + side / 2]), p = spot(mid.lat, mid.lng);
    this.z = map.getZoom();
    this.corner = map.containerPointToLatLng(at);
    Object.assign(paper, { sheet: this.canvas, side, fine });
    paper.paint(p.x, p.y, perPixel(this.z));
    L.DomUtil.setTransform(this.canvas, map.containerPointToLayerPoint(at), 1);
  },
});
const ground = new Ground().addTo(map);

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
    const taken = [];
    for (const p of shown) {
      const x = p.x * k - ox, y = p.y * k - oy;
      if (x < -PAD - 20 || y < -PAD - 20 || x > size.x + PAD + 20 || y > size.y + PAD + 20) continue;
      c.globalAlpha = p.weak ? .45 : 1;
      const s = stamp(p.kind, p.limit, d, dpr, night);
      c.drawImage(s, x - s.side / 2, y - s.side / 2, s.side, s.side);
      if (d > 16) taken.push([x - d / 2, y - d / 2, x + d / 2, y + d / 2]);
    }
    c.globalAlpha = 1;
    // 地名和路名寫在圖示上面，跟「地圖」風格一樣
    const mid = map.containerPointToLatLng(size.divideBy(2));
    Object.assign(paper, { w: size.x, h: size.y, view: { ax: size.x / 2, ay: size.y / 2, mpp: perPixel(this.z), rot: 0, ...spot(mid.lat, mid.lng) } });
    paper.write(c, 1, taken);
    pairs(c, k, ox, oy);
    const p = group[at];
    if (p) {
      const [x, y] = this.to(p), s = Math.max(d, 22);
      mark(c, p.kind, p.limit, x, y, s, outline);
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
  const c = $("mark").getContext("2d"); c.clearRect(0, 0, 144, 144); c.globalAlpha = weak ? .55 : 1; mark(c, kind, limit, 72, 72, 120, outline); c.globalAlpha = 1;
  $("kind").textContent = small; $("where").textContent = title; $("facts").replaceChildren(); $("go").replaceChildren(); $("card").hidden = false; $("card").scrollTop = 0;
}

function show(list, i) {
  group = list; at = i; review.i = -1;
  const p = list[i], r = p.r;
  card(p.kind, p.limit, p.weak, nameOf(p.kind) + (p.hint ? "，大概位置" : p.weak ? "，未確認" : ""), p.title);
  if (p.hint) fact("類型", nameOf(r.type));
  fact("速限", p.limit ? `${p.limit} 公里` : "");
  fact("方向", r.direct);
  fact("取締", r.item);
  fact("時段", r.hours);
  const today = new Date().toLocaleDateString("sv");
  fact("開罰", r.start_date ? `${r.start_date} 起${r.start_date > today ? "，現在是宣導期" : ""}` : "");
  fact("單位", [r.DeptNm, r.BranchNm].filter(Boolean).join(" "));
  fact("停用", r.end_date ? `${r.end_date} 起` : "");
  fact("座標", { 只有路段: "公告只寫路名，這是那條路的中間", 區域: "一整區都會抓，這是那一區的位置", 位置只能參考: "只知道大概，可能差 1 公里以上" }[r.status] ?? (r.approx ? "由地址推算的大概位置，可能差幾十到 300 公尺" : ""));
  const urls = r.source_url.split(" ").filter(Boolean);
  fact("來源", urls[0] ? link(urls[0], r.source) : r.source, `，可信度${r.confidence}`);
  $("go").append(...steps(i, list.length, (n) => show(list, n)), link(`https://www.google.com/maps?q=${p.lat},${p.lon}`, "Google 地圖"),
    link(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat},${p.lon}`, "街景"));
  layer.draw();
  const box = $("card"); // 圖示別被資料卡蓋住
  map.panInside([p.lat, p.lon], { paddingTopLeft: [40, wide() ? 40 : 160], paddingBottomRight: wide() || flat() ? [box.offsetWidth + 60, 40] : [40, box.offsetHeight + 50 + low()] });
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
  map.fitBounds(box, { maxZoom: 17, paddingTopLeft: [60, wide() ? 60 : 150], paddingBottomRight: wide() || flat() ? [420, 60] : [60, $("card").offsetHeight + 40 + low()] });
  layer.draw();
}
function pairOf(kind, title, a, b, facts, limit = 0) {
  const at = ([lat, lon]) => { const [x, y] = world(Number(lat), Number(lon)); return { lat: Number(lat), lon: Number(lon), x, y }; };
  return { ...at(a), to: b[0] ? at(b) : null, kind: KINDS[kind] ? kind : "固定", title, facts, limit };
}
async function loadReview() {
  const doubt = await rows("suspicious.csv").catch(() => []);
  const far = (r) => (r.相差公尺 ? `${comma(Number(r.相差公尺))} 公尺` : "");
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
  const icon = (kind, limit, faint) => { const c = el("canvas", { width: 60, height: 60 }), g = c.getContext("2d"); g.globalAlpha = faint ? .45 : 1; mark(g, kind, limit, 30, 30, 52, outline); return c; };
  const flip = (k) => { off.has(k) ? off.delete(k) : off.add(k); localStorage.setItem("mapoff", JSON.stringify([...off].filter((x) => x !== WEAK && x !== ROUGH))); shut(); buttons(); filter(); };
  $("kinds").replaceChildren(
    ...ORDER.map((k) => button(nameOf(k), count((p) => p.kind === k), !off.has(k), icon(k, { 固定: 50, 區間: 70, 移動: 50 }[k]), () => flip(k))),
    ...(points.some((p) => p.hint) ? [button(ROUGH, count((p) => p.hint), !off.has(ROUGH), icon("只有路段"), () => flip(ROUGH))] : []),
    button(WEAK, count((p) => p.weak), !off.has(WEAK), icon("固定", 50, true), () => flip(WEAK)),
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
    const area = shown.filter((p) => words.every((w) => p.area.includes(w))); // 找「金門」是要去金門，不是臺北的金門街
    if (words.length) map.fitBounds(L.latLngBounds((area.length ? area : shown).map((p) => [p.lat, p.lon])), { maxZoom: 16, paddingTopLeft: [40, wide() ? 40 : 140], paddingBottomRight: [40, 40 + low()] });
  }, 250);
};
$("q").onkeydown = (e) => { if (e.key === "Enter") $("q").blur(); };

// ---------------------------------------------------------------- 開始

loadBase(0, (base) => { paper.base = base; ground.draw(); layer.draw(); }, () => { $("load").hidden = false; }).then((at) => {
  $("load").hidden = at > 0;
  if (!at) $("load").textContent = "道路下載失敗，連上網路後再打開";
});
try {
  const [a, b, c, d, e] = await Promise.all([rows("cameras.csv"), ...["others.csv", "cameras-osm.csv", "crossings-osm.csv", "map-only.csv"].map((f) => rows(f).catch(() => [])), document.fonts.load("700 16px Overpass", "50").catch(() => {}),
    ["localhost", "127.0.0.1"].includes(location.hostname) ? loadReview() : 0]);
  const rank = Object.keys(KINDS);
  points = [...a, ...b, ...c, ...d, ...e].filter((r) => KINDS[r.type] && Number(r.Latitude)).map(point)
    .sort((p, q) => q.weak - p.weak || rank.indexOf(p.kind) - rank.indexOf(q.kind));
  $("say").hidden = true;
  buttons(); filter();
} catch {
  $("say").textContent = "讀不到測速點，連上網路後重新整理";
}
