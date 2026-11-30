import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, Effect, BlendFunction, EffectAttribute,
  VignetteEffect, NoiseEffect,
} from 'postprocessing';

/** Warm colour grade + soft highlight shoulder + split toning. */
class GradeEffect extends Effect {
  constructor() {
    super('Grade', /* glsl */ `
      uniform float uWarmth, uSat, uLift;
      uniform vec3 uShadowTint, uHighTint;
      vec3 softClip(vec3 x){
        const float k = 0.78;
        vec3 over = max(x - k, 0.0);
        return min(x, vec3(k)) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
        vec3 c = softClip(inputColor.rgb);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // split tone: cool shadows, warm highlights
        c = mix(c, c * uShadowTint, (1.0 - smoothstep(0.0, 0.35, l)) * 0.35);
        c = mix(c, c * uHighTint, smoothstep(0.35, 0.95, l) * uWarmth);
        // gentle saturation
        float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l2), c, uSat);
        // milky lift — illustrations rarely hit pure black
        c = c * (1.0 - uLift) + uLift * vec3(0.32, 0.36, 0.45);
        outputColor = vec4(c, inputColor.a);
      }`, {
      uniforms: new Map<string, THREE.Uniform>([
        ['uWarmth', new THREE.Uniform(0.35)],
        ['uSat', new THREE.Uniform(1.06)],
        ['uLift', new THREE.Uniform(0.04)],
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(0.86, 0.98, 1.12))],
        ['uHighTint', new THREE.Uniform(new THREE.Vector3(1.06, 1.0, 0.9))],
      ]),
    });
  }
}

/** Light generalised Kuwahara (4 sectors) for a painterly smear. */
class KuwaharaEffect extends Effect {
  constructor(radius = 2) {
    super('Kuwahara', /* glsl */ `
      uniform float uRadius;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
        vec2 px = texelSize;
        vec3 m[4]; vec3 s[4];
        for (int k = 0; k < 4; k++){ m[k] = vec3(0.0); s[k] = vec3(0.0); }
        const int R = ${radius};
        for (int j = -R; j <= R; j++){
          for (int i = -R; i <= R; i++){
            vec3 c = texture2D(inputBuffer, uv + vec2(float(i), float(j)) * px).rgb;
            vec3 c2 = c * c;
            if (i <= 0 && j <= 0){ m[0] += c; s[0] += c2; }
            if (i >= 0 && j <= 0){ m[1] += c; s[1] += c2; }
            if (i <= 0 && j >= 0){ m[2] += c; s[2] += c2; }
            if (i >= 0 && j >= 0){ m[3] += c; s[3] += c2; }
          }
        }
        float n = float((R + 1) * (R + 1));
        float best = 1e9; vec3 res = inputColor.rgb;
        for (int k = 0; k < 4; k++){
          vec3 mu = m[k] / n;
          vec3 var = abs(s[k] / n - mu * mu);
          float v = var.r + var.g + var.b;
          if (v < best){ best = v; res = mu; }
        }
        outputColor = vec4(mix(inputColor.rgb, res, uRadius), inputColor.a);
      }`, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([['uRadius', new THREE.Uniform(0.75)]]),
    });
  }
}

export type QualityLevel = 'low' | 'medium' | 'high';

export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, q: QualityLevel, kuwahara: boolean) {
  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: q === 'high' ? 4 : 0,
  });
  composer.addPass(new RenderPass(scene, camera));
  if (kuwahara) composer.addPass(new EffectPass(camera, new KuwaharaEffect(2)));
  const bloom = new BloomEffect({
    mipmapBlur: true, luminanceThreshold: 0.72, luminanceSmoothing: 0.25, intensity: 0.75, radius: 0.72,
  });
  const grade = new GradeEffect();
  const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.42 });
  const noise = new NoiseEffect({ blendFunction: BlendFunction.SOFT_LIGHT, premultiply: false });
  noise.blendMode.opacity.value = 0.07;
  composer.addPass(new EffectPass(camera, bloom, grade, vignette, noise));
  return { composer, bloom, grade };
}
