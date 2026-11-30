import * as THREE from 'three';
import { createShared } from './gfx/common';
import { makeNoiseTexture } from './gfx/noise';
import { createPost, QualityLevel } from './gfx/post';
import { bakeGround, makeHeightSampler } from './world/terrainData';
import { createSky } from './world/sky';
import { createTerrain } from './world/terrain';
import { createGrass } from './world/grass';
import { createWater } from './world/water';
import { createDistant } from './world/distant';
import { createClouds } from './world/clouds';
import { createFlowers } from './world/flowers';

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
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.3, 4000);

const noiseTex = makeNoiseTexture(256);
const ground = bakeGround(512);
const heightAt = makeHeightSampler(ground.heights, ground.res);
const blankTrail = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
blankTrail.needsUpdate = true;
const shared = createShared(noiseTex, ground.texture, ground.masks, ground.res, blankTrail);

const sky = createSky(shared);
scene.add(sky.mesh);
const clouds = createClouds(shared);
scene.add(clouds.mesh);
const water = createWater(shared);
scene.add(water.mesh);
const terrain = createTerrain(shared);
scene.add(terrain.mesh);
const distant = createDistant(shared);
scene.add(distant.group);

let grass = createGrass(shared, QUALITY[quality].blades, QUALITY[quality].tile);
scene.add(grass.mesh);
let flowers = createFlowers(shared, Math.round(QUALITY[quality].blades * 0.06), QUALITY[quality].tile);
scene.add(flowers.mesh);

let post = createPost(renderer, scene, camera, quality, useKuwahara(quality));

// ---- camera (Phase 1: slow scenic drift; Phase 2 hands it to the gust) ----
const camPos = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const camParam = params.get('cam');
function placeCamera(t: number) {
  if (camParam) {
    const v = camParam.split(',').map(Number);
    camPos.set(v[0], v[1], v[2]);
    camTarget.set(v[3], v[4], v[5]);
  } else {
    // focus point drifts slowly across the meadow; camera sits above + behind it
    const head = -1.75 + Math.sin(t * 0.03) * 0.08;
    const fwdX = Math.cos(head), fwdZ = Math.sin(head);
    const fx = 6 + Math.sin(t * 0.02) * 4, fz = 34 - t * 0.0;
    const fy = heightAt(fx, fz);
    camTarget.set(fx + fwdX * 40, fy + 1.5, fz + fwdZ * 40);
    const bx = fx - fwdX * 12, bz = fz - fwdZ * 12;
    camPos.set(bx, Math.max(heightAt(bx, bz), fy) + 6.5, bz);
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
  scene.remove(flowers.mesh);
  flowers.mesh.geometry.dispose();
  flowers.material.dispose();
  flowers = createFlowers(shared, Math.round(QUALITY[q].blades * 0.06), QUALITY[q].tile);
  scene.add(flowers.mesh);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[q].dpr));
  post.composer.dispose();
  post = createPost(renderer, scene, camera, q, useKuwahara(q));
  post.composer.setSize(window.innerWidth, window.innerHeight);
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
  post.composer.setSize(window.innerWidth, window.innerHeight);
});

// ---- loop ----
const fixedTime = params.has('t') ? Number(params.get('t')) : null;
const timer = new THREE.Timer();
let frames = 0;
function frame() {
  timer.update();
  const t = fixedTime ?? timer.getElapsed();
  shared.uTime.value = t;
  clouds.material.uniforms.uDrift.value = t * 0.0006;
  placeCamera(t);
  // grass tile follows a point ahead of the camera
  const fwd = new THREE.Vector3().subVectors(camTarget, camPos).setY(0).normalize();
  const gc = new THREE.Vector2(camPos.x + fwd.x * QUALITY[quality].tile * 0.32, camPos.z + fwd.z * QUALITY[quality].tile * 0.32);
  grass.material.uniforms.uGrassCenter.value.copy(gc);
  flowers.material.uniforms.uGrassCenter.value.copy(gc);
  terrain.material.uniforms.uGrassCenter.value.copy(gc);
  terrain.material.uniforms.uGrassRadius.value = QUALITY[quality].tile * 0.5;
  post.composer.render();
  frames++;
  (window as unknown as { __frames: number }).__frames = frames;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
