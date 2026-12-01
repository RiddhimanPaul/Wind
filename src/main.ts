import * as THREE from 'three';
import { createShared } from './gfx/common';
import { makeNoiseTexture } from './gfx/noise';
import { createPost, QualityLevel } from './gfx/post';
import { bakeGround, makeHeightSampler } from './world/terrainData';
import { createSky } from './world/sky';
import { createMist, createRays } from './world/atmosphere';
import { SPOTS } from './world/layout';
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
let quality = (params.get('q') as QualityLevel) || (savedQ as QualityLevel) || 'high';
if (!QUALITY[quality]) quality = 'high';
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
const blankTrail = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
blankTrail.needsUpdate = true;
const shared = createShared(noiseTex, ground.texture, ground.masks, ground.res, blankTrail);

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

let grass = createGrass(shared, QUALITY[quality].blades, QUALITY[quality].tile);
scene.add(grass.mesh);

let post = createPost(renderer, scene, camera, quality, useKuwahara(quality), noiseTex);
post.setSize(window.innerWidth, window.innerHeight);

// ---- camera: high, ~60 degree look-down that follows a focus point ----
// (Step 2 hands the focus point to the player's gust.)
const camPos = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const focus = new THREE.Vector3(SPOTS.start.x, 0, SPOTS.start.z);
const focus2 = new THREE.Vector2();
const CAM_PITCH = THREE.MathUtils.degToRad(58);
const CAM_DIST = 30;
const camParam = params.get('cam');
function placeCamera(t: number) {
  if (camParam) {
    const v = camParam.split(',').map(Number);
    camPos.set(v[0], v[1], v[2]);
    camTarget.set(v[3], v[4], v[5]);
    focus.set(v[3], 0, v[5]);
  } else {
    const fz = SPOTS.start.z - t * 0.4;
    focus.set(SPOTS.start.x + Math.sin(t * 0.05) * 3, 0, fz);
    const heading = -Math.PI / 2 + Math.sin(t * 0.03) * 0.1; // looking north (-z)
    const fx = Math.cos(heading), fzd = Math.sin(heading);
    camTarget.copy(focus);
    camPos.set(focus.x - fx * Math.cos(CAM_PITCH) * CAM_DIST, Math.sin(CAM_PITCH) * CAM_DIST, focus.z - fzd * Math.cos(CAM_PITCH) * CAM_DIST);
  }
  focus2.set(focus.x, focus.z);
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

// ---- loop ----
const fixedTime = params.has('t') ? Number(params.get('t')) : null;
const timer = new THREE.Timer();
let frames = 0;
function frame() {
  timer.update();
  const t = fixedTime ?? timer.getElapsed();
  shared.uTime.value = t;
  placeCamera(t);
  // grass, rays and mist tiles follow the focus point
  const gc = focus2.clone();
  grass.material.uniforms.uGrassCenter.value.copy(gc);
  rays.material.uniforms.uCenter.value.copy(focus2);
  mist.setFocus(focus2.x, focus2.y);
  terrain.material.uniforms.uGrassCenter.value.copy(gc);
  terrain.material.uniforms.uGrassRadius.value = QUALITY[quality].tile * 0.5;
  if (params.has('nopost')) renderer.render(scene, camera); else post.composer.render();
  frames++;
  (window as unknown as { __frames: number }).__frames = frames;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
