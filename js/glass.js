// v5.0 Liquid glass renderer (ported from the approved design-ref/glass-lab.html, "iOS 26" preset).
// One full-screen WebGL canvas BEHIND the app draws the wallpaper and, for every visible element with [data-glass],
// a refracting glass shape at that element's rect (rounded-rect SDF with the element's real corner radius, bezel bend,
// chromatic edge, blur, tint, specular rim, corner sparkle, thickness shading, soft shadow). The element itself is
// transparent (attribute data-gl, set here) and its content sits on top.
// Cheap by design: at most 16 rects (by priority data-glass="1".."9", 1 = most important), a frame is drawn only when
// something moves (scroll, resize, DOM change, a running CSS transition/animation), never while idle or hidden,
// DPR capped at 2, the wallpaper + blur passes are rebuilt only when the wallpaper, the size or the blur changes.
// Without WebGL (or "Simple glass") the same elements use the CSS backdrop-filter glass and the wallpaper is the
// visible 2D canvas #wall.
import { drawWall, TINTS, GLASS_DEFAULTS } from './appearance.js';

export const MAX_RECTS = 16;

/**
 * Pure: which elements get liquid glass. items = [{ el, pri }] in DOM order → at most `max` (by priority, then DOM order),
 * returned TOPMOST-FIRST (later DOM elements first): the shader stops at the first shape that contains a pixel, so a
 * lens inside the tab bar, the case file inside the customers panel and the fixed phone tab bar are drawn on top.
 */
export function pickRects(items, max = MAX_RECTS) {
  const chosen = items.map((x, i) => ({ ...x, i })).sort((a, b) => a.pri - b.pri || a.i - b.i).slice(0, max);
  return chosen.sort((a, b) => b.i - a.i);
}
/** Pure mirror of the shader: the bezel never exceeds the corner radius nor 70 % of the half height (keeps shapes round). */
export function effectiveBezel(bezel, radius, halfW, halfH) { return Math.max(2, Math.min(bezel, radius, Math.min(halfW, halfH) * 0.7)); }
/**
 * Pure (v5.1.2): the box the canvases really cover, in CSS px. #wall / #glass are `position: fixed; width: 100%`, so they
 * are as wide as the page WITHOUT the scrollbar (clientWidth), not innerWidth. rect = the canvas getBoundingClientRect();
 * when it is empty (not laid out yet) the fallback is document.documentElement.clientWidth / clientHeight.
 */
export function canvasBox(rect, clientW, clientH) {
  if (rect && rect.width >= 1 && rect.height >= 1) return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
  return { x: 0, y: 0, w: Math.max(1, clientW || 1), h: Math.max(1, clientH || 1) };
}
/** Pure (v5.1.2): an element rect (CSS px, viewport) → device px of a W × H canvas that covers `box`. */
export function rectOnCanvas(b, box, W, H) {
  const sx = W / box.w, sy = H / box.h;
  return [(b.left - box.x) * sx, (b.top - box.y) * sy, b.width * sx, b.height * sy];
}

const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const BLUR = 'precision mediump float;uniform sampler2D t;uniform vec2 d,res;void main(){vec2 uv=gl_FragCoord.xy/res;vec4 c=vec4(0.);float s=0.;for(int i=-10;i<=10;i++){float f=float(i);float w=exp(-f*f/32.);c+=texture2D(t,uv+d*f)*w;s+=w;}gl_FragColor=c/s;}';
// Fragment shader of the glass lab, unchanged except: no wallpaper drift, the blurred texture is in GL orientation.
const FS = `precision highp float;uniform sampler2D bg,bb;uniform vec2 res;uniform vec4 R[16];uniform float RAD[16];uniform int n;
uniform float refr,bezel,ca,frost,tintA,spec,shadow,dpr,thick;uniform vec3 tint;
float sd(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec3 S1(sampler2D s,vec2 px){return texture2D(s,clamp(vec2(px.x/res.x,1.-px.y/res.y),.001,.999)).rgb;}
vec3 L3(vec2 px,vec2 o){vec3 a=vec3(S1(bg,px+o*(1.+ca)).r,S1(bg,px+o).g,S1(bg,px+o*(1.-ca)).b);vec3 b=vec3(S1(bb,px+o*(1.+ca)).r,S1(bb,px+o).g,S1(bb,px+o*(1.-ca)).b);return mix(a,b,frost);}
void main(){vec2 px=vec2(gl_FragCoord.x,res.y-gl_FragCoord.y);vec3 col=S1(bg,px);float sh=0.,amb=0.;
for(int i=0;i<16;i++){if(i>=n)break;vec4 r=R[i];vec2 h=r.zw*.5;vec2 c=r.xy+h;float rr=RAD[i];
 float d=sd(px-c-vec2(6.*dpr,(10.+22.*thick)*dpr),h,rr);sh=max(sh,1.-smoothstep(-24.*dpr,(30.+40.*thick)*dpr,d));
 float d2=sd(px-c-vec2(0.,3.*dpr),h,rr);amb=max(amb,1.-smoothstep(0.,7.*dpr,d2));}
col*=1.-(sh*.5+amb*.35)*shadow;
for(int i=0;i<16;i++){if(i>=n)break;vec4 r=R[i];vec2 h=r.zw*.5;vec2 c=r.xy+h;vec2 q=px-c;float r2=RAD[i];float bz=max(2.,min(min(bezel,r2),min(h.x,h.y)*.7));float d=sd(q,h,r2);
 if(d<0.){float e=-d;float k=clamp(1.-e/bz,0.,1.);
  vec2 g=vec2(sd(q+vec2(1.,0.),h,r2)-sd(q-vec2(1.,0.),h,r2),sd(q+vec2(0.,1.),h,r2)-sd(q-vec2(0.,1.),h,r2));vec2 nr=normalize(g+1e-6);
  float slope=2.2*pow(k,1.7)*(.35+1.65*thick);
  vec3 N=normalize(vec3(nr*slope,1.));
  float prof=1.-sqrt(max(0.,1.-k*k));
  vec2 o=nr*refr*prof*bz*1.6 - q*thick*.07*refr;
  vec3 gcol=L3(px,o);gcol=mix(gcol,tint,tintA);gcol=gcol*1.04+.012;
  vec3 Lt=normalize(vec3(-.5,-.75,.65));vec3 H=normalize(Lt+vec3(0.,0.,1.));
  float shade=(dot(N,Lt)-Lt.z)*(.55+.6*thick);
  gcol*=1.+clamp(shade,-.15,1.)*.8*smoothstep(.1,.8,k);
  float sp=(pow(max(dot(N,H),0.),70.)*1.6+pow(max(dot(N,H),0.),14.)*.25)*smoothstep(.4,.95,k);
  float F=pow(1.-N.z,2.2);
  vec3 env=mix(S1(bb,px-nr*bz*2.5)*1.3,vec3(1.),.22)+.05;
  gcol=mix(gcol,env,clamp(F*.75*spec,0.,.8));
  vec2 L2=normalize(vec2(-.55,-.85));
  float caus=pow(max(dot(nr,-L2),0.),2.)*smoothstep(.45,1.,k)*(.18+.25*thick);
  float line=smoothstep(1.4*dpr,0.,-d)*(.35+.65*max(dot(nr,L2),0.));
  gcol+=vec3(1.)*(sp*spec*(k>0.?1.:0.)+caus*spec+line*.5*spec);
  float corner=pow(clamp(abs(nr.x*nr.y)*2.,0.,1.),1.4);
  float spark=(pow(max(dot(nr,L2),0.),6.)+.7*pow(max(dot(nr,-L2),0.),6.))*pow(k,3.)*corner;
  float glow=smoothstep(.15,1.,k)*.06;
  gcol+=vec3(1.)*(spark*1.1+glow)*spec;
  gcol*=1.-smoothstep(.55,1.,k)*max(dot(nr,vec2(.25,.97)),0.)*.16*thick;
  col=gcol;break;}}
gl_FragColor=vec4(col,1.);}`;

const G = {
  on: false, gl: null, cv: null, wall: null, prog: null, blurProg: null, loc: {}, texA: null, texB: null, texC: null, fbB: null, fbC: null,
  W: 0, H: 0, dpr: 1, box: { x: 0, y: 0, w: 1, h: 1 }, raf: 0, until: 0, dirtyWall: true, dirtyBlur: true, marked: new Set(),
  P: { ...GLASS_DEFAULTS, gtint: 'white' }, quality: 'liquid', wallOpt: { id: 'neon', scheme: 'dark', photo: null },
};
const root = () => document.documentElement;

function compile(gl, type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
function program(gl, fs) { const p = gl.createProgram(); gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link'); return p; }
function texture(gl) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}
function fbo(gl, t, w, h) {
  gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return f;
}

function setupGL() {
  let gl = null;
  try { gl = G.cv.getContext('webgl', { premultipliedAlpha: false, antialias: false, alpha: false, powerPreference: 'low-power' }); } catch { }
  if (!gl) return false;
  try {
    G.prog = program(gl, FS); G.blurProg = program(gl, BLUR);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    G.texA = texture(gl); G.texB = texture(gl); G.texC = texture(gl);
    G.loc = {};
    for (const n of ['bg', 'bb', 'res', 'R', 'RAD', 'n', 'refr', 'bezel', 'ca', 'frost', 'tintA', 'spec', 'shadow', 'dpr', 'thick', 'tint']) G.loc[n] = gl.getUniformLocation(G.prog, n);
    G.loc.bt = gl.getUniformLocation(G.blurProg, 't'); G.loc.bd = gl.getUniformLocation(G.blurProg, 'd'); G.loc.bres = gl.getUniformLocation(G.blurProg, 'res');
  } catch (e) { console.warn('glass: WebGL setup failed, using Simple glass', e); return false; }
  G.gl = gl; G.fbB = null;
  return true;
}

function resize() {
  G.dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  // measured from the canvas itself (#wall is always laid out; #glass is display:none in Simple mode), never innerWidth
  const de = document.documentElement;
  G.box = canvasBox(G.wall.getBoundingClientRect(), de.clientWidth, de.clientHeight);
  const w = Math.max(2, Math.round(G.box.w * G.dpr)), h = Math.max(2, Math.round(G.box.h * G.dpr));
  if (w === G.W && h === G.H && G.fbB) return;
  G.W = w; G.H = h;
  G.wall.width = w; G.wall.height = h;
  if (G.gl) { G.cv.width = w; G.cv.height = h; G.fbB = fbo(G.gl, G.texB, w, h); G.fbC = fbo(G.gl, G.texC, w, h); }
  G.dirtyWall = true;
}

function paintWall() {
  drawWall(G.wall, { ...G.wallOpt, dpr: G.dpr });
  G.dirtyWall = false; G.dirtyBlur = true;
  if (!G.gl) return;
  const gl = G.gl;
  gl.bindTexture(gl.TEXTURE_2D, G.texA);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);   // GL orientation; the shader flips px.y back
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, G.wall);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
}

function blurPass() {
  const gl = G.gl, rad = Math.max(0.01, G.P.blur * G.dpr / 4);
  gl.useProgram(G.blurProg); gl.uniform1i(G.loc.bt, 0); gl.uniform2f(G.loc.bres, G.W, G.H); gl.viewport(0, 0, G.W, G.H); gl.activeTexture(gl.TEXTURE0);
  let src = G.texA;
  for (let k = 0; k < 2; k++) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fbB); gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform2f(G.loc.bd, rad / G.W, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, G.fbC); gl.bindTexture(gl.TEXTURE_2D, G.texB); gl.uniform2f(G.loc.bd, 0, rad / G.H); gl.drawArrays(gl.TRIANGLES, 0, 3);
    src = G.texC;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  G.dirtyBlur = false;
}

function visible(el, box) {
  const b = el.getBoundingClientRect();
  if (b.width < 4 || b.height < 4 || b.bottom <= box.y || b.right <= box.x || b.top >= box.y + box.h || b.left >= box.x + box.w) return null;
  if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
  return b;
}

function collect() {
  const items = [];
  for (const el of document.querySelectorAll('[data-glass]')) {
    const b = visible(el, G.box); if (!b) continue;
    items.push({ el, b, pri: +el.dataset.glass || 5, area: b.width * b.height });
  }
  return pickRects(items);
}

function mark(list) {
  const now = new Set(list.map(x => x.el));
  for (const el of G.marked) if (!now.has(el)) el.removeAttribute('data-gl');
  for (const el of now) if (!G.marked.has(el)) el.setAttribute('data-gl', '');
  G.marked = now;
}
function unmarkAll() { for (const el of G.marked) el.removeAttribute('data-gl'); G.marked = new Set(); }

function frame(now) {
  G.raf = 0;
  if (!G.on || document.hidden) return;
  resize();
  if (G.dirtyWall) paintWall();
  if (G.gl && G.liquid) {
    if (G.dirtyBlur) blurPass();
    const gl = G.gl, d = G.dpr, list = collect(), Rv = new Float32Array(64), Ra = new Float32Array(16);
    list.forEach((x, i) => {
      const b = x.b, rs = getComputedStyle(x.el).borderTopLeftRadius, rv = rs.endsWith('%') ? parseFloat(rs) / 100 * b.width : parseFloat(rs) || 0;
      Rv.set(rectOnCanvas(b, G.box, G.W, G.H), i * 4);   // relative to the canvas box, not the window (scrollbar)
      Ra[i] = Math.min(rv, b.width / 2, b.height / 2) * (G.W / G.box.w);
    });
    mark(list);
    gl.useProgram(G.prog); gl.viewport(0, 0, G.W, G.H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.texA); gl.uniform1i(G.loc.bg, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, G.texC); gl.uniform1i(G.loc.bb, 1);
    const P = G.P;
    gl.uniform2f(G.loc.res, G.W, G.H); gl.uniform4fv(G.loc.R, Rv); gl.uniform1fv(G.loc.RAD, Ra); gl.uniform1i(G.loc.n, list.length);
    gl.uniform1f(G.loc.refr, P.refr / 100); gl.uniform1f(G.loc.bezel, P.bezel * d); gl.uniform1f(G.loc.ca, P.ca / 100 * 0.35); gl.uniform1f(G.loc.frost, P.blur > 0 ? 1 : 0);
    gl.uniform1f(G.loc.tintA, P.tintA / 100); gl.uniform1f(G.loc.spec, P.spec / 100); gl.uniform1f(G.loc.shadow, P.shadow / 100); gl.uniform1f(G.loc.dpr, d); gl.uniform1f(G.loc.thick, P.thick / 100);
    gl.uniform3fv(G.loc.tint, TINTS[P.gtint] || TINTS.white);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  if (performance.now() < G.until) G.raf = requestAnimationFrame(frame);
}

/** Draw one frame soon; keep drawing for `ms` (a CSS transition / animation is running). */
export function invalidate(ms = 0) {
  if (ms) G.until = Math.max(G.until, performance.now() + ms);
  if (!G.raf && G.on && !document.hidden) G.raf = requestAnimationFrame(frame);
}

function setMode() {
  const liquid = G.quality === 'liquid' && !!G.gl && !matchMedia('(prefers-reduced-transparency: reduce)').matches;
  G.liquid = liquid;
  root().classList.toggle('gl-on', liquid);
  G.cv.hidden = !liquid;
  if (!liquid) { unmarkAll(); }
  G.on = true;
  invalidate();
}

/** Starts the renderer. canvas = the WebGL canvas, wall = the 2D wallpaper canvas (visible in Simple mode). */
export function initGlass({ canvas, wall }) {
  G.cv = canvas; G.wall = wall;
  setupGL();
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); G.gl = null; setMode(); });
  canvas.addEventListener('webglcontextrestored', () => { setupGL(); G.W = 0; resize(); setMode(); });
  const opt = { passive: true, capture: true };
  addEventListener('scroll', () => invalidate(120), opt);
  addEventListener('resize', () => invalidate(200), { passive: true });
  globalThis.visualViewport?.addEventListener('resize', () => invalidate(200), { passive: true });
  // v5.1.2: a scrollbar appearing / disappearing changes the canvas width without a window resize event
  if (globalThis.ResizeObserver) { const ro = new ResizeObserver(() => invalidate(200)); ro.observe(document.documentElement); ro.observe(wall); }
  document.addEventListener('transitionrun', () => invalidate(700), opt);
  document.addEventListener('animationstart', () => invalidate(1100), opt);
  document.addEventListener('visibilitychange', () => invalidate());
  addEventListener('load', () => invalidate(300));
  document.fonts?.ready.then(() => invalidate(200));
  new MutationObserver(() => invalidate(250)).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'style'] });
  setMode();
  return !!G.gl;
}

/** Glass values from the settings (refr, bezel, ca, blur, tintA, spec, shadow, thick, corner, gtint) and the quality. */
export function setGlass(p = {}, quality = G.quality) {
  const blur = G.P.blur;
  G.P = { ...G.P, ...Object.fromEntries(Object.entries(p).filter(([k]) => k in GLASS_DEFAULTS || k === 'gtint')) };
  if (G.P.blur !== blur) G.dirtyBlur = true;
  if (quality !== G.quality) { G.quality = quality; if (G.cv) setMode(); }
  root().style.setProperty('--corner', `${G.P.corner}px`);
  root().style.setProperty('--gblur', `${Math.max(8, G.P.blur * 3)}px`);
  invalidate();
}
/** Wallpaper: a built-in id + 'dark' | 'light', or a photo (ImageBitmap / HTMLImageElement, memory only). */
export function setWall({ id, scheme, photo = null }) {
  const o = G.wallOpt;
  if (o.id === id && o.scheme === scheme && o.photo === photo) return;
  G.wallOpt = { id, scheme, photo };
  G.dirtyWall = true;
  invalidate();
}
export const glassActive = () => !!G.gl && G.quality === 'liquid';
export const hasWebGL = () => !!G.gl;
