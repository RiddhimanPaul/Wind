import * as THREE from 'three';
import { createShared, MAX_TREES } from './gfx/common';
import { makeNoiseTexture } from './gfx/noise';
import { createPost, QualityLevel } from './gfx/post';
import { bakeGround, makeHeightSampler } from './world/terrainData';
import { createSky } from './world/sky';
import { createMist, createRays } from './world/atmosphere';
import { SPOTS } from './world/layout';
import { createMangroves, placeTrees } from './world/mangroves';
import { WindTrail } from './gfx/trail';
import { Gust } from './game/gust';
import { FishSchool } from './game/fish';
import { createTerrain } from './world/terrain';
import { createGrass } from './world/grass';
import { createWater } from './world/water';

const params = new URLSearchParams(location.search);

const QUALITY: Record<QualityLevel, { blades: number; tile: number; dpr: number }> = {
  low: { blades: 60_000, tile: 46, dpr: 0.75 },
  medium: { blades: 110_000, tile: 58, dpr: 1 },
  high: { blades: 180_000, tile: 70, dpr: 1.5 },
};
let savedQ: string | null = null;
try { savedQ = localStorage.getItem('wind.q'); } catch { /* storage blocked */ }
let quality = (params.get('q') as QualityLevel) || (savedQ as QualityLevel) || 'medium';
if (!QUALITY[quality]) quality = 'medium';
// painterly filter: on for High by default, ?kuw=0/1 overrides
const kuwParam = params.get('kuw');
const useKuwahara = (q: QualityLevel) => (kuwParam === null ? q === 'high' : kuwParam === '1');

const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[quality].dpr));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.3, 4000);

const noiseTex = makeNoiseTexture(256);
const ground = bakeGround(512);
const heightAt = makeHeightSampler(ground.heights, ground.res);
const trail = new WindTrail(512, 96, noiseTex);
const shared = createShared(noiseTex, ground.texture, ground.masks, ground.res, trail.texture);
shared.uTrailSize.value = trail.size;

const sky = createSky(shared);
scene.add(sky.mesh);
const water = createWater(shared);
scene.add(water.mesh);
const terrain = createTerrain(shared);
scene.add(terrain.mesh);
const mist = createMist(shared);
if (!params.has('nomist')) scene.add(mist.group);
const rays = createRays(shared);
if (!params.has('nomist')) scene.add(rays.mesh);

// big dark mossy mangroves on the banks; their canopies shade the water below
const trees = placeTrees(heightAt);
trees.slice(0, MAX_TREES).forEach((t, i) => shared.uTrees.value[i].set(t.x, t.z, t.r, t.h + 1.5));
shared.uTreeCount.value = Math.min(trees.length, MAX_TREES);
const mangroves = createMangroves(shared, heightAt, trees);
scene.add(mangroves.group);

let grass = createGrass(shared, QUALITY[quality].blades, QUALITY[quality].tile);
scene.add(grass.mesh);

let post = createPost(renderer, scene, camera, quality, useKuwahara(quality), noiseTex);
post.setSize(window.innerWidth, window.innerHeight);

// ---- camera: high, ~60 degree look-down that follows the gust ----
const camPos = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const focus2 = new THREE.Vector2(SPOTS.start.x, SPOTS.start.z);
const CAM_PITCH = THREE.MathUtils.degToRad(58);
const CAM_DIST = 36;
const camParam = params.get('cam');
const gust = new Gust(renderer.domElement);
const LIMIT = 150;

// ?demo: a scripted gust that loops around the view (screenshots / attract mode)
if (params.has('demo')) {
  gust.script = (t) => {
    const a = t * 0.55;
    return [focus2.x + Math.sin(a) * 9, focus2.y + Math.sin(a * 2) * 5 + 2, Math.sin(t * 0.9) > 0.35];
  };
}

function placeCamera(dt: number) {
  if (camParam) {
    const v = camParam.split(',').map(Number);
    camPos.set(v[0], v[1], v[2]);
    camTarget.set(v[3], v[4], v[5]);
    focus2.set(v[3], v[5]);
  } else {
    // follow the gust lazily, only once it strays beyond a calm dead-zone
    const dx = gust.pos.x - focus2.x, dz = gust.pos.y - focus2.y;
    const d = Math.hypot(dx, dz), dead = 7;
    if (d > dead) {
      const k = 1 - Math.exp(-dt * 0.9);
      focus2.x += (dx / d) * (d - dead) * k;
      focus2.y += (dz / d) * (d - dead) * k;
    }
    focus2.x = THREE.MathUtils.clamp(focus2.x, -LIMIT, LIMIT);
    focus2.y = THREE.MathUtils.clamp(focus2.y, -LIMIT * 1.3, LIMIT);
    // smooth camera: eases toward its ideal spot so motion never jerks
    const ideal = new THREE.Vector3(focus2.x, Math.sin(CAM_PITCH) * CAM_DIST, focus2.y + Math.cos(CAM_PITCH) * CAM_DIST);
    if (camPos.lengthSq() === 0) camPos.copy(ideal);
    camPos.lerp(ideal, 1 - Math.exp(-dt * 3));
    camTarget.set(camPos.x, 0, camPos.z - Math.cos(CAM_PITCH) * CAM_DIST);
  }
  camera.position.copy(camPos);
  camera.lookAt(camTarget);
}

function setQuality(q: QualityLevel) {
  quality = q;
  try { localStorage.setItem('wind.q', q); } catch { /* ignore */ }
  scene.remove(grass.mesh);
  grass.mesh.geometry.dispose();
  grass.material.dispose();
  grass = createGrass(shared, QUALITY[q].blades, QUALITY[q].tile);
  scene.add(grass.mesh);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[q].dpr));
  post.composer.dispose();
  post = createPost(renderer, scene, camera, q, useKuwahara(q), noiseTex);
  post.setSize(window.innerWidth, window.innerHeight);
  qBtn.textContent = q;
}
const qBtn = document.getElementById('quality') as HTMLButtonElement;
qBtn.textContent = quality;
const order: QualityLevel[] = ['low', 'medium', 'high'];
const cycle = () => setQuality(order[(order.indexOf(quality) + 1) % order.length]);
qBtn.addEventListener('click', cycle);
window.addEventListener('keydown', (e) => { if (e.key === 'q' || e.key === 'Q') cycle(); });

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  post.setSize(window.innerWidth, window.innerHeight);
});

// fish under the duckweed: wander open water, scatter from the gust
const fish = new FishSchool((x, z) => -heightAt(x, z));

// ---- loop ----
const fixedTime = params.has('t') ? Number(params.get('t')) : null;
const timer = new THREE.Timer();
let frames = 0;
let simTime = fixedTime ?? 0;
const segA = new THREE.Vector2(), segB = new THREE.Vector2();

function step(dt: number, t: number) {
  shared.uTime.value = t;
  gust.update(dt, t, camera, focus2);
  placeCamera(dt);
  segA.copy(gust.prev); segB.copy(gust.pos);
  trail.update(renderer, focus2, segA, segB, gust.vel, params.has('notrail') ? 0 : gust.strength, gust.radius, dt, t);
  shared.tTrail.value = trail.texture;
  shared.uTrailCenter.value.copy(trail.center);
  fish.update(dt, t, focus2, gust.pos, gust.strength, gust.radius);
  water.material.uniforms.uFishCount.value = fish.write(water.material.uniforms.uFishA.value, water.material.uniforms.uFishB.value);
}

// ?sim=N pre-runs N simulation steps (deterministic) before the first frame
const prewarm = Number(params.get('sim') ?? 0);
for (let i = 0; i < prewarm; i++) { simTime += 1 / 30; step(1 / 30, simTime); }

function frame() {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  if (fixedTime === null) simTime += dt;
  step(fixedTime === null ? dt : 0, simTime);
  // grass, rays and mist tiles follow the focus point
  grass.material.uniforms.uGrassCenter.value.copy(focus2);
  rays.material.uniforms.uCenter.value.copy(focus2);
  mist.setFocus(focus2.x, focus2.y);
  terrain.material.uniforms.uGrassCenter.value.copy(focus2);
  terrain.material.uniforms.uGrassRadius.value = QUALITY[quality].tile * 0.5;
  if (params.has('nopost')) renderer.render(scene, camera); else post.composer.render();
  frames++;
  (window as unknown as { __frames: number }).__frames = frames;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
