// 特斯拉風格的實景：車是事先用光線追蹤算好的圖，馬路、護欄、路燈和樹照真的距離和車速即時畫。
// 座標用錶盤的格子（車速錶一格），攝影機在車尾後方 7.3 公尺、離地 2.67 公尺，跟算車子那張圖時一樣。

export const SKYLINE = 214; // 地平線在錶盤的哪個高度
const FILES = ["sky", "trees", "tile", "day", "night", "glow", "sweep", "town"];
const PLATE = [438, 274, 84, 36]; // 空白車牌在車子圖上的位置；路燈掃光的 24 張小一半
const CAR = 9.5; // 攝影機到車上手機的距離
const LOOP = 120; // 公尺；路上每樣東西的間隔都能整除它，里程就不會越加越大

const STEPS = 96; // 前面的路分成幾段，越遠越長
const far = (i) => 2.5 * i + 0.075 * i * i;
const index = (s) => (Math.sqrt(6.25 + 0.3 * Math.max(0, s)) - 2.5) / 0.15;
const ACROSS = [-60, -30, -17, -9, -4, 0, 4, 9, 17, 30, 60]; // 路面往左右各畫多寬
const CROSS = 6; // 最多畫幾個路口
const LOTS = [0, 5, 13, 18, 24.5, 34, 39, 46, 51, 59, 64]; // 街屋圖上每一間的邊界，公尺
const TOPS = [15.9, 15.9, 13.7, 15.9, 15.9, 15.9, 13.2, 15.9, 15.9, 13.2]; // 每一間多高

/**
 * 各種路的樣子，左邊是負的，單位公尺。
 * line：[車道線, 右邊線, 左邊線, 對向車道線, 左邊線的位置]；mid：[分隔線的位置, 單黃線, 雙黃線, 虛線]；
 * curb：柏油到哪裡；shop：房子在哪裡；rail：護欄在哪裡、有沒有；tree：樹在哪裡；lamp：路燈的桿子和燈頭。
 */
const ROADS = {
  fast: { line: [1, 1, 0, 0, -5], mid: [-5.42, 1, 0, 0], curb: [-17.5, 5.3], shop: [-34, 25], rail: [-6.6, 4.9, 1, 1], tree: [-20, 10.5], lamp: [5.9, 4.1] },
  ramp: { line: [0, 1, 1, 0, -1.8], mid: [-5.42, 0, 0, 0], curb: [-3.2, 3.6], shop: [-26, 24], rail: [-3, 3.3, 1, 1], tree: [-13, 9.5], lamp: [4.3, 2.5] },
  main: { line: [1, 1, 0, 1, -12.7], mid: [-5.45, 0, 1, 0], curb: [-14.6, 4.5], shop: [-17.8, 7.7], rail: [-15.2, 5, 0, 1], tree: [-19, 9.5], lamp: [5.3, 3.3] },
  street: { line: [0, 1, 1, 0, -5.6], mid: [-1.95, 0, 0, 1], curb: [-6.5, 3], shop: [-9, 5.6], rail: [-7, 3.5, 0, 0], tree: [-11.5, 7.5], lamp: [3.7, 2.2] },
  lane: { line: [0, 0, 0, 0, -3], mid: [-1.95, 0, 0, 0], curb: [-3.3, 2.4], shop: [-4.9, 3.9], rail: [-4, 3, 0, 0], tree: [-7.5, 5.8], lamp: [2.9, 1.7] },
};
const luckOf = (n) => (Math.abs(Math.sin(n * 12.9898)) * 43758.5453) % 1;
const KINDS = ["fast", "fast", "main", "main", "street", "ramp", "street", "lane"]; // 道路檔的等級，見 atlas.js
const PARTS = ["line", "mid", "curb", "shop", "rail", "tree", "lamp"];

const VERT = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`;

// 路面：沿著前面的路鋪一條帶子
const LAID = `#version 300 es
in vec2 g; in vec4 h; // 在攝影機的右邊、前面幾公尺；離路中央幾公尺、沿路幾公尺、路的方向
uniform vec2 R; uniform vec3 C;
out vec2 at; out vec4 on;
void main() { at = g; on = h; gl_Position = vec4((2. * C.x / R.x - 1.) * g.y + 2. * C.z * 540. * g.x / R.x, (1. - 2. * C.y / R.y) * g.y - 2. * C.z * 540. * 2.67 / R.y, g.y - 2., g.y); }`;

const COMMON = `#version 300 es
precision highp float; precision highp int;
uniform vec2 R; uniform vec3 C; // 畫面大小；地平線中心的位置和一格幾點
uniform float T, V, N, Y, B, J, W; // 里程、秒速、夜晚、轉過的角度、煞車、晃動、時間
uniform vec3 near, over, weak; // x：多強
uniform float city; // 市區多密
uniform sampler2D sky, trees, tile, day, night, glow, sweep, town, board, wall;
out vec4 o;
const float F = 540., H = 2.67, SHUT = .016;
const vec3 LAMP = vec3(1., .78, .5);

/** 重複的線段，平均過 w 公尺：遠的、快的自然糊掉，不會閃。 */
float dash(float s, float every, float on, float w) {
  w = max(w, .002); float d = on / every, a = (s - w * .5) / every, b = (s + w * .5) / every;
  return (floor(b) * d + min(fract(b), d) - floor(a) * d - min(fract(a), d)) / (w / every);
}
float band(float v, float lo, float hi, float e) { return clamp((v - lo) / e + .5, 0., 1.) * clamp((hi - v) / e + .5, 0., 1.); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 far(vec2 p, float lod) { vec2 q = p / .55; return textureLod(sky, vec2((q.x + Y) / 1520. + .5, clamp((1000. + q.y) / 1014., .002, .998)), lod).rgb; }
vec3 mist(float x) { return mix(far(vec2(x * .3, -26.), 5.), vec3(.86, .88, .92), .5); } // 遠處的霧
/** 提醒時整個畫面染色。c 已經乘過透明度 a；solid：地面和兩旁染淡一點；mine：車子和測速桿留著原色。 */
vec3 tint(vec3 c, float a, float solid, float mine) {
  float lum = dot(c, vec3(.3, .55, .15)), keep = mix(mix(.92, .7, solid), .14, mine);
  vec3 ny = mix(vec3(1., .74, .06) * (.56 * a + lum * .62), vec3(.95, .62, .05) * (.07 * a + lum * 1.1), N), ov = vec3(.92, .05, .13) * (mix(.34, .42, N) * a + lum * .85) + .05 * lum, wk = vec3(.16, .5, 1.) * (.25 * a + lum * .8);
  c = mix(c, mix(ny, wk, weak.x), near.x * keep); return mix(c, ov, over.x * keep);
}
vec3 wild(vec3 t, float gr) { return vec3(.235, .30, .12) * (1. + gr * 1.5) + vec3(.05, .03, 0.) * t.g; }
vec3 pave(vec3 t, float gr) { return vec3(.50, .48, .45) * (.92 + gr * .5); }`;

// 天空、遠山和最外面的地
const BACK = `${COMMON}
void main() {
  vec2 p = (vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) - C.xy) / C.z;
  float e = 1. / C.z;
  vec3 sun = far(p, 0.), hz = mist(p.x);
  float up = clamp(-p.y / 90., 0., 1.), l = dot(sun, vec3(.3, .55, .15));
  sun = pow(sun, vec3(.88)) * 1.03; sun = mix(sun, hz, (1. - up) * .46); // 山的霧氣
  float land = smoothstep(.5, .3, l) * step(p.y, 0.);
  vec3 dark = mix(vec3(.018, .026, .052) + vec3(.09, .1, .15) * l * l + vec3(.16, .09, .05) * exp(p.y / 46.), vec3(.012, .016, .026), land);
  vec2 cell = vec2(floor((p.x / .55 + Y) / 3.), floor(p.y / 2.6)); float tw = hash(cell); // 山腳的燈火
  vec2 at = vec2(fract((p.x / .55 + Y) / 3.), fract(p.y / 2.6)) - .5;
  dark += step(.84, tw) * smoothstep(-20., -3., p.y) * step(p.y, -.5) * exp(-dot(at, at) * 26.) * mix(vec3(1., .72, .4), vec3(.8, .9, 1.), hash(cell + 7.)) * (.5 + .5 * sin(W * (1. + tw * 3.) + tw * 90.) * .3);
  vec3 col = mix(sun, dark, N), haze = mix(hz, vec3(.05, .045, .055), N);
  float solid = 0.;
  if (p.y > .2) {
    float z = F * H / p.y, X = p.x / F * z, dz = z * z / (F * H) * e + V * SHUT, dx = z / F * e;
    vec3 t = textureLod(tile, vec2(X, z + T) / 4., log2(max(dx, min(dz, .06)) * 128.)).rgb - .5; float gr = mix(t.b, t.g * .5, clamp(dz * 1.6, 0., 1.));
    vec3 g = mix(wild(t, gr), pave(t, gr) * .8, city);
    g = mix(g * 1.06, g * vec3(.05, .065, .1), N);
    col = mix(g, haze, 1. - exp(-z / mix(300., 210., N))); solid = 1. - smoothstep(60., 400., z);
  }
  o = vec4(tint(col, 1., solid, 0.) + (hash(gl_FragCoord.xy + fract(W)) - .5) / 255., 1.);
}`;

const ROAD = `${COMMON}
in vec2 at; in vec4 on;
uniform float line[5]; uniform vec4 mid; uniform vec2 curb, shop, lamp; uniform vec4 rail; uniform vec4 X[${CROSS}]; // 路口：沿路幾公尺、半寬、哪邊有路、斑馬線
void main() {
  float e = 1. / C.z, px = (gl_FragCoord.x - C.x) / C.z, z = at.y, x = on.x, s = on.y + T;
  float du = z / F * e, dv = z * z / (F * H) * e, c = abs(cos(on.z)), n = abs(sin(on.z)), dx = c * du + n * dv, dz = n * du + c * dv + V * SHUT;
  float fast = clamp(dz * 1.6, 0., 1.);
  vec3 t = textureLod(tile, vec2(x, s) / 4., log2(max(dx, min(dz, .06)) * 128.)).rgb - .5;
  float grit = mix(t.r, t.g * .8, fast), track = exp(-pow((abs(abs(x) - .82)) / .34, 2.)) + line[0] * exp(-pow((abs(abs(x + 3.6) - .82)) / .34, 2.));
  vec3 g = vec3(.345 + grit * .30 - track * .035 - smoothstep(1.9, 4.6, x) * .02) * vec3(.98, 1., 1.03);
  // 路口：標線斷開，有路的那邊柏油接出去
  float cut = 0., lo = 0., ro = 0., zebra = 0., stop = 0.;
  for (int i = 0; i < ${CROSS}; i++) {
    vec4 k = X[i]; if (k.y <= 0.) continue;
    float r = abs(on.y - k.x), in_ = clamp((k.y - r) / max(dz, .05) + .5, 0., 1.);
    lo = max(lo, in_ * mod(k.z, 2.)); ro = max(ro, in_ * step(1.5, k.z)); cut = max(cut, clamp((k.y + 5.6 * k.w - r) / max(dz, .05) + .5, 0., 1.) * mix(step(.1, in_), 1., k.w));
    zebra = max(zebra, band(r, k.y + .5, k.y + 3.7, dz) * k.w); stop = max(stop, band(on.y, k.x - k.y - 5.3, k.x - k.y - 4.9, dz) * k.w);
  }
  float worn = .86 + grit * .5, keep = 1. - cut;
  float paint = (band(x, -1.88, -1.72, dx) * dash(s, 10., 4., dz) * line[0] + band(x, 1.72, 1.9, dx) * line[1] + band(x, line[4] - .08, line[4] + .08, dx) * line[2] + band(x, mid.x - 3.73, mid.x - 3.57, dx) * dash(s, 10., 4., dz) * line[3]) * keep;
  paint += zebra * band(x, curb.x + .5, curb.y - .5, dx) * dash(x, .9, .45, dx) + stop * band(x, max(mid.x + .2, curb.x), curb.y - .3, dx);
  float gold = (band(x, mid.x - .08, mid.x + .08, dx) * (mid.y + mid.w * dash(s, 10., 4., dz)) + (band(x, mid.x - .2, mid.x - .07, dx) + band(x, mid.x + .07, mid.x + .2, dx)) * mid.z) * keep;
  paint = min(paint, 1.); g = mix(g, vec3(.93, .94, .93) * worn, paint * .9); g = mix(g, vec3(.95, .7, .16) * worn, min(gold, 1.) * .9);
  // 路肩外面：郊外是草，市區是人行道
  float soft = mix(.4, .04, city), off = max(smoothstep(curb.y - soft, curb.y + soft + dx, x) * (1. - ro), smoothstep(curb.x + soft, curb.x - soft - dx, x) * (1. - lo)), gr = mix(t.b, t.g * .5, fast);
  vec3 side = pave(t, gr) * (1. - .12 * (dash(x, .6, .03, dx) + dash(s, .6, .03, dz)) * (1. - fast));
  side = mix(side, vec3(.62, .61, .59), max(band(x, curb.y, curb.y + .2, dx), band(x, curb.x - .2, curb.x, dx)));
  side *= 1. - .45 * max(smoothstep(shop.y - 1.4, shop.y + .2, x), smoothstep(shop.x + 1.4, shop.x - .2, x)); // 騎樓下面比較暗
  g = mix(g, mix(wild(t, gr), side, city), off);
  g *= 1. - .35 * rail.w * exp(-pow((x - rail.y) / .5, 2.)) - .3 * rail.z * exp(-pow((x - rail.x - .2) / .4, 2.)); // 護欄下面的影子
  // 夜晚：路燈照出來的光，加上自己的大燈；市區還有店家的光
  float rel = mod(s, 40.) - 20., pool = pow(1. + (rel * rel * 1.1 + (x - lamp.y - .1) * (x - lamp.y - .1)) / 60., -1.6);
  float u = z - 11.7, w = .55 + u * .15, beam = (exp(-pow((at.x - .62) / w, 2.)) + exp(-pow((at.x + .62) / w, 2.))) * smoothstep(0., 3.5, u) * exp(-max(u, 0.) / 30.);
  vec3 lit = vec3(.05, .065, .1) * (1. + city * .8) + LAMP * pool * .95 + vec3(.92, .96, 1.) * beam * .75 + city * vec3(1., .82, .6) * .22 * (exp(-max(shop.y - x, 0.) / 2.5) + exp(-max(x - shop.x, 0.) / 2.5));
  float eye = band(x, -1.87, -1.73, dx) * dash(s + 3.5, 10., .16, dz) * smoothstep(0., 6., u) * exp(-max(u, 0.) / 70.) * line[0] * keep; // 路面的反光貓眼
  g = mix(g * 1.06, g * lit + (paint + gold * .7) * beam * .35 + eye * vec3(1., .95, .8) * 3., N);
  vec3 col = mix(g, mix(mist(px), vec3(.05, .045, .055), N), 1. - exp(-z / mix(300., 210., N)));
  float a = 1. - smoothstep(45., 58., abs(x));
  o = vec4(tint(col, 1., 1. - smoothstep(60., 400., z), 0.) + (hash(gl_FragCoord.xy + fract(W)) - .5) / 255., 1.) * a;
}`;

const FRONT = `${COMMON}
uniform vec4 L[6]; // 路燈：桿子、燈頭在右邊幾公尺，離攝影機幾公尺，多明顯
uniform vec4 P[3]; uniform vec3 far_; // 路邊的牌子：畫面上的位置、一公尺幾格、多明顯；離攝影機幾公尺
vec3 col; float al, solid = 0., mine = 0.;
void lay(vec3 c, float a) { col = col * (1. - a) + c; al = al * (1. - a) + a; } // c 已經乘過 a
void main() {
  vec2 p = (vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) - C.xy) / C.z;
  float e = 1. / C.z, blur = V * SHUT; int ix = int(gl_FragCoord.x), iy = ix + 1 < int(R.x) ? ix + 1 : ix - 1;
  vec3 haze = mix(mist(p.x), vec3(.05, .045, .055), N); col = vec3(0.); al = 0.;
  // ---- 兩邊的樹和房子：每一直排看到的是哪裡，手機先算好放在 wall ----
  vec4 a0 = texelFetch(wall, ivec2(ix, 0), 0), a1 = texelFetch(wall, ivec2(ix, 1), 0); int first = a0.x > a1.x ? 0 : 1;
  for (int k = 0; k < 2; k++) {
    int row = k == 0 ? first : 1 - first; vec4 q = row == 0 ? a0 : a1; float z = q.x, y = H - p.y * z / F;
    if (z > 900. || y < -.2 || y > 16.) continue;
    float ds = min(abs(texelFetch(wall, ivec2(iy, row), 0).y - q.y), 4.), rel = mod(q.w - 0., 40.) - 20., ey = z / F * e;
    if (q.z < 1.5) {
      if (y > 8.8) continue;
      vec4 t = vec4(0.);
      for (int j = 0; j < 9; j++) t += textureLod(trees, vec2((q.y + max(blur, ds) * (float(j) - 4.) / 9.) / 60., 1. - (y + .2) / 9.), min(log2(max(max(ds, blur) * 5., ey * 34.)), 3.));
      t /= 9.; vec3 leaf = t.rgb * 1.35;
      leaf = mix(leaf, leaf * (vec3(.05, .06, .1) + LAMP * .85 * exp(-rel * rel / 90.) * exp(-(y - 2.) * (y - 2.) / 40.)), N);
      leaf = mix(leaf, haze * t.a, 1. - exp(-z / mix(330., 200., N)));
      float a = t.a * (1. - smoothstep(350., 800., z)), m = a / max(t.a, .01); lay(leaf * m, a); solid = max(solid, a * .7);
    } else {
      float roof = fract(q.z) * 32.; if (y < 0. || y > roof) continue;
      bool end = q.z > 2.9; float lod = clamp(log2(max(max(ds * .7, end ? 0. : blur * .3) * 32., ey * 32.)), 0., 6.), m = exp2(lod) / 1024., v = (1. - y / 16.) * .5;
      vec4 d = vec4(0.); vec3 w = vec3(0.);
      for (int j = 0; j < 3; j++) { float uu = (q.y + (end ? 0. : blur * (float(j) - 1.) / 3.)) / 64.; d += textureLod(town, vec2(uu, clamp(v, m, .5 - m)), lod); w += textureLod(town, vec2(uu, .5 + clamp(v, m, .5 - m)), lod).rgb; }
      d /= 3.; w /= 3.;
      if (!end) { float c = textureLod(town, vec2(q.y / 64., clamp(v, m, .5 - m)), min(lod, 2.)).a; d = vec4(d.rgb * c / max(d.a, .01), c); } // 邊緣不模糊，不然矮房子旁邊會有一條一條的
      if (end) d.a = clamp((roof - y) / ey, 0., 1.) * step(.01, d.a), d.rgb *= d.a;
      if (!end && roof < 15.) { d.a = clamp((roof - y) / ey, 0., 1.) * step(.01, d.a); d.rgb = mix(d.rgb, vec3(.58, .57, .54), smoothstep(roof - .5, roof - .42, y)) * d.a; w *= step(y, roof - .5); }
      vec3 b = d.rgb * (end ? .74 : row == 0 ? .94 : 1.06); b *= .8 + .2 * smoothstep(0., 5., y);
      b = mix(b, b * (vec3(.05, .06, .095) + LAMP * .42 * exp(-rel * rel / 120.) * exp(-(y - 2.) * (y - 2.) / 30.)) + w * 1.1, N);
      b = mix(b, haze * d.a, 1. - exp(-z / mix(240., 260., N)));
      vec2 f = (p - vec2(0., -96.)) / vec2(150., 88.); b = mix(b, haze * d.a, .38 * exp(-dot(f, f) * 1.6)); // 車速的數字後面淡一點
      float high = smoothstep(20., 110., (R.y - gl_FragCoord.y) * e); b = mix(mix(b, haze * d.a, .6 * (1. - N)) * mix(1., .4, N), b, high); // 最上面有圖示和時間
      float a = d.a * (1. - smoothstep(420., 600., z)); lay(b * (a / max(d.a, .01)), a); solid = max(solid, a * .8);
    }
  }
  // ---- 測速桿、紅綠燈、路況牌：立在路邊，跟馬路同一個鏡頭、同一個里程、同一個彎 ----
  for (int i = 0; i < 3; i++) {
    if (P[i].w <= 0.) continue;
    float g = P[i].z, z = far_[i]; vec2 d = (p - P[i].xy) / g, uv = vec2(d.x / 2.12 + .5, 1. + d.y / 4.42);
    if (uv.x <= 0. || uv.x >= 1. || uv.y <= 0. || uv.y >= 1.) continue;
    vec4 t = textureLod(board, vec2((uv.x + float(i)) / 3., uv.y), max(0., log2(90.5 * e / g) - .4)) * P[i].w; float fog = 1. - exp(-z / 500.);
    t.rgb = mix(t.rgb * mix(1., i == 1 ? 1. : .5 + .45 * exp(-z / 160.), N), haze * t.a, fog * .5);
    lay(t.rgb, t.a); mine = max(mine * (1. - t.a), t.a);
  }
  // ---- 左邊水泥護欄，右邊鋼板護欄 ----
  { vec4 q = texelFetch(wall, ivec2(ix, 2), 0); float z = q.x, y = H - p.y * z / F, s = q.y, ds = min(abs(texelFetch(wall, ivec2(iy, 2), 0).y - s), 9.) + blur;
    if (z < 900. && y > 0. && y < 1.1) {
      float a = clamp((.95 - y) / (z / F * e) + .5, 0., 1.) * q.w; vec3 t = textureLod(tile, vec2(s / 5., y / 2.5), log2(max(min(ds, .2), z / F * e) * 110.)).rgb - .5;
      vec3 b = vec3(.60, .60, .585) * (.72 + .3 * smoothstep(0., .9, y) + mix(t.r, t.g, clamp(ds * 2., 0., 1.)) * .35) + .12 * smoothstep(.88, .93, y); b *= 1. - dash(s, 6., .05, ds) * .55;
      float rel = mod(s, 40.) - 20.; b = mix(b, b * (vec3(.05, .065, .1) + LAMP * .5 * exp(-rel * rel / 110.)) + dash(s, 8., .14, ds) * band(y, .72, .84, z / F * e) * vec3(1.8, .9, .1) * exp(-z / 70.), N);
      lay(mix(b, haze, 1. - exp(-z / 260.)) * a, a); solid = max(solid, a * (1. - smoothstep(60., 400., z))); mine *= 1. - a; } }
  { vec4 q = texelFetch(wall, ivec2(ix, 3), 0); float z = q.x, y = H - p.y * z / F, s = q.y, ey = z / F * e, ds = min(abs(texelFetch(wall, ivec2(iy, 3), 0).y - s), 9.) + blur;
    if (z < 900. && y > 0. && y < 1.1) {
      float v = (y - .44) / .34, bar = band(y, .44, .78, ey), post = band(y, 0., .7, ey) * dash(s, 2., .13, ds) * (1. - bar), eye = band(y, .8, .9, ey) * dash(s, 8., .1, ds);
      float curve = .5 + .5 * sin(v * 12.566 - .9); vec3 b = mix(vec3(.5, .53, .56), vec3(.93, .95, .97), curve * smoothstep(.0, .2, v)) * (1. - dash(s, 4., .05, ds) * .4); b = mix(b, vec3(.42, .44, .46), post * (1. - bar));
      float rel = mod(s, 40.) - 20.; b = mix(b, b * (vec3(.05, .065, .1) + LAMP * .75 * exp(-rel * rel / 70.) + vec3(.9, .95, 1.) * .35 * exp(-pow((z - 24.) / 14., 2.))), N);
      float a = max(bar, post) * q.w; lay(mix(b, haze, 1. - exp(-z / 260.)) * a, a); col += N * eye * q.w * vec3(2.2, 1.2, .2) * exp(-z / 80.); solid = max(solid, a * (1. - smoothstep(60., 400., z))); mine *= 1. - a; } }
  // ---- 路燈 ----
  for (int i = 5; i >= 0; i--) {
    vec4 q = L[i]; float z = q.z; if (q.w <= 0. || z < 3.) continue;
    float k = F / z, x = q.x * k, hx = q.y * k, lo = min(x, hx), hi = max(x, hx), top = (H - 8.7) * k, ew = e + abs(x) / z * V * SHUT, w = .075 * k;
    float pole = clamp((w - abs(p.x - x)) / ew + .5, 0., 1.) * min(1., 2. * w / (ew * .5)) * step(top, p.y) * step(p.y, H * k);
    float t = clamp((p.x - hx) / (abs(x - hx) < .01 ? .01 : x - hx), 0., 1.), arm = clamp((.05 * k - abs(p.y - top + .35 * k * sin(t * 1.57) * -1. + .35 * k)) / e + .5, 0., 1.) * step(lo, p.x) * step(p.x, hi);
    vec2 d = p - vec2(hx, top); float head = clamp((.06 * k - abs(d.y)) / e + .5, 0., 1.) * clamp((.45 * k - abs(d.x)) / ew + .5, 0., 1.), fog = exp(-z / 260.) * q.w;
    float a = max(max(pole, arm * .9), head) * fog; lay(mix(mix(vec3(.60, .63, .66), vec3(.03, .035, .05), N), haze, 1. - fog) * a, a);
    float r = length(d * vec2(.55, 1.)) / k; col += N * LAMP * fog * (head * 1.6 + .035 / (r * r + .03) * .42 + .16 * exp(-r * .8));
  }
  // ---- 車 ----
  vec2 c = vec2(p.x, p.y - J) ; vec2 uv = vec2((c.x + 160.) / 320., (c.y - 34.) / 210.);
  if (uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.) {
    vec4 body = mix(texture(day, uv), texture(night, uv), N); vec3 g = texture(glow, uv).rgb;
    float a = mod(40. - mod(T, 40.) - 9.24 + 20., 40.) - 20., f = mod((20. - a) / 40. * 24. - .5 + 24., 24.), f0 = floor(f), f1 = mod(f0 + 1., 24.); vec2 q = clamp(uv, .004, .996);
    float s0 = texture(sweep, (vec2(mod(f0, 6.), floor(f0 / 6.)) + q) / vec2(6., 4.)).r, s1 = texture(sweep, (vec2(mod(f1, 6.), floor(f1 / 6.)) + q) / vec2(6., 4.)).r, sw = mix(s0, s1, f - f0);
    vec3 paint = body.rgb * (1. - (1. - N) * .07 * (.5 + .5 * sin((T + 3.) * .314)) * g.g) + LAMP * sw * g.g * N * .85;
    float edge = smoothstep(0., .03, uv.x) * smoothstep(1., .97, uv.x) * smoothstep(1., .94, uv.y), a1 = body.a * mix(edge, 1., g.g); // 影子到圖邊慢慢淡掉
    lay(paint * mix(edge, 1., g.g) + vec3(1., .1, .09) * g.r * B * edge, a1); mine = max(mine * (1. - a1), smoothstep(.3, .9, g.g) * body.a); solid = max(solid, a1);
  }
  o = vec4(tint(col, al, solid, mine), al);
}`;

const ease = (a, b, dt, t) => a + (b - a) * (1 - Math.exp(-dt / t));
const calm = matchMedia("(prefers-reduced-motion: reduce)");

export class Drive {
  on = false;
  kmh = 0;
  head = -1; // 車頭方向，-1 是還不知道
  plate = ""; // 車牌上的字
  way = null; // 前面的路，見 road.js；還沒有道路檔就照著轉彎畫
  event = null; // 前面的路況 { d, word }
  light = null; // 前面的紅綠燈 { d, show：剩幾秒、"go" 或空的 }
  #post = { p: null, d: 0, to: 0, raw: 0, show: 0, on: false, sign: "" }; // 前面的測速桿離車子幾公尺
  #s = { travel: 0, v: 0, night: -1, near: 0, over: 0, weak: 0, brake: 0, bend: 0, yaw: 0, cx: 0, cy: 0, city: 0 };
  #road = null; // 現在畫的路是什麼樣子，換等級時慢慢變過去
  #curve = { th: new Float64Array(STEPS + 1), x: new Float64Array(STEPS + 1), z: new Float64Array(STEPS + 1), was: new Float64Array(STEPS + 1), mix: 1, seen: -1 };
  #boards = null; // 牌子上現在的字

  /** 這台手機畫不出來就回傳 false，改看簡單的版本。 */
  start(box) {
    this.stop();
    delete box.dataset.ready;
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl) return false;
    box.replaceChildren(canvas);
    Object.assign(this, { on: true, box, canvas, gl, ready: false, ratio: Math.min(devicePixelRatio || 1, 2), slow: 0, last: 0 });
    this.#s.night = -1;
    this.#post.p = null;
    this.#boards = null;
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      if (this.gl === gl) this.ready = false; // 換風格時關掉的舊畫面不算
    });
    canvas.addEventListener("webglcontextrestored", () => this.gl === gl && this.on && this.#load(gl));
    this.#load(gl);
    return true;
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (!this.on) return;
    this.on = this.ready = false;
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }

  async #load(gl) {
    const make = (type, code) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, code);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const link = (vert, frag) => {
      const program = gl.createProgram();
      gl.attachShader(program, make(gl.VERTEX_SHADER, vert));
      gl.attachShader(program, make(gl.FRAGMENT_SHADER, frag));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) console.error(gl.getProgramInfoLog(program));
      const at = {};
      for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
        const { name } = gl.getActiveUniform(program, i);
        at[name.replace("[0]", "")] = gl.getUniformLocation(program, name);
      }
      gl.useProgram(program);
      for (const [unit, name] of [...FILES, "board", "wall"].entries()) if (at[name]) gl.uniform1i(at[name], unit);
      return { program, at };
    };
    this.back = link(VERT, BACK);
    this.laid = link(LAID, ROAD);
    this.front = link(VERT, FRONT);
    this.full = gl.createVertexArray();
    gl.bindVertexArray(this.full);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    for (const { program } of [this.back, this.front]) {
      const a = gl.getAttribLocation(program, "a");
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    }
    const n = ACROSS.length;
    this.mesh = new Float32Array((STEPS + 1) * n * 6);
    this.strip = gl.createVertexArray();
    this.verts = gl.createBuffer();
    gl.bindVertexArray(this.strip);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.verts);
    gl.bufferData(gl.ARRAY_BUFFER, this.mesh.byteLength, gl.DYNAMIC_DRAW);
    for (const [name, size, from] of [["g", 2, 0], ["h", 4, 8]]) {
      const a = gl.getAttribLocation(this.laid.program, name);
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, size, gl.FLOAT, false, 24, from);
    }
    const tri = [];
    for (let i = STEPS - 1; i >= 0; i--) for (let j = 0; j < n - 1; j++) { // 遠的先畫
      const q = i * n + j;
      tri.push(q, q + 1, q + n, q + 1, q + n + 1, q + n);
    }
    this.count = tri.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(tri), gl.STATIC_DRAW);
    gl.bindVertexArray(this.full);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0 + FILES.length + 1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    this.cols = 0;
    const wide = gl.getExtension("EXT_texture_filter_anisotropic");
    const blank = []; // 每張圖上空白的車牌，改字時從這裡重畫
    await Promise.all(FILES.map(async (name, i) => {
      const img = new Image();
      img.src = `tesla/${name}.webp`;
      await img.decode();
      if (this.gl !== gl || !this.on) return;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const wrap = name === "sky" ? gl.MIRRORED_REPEAT : name === "tile" || name === "trees" || name === "town" ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, name === "tile" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      if (wide && name === "tile") gl.texParameterf(gl.TEXTURE_2D, wide.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      const frames = { day: 1, night: 1, sweep: 24 }[name] ?? 0;
      for (let f = 0; f < frames; f++) {
        const [x, y, w, h] = frames > 1 ? PLATE.map((n) => n / 2) : PLATE;
        const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
        const at = [x + (f % 6) * 480, y + Math.floor(f / 6) * 315];
        c.getContext("2d").drawImage(img, ...at, w, h, 0, 0, w, h);
        blank.push({ unit: i, at, c });
      }
    }));
    if (this.gl !== gl || !this.on || gl.isContextLost()) return;
    gl.activeTexture(gl.TEXTURE0 + FILES.length);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    this.#boards = [];
    this.#board();
    this.blank = blank;
    this.ready = true;
    await this.letter();
    if (this.gl !== gl || !this.ready) return;
    this.box.dataset.ready = "";
    this.wake(true);
  }

  /** 前面的測速桿。GPS 一秒才一筆，中間跟著馬路的里程往前推。 */
  ahead(p, d, sign) {
    const q = this.#post;
    q.on = !!p && p === q.p;
    if (!p || (!q.on && q.p && q.show > 0 && q.d < 60)) return; // 上一支還在旁邊，先讓它開過去
    if (!q.on) Object.assign(q, { p, d, to: d, raw: d, show: 0, on: true });
    if (d !== q.raw) q.raw = q.to = d;
    q.sign = sign;
    this.#board();
  }

  /** 前面那個路口的紅綠燈和國道路況，也立在路邊。 */
  more(light, event) {
    for (const [key, to] of [["light", light], ["event", event]]) {
      const was = this[key];
      if (!to) this[key] = was && was.shown > 0 ? { ...was, gone: true } : null;
      else if (was && !was.gone && Math.abs(was.d - to.d) < 120) Object.assign(was, { to: to.d, text: to.text });
      else this[key] = { ...to, to: to.d, shown: 0 };
    }
    this.#board();
  }

  /** 立在路邊的三種牌子，字變了才重畫：測速桿、紅綠燈、路況。 */
  #board() {
    const { gl } = this;
    if (!this.on || !this.#boards || gl.isContextLost()) return;
    const now = [this.#post.sign, this.light?.text ?? "", this.event?.text ?? ""];
    if (now.every((t, i) => t === this.#boards[i])) return;
    this.#boards = now;
    const c = Object.assign(document.createElement("canvas"), { width: 576, height: 400 });
    const pen = c.getContext("2d");
    const box = (color, x, y, w, h, r = 0) => {
      pen.fillStyle = color;
      pen.beginPath();
      r ? pen.roundRect(x, y, w, h, r) : pen.rect(x, y, w, h);
      pen.fill();
    };
    const dot = (color, x, y, r) => {
      pen.fillStyle = color;
      pen.beginPath();
      pen.arc(x, y, r, 0, 7);
      pen.fill();
    };
    const write = (text, x, y, size, most, color, face = "Montserrat, sans-serif") => {
      pen.save();
      pen.fillStyle = color;
      pen.font = `500 ${size}px ${face}`;
      pen.textAlign = "center";
      pen.translate(x, y);
      pen.scale(Math.min(1, most / pen.measureText(text).width), 1);
      pen.fillText(text, 0, 0);
      pen.restore();
    };
    pen.setTransform(2, 0, 0, 2, 96, 400); // 桿子底部是原點
    box("#70757c", -3.5, -152, 7, 152);
    box("#c3c8cf", -2.5, -152, 2, 152);
    box("#e9ecef", -22, -190, 44, 32, 4);
    box("#b4b9c0", -22, -166, 44, 8, 3);
    dot("#15181c", 0, -176, 9.5);
    dot("#8fb4d8", -2.5, -178.5, 2.5);
    dot("#fff", 0, -108, 45);
    dot("#c8102e", 0, -108, 42);
    dot("#fff", 0, -108, 31);
    write(now[0], 0, -94, 40, 52, "#171a20");
    // 紅綠燈：臺灣是橫的，桿子在右邊
    pen.setTransform(2, 0, 0, 2, 288, 400);
    const [left, go] = [Number(now[1]) || 0, now[1] === "go"];
    box("#596068", 36, -196, 6, 196);
    box("#596068", -44, -188, 84, 4);
    box("#1b1e22", -46, -198, 78, 27, 6);
    for (const [i, on] of ["#ff2d2d", "", "#19e07a"].entries()) dot([left > 0, false, go][i] ? on : "#3a3f45", -32 + i * 25, -184.5, 9.5);
    if (left) {
      box("#101215", -32, -166, 50, 40, 5);
      write(String(left), -7, -133, 36, 44, "#ff4a3d");
    }
    // 路況：黃底菱形是警告，下面寫是什麼
    pen.setTransform(2, 0, 0, 2, 480, 400);
    box("#70757c", -3, -120, 6, 120);
    pen.save();
    pen.translate(0, -152);
    pen.rotate(Math.PI / 4);
    box("#171a20", -30, -30, 60, 60, 7);
    box("#ffb81c", -27, -27, 54, 54, 5);
    pen.restore();
    box("#171a20", -4, -172, 8, 26, 3);
    dot("#171a20", 0, -138, 4.6);
    if (now[2]) {
      box("#171a20", -46, -112, 92, 36, 5);
      write(now[2], 0, -85, 26, 82, "#ffd45e", '"Noto Sans TC", "PingFang TC", sans-serif');
    }
    gl.activeTexture(gl.TEXTURE0 + FILES.length);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  /** 把字印到車牌上：白天、夜晚和路燈掃過的每一張都要。 */
  async letter() {
    if (!this.on || !this.ready) return;
    const { gl, blank } = this;
    const face = '600 30px "Barlow Condensed", "Arial Narrow", sans-serif';
    await document.fonts.load(face, "A1").catch(() => {});
    if (this.gl !== gl || !this.ready || gl.isContextLost()) return;
    for (const { unit, at, c } of blank) {
      const k = c.width / PLATE[2];
      const work = Object.assign(document.createElement("canvas"), { width: c.width, height: c.height });
      const pen = work.getContext("2d");
      pen.drawImage(c, 0, 0);
      pen.globalCompositeOperation = "multiply"; // 車牌的明暗留著
      pen.fillStyle = "#16171a";
      pen.font = face;
      pen.textAlign = "center";
      pen.setTransform(k * Math.min(1, 73 / pen.measureText(this.plate).width), 0, 0, k, 42 * k, 28.3 * k);
      pen.fillText(this.plate, 0, 0);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, ...at, gl.RGBA, gl.UNSIGNED_BYTE, work);
    }
    for (const unit of new Set(blank.map((b) => b.unit))) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    this.wake(true);
  }

  /** 畫面更新時叫一次，有變才畫；停著不動、也沒有在變色，就不會再畫。 */
  wake(force = false) {
    if (!this.on || !this.ready || document.hidden) return;
    const { state, night, weak } = document.documentElement.dataset;
    const now = [state, night, weak, document.getElementById("drive").className, innerWidth, innerHeight, this.head, this.kmh, this.#post.raw, this.#post.on].join();
    if (now === this.seen && !force) return;
    this.seen = now;
    this.until = performance.now() + 500; // 錶盤可能正要移動
    if (this.frame) return;
    this.last = 0;
    this.frame = requestAnimationFrame((t) => this.#tick(t));
  }

  #tick(now) {
    this.frame = 0;
    if (!this.on || !this.ready || document.hidden) return;
    const s = this.#s;
    const gap = this.last ? now - this.last : 16;
    const dt = Math.min(gap / 1000, 0.1);
    this.last = now;
    const root = document.documentElement.dataset;
    const state = root.state;
    const first = s.night < 0;
    const go = (key, to, t) => {
      s[key] = first || Math.abs(to - s[key]) < 0.002 ? to : ease(s[key], to, dt, t);
      return s[key] !== to;
    };
    const v = this.kmh / 3.6;
    s.v = v < 0.15 ? 0 : v;
    s.lag = first ? v : ease(s.lag, v, dt, 1.2);
    const drop = (s.lag - v) / 1.2; // 每秒慢多少，GPS 一秒才一筆，要平均過
    s.stop = s.v === 0 || drop > (s.stop ? 0.35 : 0.9);
    let busy = go("night", "night" in root ? 1 : 0, 0.5);
    busy = go("near", state === "near" ? 1 : 0, 0.22) || busy;
    busy = go("over", state === "over" ? 1 : 0, 0.18) || busy;
    busy = go("weak", "weak" in root ? 1 : 0, 0.2) || busy;
    busy = go("brake", s.stop ? 1 : 0, 0.09) || busy;
    const path = this.way?.path;
    let step = calm.matches ? 0 : s.v * dt;
    // 里程跟著 GPS 對出來的位置慢慢修正；最多快慢四分之一，看不出來。
    if (path) {
      const off = (path.to ?? path.at) - path.at;
      if (calm.matches || Math.abs(off) > 90) path.at = path.to ?? path.at;
      else if (step) step += Math.max(-step * 0.25, Math.min(step * 0.25, off * (1 - Math.exp(-dt / 2.5))));
      path.at = Math.min(path.end - 1, path.at + step);
      if (path.to !== undefined) path.to = Math.min(path.end - 1, path.to + s.v * dt);
    }
    // 沒有道路檔的時候，照車頭轉的快慢猜路有多彎：每秒轉幾度，除以車速
    let want = 0;
    if (this.head >= 0 && s.v > 2) {
      if (s.head === undefined) s.head = this.head;
      const left = ((this.head - s.head + 540) % 360) - 180;
      const by = left * (1 - Math.exp(-dt / 1.5));
      s.head = (s.head + by + 360) % 360;
      want = Math.max(-0.006, Math.min(0.006, ((by / dt) * Math.PI) / 180 / Math.max(s.v, 8) / 2));
    }
    busy = go("bend", Math.abs(want) < 0.00004 ? 0 : want, 0.8) && Math.abs(s.bend) > 1e-5 || busy;
    busy = this.#look(path, dt, first) || busy;
    // 遠山跟著車頭轉，轉一圈剛好接回來
    const face = path ? (path.head(path.at) * 180) / Math.PI : s.head;
    if (face !== undefined) {
      const left = ((((face - (s.face ?? face)) % 360) + 540) % 360) - 180;
      const by = first || s.face === undefined ? left : left * (1 - Math.exp(-dt / 0.25));
      s.face = (s.face ?? face) + by;
      s.yaw = (s.yaw + by * (6080 / 360)) % 6080;
      busy = Math.abs(left) > 0.02 || busy;
    }
    s.travel = (s.travel + step) % LOOP;
    // 牌子釘在路上：路還在慢慢對準 GPS 時，差的那一段也算進去，才會一起走
    const real = calm.matches ? 0 : s.v * dt;
    const lag = path?.to === undefined ? 0 : path.to - path.at;
    for (const q of [this.light, this.event]) {
      if (!q) continue;
      q.d -= step;
      q.to -= real;
      const to = q.to + lag;
      q.d = !q.shown || Math.abs(to - q.d) > 60 ? to : ease(q.d, to, dt, 1.5);
      const want = q.gone ? 0 : 1;
      q.shown = Math.abs(want - q.shown) < 0.01 ? want : ease(q.shown, want, dt, 0.3);
      busy = q.shown !== want || busy;
    }
    const q = this.#post;
    if (q.p) {
      q.to -= real;
      q.d -= step;
      const to = q.to + lag;
      const off = to - q.d;
      if (q.on) q.d = calm.matches || !q.show || Math.abs(off) > 150 || Math.abs(off) < 0.2 ? to : ease(q.d, to, dt, q.d < 80 ? 4 : 1.5); // 快到時少修正，桿子才像釘在路邊
      const want = q.on || (q.d < 60 && s.v > 0) ? Math.max(0, Math.min(1, (650 - q.d) / 150)) : 0;
      q.show = Math.abs(want - q.show) < 0.01 ? want : ease(q.show, want, dt, 0.3);
      busy = q.show !== want || (q.on && Math.abs(off) >= 0.2) || busy;
      if (q.d + CAR < 3 || (!q.on && !q.show)) Object.assign(q, { p: null, show: 0 });
    }
    this.#draw(now);
    // 手機畫不動就降一點解析度
    if (gap > 24 && gap < 200) this.slow++;
    else if (this.slow > 0) this.slow -= 0.5;
    if (this.slow > 40 && this.ratio > 1) {
      this.ratio = Math.max(1, this.ratio - 0.25);
      this.slow = 0;
    }
    if (busy || this.moving || now < this.until || (s.v > 0 && !calm.matches)) this.frame = requestAnimationFrame((t) => this.#tick(t));
  }

  #draw(now) {
    const { gl, canvas, box } = this;
    const s = this.#s;
    const w = Math.round(box.clientWidth * this.ratio);
    const h = Math.round(box.clientHeight * this.ratio);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    // 錶盤在哪裡，車子就在哪裡；有卡片時錶盤會移動
    const m = document.getElementById("dial").getScreenCTM();
    const b = box.getBoundingClientRect();
    const k = m.a;
    const cx = (m.a * 200 + m.e - b.left) * this.ratio;
    const cy = (m.d * SKYLINE + m.f - b.top) * this.ratio;
    this.moving = Math.abs(cx - s.cx) + Math.abs(cy - s.cy) > 0.4;
    s.cx = cx;
    s.cy = cy;
    gl.viewport(0, 0, w, h);
    const shake = calm.matches ? 0 : Math.min(s.v / 30, 1.2) * (Math.sin(now * 0.021) * 0.22 + Math.sin(now * 0.0137 + 1) * 0.3);
    const scale = k * this.ratio;
    const path = this.way?.path;
    this.#bend(path);
    this.#walls(w, cx, scale, path);
    const common = ({ program, at }) => {
      gl.useProgram(program);
      gl.uniform2f(at.R, w, h);
      gl.uniform3f(at.C, cx, cy, scale);
      for (const [name, value] of [["T", s.travel], ["V", calm.matches ? 0 : s.v], ["N", s.night], ["Y", s.yaw], ["B", s.brake], ["J", shake], ["W", (now / 1000) % 1000], ["city", s.city]]) if (at[name]) gl.uniform1f(at[name], value);
      for (const name of ["near", "over", "weak"]) gl.uniform3f(at[name], s[name], 0, 0);
      return at;
    };
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.full);
    common(this.back);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    // 路面
    let at = common(this.laid);
    const r = this.#road;
    gl.uniform1fv(at.line, r.line);
    gl.uniform4fv(at.mid, r.mid);
    gl.uniform2fv(at.curb, r.curb);
    gl.uniform2fv(at.shop, r.shop);
    gl.uniform2fv(at.lamp, r.lamp);
    gl.uniform4f(at.rail, r.rail[0], r.rail[1], r.rail[2], r.rail[3]);
    const cross = new Float32Array(CROSS * 4);
    this.near.slice(0, CROSS).forEach((c, i) => cross.set([c.s - path.at + CAR, c.w, c.side, c.kind < 5 && path.kind < 5 ? 1 : 0], i * 4));
    gl.uniform4fv(at.X, cross);
    gl.bindVertexArray(this.strip);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.verts);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.mesh);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);
    // 路上的東西和車
    gl.bindVertexArray(this.full);
    at = common(this.front);
    const lamps = new Float32Array(24);
    for (let i = 0; i < 6; i++) {
      const d = 40 - (s.travel % 40) + 40 * i - 20;
      if (d < 2) continue;
      const [x, z] = this.#spot(d, r.lamp[0]);
      const [hx, hz] = this.#spot(d, r.lamp[1]);
      lamps.set([x, (hx * z) / Math.max(1, hz), z, z > 2 ? 1 : 0], i * 4);
    }
    gl.uniform4fv(at.L, lamps);
    const { d, show } = this.#post;
    const signs = new Float32Array(12);
    const depth = [0, 0, 0];
    const put = (i, along, across, size, alpha) => {
      if (!(alpha > 0) || along < 3) return;
      const [x, z] = this.#spot(along, across);
      if (z < 3) return;
      signs.set([(x / z) * 540, (2.67 / z) * 540, (540 / z) * size, alpha], i * 4);
      depth[i] = z;
    };
    const aside = Math.max(r.curb[1] + 0.5, r.rail[3] > 0.5 ? r.rail[1] + 0.8 : 0);
    put(0, Math.max(3, d + CAR), aside, Math.hypot(1, (d + CAR) / 105), show); // 遠的放大一點才看得到
    if (this.light) put(1, this.light.d + CAR + 10, aside - 0.4, 1.45, this.light.shown); // 號誌在路口對面
    if (this.event) put(2, this.event.d + CAR, aside, Math.hypot(1, (this.event.d + CAR) / 105), this.event.shown * Math.max(0, Math.min(1, (650 - this.event.d) / 150)));
    gl.uniform4fv(at.P, signs);
    gl.uniform3fv(at.far_, depth);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---- 前面的路 ----

  /** 換成另一種路時，寬度和兩旁慢慢變過去。 */
  #look(path, dt, first) {
    const s = this.#s;
    const kind = path ? KINDS[path.kind] : "fast";
    const goal = ROADS[kind === "main" && this.way.narrow ? "street" : kind];
    const city = path ? this.way.city : 0;
    const bare = goal === ROADS.main && city > 0.15; // 省道、縣道在郊外右邊有護欄，市區沒有
    let busy = false;
    if (!this.#road || first) this.#road = structuredClone(goal);
    for (const part of PARTS)
      goal[part].forEach((to, i) => {
        if (bare && part === "rail" && i === 3) to = 0;
        const now = this.#road[part];
        now[i] = first || Math.abs(to - now[i]) < 0.005 ? to : ease(now[i], to, dt, 0.6);
        busy = now[i] !== to || busy;
      });
    s.city = first || Math.abs(city - s.city) < 0.005 ? city : ease(s.city, city, dt, 1.5);
    const c = this.#curve;
    const turned = path ? this.way.turned : -1;
    if (turned !== c.seen) {
      c.seen = turned;
      c.was.set(c.th);
      c.mix = first ? 1 : 0;
    }
    if (c.mix < 1) c.mix = Math.min(1, c.mix + dt / 0.9);
    return busy || s.city !== city || c.mix < 1;
  }

  /** 從攝影機開始，每一段路在哪裡、往哪個方向；車子固定在正前方。 */
  #bend(path) {
    const { th, x, z, was, mix } = this.#curve;
    const now = path?.head(path.at);
    const t = mix * mix * (3 - 2 * mix);
    for (let i = 0; i <= STEPS; i++) {
      const s = far(i) - CAR;
      let h = path ? path.head(path.at + s) - now : Math.max(-1.2, Math.min(1.2, 2 * this.#s.bend * s));
      h = Math.max(-3, Math.min(3, h));
      th[i] = t < 1 ? was[i] + (h - was[i]) * t : h;
    }
    x[0] = z[0] = 0;
    for (let i = 1; i <= STEPS; i++) {
      const long = far(i) - far(i - 1);
      const h = (th[i] + th[i - 1]) / 2;
      x[i] = x[i - 1] + Math.sin(h) * long;
      z[i] = z[i - 1] + Math.cos(h) * long;
    }
    const i = index(CAR);
    const k = Math.floor(i);
    const dx = x[k] + (x[k + 1] - x[k]) * (i - k);
    const dz = z[k] + (z[k + 1] - z[k]) * (i - k) - CAR;
    for (let j = 0; j <= STEPS; j++) {
      x[j] -= dx;
      z[j] -= dz;
    }
    const n = ACROSS.length;
    for (let j = 0, o = 0; j <= STEPS; j++) {
      const long = far(Math.min(STEPS, j + 1)) - far(Math.max(0, j - 1));
      const by = (th[Math.min(STEPS, j + 1)] - th[Math.max(0, j - 1)]) / long; // 每公尺轉多少
      const inner = Math.abs(by) > 1e-4 ? 0.9 / Math.abs(by) : 1e3; // 彎的內側不能比半徑寬，不然會摺起來
      for (let i = 0; i < n; i++, o += 6) {
        const a = by > 0 ? Math.min(ACROSS[i], inner) : Math.max(ACROSS[i], -inner);
        this.mesh[o] = x[j] + Math.cos(th[j]) * a;
        this.mesh[o + 1] = z[j] - Math.sin(th[j]) * a;
        this.mesh[o + 2] = a;
        this.mesh[o + 3] = far(j);
        this.mesh[o + 4] = th[j];
      }
    }
  }

  /** 沿路 s 公尺（從攝影機算）、往右 across 公尺，在攝影機的右邊和前面各幾公尺。 */
  #spot(s, across) {
    const { th, x, z } = this.#curve;
    const i = Math.min(STEPS - 1e-6, index(s));
    const k = Math.floor(i);
    const t = i - k;
    const h = th[k] + (th[k + 1] - th[k]) * t;
    return [x[k] + (x[k + 1] - x[k]) * t + Math.cos(h) * across, z[k] + (z[k + 1] - z[k]) * t - Math.sin(h) * across];
  }

  /** 每一直排像素往前看，會先看到左右兩邊的什麼：樹、房子、護欄。 */
  #walls(w, cx, scale, path) {
    if (this.cols !== w) {
      this.cols = w;
      this.wall = new Float32Array(w * 16);
    }
    const { wall } = this;
    for (let i = 0; i < wall.length; i += 4) wall[i] = 1e5;
    const r = this.#road;
    const { travel, city } = this.#s;
    const k = 540 * scale;
    /** 一段直立面，從 a 到 b：[右, 前, 圖上的位置, 里程或多明顯]。 */
    const face = (row, a, b, type) => {
      let [x0, z0, u0, v0] = a;
      let [x1, z1, u1, v1] = b;
      if (z0 < 0.6 && z1 < 0.6) return;
      if (z0 < 0.6 || z1 < 0.6) {
        const t = (0.6 - z0) / (z1 - z0);
        const c = [x0 + (x1 - x0) * t, 0.6, u0 + (u1 - u0) * t, v0 + (v1 - v0) * t];
        if (z0 < 0.6) [x0, z0, u0, v0] = c;
        else [x1, z1, u1, v1] = c;
      }
      let p0 = cx + (k * x0) / z0 - 0.5;
      let p1 = cx + (k * x1) / z1 - 0.5;
      if (p0 > p1) [p0, p1, z0, z1, u0, u1, v0, v1] = [p1, p0, z1, z0, u1, u0, v1, v0];
      const from = Math.max(0, Math.ceil(p0));
      const to = Math.min(w - 1, Math.floor(p1));
      const [i0, i1] = [1 / z0, 1 / z1];
      for (let c = from, o = (row * w + from) * 4; c <= to; c++, o += 4) {
        const t = (c - p0) / (p1 - p0 || 1);
        const near = 1 / (i0 + (i1 - i0) * t);
        if (near >= wall[o]) continue;
        const q = t * i1 * near; // 透視修正
        wall[o] = near;
        wall[o + 1] = u0 + (u1 - u0) * q;
        wall[o + 2] = type;
        wall[o + 3] = v0 + (v1 - v0) * q;
      }
    };
    const near = path ? path.cross.filter((c) => c.s + c.w > path.at - 20 && c.s < path.at + 620) : [];
    this.near = near;
    // 樹和護欄：一段一段接著畫，路口要斷開
    const open = (s, side) => near.some((c) => c.side & side && Math.abs(c.s - path.at + CAR - s) < c.w + 1);
    for (const [row, across, type, strong] of [[0, r.tree[0], 1, 1], [1, r.tree[1], 1, 1], [2, r.rail[0], 0, r.rail[2]], [3, r.rail[1], 0, r.rail[3]]]) {
      if (strong < 0.01) continue;
      let last = null;
      for (let i = 0; i <= STEPS; i++) {
        const s = far(i);
        const [x, z] = this.#spot(s, across);
        const gap = type === 0 && near.length && open(s, row === 2 ? 1 : 2);
        const now = [x, z, s + travel + (row === 0 ? 23 : 0), type ? s + travel : strong];
        if (last && !gap) face(row, last, now, type);
        last = gap ? null : now;
      }
    }
    // 房子：一間一間擺，位置跟著里程，不會亂跳
    if (city > 0.02) {
      const base = path.mark + path.at - CAR; // 攝影機的里程
      const many = city * (path.kind < 2 || path.kind === 5 ? 0.75 : 1.05);
      for (const side of [0, 1]) {
        const way = side ? -1 : 1; // 右邊的牆是從右往左看，圖要反過來才讀得到字
        const shift = side ? 29 * 64 : 0;
        const across = r.shop[side];
        const lots = [];
        for (let tile = Math.floor((base - 12) / 64); tile * 64 < base + 610; tile++)
          for (let j = 0; j < LOTS.length - 1; j++) {
            const n = way > 0 ? j : LOTS.length - 2 - j;
            const a = tile * 64 + (way > 0 ? LOTS[n] : 64 - LOTS[n + 1]);
            const b = a + LOTS[n + 1] - LOTS[n];
            if (b < base - 12 || a > base + 610) continue;
            const luck = (n) => luckOf(n + side * 977);
            const mine = luck(tile * 11 + (many < 0.6 ? j >> 1 : j)) < many && // 郊外兩三間一起
               !near.some((c) => c.side & (side ? 2 : 1) && Math.abs(c.s - path.at + CAR - (a + b) / 2 + base) < c.w + 2 + (b - a) / 2);
            lots.push([a, b, mine, way > 0 ? LOTS[n] : LOTS[n + 1], way > 0 ? LOTS[n + 1] : LOTS[n], luck(tile * 17 + j + 5) < many * 1.3 - 0.25 ? 16 : luck(tile * 13 + j) < 0.5 ? 7.3 : 10.3, TOPS[n]]);
          }
        lots.forEach(([a, b, mine, u0, u1, roof, top], i) => {
          if (!mine) return;
          const [s0, s1] = [a - base, b - base];
          const p = [...this.#spot(s0, across), u0 + shift, s0 + travel];
          const q = [...this.#spot(s1, across), u1 + shift, s1 + travel];
          face(side, p, q, 2 + roof / 32);
          const out = across + (side ? 12 : -12); // 旁邊沒有房子，看得到側面
          const edge = 18 + shift + 4 * luckOf(a); // 轉角那一面也有窗戶，拿中間那幾間的圖來用
          const high = Math.min(roof, top);
          const before = lots[i - 1]?.[2] ? Math.min(lots[i - 1][5], lots[i - 1][6]) : 0;
          if (before < high) face(side, [p[0], p[1], edge, p[3]], [...this.#spot(s0, out), edge + 12, p[3]], 3 + high / 32);
        });
      }
    }
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + FILES.length + 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); // 這張不是圖，數字不能動
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, 4, 0, gl.RGBA, gl.FLOAT, wall);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }
}
