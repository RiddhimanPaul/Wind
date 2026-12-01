import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, Effect, BlendFunction, EffectAttribute,
  VignetteEffect, NoiseEffect,
} from 'postprocessing';

/**
 * Grade toward green-teal (teal-black shadows, acid highlights), a soft
 * highlight shoulder, plus a painterly overlay: diagonal brush strokes,
 * paper speckle and ragged darkening toward the frame edge.
 */
class GradeEffect extends Effect {
  constructor(noise: THREE.Texture) {
    super('Grade', /* glsl */ `
      uniform float uWarmth, uSat, uLift, uBrush, uSpeckle, uAspect;
      uniform vec3 uShadowTint, uHighTint, uLiftCol;
      uniform sampler2D tBrush;
      vec3 softClip(vec3 x){
        const float k = 0.8;
        vec3 over = max(x - k, 0.0);
        return min(x, vec3(k)) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
        vec3 c = softClip(inputColor.rgb);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(c, c * uShadowTint, (1.0 - smoothstep(0.0, 0.3, l)) * 0.6);
        c = mix(c, c * uHighTint, smoothstep(0.25, 0.9, l) * uWarmth);
        float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = max(mix(vec3(l2), c, uSat), 0.0);

        // brush strokes: anisotropic noise along a diagonal, in screen space
        vec2 p = vec2(uv.x * uAspect, uv.y);
        vec2 d = normalize(vec2(0.85, -0.5));
        vec2 sp = vec2(dot(p, d) * 1.2, dot(p, vec2(-d.y, d.x)) * 9.0);
        float b1 = texture2D(tBrush, sp).g;
        float b2 = texture2D(tBrush, sp * vec2(2.3, 1.7) + 0.37).b;
        float brush = (b1 * 0.6 + b2 * 0.4) - 0.5;
        c *= 1.0 + brush * uBrush * (0.4 + l2);
        // paper speckle: sparse light and dark flecks
        float sk = texture2D(tBrush, p * 7.0).b;
        float sk2 = texture2D(tBrush, p * 11.0 + 0.5).g;
        c += smoothstep(0.78, 0.84, sk) * uSpeckle * vec3(0.9, 1.0, 0.6) * (0.3 + l2);
        c *= 1.0 - smoothstep(0.8, 0.86, sk2) * uSpeckle * 1.5;

        // ragged painted vignette toward teal-black
        vec2 q = uv - 0.5;
        float rv = length(q * vec2(1.0, 0.9)) + (texture2D(tBrush, p * 1.5).r - 0.5) * 0.12;
        c = mix(c, uLiftCol * 0.4, smoothstep(0.38, 0.78, rv) * 0.85);

        c = c * (1.0 - uLift) + uLift * uLiftCol;
        outputColor = vec4(max(c, 0.0), inputColor.a);
      }`, {
      uniforms: new Map<string, THREE.Uniform>([
        ['uWarmth', new THREE.Uniform(0.4)],
        ['uSat', new THREE.Uniform(1.12)],
        ['uLift', new THREE.Uniform(0.03)],
        ['uBrush', new THREE.Uniform(0.5)],
        ['uSpeckle', new THREE.Uniform(0.09)],
        ['uAspect', new THREE.Uniform(16 / 9)],
        ['uShadowTint', new THREE.Uniform(new THREE.Vector3(0.7, 1.0, 1.08))],
        ['uHighTint', new THREE.Uniform(new THREE.Vector3(1.04, 1.08, 0.78))],
        ['uLiftCol', new THREE.Uniform(new THREE.Vector3(0.02, 0.06, 0.065))],
        ['tBrush', new THREE.Uniform(noise)],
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
      uniforms: new Map([['uRadius', new THREE.Uniform(0.55)]]),
    });
  }
}

export type QualityLevel = 'low' | 'medium' | 'high';

export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, q: QualityLevel, kuwahara: boolean, noise: THREE.Texture) {
  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: q === 'high' ? 4 : 0,
  });
  composer.addPass(new RenderPass(scene, camera));
  if (kuwahara) composer.addPass(new EffectPass(camera, new KuwaharaEffect(q === 'high' ? 3 : 2)));
  const bloom = new BloomEffect({
    mipmapBlur: true, luminanceThreshold: 0.6, luminanceSmoothing: 0.25, intensity: 0.9, radius: 0.78,
  });
  const grade = new GradeEffect(noise);
  const vignette = new VignetteEffect({ offset: 0.2, darkness: 0.62 });
  const grain = new NoiseEffect({ blendFunction: BlendFunction.SOFT_LIGHT, premultiply: false });
  grain.blendMode.opacity.value = 0.1;
  composer.addPass(new EffectPass(camera, bloom, grade, vignette, grain));
  return {
    composer, bloom, grade,
    setSize(w: number, h: number) { composer.setSize(w, h); (grade.uniforms.get('uAspect') as THREE.Uniform).value = w / h; },
  };
}
