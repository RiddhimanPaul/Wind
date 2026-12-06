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
import { Route } from './game/route';
import { Level } from './game/level';
import { createBoat } from './game/boat';
import { createTiger } from './game/tiger';
import { createMistBank } from './world/atmosphere';
import { Ambience } from './audio';
import { UI } from './game/ui';
import { createMarkers } from './game/markers';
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
const trees = placeTrees(heightAt, 64,
  [{ x: SPOTS.rustle.x, z: SPOTS.rustle.z, r: 7 }],
  [{ x: SPOTS.tigerPool.x, z: SPOTS.tigerPool.z + 4, r: 11 }, { x: SPOTS.endPool.x, z: SPOTS.endPool.z + 5, r: 14 }]);
trees.slice(0, MAX_TREES).forEach((t, i) => shared.uTrees.value[i].set(t.x, t.z, t.r, t.h + 1.5));
shared.uTreeCount.value = Math.min(trees.length, MAX_TREES);
const mangroves = createMangroves(shared, heightAt, trees);
scene.add(mangroves.group);

let grass = createGrass(shared, QUALITY[quality].blades, QUALITY[quality].tile);
if (!params.has('view')) scene.add(grass.mesh);

let post = createPost(renderer, scene, camera, quality, useKuwahara(quality), noiseTex);
post.setSize(window.innerWidth, window.innerHeight);

// ---- camera: high, ~60 degree look-down that follows the gust ----
const camPos = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const focus2 = new THREE.Vector2(SPOTS.start.x, SPOTS.start.z);
const CAM_PITCH = THREE.MathUtils.degToRad(58);
const CAM_DIST = 42;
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
    // follow the boat, leaning toward whatever needs the wind right now
    if (!level.ending) {
      const bp = level.boatPos(), bt = level.boatTangent();
      let fx = bp.x + bt.x * 7, fz = bp.z + bt.z * 7;
      const obj = level.objective();
      if (obj && !obj.onBoat) { fx = THREE.MathUtils.lerp(bp.x, obj.x, 0.5); fz = THREE.MathUtils.lerp(bp.z, obj.z, 0.5); }
      if (obj?.id === 3) { // tiger: frame the boat, the tiger and the tree to rustle together
        fx = (bp.x + level.tigerPos.x + obj.x) / 3; fz = (bp.z + level.tigerPos.z + obj.z) / 3 - 3;
      }
      const wantDist = obj?.id === 3 ? 56 : CAM_DIST;
      camDist += (wantDist - camDist) * (1 - Math.exp(-dt * 0.8));
      const k = 1 - Math.exp(-dt * 0.9);
      focus2.x += (fx - focus2.x) * k;
      focus2.y += (fz - focus2.y) * k;
    }
    focus2.x = THREE.MathUtils.clamp(focus2.x, -LIMIT, LIMIT);
    focus2.y = THREE.MathUtils.clamp(focus2.y, -LIMIT * 1.3, LIMIT);
    // smooth camera: eases toward its ideal spot so motion never jerks
    const ideal = new THREE.Vector3(focus2.x, Math.sin(CAM_PITCH) * camDist, focus2.y + Math.cos(CAM_PITCH) * camDist);
    if (camPos.lengthSq() === 0) camPos.copy(ideal);
    camPos.lerp(ideal, 1 - Math.exp(-dt * 3));
    camTarget.set(camPos.x, 0, camPos.z - Math.cos(CAM_PITCH) * camDist);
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

// ---- level: the boat, the four goals, the tiger and the ending ----
const route = new Route();
const level = new Level(route);
const boat = createBoat(shared);
scene.add(boat.group);
const tiger = createTiger(shared);
scene.add(tiger.group);
const mistBank = createMistBank(shared, SPOTS.mistBank.x, SPOTS.mistBank.z, SPOTS.mistBank.r);
scene.add(mistBank.group);
const audio = new Ambience();
renderer.domElement.addEventListener('pointerdown', () => audio.start());
// guidance: intro card, captions, progress pips, world markers
const skipIntro = params.has('at') || params.has('autoplay') || params.has('view') || params.has('demo') || params.has('cam');
const ui = new UI(() => { level.started = true; audio.start(); hintT = 0; }, !skipIntro);
const markers = createMarkers();
scene.add(markers.group);
let hintT = -1; // seconds since start; the controls hint shows for a while
let gustTime = 0;
const SUCCESS: Record<string, string> = {
  plug: 'The channel is clear.', mist: 'The way home is revealed.', winding: 'Through the bends.',
  tiger: 'The tiger slips away into the trees.', home: 'Open water. Home at last.',
};
window.addEventListener('keydown', (e) => { if (e.key === 'm' || e.key === 'M') audio.setMuted(!audio.muted); });
const endEl = document.getElementById('end') as HTMLDivElement;

// ?at=plug|mist|winding|tiger|end jumps straight to a goal (debug / screenshots)
const at = params.get('at');
if (skipIntro) level.started = true;
if (at) {
  const jump: Record<string, number> = {
    plug: level.sPlugStop - 2, mist: level.sMistStop - 2, winding: level.sWindA + 3, tiger: Math.max(level.sWindB + 0.5, level.sTigerStop - 3), end: level.sEnd - 1,
  };
  level.s = jump[at] ?? 0;
  if (at !== 'plug') { level.done.plug = true; level.plugCleared = 1; }
  if (at === 'winding' || at === 'tiger' || at === 'end') { level.done.mist = true; level.mist = 0; }
  if (at === 'tiger' || at === 'end') level.done.winding = true;
  if (at === 'end') { level.done.tiger = true; level.tiger = 'gone'; }
}
{
  const p = level.boatPos();
  focus2.set(p.x, p.z - 6);
}
// ?autoplay: a scripted "player" that goes after whatever the boat is waiting for
if (params.has('autoplay')) {
  const tmp = new THREE.Vector3(), tan = new THREE.Vector3();
  gust.script = (t) => {
    level.boatPos(tmp); level.boatTangent(tan);
    const wob = (r: number) => [Math.sin(t * 2.1) * r, Math.cos(t * 1.7) * r] as const;
    if (!level.done.plug && level.s >= level.sPlugStop - 3) { const [a, b] = wob(5); return [SPOTS.plug.x + a, SPOTS.plug.z + b, true]; }
    if (!level.done.mist && level.s >= level.sMistStop - 3) { const [a, b] = wob(8); return [SPOTS.mistBank.x + a, SPOTS.mistBank.z + b, true]; }
    if (level.tiger === 'watch') { const [a, b] = wob(2.5); return [SPOTS.rustle.x + a, SPOTS.rustle.z + b, true]; }
    if (level.s > level.sWindA && level.s < level.sWindB) {
      // blow on the boat
      const [a, b] = wob(1.5);
      return [tmp.x + a, tmp.z + b, true];
    }
    return [tmp.x + 6, tmp.z - 4, false];
  };
}
(window as unknown as { __level: Level }).__level = level;
// logic-only stepping for automated flow tests
(window as unknown as { __stepOnly: (dt: number, t: number) => void }).__stepOnly = (dt, t) => { gust.update(dt, t, camera, focus2); placeCamera(dt); updateLevel(dt, t); };

const bow = new THREE.Vector2(), stern = new THREE.Vector2();
const bPos = new THREE.Vector3(), bTan = new THREE.Vector3();
let camDist = CAM_DIST;
const endFocus = new THREE.Vector2();

function updateLevel(dt: number, t: number) {
  level.update(dt, gust);
  level.boatPos(bPos); level.boatTangent(bTan);
  boat.pose(bPos, bTan, t, level.poling * Math.min(1, level.speed + 0.2), level.mood);
  bow.set(bPos.x + bTan.x * 2.4, bPos.z + bTan.z * 2.4);
  stern.set(bPos.x - bTan.x * 2.6, bPos.z - bTan.z * 2.6);
  trail.setBoat(bow, stern, level.speed > 0.05 ? 0.75 : 0.55);

  // goal 1: the plug thins as it's cleared; shimmer once the boat is waiting
  const wu = water.material.uniforms;
  wu.uPlug.value.set(SPOTS.plug.x, SPOTS.plug.z, SPOTS.plug.r, 1 - THREE.MathUtils.smoothstep(level.plugCleared, 0, 1));
  const hintK = THREE.MathUtils.smoothstep(level.waitT, 2.5, 5);
  if (!level.done.plug && level.s >= level.sPlugStop - 1) wu.uHint.value.set(SPOTS.plug.x, SPOTS.plug.z, SPOTS.plug.r, hintK);
  else if (level.s > level.sWindA && level.s < level.sWindB && level.speed < 0.35) wu.uHint.value.set(bPos.x - bTan.x * 5, bPos.z - bTan.z * 5, 4, hintK);
  else wu.uHint.value.w *= Math.exp(-dt * 2);
  // goal 2: mist bank burns off; a pool of light then opens up the way ahead
  mistBank.amount = level.mist;
  const pools = shared.uPools.value;
  pools[0].set(SPOTS.tigerPool.x, SPOTS.tigerPool.z, SPOTS.tigerPool.r, 1);
  pools[1].set(SPOTS.mistBank.x, SPOTS.mistBank.z - 6, 11, level.done.mist ? Math.min(1, pools[1].w + dt * 0.4) : 0);
  pools[2].set(SPOTS.endPool.x, SPOTS.endPool.z, SPOTS.endPool.r, level.ending ? Math.min(1, pools[2].w + dt * 0.3) : 0);
  // goal 4: tiger + rustling far-side tree
  tiger.group.visible = level.tigerOpacity > 0.01;
  tiger.group.position.set(level.tigerPos.x, heightAt(level.tigerPos.x, level.tigerPos.z) - 0.05, level.tigerPos.z);
  tiger.group.rotation.y = level.tigerYaw;
  const tu = tiger.material.uniforms;
  tu.uOpacity.value = level.tigerOpacity;
  tu.uWalk.value = level.tigerWalk; tu.uWalkAmt.value = level.tigerWalkAmt;
  tu.uHeadYaw.value = level.headYaw; tu.uHeadPitch.value = level.headPitch;
  const lu = mangroves.leafMaterial.uniforms;
  lu.uRustlePos.value.set(SPOTS.rustle.x, SPOTS.rustle.z, 9);
  lu.uRustle.value = 0.25 + level.rustleNow * 1.6;
  lu.uRustle.value *= level.tiger === 'watch' || level.tiger === 'distracted' ? 1 : 0;
  lu.uLeafHint.value = level.tiger === 'watch' ? THREE.MathUtils.smoothstep(level.waitT, 2, 5) : 0;

  // ending: dawn opens up, camera pulls back, a soft title
  const dawn = level.ending ? THREE.MathUtils.smoothstep(level.endT, 0, 9) : 0;
  shared.uDawn.value = dawn;
  if (level.ending) {
    endFocus.set(SPOTS.endPool.x * 0.65 + bPos.x * 0.35, SPOTS.endPool.z * 0.65 + bPos.z * 0.35 + 4);
    focus2.lerp(endFocus, 1 - Math.exp(-dt * 0.5));
    camDist += (64 - camDist) * (1 - Math.exp(-dt * 0.25));
    endEl.style.opacity = String(THREE.MathUtils.smoothstep(level.endT, 15, 19));
  }
  const tigerNear = level.tigerOpacity * (level.tiger === 'watch' || level.tiger === 'enter' || level.tiger === 'distracted' ? 1 : 0.4);
  audio.update(gust.strength, tigerNear, dawn);

  // ---- guidance ----
  const obj = level.objective();
  ui.caption(obj ? obj.text : (level.started && !level.ending && level.s < 30 ? 'Guide the boatman home. Follow the channel north.' : ''));
  for (const ev of level.events) { ui.success(SUCCESS[ev]); audio.chime(ev === 'home' ? 2 : 1); }
  level.events.length = 0;
  ui.progress([level.done.plug, level.done.mist, level.done.winding, level.done.tiger], level.goalIndex, level.started && !level.ending);
  if (hintT >= 0) {
    hintT += dt;
    if (gust.strength > 0.3) gustTime += dt;
    ui.showHint(hintT > 1.5 && hintT < 20 && gustTime < 4);
  }
  ui.tick(dt);
  let chev: { points: THREE.Vector3[]; tangents: THREE.Vector3[] } | null = null;
  if (obj?.onBoat) {
    chev = { points: [], tangents: [] };
    for (let i = 0; i < 4; i++) { const s2 = level.s + 5 + i * 2.6; chev.points.push(route.point(s2)); chev.tangents.push(route.tangent(s2)); }
  }
  const groundY = obj ? (obj.y ?? Math.max(heightAt(obj.x, obj.z), 0)) : 0;
  markers.update(dt, t, {
    target: obj ? { x: obj.x, y: groundY, z: obj.z, r: obj.r, progress: obj.progress } : null,
    chevrons: chev,
    gust: { x: gust.pos.x, z: gust.pos.y, r: gust.radius, strength: gust.strength, visible: level.started && !level.ending },
  });
  // ?view=tiger|boat: model viewer — pose the model side-on in a light pool
  const view = params.get('view');
  if (view) {
    const vp = new THREE.Vector3(SPOTS.tigerPool.x, heightAt(SPOTS.tigerPool.x, SPOTS.tigerPool.z) - 0.05, SPOTS.tigerPool.z);
    shared.uPools.value[0].set(vp.x, vp.z, 9, 1);
    if (view === 'tiger') {
      tiger.group.visible = true; tiger.group.position.copy(vp); tiger.group.rotation.y = Math.PI;
      tu.uOpacity.value = 1; tu.uWalkAmt.value = Number(params.get('walk') ?? 0); tu.uWalk.value = t * 3;
      tu.uHeadYaw.value = 0; tu.uHeadPitch.value = 0;
    } else {
      const wp = route.point(level.sTigerStop);
      shared.uPools.value[0].set(wp.x, wp.z, 9, 1);
      boat.group.position.set(wp.x, -0.2, wp.z); boat.group.rotation.set(0, Math.PI * 0.5, 0);
      (window as unknown as { __boatAt: number[] }).__boatAt = [wp.x, wp.z];
    }
  }
}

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
  updateLevel(dt, t);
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
