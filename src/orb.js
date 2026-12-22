// The 3D orb: a dark glass sphere with a gold and blue rim light, a surface that
// ripples with the voice, two rings orbiting it in depth, and drifting sparks.
// Falls back to the flat 2D orb where WebGL is not available.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Points, IcosahedronGeometry, TorusGeometry,
  PlaneGeometry, BufferGeometry, Float32BufferAttribute, ShaderMaterial, Color, AdditiveBlending, Vector3
} from 'three';
import { start2d } from './orb2d.js';

const cv = document.getElementById('orb');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// mode: idle | listening | thinking | speaking
const MODE = {
  idle:      { speed: 0.25, warm: 0.5,  spin: 0.08 },
  listening: { speed: 0.6,  warm: 0.08, spin: 0.15 },   // you talking: cool blue-white
  thinking:  { speed: 2.6,  warm: 0.45, spin: 0.6 },    // rings race
  speaking:  { speed: 0.9,  warm: 0.92, spin: 0.2 }     // assistant talking: warm gold
};
const orb = { mode: 'idle', level: 0, phase: 0, speed: 0.25, warm: 0.5, spin: 0.08 };
let bump = 0;
let api = { setMode: m => { orb.mode = m; }, kick: n => { bump = Math.min(1, bump + n); } };

const GOLD = new Color(1.0, 0.66, 0.28), BLUE = new Color(0.55, 0.7, 1.0);

// ---------- shaders ----------
const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.); const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.; vec4 s1=floor(b1)*2.+1.; vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.); m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const sphereVert = /* glsl */`
uniform float uTime, uLevel;
varying vec3 vN, vView, vObj; varying float vDisp;
${NOISE}
void main(){
  float n = snoise(normal * 1.6 + vec3(0., uTime * 0.35, 0.)) * 0.6 + snoise(normal * 3.4 - uTime * 0.6) * 0.4;
  float disp = n * (0.012 + uLevel * 0.05);
  vec3 p = position + normal * disp;
  vDisp = n; vObj = normal;
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vView = normalize(-mv.xyz);
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}`;

const sphereFrag = /* glsl */`
uniform float uTime, uLevel, uWarm;
uniform vec3 uGold, uBlue;
varying vec3 vN, vView, vObj; varying float vDisp;
${NOISE}
void main(){
  vec3 n = normalize(vN);
  float fres = pow(1. - max(dot(n, vView), 0.), 3.4);
  // rim colour: gold toward upper right, blue-white toward lower left, shifted by mood
  float side = clamp(0.5 + 0.5 * dot(n.xy, normalize(vec2(1., 0.9))), 0., 1.);
  vec3 rim = mix(uBlue * 1.15, uGold, clamp(side * 0.85 + uWarm * 0.5 - 0.2, 0., 1.));
  // inner energy swirling under the glass
  float swirl = snoise(vObj * 2.2 + vec3(uTime * 0.25, -uTime * 0.18, uTime * 0.1));
  float glow = smoothstep(0.2, 1.0, swirl) * (0.05 + uLevel * 0.45);
  float depth = 1. - fres;
  vec3 body = vec3(0.008, 0.011, 0.022) * (0.6 + depth) + mix(uBlue, uGold, uWarm) * glow * depth * 0.5;
  // key light highlight, upper left
  vec3 L = normalize(vec3(-0.5, 0.7, 0.8));
  float spec = pow(max(dot(reflect(-L, n), vView), 0.), 60.) * 0.8;
  vec3 col = body + rim * fres * (1.6 + uLevel * 1.6) + vec3(0.8, 0.85, 1.) * spec * 0.7;
  gl_FragColor = vec4(col, 1.);
}`;

const ringVert = /* glsl */`
varying vec2 vUv; varying vec3 vN, vView;
void main(){
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  vView = normalize(-mv.xyz); vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}`;

const ringFrag = /* glsl */`
uniform float uHead, uLevel, uWarm, uAlpha, uGlow;
uniform vec3 uGold, uBlue;
varying vec2 vUv; varying vec3 vN, vView;
void main(){
  float a = vUv.x * 6.28318;
  float d = abs(mod(a - uHead + 3.14159, 6.28318) - 3.14159);
  float streak = exp(-d * d / 0.25) + 0.35 * exp(-pow(3.14159 - d, 2.) / 0.4);
  vec3 col = mix(uBlue, uGold, clamp(0.5 + 0.5 * cos(a) * 0.8 + uWarm * 0.4 - 0.1, 0., 1.));
  float edge = uGlow > 0.5 ? pow(max(dot(normalize(vN), vView), 0.), 1.5) : 1.;
  float lum = uAlpha * (0.25 + streak * (1.2 + uLevel * 2.)) * (0.8 + uLevel * 0.6) * edge;
  vec3 c = col * lum; gl_FragColor = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0., 1.));
}`;

const haloFrag = /* glsl */`
uniform float uLevel, uWarm; uniform vec3 uGold, uBlue; varying vec2 vUv;
void main(){
  float r = length(vUv - 0.5) * 2.;
  float g = smoothstep(1., 0.25, r) * (0.16 + uLevel * 0.4);
  vec3 c = mix(uBlue, uGold, uWarm) * g * g * 1.6; gl_FragColor = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0., 1.));
}`;

const sparkVert = /* glsl */`
uniform float uTime, uLevel, uPx; attribute float aSeed; varying float vA;
void main(){
  vec3 p = position * (1. + uLevel * 0.25 + 0.04 * sin(uTime * 0.8 + aSeed * 20.));
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vA = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (1. + aSeed * 2.) + aSeed * 40.));
  gl_PointSize = uPx * (0.8 + aSeed * 1.8) / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const sparkFrag = /* glsl */`
uniform float uWarm, uLevel; uniform vec3 uGold, uBlue; varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
  float g = smoothstep(0.5, 0., d);
  vec3 c = mix(uBlue, uGold, uWarm) * g * vA * (0.35 + uLevel * 0.8); gl_FragColor = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0., 1.));
}`;

// ---------- scene ----------
function start3d() {
  const renderer = new WebGLRenderer({ canvas: cv, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(0, 0, 7.6);

  const shared = { uTime: { value: 0 }, uLevel: { value: 0 }, uWarm: { value: 0.5 }, uGold: { value: GOLD }, uBlue: { value: BLUE } };

  const halo = new Mesh(new PlaneGeometry(5.4, 5.4), new ShaderMaterial({
    uniforms: shared, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: haloFrag, transparent: true, blending: AdditiveBlending, premultipliedAlpha: true, depthWrite: false
  }));
  halo.position.z = -2.5; scene.add(halo);

  const sphere = new Mesh(new IcosahedronGeometry(1, 48), new ShaderMaterial({ uniforms: shared, vertexShader: sphereVert, fragmentShader: sphereFrag }));
  scene.add(sphere);

  // Two rings, each a thin bright core plus a soft wide glow, tilted in 3D.
  const rings = [
    { r: 1.95, tilt: [1.32, 0, -0.22], alpha: 1.0,  off: 0,   wob: 0.05 },
    { r: 1.72, tilt: [1.18, 0, -0.06], alpha: 0.45, off: 2.4, wob: 0.08 }
  ].map(cfg => {
    const g = new Group(); g.rotation.set(...cfg.tilt);
    const mk = (tube, glow, a) => {
      const u = { ...shared, uHead: { value: 0 }, uAlpha: { value: a }, uGlow: { value: glow } };
      const m = new Mesh(new TorusGeometry(cfg.r, tube, 12, 256), new ShaderMaterial({
        uniforms: u, vertexShader: ringVert, fragmentShader: ringFrag, transparent: true, blending: AdditiveBlending, premultipliedAlpha: true, depthWrite: false
      }));
      g.add(m); return u;
    };
    cfg.u = [mk(0.011, 0, cfg.alpha), mk(0.07, 1, cfg.alpha * 0.22)];
    cfg.g = g; scene.add(g); return cfg;
  });

  // Sparks drifting in a shell around the sphere.
  const N = 120, pos = [], seed = [];
  for (let i = 0; i < N; i++) {
    const v = new Vector3().randomDirection().multiplyScalar(1.35 + Math.random() * 1.3);
    pos.push(v.x, v.y * 0.75, v.z); seed.push(Math.random());
  }
  const sg = new BufferGeometry();
  sg.setAttribute('position', new Float32BufferAttribute(pos, 3));
  sg.setAttribute('aSeed', new Float32BufferAttribute(seed, 1));
  const sparkU = { ...shared, uPx: { value: 40 } };
  const sparks = new Points(sg, new ShaderMaterial({ uniforms: sparkU, vertexShader: sparkVert, fragmentShader: sparkFrag, transparent: true, blending: AdditiveBlending, premultipliedAlpha: true, depthWrite: false }));
  scene.add(sparks);

  function size() {
    const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
    renderer.setPixelRatio(d); renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height; camera.updateProjectionMatrix();
    sparkU.uPx.value = r.height * d * 0.06;
  }
  new ResizeObserver(size).observe(cv); size();

  let last = 0, running = true;
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); running = false; });
  cv.addEventListener('webglcontextrestored', () => { running = true; requestAnimationFrame(frame); });

  function frame(t) {
    if (!running) return;
    const s = t / 1000, dt = Math.min(0.05, s - last); last = s;
    let target = 0.06 + 0.04 * Math.sin(s * 1.2);
    if (orb.mode === 'listening') target = 0.2 + bump * 0.7;
    if (orb.mode === 'thinking') target = 0.3;
    if (orb.mode === 'speaking') target = 0.3 + 0.5 * Math.abs(Math.sin(s * 9.5) * Math.sin(s * 3.1 + 1)) + bump * 0.3;
    bump *= 0.94;
    orb.level += (target - orb.level) * 0.12;
    const m = MODE[orb.mode], k = reduced ? 0.2 : 1;
    orb.speed += (m.speed - orb.speed) * 0.04;
    orb.warm += (m.warm - orb.warm) * 0.05;
    orb.spin += (m.spin - orb.spin) * 0.04;
    orb.phase += orb.speed * dt * k;
    const L = reduced ? orb.level * 0.4 : orb.level;

    shared.uTime.value += dt * k * (1 + L * 1.5);
    shared.uLevel.value = L;
    shared.uWarm.value = orb.warm;

    sphere.rotation.y += orb.spin * dt * k;
    sphere.scale.setScalar(1 + L * 0.04);
    for (const rg of rings) {
      for (const u of rg.u) u.uHead.value = orb.phase * 2 + rg.off;
      rg.g.rotation.x = rg.tilt[0] + Math.sin(s * 0.4 + rg.off) * rg.wob * k;
      rg.g.rotation.y = Math.sin(s * 0.3 + rg.off) * rg.wob * k;
      rg.g.rotation.z = rg.tilt[2] + orb.phase * 0.05;
    }
    sparks.rotation.y += (0.04 + orb.spin * 0.3) * dt * k;
    sparks.rotation.x = Math.sin(s * 0.2) * 0.1;
    // slow camera drift so the depth reads
    camera.position.x = Math.sin(s * 0.23) * 0.3 * k;
    camera.position.y = Math.sin(s * 0.17) * 0.35 * k;
    camera.lookAt(0, 0, 0);

    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

try {
  start3d();
} catch (e) {
  console.warn('3D orb unavailable, using the 2D orb:', e);
  const flat = start2d(cv);
  api = flat;
}

export const setMode = m => api.setMode(m);
export const kick = n => api.kick(n);
