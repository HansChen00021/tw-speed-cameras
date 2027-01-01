// 特斯拉風格的實景：車是事先用光線追蹤算好的圖，馬路、護欄、路燈和樹照真的距離和車速即時畫。
// 座標用錶盤的格子（車速錶一格），攝影機在車尾後方 7.3 公尺、離地 2.67 公尺，跟算車子那張圖時一樣。

export const SKYLINE = 214; // 地平線在錶盤的哪個高度
const FILES = ["sky", "trees", "tile", "day", "night", "glow", "sweep"];
const PLATE = [438, 274, 84, 36]; // 空白車牌在車子圖上的位置；路燈掃光的 24 張小一半
const CAR = 9.5; // 攝影機到車上手機的距離
const LOOP = 120; // 公尺；路上每樣東西的間隔都能整除它，里程就不會越加越大

const VERT = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 R; uniform vec3 C; // 畫面大小；地平線中心的位置和一格幾點
uniform float T, V, N, Q, Y, B, J, W; // 里程、秒速、夜晚、路的彎度、轉過的角度、煞車、晃動、時間
uniform vec3 near, over, weak; // x：多強
uniform vec3 P; // 測速桿：離攝影機幾公尺、放大幾倍、多明顯
uniform sampler2D sky, trees, tile, day, night, glow, sweep, board;
out vec4 o;
const float F = 540., H = 2.67, SHUT = .016;
const vec3 LAMP = vec3(1., .78, .5);

/** 重複的線段，平均過 w 公尺：遠的、快的自然糊掉，不會閃。 */
float dash(float s, float every, float on, float w) {
  w = max(w, .002); float d = on / every, a = (s - w * .5) / every, b = (s + w * .5) / every;
  return (floor(b) * d + min(fract(b), d) - floor(a) * d - min(fract(a), d)) / (w / every);
}
float band(float v, float lo, float hi, float e) { return clamp((v - lo) / e + .5, 0., 1.) * clamp((hi - v) / e + .5, 0., 1.); }
/** 視線碰到路邊直立面（離車 c 公尺）的距離，路會彎也算得出來。 */
float wall(float m, float q, float c) { float d = m * m - 4. * q * c; if (d < 0.) return 1e5; float k = m + sqrt(d); return k > 1e-4 ? 2. * c / k : 1e5; }
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 far(vec2 p, float lod) { vec2 q = p / .55; return textureLod(sky, vec2((q.x + Y) / 1520. + .5, clamp((1000. + q.y) / 1014., .002, .998)), lod).rgb; }

void main() {
  vec2 p = (vec2(gl_FragCoord.x, R.y - gl_FragCoord.y) - C.xy) / C.z;
  float e = 1. / C.z, m = p.x / F, zl = 40. - mod(T, 40.);
  // ---- 天空和遠山 ----
  vec3 sun = far(p, 0.), hz = mix(far(vec2(p.x * .3, -26.), 5.), vec3(.86, .88, .92), .5);
  float up = clamp(-p.y / 90., 0., 1.), l = dot(sun, vec3(.3, .55, .15));
  sun = pow(sun, vec3(.88)) * 1.03; sun = mix(sun, hz, (1. - up) * .46); // 山的霧氣
  float land = smoothstep(.5, .3, l) * step(p.y, 0.);
  vec3 dark = mix(vec3(.018, .026, .052) + vec3(.09, .1, .15) * l * l + vec3(.16, .09, .05) * exp(p.y / 46.), vec3(.012, .016, .026), land);
  vec2 cell = vec2(floor((p.x / .55 + Y) / 3.), floor(p.y / 2.6)); float tw = hash(cell); // 山腳的燈火
  vec2 at = vec2(fract((p.x / .55 + Y) / 3.), fract(p.y / 2.6)) - .5;
  dark += step(.84, tw) * smoothstep(-20., -3., p.y) * step(p.y, -.5) * exp(-dot(at, at) * 26.) * mix(vec3(1., .72, .4), vec3(.8, .9, 1.), hash(cell + 7.)) * (.5 + .5 * sin(W * (1. + tw * 3.) + tw * 90.) * .3);
  vec3 col = mix(sun, dark, N), haze = mix(hz, vec3(.05, .045, .055), N);
  float mine = 0., solid = 0.; // 地面：警示時染色比較淡
  // ---- 地面 ----
  if (p.y > .2) {
    float z = F * H / p.y, X = m * z - Q * z * z, s = z + T, dz = z * z / (F * H) * e + V * SHUT, dx = z / F * e;
    float fast = clamp(dz * 1.6, 0., 1.);
    vec3 t = textureLod(tile, vec2(X, s) / 4., log2(max(dx, min(dz, .06)) * 128.)).rgb - .5;
    float grit = mix(t.r, t.g * .8, fast), track = exp(-pow((abs(abs(X + .0) - .82)) / .34, 2.)) + exp(-pow((abs(abs(X + 3.6) - .82)) / .34, 2.));
    float tar = .345 + grit * .30 - track * .035 - smoothstep(1.9, 4.6, X) * .02;
    vec3 g = vec3(tar) * vec3(.98, 1., 1.03);
    float worn = .86 + grit * .5, dashes = dash(s, 10., 4., dz);
    float paint = band(X, -1.88, -1.72, dx) * dashes + band(X, 1.72, 1.9, dx);
    float gold = band(X, -5.5, -5.34, dx);
    g = mix(g, vec3(.93, .94, .93) * worn, paint * .9); g = mix(g, vec3(.95, .7, .16) * worn, gold * .9);
    float off = max(smoothstep(4.9, 5.7, X), smoothstep(-17., -18., X)), gr = mix(t.b, t.g * .5, fast);
    g = mix(g, vec3(.235, .30, .12) * (1. + gr * 1.5) + vec3(.05, .03, 0.) * t.g, off);
    g *= 1. - .35 * exp(-pow((X - 4.9) / .5, 2.)) - .3 * exp(-pow((X + 6.4) / .4, 2.)); // 護欄下面的影子
    // 夜晚：路燈照出來的光，加上自己的大燈
    float rel = mod(z - zl + 20., 40.) - 20., pool = pow(1. + (rel * rel * 1.1 + (X - 4.2) * (X - 4.2)) / 60., -1.6);
    float u = z - 11.7, w = .55 + u * .15, beam = (exp(-pow((X - .62) / w, 2.)) + exp(-pow((X + .62) / w, 2.))) * smoothstep(0., 3.5, u) * exp(-u / 30.);
    vec3 lit = vec3(.05, .065, .1) + LAMP * pool * .95 + vec3(.92, .96, 1.) * beam * .75;
    float eye = band(X, -1.87, -1.73, dx) * dash(s + 3.5, 10., .16, dz) * smoothstep(0., 6., u) * exp(-u / 70.); // 路面的反光貓眼
    vec3 gn = g * lit + (paint + gold * .7) * beam * .35 + eye * vec3(1., .95, .8) * 3.;
    g = mix(g * 1.06, gn, N);
    col = mix(g, haze, 1. - exp(-z / mix(300., 210., N))); solid = 1. - smoothstep(60., 400., z);
  }
  // ---- 兩邊的樹 ----
  for (int i = 0; i < 2; i++) {
    float r = i == 0 ? -1. : 1., c = i == 0 ? 20. : 10.5, z = wall(m * r, Q * r, c), y = H - p.y * z / F;
    if (z > 900. || z < 2. || y < -.2 || y > 8.8) continue;
    float s = (z + T) * (i == 0 ? 1. : 1.) + (i == 0 ? 23. : 0.), blur = V * SHUT, ds = z * z / (F * c) * e; vec4 t = vec4(0.);
    for (int k = 0; k < 4; k++) t += textureLod(trees, vec2((s + blur * (float(k) - 1.5) / 4.) / 60., 1. - (y + .2) / 9.), log2(max(max(ds * .5, blur * .25) * 34., z / F * e * 34.)));
    t *= .25; vec3 leaf = t.rgb * 1.35;
    float rel = mod(z - zl + 20., 40.) - 20.;
    leaf = mix(leaf, leaf * (vec3(.05, .06, .1) + LAMP * .85 * exp(-rel * rel / 90.) * exp(-(y - 2.) * (y - 2.) / 40.)), N);
    leaf = mix(leaf, haze * t.a, 1. - exp(-z / mix(330., 200., N)));
    float a = t.a * (1. - smoothstep(350., 800., z)); col = col * (1. - a) + leaf * (a / max(t.a, .01)); solid = max(solid, a * .7);
  }
  // ---- 測速桿：立在右邊護欄外，跟馬路同一個鏡頭、同一個里程、同一個彎 ----
  if (P.z > 0.) {
    float k = F / P.x, g = k * P.y; vec2 d = (p - vec2(5.7 * k + Q * min(P.x, 260.) * F, H * k)) / g, uv = vec2(d.x / 2.12 + .5, 1. + d.y / 4.42);
    if (uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.) {
      vec4 t = textureLod(board, uv, max(0., log2(90.5 * e / g) - .4)) * P.z; float fog = 1. - exp(-P.x / 500.);
      t.rgb = mix(t.rgb * mix(1., .5 + .45 * exp(-P.x / 160.), N), haze * t.a, fog * .5);
      col = col * (1. - t.a) + t.rgb; mine = max(mine, t.a);
    }
  }
  // ---- 左邊水泥護欄，右邊鋼板護欄 ----
  { float z = wall(-m, -Q, 6.6), y = H - p.y * z / F, s = z + T, ds = z * z / (F * 6.6) * e + V * SHUT;
    if (z < 900. && y > 0. && y < 1.1) {
      float a = clamp((.95 - y) / (z / F * e) + .5, 0., 1.); vec3 t = textureLod(tile, vec2(s / 5., y / 2.5), log2(max(min(ds, .2), z / F * e) * 110.)).rgb - .5;
      vec3 b = vec3(.60, .60, .585) * (.72 + .3 * smoothstep(0., .9, y) + mix(t.r, t.g, clamp(ds * 2., 0., 1.)) * .35) + .12 * smoothstep(.88, .93, y); b *= 1. - dash(s, 6., .05, ds) * .55;
      float rel = mod(z - zl + 20., 40.) - 20.; b = mix(b, b * (vec3(.05, .065, .1) + LAMP * .5 * exp(-rel * rel / 110.)) + dash(s, 8., .14, ds) * band(y, .72, .84, z / F * e) * vec3(1.8, .9, .1) * exp(-z / 70.), N);
      col = mix(col, mix(b, haze, 1. - exp(-z / 260.)), a); solid = max(solid, a * (1. - smoothstep(60., 400., z))); } }
  { float z = wall(m, Q, 4.9), y = H - p.y * z / F, s = z + T, ey = z / F * e, ds = z * z / (F * 4.9) * e + V * SHUT;
    if (z < 900. && y > 0. && y < 1.1) {
      float v = (y - .44) / .34, rail = band(y, .44, .78, ey), post = band(y, 0., .7, ey) * dash(s, 2., .13, ds) * (1. - rail), eye = band(y, .8, .9, ey) * dash(s, 8., .1, ds);
      float curve = .5 + .5 * sin(v * 12.566 - .9); vec3 b = mix(vec3(.5, .53, .56), vec3(.93, .95, .97), curve * smoothstep(.0, .2, v)) * (1. - dash(s, 4., .05, ds) * .4); b = mix(b, vec3(.42, .44, .46), post * (1. - rail));
      float rel = mod(z - zl + 20., 40.) - 20.; b = mix(b, b * (vec3(.05, .065, .1) + LAMP * .75 * exp(-rel * rel / 70.) + vec3(.9, .95, 1.) * .35 * exp(-pow((z - 24.) / 14., 2.))), N);
      float a = max(rail, post); col = mix(col, mix(b, haze, 1. - exp(-z / 260.)), a); col += N * eye * vec3(2.2, 1.2, .2) * exp(-z / 80.); solid = max(solid, a * (1. - smoothstep(60., 400., z))); mine *= 1. - a; } }
  // ---- 路燈 ----
  for (int i = 5; i >= 0; i--) {
    float z = zl + 40. * float(i) - 20.; if (z < 3.) continue;
    float k = F / z, x = (5.9 + Q * z * z) * k, hx = (4.1 + Q * z * z) * k, top = (H - 8.7) * k, mb = 5.9 * k / z * V * SHUT, w = .075 * k, ew = e + mb;
    float pole = clamp((w - abs(p.x - x)) / ew + .5, 0., 1.) * min(1., 2. * w / (ew * .5)) * step(top, p.y) * step(p.y, H * k);
    float t = clamp((p.x - hx) / (x - hx), 0., 1.), arm = clamp((.05 * k - abs(p.y - top + .35 * k * sin(t * 1.57) * -1. + .35 * k)) / e + .5, 0., 1.) * step(hx, p.x) * step(p.x, x);
    vec2 d = p - vec2(hx, top); float head = clamp((.06 * k - abs(d.y)) / e + .5, 0., 1.) * clamp((.45 * k - abs(d.x)) / ew + .5, 0., 1.), fog = exp(-z / 260.);
    col = mix(col, mix(mix(vec3(.60, .63, .66), vec3(.03, .035, .05), N), haze, 1. - fog), max(max(pole, arm * .9), head) * fog);
    float r = length(d * vec2(.55, 1.)) / k; col += N * LAMP * fog * (head * 1.6 + .035 / (r * r + .03) * .42 + .16 * exp(-r * .8));
  }
  // ---- 車 ----
  vec2 c = vec2(p.x, p.y - J) ; vec2 uv = vec2((c.x + 160.) / 320., (c.y - 34.) / 210.);
  if (uv.x > 0. && uv.x < 1. && uv.y > 0. && uv.y < 1.) {
    vec4 body = mix(texture(day, uv), texture(night, uv), N); vec3 g = texture(glow, uv).rgb;
    float a = mod(zl - 9.24 + 20., 40.) - 20., f = mod((20. - a) / 40. * 24. - .5 + 24., 24.), f0 = floor(f), f1 = mod(f0 + 1., 24.); vec2 q = clamp(uv, .004, .996);
    float s0 = texture(sweep, (vec2(mod(f0, 6.), floor(f0 / 6.)) + q) / vec2(6., 4.)).r, s1 = texture(sweep, (vec2(mod(f1, 6.), floor(f1 / 6.)) + q) / vec2(6., 4.)).r, sw = mix(s0, s1, f - f0);
    vec3 paint = body.rgb * (1. - (1. - N) * .07 * (.5 + .5 * sin((T + 3.) * .314)) * g.g) + LAMP * sw * g.g * N * .85;
    float edge = smoothstep(0., .03, uv.x) * smoothstep(1., .97, uv.x) * smoothstep(1., .94, uv.y); // 影子到圖邊慢慢淡掉
    float al = body.a * mix(edge, 1., g.g); col = col * (1. - al) + paint * mix(edge, 1., g.g) + vec3(1., .1, .09) * g.r * B * edge; mine = max(mine * (1. - al), smoothstep(.3, .9, g.g) * body.a);
  }
  // ---- 提醒時整個畫面染色，車子留著原色 ----
  float lum = dot(col, vec3(.3, .55, .15)), keep = mix(mix(.92, .7, solid), .14, mine);
  vec3 ny = mix(vec3(1., .74, .06) * (.56 + lum * .62), vec3(.95, .62, .05) * (.07 + lum * 1.1), N), ov = vec3(.92, .05, .13) * (mix(.34, .42, N) + lum * .85) + .05 * lum, wk = vec3(.16, .5, 1.) * (.25 + lum * .8);
  col = mix(col, mix(ny, wk, weak.x), near.x * keep); col = mix(col, ov, over.x * keep);
  o = vec4(col + (hash(gl_FragCoord.xy + fract(W)) - .5) / 255., 1.);
}`;

const ease = (a, b, dt, t) => a + (b - a) * (1 - Math.exp(-dt / t));
const calm = matchMedia("(prefers-reduced-motion: reduce)");

export class Drive {
  on = false;
  kmh = 0;
  head = -1; // 車頭方向，-1 是還不知道
  plate = ""; // 車牌上的字
  #post = { p: null, d: 0, to: 0, raw: 0, show: 0, on: false, sign: "" }; // 前面的測速桿離車子幾公尺
  #s = { travel: 0, v: 0, night: -1, near: 0, over: 0, weak: 0, brake: 0, bend: 0, yaw: 0, turn: 0, cx: 0, cy: 0 };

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
    const program = gl.createProgram();
    gl.attachShader(program, make(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, make(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, "a");
    gl.vertexAttribPointer(gl.getAttribLocation(program, "a"), 2, gl.FLOAT, false, 0, 0);
    this.at = Object.fromEntries(["R", "C", "T", "V", "N", "Q", "Y", "B", "J", "W", "P", "near", "over", "weak"].map((n) => [n, gl.getUniformLocation(program, n)]));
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
      const wrap = name === "sky" ? gl.MIRRORED_REPEAT : name === "tile" || name === "trees" ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, name === "tile" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      if (wide && name === "tile") gl.texParameterf(gl.TEXTURE_2D, wide.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      gl.uniform1i(gl.getUniformLocation(program, name), i);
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
    gl.uniform1i(gl.getUniformLocation(program, "board"), FILES.length);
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
    if (sign === q.sign) return;
    q.sign = sign;
    this.#board();
  }

  /** 測速桿的圖：相機、限速牌和桿子。 */
  #board() {
    const { gl } = this;
    if (!this.on || gl.isContextLost()) return;
    const c = Object.assign(document.createElement("canvas"), { width: 192, height: 400 });
    const pen = c.getContext("2d");
    pen.setTransform(2, 0, 0, 2, 96, 400); // 桿子底部是原點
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
    box("#70757c", -3.5, -152, 7, 152);
    box("#c3c8cf", -2.5, -152, 2, 152);
    box("#e9ecef", -22, -190, 44, 32, 4);
    box("#b4b9c0", -22, -166, 44, 8, 3);
    dot("#15181c", 0, -176, 9.5);
    dot("#8fb4d8", -2.5, -178.5, 2.5);
    dot("#fff", 0, -108, 45);
    dot("#c8102e", 0, -108, 42);
    dot("#fff", 0, -108, 31);
    pen.fillStyle = "#171a20";
    pen.font = '500 40px Montserrat, sans-serif';
    pen.textAlign = "center";
    pen.translate(0, -94);
    pen.scale(Math.min(1, 52 / pen.measureText(this.#post.sign).width), 1);
    pen.fillText(this.#post.sign, 0, 0);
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
    // 轉彎：車頭每秒轉幾度，除以車速就是路有多彎
    let want = 0;
    if (this.head >= 0 && s.v > 2) {
      if (s.head === undefined) s.head = this.head;
      const left = ((this.head - s.head + 540) % 360) - 180;
      const step = left * (1 - Math.exp(-dt / 1.5));
      s.head = (s.head + step + 360) % 360;
      s.yaw += step * 5;
      want = Math.max(-0.006, Math.min(0.006, ((step / dt) * Math.PI) / 180 / Math.max(s.v, 8) / 2));
    }
    busy = go("bend", Math.abs(want) < 0.00004 ? 0 : want, 0.8) && Math.abs(s.bend) > 1e-5 || busy;
    const step = calm.matches ? 0 : s.v * dt;
    s.travel = (s.travel + step) % LOOP;
    const q = this.#post;
    if (q.p) {
      q.to -= step;
      q.d -= step;
      const off = q.to - q.d;
      if (q.on) q.d = calm.matches || Math.abs(off) > 150 || Math.abs(off) < 0.2 ? q.to : ease(q.d, q.to, dt, q.d < 80 ? 4 : 1.5); // 快到時少修正，桿子才像釘在路邊
      const want = q.on || (q.d < 60 && s.v > 0) ? Math.max(0, Math.min(1, (650 - q.d) / 150)) : 0;
      q.show = Math.abs(want - q.show) < 0.01 ? want : ease(q.show, want, dt, 0.3);
      busy = q.show !== want || (q.on && q.d !== q.to) || busy;
      if (q.d + CAR < 3 || (!q.on && !q.show)) Object.assign(q, { p: null, show: 0 });
    }
    this.#draw(now, dt, first);
    // 手機畫不動就降一點解析度
    if (gap > 24 && gap < 200) this.slow++;
    else if (this.slow > 0) this.slow -= 0.5;
    if (this.slow > 40 && this.ratio > 1) {
      this.ratio = Math.max(1, this.ratio - 0.25);
      this.slow = 0;
    }
    if (busy || this.moving || now < this.until || (s.v > 0 && !calm.matches)) this.frame = requestAnimationFrame((t) => this.#tick(t));
  }

  #draw(now, dt, first) {
    const { gl, at, canvas, box } = this;
    const s = this.#s;
    const w = Math.round(box.clientWidth * this.ratio);
    const h = Math.round(box.clientHeight * this.ratio);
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
    gl.uniform2f(at.R, w, h);
    gl.uniform3f(at.C, cx, cy, k * this.ratio);
    const shake = calm.matches ? 0 : Math.min(s.v / 30, 1.2) * (Math.sin(now * 0.021) * 0.22 + Math.sin(now * 0.0137 + 1) * 0.3);
    for (const [name, value] of [["T", s.travel], ["V", calm.matches ? 0 : s.v], ["N", s.night], ["Q", s.bend], ["Y", s.yaw], ["B", s.brake], ["J", shake], ["W", (now / 1000) % 1000]]) gl.uniform1f(at[name], value);
    for (const name of ["near", "over", "weak"]) gl.uniform3f(at[name], s[name], 0, 0);
    const { d, show } = this.#post;
    const z = Math.max(3, d + CAR);
    gl.uniform3f(at.P, z, Math.hypot(1, z / 105), show); // 遠的放大一點才看得到
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
