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
import { Level, GameEvent } from './game/level';
import { createBoat } from './game/boat';
import { createTiger } from './game/tiger';
import { createMistBank } from './world/atmosphere';
import { Ambience } from './audio';
import { createCrocs, createSnags, createFireflies } from './game/creatures';
import { createBirds } from './game/birds';
import { UI } from './game/ui';
import { createMarkers, createWindStreaks, createImpacts } from './game/markers';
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
const CAM_DIST = 46;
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
    // follow the boat with a little look-ahead; frame whatever needs the wind
    if (!level.ending) {
      const bp = level.boatPos(), rt = level.routeTangent();
      let fx = bp.x + rt.x * 6 + level.vel.x * 0.8, fz = bp.z + rt.z * 6 + level.vel.y * 0.8;
      const obj = level.objective();
      let wantDist = CAM_DIST;
      const stalking = level.tiger === 'stalk' || level.tiger === 'crouch' || level.tiger === 'distracted' || level.tiger === 'retreat';
      if (stalking) {
        fx = (bp.x * 2 + level.tigerPos.x + SPOTS.rustle.x) / 4; fz = (bp.z * 2 + level.tigerPos.z + SPOTS.rustle.z) / 4 - 2;
        wantDist = 54;
      } else if (obj?.ring) {
        fx = THREE.MathUtils.lerp(fx, obj.ring.x, 0.45); fz = THREE.MathUtils.lerp(fz, obj.ring.z, 0.45);
      }
      camDist += (wantDist - camDist) * (1 - Math.exp(-dt * 0.8));
      const k = 1 - Math.exp(-dt * 1.4);
      focus2.x += (fx - focus2.x) * k;
      focus2.y += (fz - focus2.y) * k;
    }
    focus2.x = THREE.MathUtils.clamp(focus2.x, -LIMIT, LIMIT);
    focus2.y = THREE.MathUtils.clamp(focus2.y, -LIMIT * 1.3, LIMIT);
    const ideal = new THREE.Vector3(focus2.x, Math.sin(CAM_PITCH) * camDist, focus2.y + Math.cos(CAM_PITCH) * camDist);
    if (camPos.lengthSq() === 0) camPos.copy(ideal);
    camPos.lerp(ideal, 1 - Math.exp(-dt * 3));
    camTarget.set(camPos.x, 0, camPos.z - Math.cos(CAM_PITCH) * camDist);
  }
  camera.position.copy(camPos);
  // a short shake when the boat takes a hit
  const sh = level.shake * 0.35;
  camera.position.x += Math.sin(shakeT * 47) * sh; camera.position.z += Math.cos(shakeT * 39) * sh;
  camera.lookAt(camTarget);
}
let shakeT = 0;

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

// ---- level: sail the boatman home past weed, mist, snags, crocodiles and a tiger ----
const route = new Route();
const level = new Level(route, heightAt);
const boat = createBoat(shared);
scene.add(boat.group);
const tiger = createTiger(shared);
scene.add(tiger.group);
const crocs = createCrocs(shared, level.crocs.length);
scene.add(crocs.group);
const snags = createSnags(shared, level.snags);
scene.add(snags.mesh);
const fireflies = createFireflies(level.fireflies.length);
scene.add(fireflies.group);
// birds in the far-side tree: they burst out when it's shaken
const birds = createBirds(shared);
scene.add(birds.mesh);
let trickleT = 0;
const CROWN_Y = 9.5;
const mistBank = createMistBank(shared, SPOTS.mistBank.x, SPOTS.mistBank.z, SPOTS.mistBank.r);
scene.add(mistBank.group);
const audio = new Ambience();
renderer.domElement.addEventListener('pointerdown', () => audio.start());
const skipIntro = params.has('at') || params.has('autoplay') || params.has('view') || params.has('demo') || params.has('cam');
const ui = new UI(() => { level.started = true; audio.start(); }, !skipIntro, level.fireflies.length);
const markers = createMarkers();
scene.add(markers.group);
const streaks = createWindStreaks();
scene.add(streaks.group);
const impacts = createImpacts();
scene.add(impacts.group);
let lastHitN = 0;
const SUCCESS: Partial<Record<GameEvent, string>> = {
  plug: 'The channel is open.', mist: 'The banks emerge from the mist.',
  tiger: 'Past the tiger.', home: 'Open water. Home at last.', checkpoint: '',
};
window.addEventListener('keydown', (e) => { if (e.key === 'm' || e.key === 'M') audio.setMuted(!audio.muted); });
const endEl = document.getElementById('end') as HTMLDivElement;

// ?at=plug|mist|tiger|end jumps to a checkpoint (debug / screenshots)
const at = params.get('at');
if (skipIntro) level.started = true;
if (at) {
  const cp: Record<string, number> = { plug: 1, mist: 2, winding: 3, tiger: 3, end: 4 };
  const i = cp[at] ?? 0;
  level.checkpoint = i;
  if (at === 'tiger') { const s = level.sTigerA - 8; const p = route.point(s); level.boat.set(p.x, p.z); level.s = s; }
  else if (at === 'end') { const p = route.point(level.sEnd - 3); level.boat.set(p.x, p.z); level.s = level.sEnd - 3; }
  else { const p = route.point(level.checkpoints[i]); level.boat.set(p.x, p.z); level.s = level.checkpoints[i]; }
  if (i >= 2) { level.done.plug = true; level.plugCleared = 1; }
  if (i >= 3) { level.done.mist = true; level.mist = 0; }
  if (at === 'end') { level.done.tiger = true; level.tiger = 'gone'; }
  const t = route.tangent(level.s); level.heading = Math.atan2(t.x, t.z);
}
{
  const p = level.boatPos();
  focus2.set(p.x, p.z - 6);
}
// ?autoplay: a scripted player that actually sails (used for automated play-throughs)
if (params.has('autoplay')) {
  const tmp = new THREE.Vector3();
  gust.script = (t) => {
    const b = level.boat;
    const wob = (r: number) => [Math.sin(t * 2.1) * r, Math.cos(t * 1.7) * r] as const;
    const hunting = level.crocs.find((c) => c.state === 'hunt' && Math.hypot(c.pos.x - b.x, c.pos.y - b.y) < 9);
    if (hunting) return [hunting.pos.x + Math.sin(t * 9) * 4, hunting.pos.y + Math.cos(t * 9) * 1.5, false];
    if (!level.done.plug && level.s > level.sPlug - 22) { return [SPOTS.plug.x + Math.sin(t * 6) * 5, SPOTS.plug.z + Math.cos(t * 5) * 3, false]; }
    if (!level.done.mist && level.s > level.sMist - 26) { return [SPOTS.mistBank.x + Math.sin(t * 6) * 8, SPOTS.mistBank.z + Math.cos(t * 5) * 6, false]; }
    if (!params.has('ignoretiger') && (level.tiger === 'stalk' || level.tiger === 'crouch') && level.rustleCooldown <= 0 && (t % 4) < 1.6) { return [SPOTS.rustle.x + Math.sin(t * 7) * 3, SPOTS.rustle.z + Math.cos(t * 6) * 2, false]; }
    // push: stand behind the boat, opposite to a point further along the route
    route.point(Math.min(level.s + 7, route.length), tmp);
    // look ahead: sidestep any snag near the line to the next waypoint
    for (const sn of level.snags) {
      const lx = tmp.x - b.x, lz = tmp.z - b.y, ll = Math.hypot(lx, lz) || 1;
      const t = THREE.MathUtils.clamp(((sn.x - b.x) * lx + (sn.z - b.y) * lz) / (ll * ll), 0, 1);
      const cx = b.x + lx * t - sn.x, cz = b.y + lz * t - sn.z, cd = Math.hypot(cx, cz);
      if (cd < sn.r + 2.4) { tmp.x += (cx / (cd || 1)) * (sn.r + 2.8 - cd); tmp.z += (cz / (cd || 1)) * (sn.r + 2.8 - cd); }
    }
    return [tmp.x, tmp.z, true]; // point where to go
  };
}
(window as unknown as { __level: Level }).__level = level;
(window as unknown as { __heightAt: typeof heightAt; __gust: Gust }).__heightAt = heightAt;
(window as unknown as { __gust: Gust }).__gust = gust;
if (params.has('birds')) window.setTimeout(() => level.events.push('scatter'), 0);
(window as unknown as { __stepOnly: (dt: number, t: number) => void }).__stepOnly = (dt, t) => { gust.update(dt, t, camera, focus2); placeCamera(dt); updateLevel(dt, t); };

const bow = new THREE.Vector2(), stern = new THREE.Vector2();
const bPos = new THREE.Vector3(), bTan = new THREE.Vector3();
let camDist = CAM_DIST;
const endFocus = new THREE.Vector2();
let summaryShown = false;

function updateLevel(dt: number, t: number) {
  shakeT += dt;
  level.update(dt, gust);
  level.boatPos(bPos); level.boatTangent(bTan);
  const speed = level.vel.length();
  boat.pose(bPos, bTan, t, level.poling, level.mood);
  boat.setLantern(level.respawnT > 0 ? 0 : (level.hull / 3) * (level.invuln > 0 ? 0.5 + 0.5 * Math.sin(t * 30) : 1));
  bow.set(bPos.x + bTan.x * 2.6, bPos.z + bTan.z * 2.6);
  stern.set(bPos.x - bTan.x * 2.8, bPos.z - bTan.z * 2.8);
  trail.setBoat(bow, stern, 0.6 + Math.min(speed, 3) * 0.12);

  const wu = water.material.uniforms;
  wu.uPlug.value.set(SPOTS.plug.x, SPOTS.plug.z, SPOTS.plug.r, 1 - THREE.MathUtils.smoothstep(level.plugCleared, 0, 1));
  wu.uHint.value.w = 0;
  mistBank.amount = level.mist;
  const pools = shared.uPools.value;
  pools[0].set(SPOTS.tigerPool.x, SPOTS.tigerPool.z, SPOTS.tigerPool.r, 1);
  pools[1].set(SPOTS.mistBank.x, SPOTS.mistBank.z - 6, 11, level.done.mist ? Math.min(1, pools[1].w + dt * 0.4) : 0);
  pools[2].set(SPOTS.endPool.x, SPOTS.endPool.z, SPOTS.endPool.r, level.ending ? Math.min(1, pools[2].w + dt * 0.3) : 0);

  // tiger: stalks the bank; leaps in an arc when it pounces
  tiger.group.visible = level.tigerOpacity > 0.01;
  const jump = Math.sin(level.tigerJump * Math.PI) * 2.2;
  tiger.group.position.set(level.tigerPos.x, Math.max(heightAt(level.tigerPos.x, level.tigerPos.z), 0) - 0.05 + jump, level.tigerPos.z);
  tiger.group.rotation.y = level.tigerYaw;
  tiger.group.rotation.z = level.tiger === 'pounce' ? Math.cos(level.tigerJump * Math.PI) * 0.35 : 0;
  tiger.group.scale.y = level.tiger === 'crouch' ? 0.82 : 1;
  const tu = tiger.material.uniforms;
  tu.uOpacity.value = level.tigerOpacity;
  tu.uWalk.value = level.tigerWalk; tu.uWalkAmt.value = level.tigerWalkAmt;
  tu.uHeadYaw.value = level.headYaw; tu.uHeadPitch.value = level.headPitch;
  const lu = mangroves.leafMaterial.uniforms;
  const tigerActive = level.tiger === 'stalk' || level.tiger === 'crouch' || level.tiger === 'retreat' || level.tiger === 'distracted';
  lu.uRustlePos.value.set(SPOTS.rustle.x, SPOTS.rustle.z, 9);
  lu.uRustle.value = tigerActive ? 0.2 + level.rustleNow * 1.6 : 0;
  lu.uLeafHint.value = tigerActive && level.rustleCooldown <= 0 ? 1 : 0;
  crocs.update(level.crocs);
  // a few birds startle out while the tree is being shaken
  trickleT -= dt;
  if (level.rustleNow > 0.3 && trickleT <= 0) {
    trickleT = 0.35;
    birds.burst(SPOTS.rustle.x, CROWN_Y, SPOTS.rustle.z, 5, 2, new THREE.Vector2(-0.3, 0.9).normalize());
    audio.flutter(3);
  }
  birds.update(dt);
  if (level.lastHit.n !== lastHitN) { lastHitN = level.lastHit.n; impacts.hit(level.lastHit.x, level.lastHit.z); }
  impacts.update(dt);
  trail.setWakes(level.crocs.slice(0, 4).map((c) => new THREE.Vector4(c.pos.x, c.pos.y, c.yaw, c.state === 'hunt' ? 1 : c.state === 'lurk' ? 0.15 : 0)));
  // canopy cut-away centred on the boat's spot on screen
  {
    const sp = bPos.clone().setY(1).project(camera);
    const w = renderer.domElement.width, h = renderer.domElement.height;
    mangroves.leafMaterial.uniforms.uCut.value.set((sp.x * 0.5 + 0.5) * w, (sp.y * 0.5 + 0.5) * h, Math.min(w, h) * 0.3);
  }
  const lantern = new THREE.Vector3(bPos.x, 1.0, bPos.z);
  fireflies.update(level.fireflies, t, lantern);

  // ending: dawn opens up, camera pulls back, a summary of the run
  const dawn = level.ending ? THREE.MathUtils.smoothstep(level.endT, 0, 9) : 0;
  shared.uDawn.value = dawn;
  if (level.ending) {
    endFocus.set(SPOTS.endPool.x * 0.65 + bPos.x * 0.35, SPOTS.endPool.z * 0.65 + bPos.z * 0.35 + 4);
    focus2.lerp(endFocus, 1 - Math.exp(-dt * 0.5));
    camDist += (64 - camDist) * (1 - Math.exp(-dt * 0.25));
    endEl.style.opacity = '0';
    if (level.endT > 14 && !summaryShown) {
      summaryShown = true;
      ui.summary({ fireflies: level.collected, total: level.fireflies.length, time: level.time, flames: level.hull, retries: level.respawns }, () => location.reload());
    }
  }
  const tension = level.tigerOpacity * (tigerActive ? 1 : 0.3) + (level.crocs.some((c) => c.state === 'hunt') ? 0.5 : 0);
  audio.update(gust.strength, Math.min(1, tension), dawn);

  // ---- feedback + guidance ----
  for (const ev of level.events) {
    const line = SUCCESS[ev];
    if (line) { ui.success(line); audio.chime(ev === 'home' ? 2 : 1); }
    if (ev === 'hit') audio.thud();
    if (ev === 'croc') audio.splash(1);
    if (ev === 'crocDive') audio.splash(0.6);
    if (ev === 'pounce') audio.growl();
    if (ev === 'firefly') audio.ding();
    if (ev === 'scatter') {
      // the whole flock explodes out of the canopy, away from the tiger
      // they wheel out over the channel toward the viewer (rising toward the camera)
      const away = new THREE.Vector2(-0.45, 0.9).normalize();
      birds.burst(SPOTS.rustle.x, CROWN_Y, SPOTS.rustle.z, 5, 36, away);
      audio.flutter(26);
    }
  }
  level.events.length = 0;
  const obj = level.objective();
  ui.caption(obj ? obj.text : '');
  ui.status(level.hull, level.collected, level.started && !level.ending);
  ui.tick(dt);
  // gentle "this way" arrows when the boat has stalled with nothing else to do
  let chev: { points: THREE.Vector3[]; tangents: THREE.Vector3[] } | null = null;
  if (level.started && !level.ending && speed < 0.5 && !obj?.ring) {
    chev = { points: [], tangents: [] };
    for (let i = 0; i < 4; i++) { const s2 = level.s + 5 + i * 2.6; chev.points.push(route.point(s2)); chev.tangents.push(route.tangent(s2)); }
  }
  const ring = obj?.ring;
  markers.update(dt, t, {
    target: ring ? { x: ring.x, y: ring.y ?? Math.max(heightAt(ring.x, ring.z), 0), z: ring.z, r: ring.r, progress: ring.progress } : null,
    chevrons: chev,
    gust: { x: gust.pos.x, z: gust.pos.y, r: gust.radius, strength: gust.strength, visible: level.started && !level.ending },
  });
  streaks.update(dt, t, gust.pos.x, gust.pos.y, gust.strength, level.started && !level.ending && !params.has('view'));
  // ?view=tiger|boat: model viewer — pose the model side-on in a light pool
  const view = params.get('view');
  if (view) {
    const vp = new THREE.Vector3(SPOTS.tigerPool.x, heightAt(SPOTS.tigerPool.x, SPOTS.tigerPool.z) - 0.05, SPOTS.tigerPool.z);
    shared.uPools.value[0].set(vp.x, vp.z, 9, 1);
    if (view === 'tiger') {
      tiger.group.visible = true; tiger.group.position.copy(vp); tiger.group.rotation.set(0, Math.PI, 0); tiger.group.scale.y = 1;
      tu.uOpacity.value = 1; tu.uWalkAmt.value = Number(params.get('walk') ?? 0); tu.uWalk.value = t * 3;
      tu.uHeadYaw.value = 0; tu.uHeadPitch.value = 0;
    } else {
      const wp = route.point(level.sTigerA);
      shared.uPools.value[0].set(wp.x, wp.z, 9, 1);
      boat.group.position.set(wp.x, -0.2, wp.z); boat.group.rotation.set(0, Math.PI * 0.5, 0);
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
