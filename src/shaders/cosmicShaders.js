// Cosmic GLSL Shaders for "Наша Вселенная" (Three.js r147, WebGL1 & WebGL2 compatible)

function getTHREE() {
    if (typeof window !== 'undefined' && window.THREE) return window.THREE;
    if (typeof globalThis !== 'undefined' && globalThis.THREE) return globalThis.THREE;
    throw new Error('Three.js (window.THREE) is not loaded');
}

// Shared GLSL 1.00 noise utilities (fast, WebGL1/WebGL2 safe, fixed loop bounds)
const GLSL_NOISE_3D = `
float hash31(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise3D(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
        mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
        mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
        f.z
    );
}

float fbm3D(vec3 p, float octaves) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
        float fi = float(i);
        float w = step(fi, octaves - 0.5);
        v += a * noise3D(p) * w;
        p = p * 2.03 + vec3(13.7, -7.3, 5.1);
        a *= 0.5;
    }
    return v;
}
`;

const GLSL_NOISE_2D = `
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2D(vec2 p, float octaves) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 5; i++) {
        float w = step(float(i), octaves - 0.5);
        v += a * noise2D(p) * w;
        p = rot * p * 2.02 + vec2(11.3, 7.9);
        a *= 0.5;
    }
    return v;
}
`;

export const SPRITE_BILLBOARD_VERT = `
varying vec2 vUv;
void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 scale = vec2(
        length(vec3(modelMatrix[0].x, modelMatrix[0].y, modelMatrix[0].z)),
        length(vec3(modelMatrix[1].x, modelMatrix[1].y, modelMatrix[1].z))
    );
    mvPosition.xy += position.xy * scale;
    gl_Position = projectionMatrix * mvPosition;
}
`;

// ============================================================================
// 1. ENHANCED SUN: Photosphere + Volumetric Fresnel Corona + Prominences
// ============================================================================

export function createEnhancedSunMaterial(options = {}) {
    const THREE = getTHREE();
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorCore: { value: new THREE.Color(options.colorCore ?? 0xfff6d1) },
            uColorMid: { value: new THREE.Color(options.colorMid ?? 0xffaa18) },
            uColorDark: { value: new THREE.Color(options.colorDark ?? 0xc92a00) },
            uOctaves: { value: options.octaves ?? 5.0 },
            uIntensity: { value: options.intensity ?? 1.18 }
        },
        vertexShader: `
            varying vec3 vLocalPos;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                vLocalPos = normalize(position);
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vNormalView = normalize(normalMatrix * normal);
                vViewDir = normalize(-mvPos.xyz);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorCore;
            uniform vec3 uColorMid;
            uniform vec3 uColorDark;
            uniform float uOctaves;
            uniform float uIntensity;
            varying vec3 vLocalPos;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            ${GLSL_NOISE_3D}
            void main() {
                float t = uTime * 0.18;
                vec3 p = vLocalPos * 3.4;
                // Domain-warped convective boiling plasma
                vec3 warp = vec3(
                    fbm3D(p + vec3(t, -t * 0.7, t * 0.4), min(uOctaves, 3.0)),
                    fbm3D(p + vec3(-t * 0.6, t * 0.9, -t * 0.3) + vec3(4.2), min(uOctaves, 3.0)),
                    fbm3D(p + vec3(t * 0.5, t * 0.4, -t * 0.8) + vec3(8.7), min(uOctaves, 3.0))
                );
                float plasma = fbm3D(p * 1.35 + (warp - 0.5) * 2.1 + vec3(0.0, t * 0.45, 0.0), uOctaves);
                float granules = noise3D(vLocalPos * 14.0 + warp * 2.0 + t * 1.4);

                // Dark magnetic sunspots
                float spotNoise = fbm3D(vLocalPos * 2.2 + vec3(t * 0.12, 0.0, -t * 0.1), 3.0);
                float sunspot = smoothstep(0.26, 0.40, spotNoise);

                float heat = clamp(plasma * 0.82 + granules * 0.24, 0.0, 1.0) * (0.45 + 0.55 * sunspot);

                // Limb darkening with hot chromospheric rim
                float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
                float limbDark = pow(ndotv, 0.38);
                float rimFlare = pow(1.0 - ndotv, 2.6);

                vec3 col = mix(uColorDark, uColorMid, smoothstep(0.18, 0.62, heat));
                col = mix(col, uColorCore, smoothstep(0.56, 0.92, heat));
                col *= (0.72 + 0.38 * limbDark);
                // Hot golden-white corona edge bleed
                col += mix(uColorMid, uColorCore, 0.6) * rimFlare * (0.95 + 0.35 * sin(uTime * 1.6 + plasma * 6.0));

                float pulse = 1.0 + sin(uTime * 1.35) * 0.04;
                gl_FragColor = vec4(col * uIntensity * pulse, 1.0);
            }
        `
    });
    return mat;
}

export function createSunCoronaMaterial(options = {}) {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorInner: { value: new THREE.Color(options.colorInner ?? 0xffdd66) },
            uColorOuter: { value: new THREE.Color(options.colorOuter ?? 0xff4d00) },
            uOpacity: { value: options.opacity ?? 0.85 }
        },
        vertexShader: `
            varying vec3 vLocalPos;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                vLocalPos = normalize(position);
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vNormalView = normalize(normalMatrix * normal);
                vViewDir = normalize(-mvPos.xyz);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorInner;
            uniform vec3 uColorOuter;
            uniform float uOpacity;
            varying vec3 vLocalPos;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            ${GLSL_NOISE_3D}
            void main() {
                float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
                // Volumetric shell: bright near limb, soft fade outward and inward
                float fresnel = pow(1.0 - ndotv, 2.2) * smoothstep(0.0, 0.28, ndotv);
                float t = uTime * 0.32;
                float rays = fbm3D(vLocalPos * 4.5 - vLocalPos * t + vec3(0.0, t * 0.4, 0.0), 3.0);
                float streamer = smoothstep(0.28, 0.85, rays);

                vec3 col = mix(uColorOuter, uColorInner, smoothstep(0.25, 0.85, streamer) * 0.75 + ndotv * 0.25);
                float alpha = fresnel * (0.55 + 0.95 * streamer) * uOpacity;
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide
    });
}

export function createSunProminenceMaterial(options = {}) {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorA: { value: new THREE.Color(options.colorA ?? 0xffcc44) },
            uColorB: { value: new THREE.Color(options.colorB ?? 0xff3b1f) },
            uOpacity: { value: options.opacity ?? 0.72 },
            uSeed: { value: options.seed ?? 0.0 }
        },
        vertexShader: `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform float uOpacity;
            uniform float uSeed;
            varying vec2 vUv;
            ${GLSL_NOISE_2D}
            void main() {
                // vUv.x goes along the prominence arch, vUv.y goes across tube thickness
                float archFade = sin(vUv.x * 3.14159265);
                float edgeFade = sin(vUv.y * 3.14159265);
                float flow = fbm2D(vec2(vUv.x * 5.0 - uTime * 0.55 + uSeed, vUv.y * 3.0 + uSeed), 3.0);
                float filament = smoothstep(0.22, 0.82, flow);
                float alpha = pow(archFade, 1.15) * pow(edgeFade, 1.35) * (0.4 + 0.9 * filament) * uOpacity;
                vec3 col = mix(uColorB, uColorA, filament * 0.75 + archFade * 0.25);
                gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 1.0));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    });
}

// ============================================================================
// 2. GALACTIC BAND / MILKY WAY DEEP-SPACE SKY SHADER (Parallax-reactive)
// ============================================================================

export function createGalacticSkyMaterial(options = {}) {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uParallax: { value: new THREE.Vector3(0, 0, 0) },
            uIntensity: { value: options.intensity ?? 1.0 },
            uOctaves: { value: options.octaves ?? 4.0 }
        },
        vertexShader: `
            varying vec3 vDir;
            void main() {
                vDir = normalize(position);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uParallax;
            uniform float uIntensity;
            uniform float uOctaves;
            varying vec3 vDir;
            ${GLSL_NOISE_3D}
            void main() {
                // Subtle parallax rotation/shift of sky direction
                vec3 d = normalize(vDir + uParallax * 0.00018);

                // Tilt the galactic plane ~28 degrees for dramatic diagonal sweep
                float ca = 0.8829; // cos(28 deg)
                float sa = 0.4695; // sin(28 deg)
                vec3 gd = vec3(
                    d.x * ca - d.y * sa,
                    d.x * sa + d.y * ca,
                    d.z
                );

                // Galactic latitude (distance from plane)
                float lat = abs(gd.y);
                float bandCore = exp(-lat * 6.5);
                float bandWide = exp(-lat * 2.4);

                // Galactic core direction (rich warm glow in one quadrant)
                float coreSpot = pow(max(dot(gd, normalize(vec3(0.32, 0.04, -0.94))), 0.0), 4.0);

                // Volumetric clouds & dark cosmic dust lanes
                vec3 p = gd * 3.1 + vec3(uTime * 0.004, 0.0, -uTime * 0.003);
                float cloudA = fbm3D(p, uOctaves);
                float cloudB = fbm3D(p * 1.9 + vec3(cloudA * 1.2), max(2.0, uOctaves - 1.0));
                float dustLane = smoothstep(0.36, 0.68, fbm3D(gd * 5.2 + vec3(2.4, -1.1, 0.7), min(uOctaves, 4.0)));

                // Base deep-space cosmic backdrop
                vec3 deepVoid = vec3(0.015, 0.018, 0.052);
                vec3 nebulaViolet = vec3(0.24, 0.09, 0.42);
                vec3 nebulaCyan = vec3(0.06, 0.36, 0.56);
                vec3 nebulaRose = vec3(0.50, 0.11, 0.36);
                vec3 galacticGold = vec3(0.88, 0.62, 0.36);

                // Compose galactic band color
                vec3 bandCol = mix(nebulaViolet, nebulaCyan, smoothstep(0.25, 0.75, cloudA));
                bandCol = mix(bandCol, nebulaRose, smoothstep(0.55, 0.88, cloudB) * 0.55);
                bandCol += galacticGold * coreSpot * (0.65 + 0.55 * cloudA);

                // Carve dark absorbing dust rift along the equator
                float riftMask = 1.0 - dustLane * exp(-lat * 11.0) * 0.78;

                // Subtle off-plane cosmic mist
                float outerMist = smoothstep(0.45, 0.85, cloudB) * 0.16;
                vec3 col = deepVoid;
                col += bandCol * (bandWide * 0.42 + bandCore * 0.62) * (0.45 + 0.85 * cloudB) * riftMask;
                col += mix(nebulaViolet, nebulaCyan, cloudA) * outerMist;

                // Fine unresolved background starlight shimmer in the Milky Way
                float microStars = hash31(floor(gd * 260.0));
                float starSparkle = smoothstep(0.992, 1.0, microStars) * (0.35 + 0.65 * bandWide);
                float twinkle = 0.75 + 0.25 * sin(uTime * 1.8 + microStars * 62.0);
                col += vec3(0.75, 0.88, 1.0) * starSparkle * twinkle * 0.85;

                gl_FragColor = vec4(col * uIntensity, 1.0);
            }
        `,
        side: THREE.BackSide,
        depthWrite: false
    });
}

// ============================================================================
// 3. EVOLVING NEBULAE: Domain-Warping FBM Shader (responds to star count)
// ============================================================================

export function createEvolvingNebulaMaterial(hexColor, options = {}) {
    const THREE = getTHREE();
    const primary = new THREE.Color(hexColor ?? 0x00f0ff);
    // Compute a rich complementary/shifted secondary hue for inner filaments
    const hsl = { h: 0, s: 0, l: 0 };
    primary.getHSL(hsl);
    const secondary = new THREE.Color().setHSL((hsl.h + 0.12) % 1.0, Math.min(1.0, hsl.s * 1.05), Math.min(0.85, hsl.l + 0.18));

    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColor: { value: primary },
            uSecondaryColor: { value: secondary },
            uOpacity: { value: options.opacity ?? 0.42 },
            uEvolution: { value: options.evolution ?? 0.15 },
            uSeed: { value: options.seed ?? (Math.random() * 50.0) },
            uOctaves: { value: options.octaves ?? 4.0 }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColor;
            uniform vec3 uSecondaryColor;
            uniform float uOpacity;
            uniform float uEvolution;
            uniform float uSeed;
            uniform float uOctaves;
            varying vec2 vUv;
            ${GLSL_NOISE_2D}
            void main() {
                vec2 centered = (vUv - vec2(0.5)) * 2.0;
                float r = length(centered);
                if (r >= 1.0) discard;

                float evo = clamp(uEvolution, 0.0, 1.5);
                float t = uTime * (0.09 + evo * 0.04);

                // Gentle rotational swirl
                float angle = atan(centered.y, centered.x) + r * (0.6 + evo * 0.5) - t * 0.25;
                vec2 p = vec2(cos(angle), sin(angle)) * r * 2.3 + vec2(uSeed, uSeed * 0.71);

                // 2-stage domain warping for organic gaseous filaments
                vec2 q = vec2(
                    fbm2D(p + vec2(t * 0.5, -t * 0.3), min(uOctaves, 3.0)),
                    fbm2D(p + vec2(-t * 0.4, t * 0.6) + vec2(5.2, 1.3), min(uOctaves, 3.0))
                );
                float f = fbm2D(p + (q - 0.5) * (1.8 + evo * 0.8) + vec2(t * 0.2, 0.0), uOctaves);

                // Soft radial envelope with wispy outer edge
                float radialMask = pow(1.0 - smoothstep(0.08, 1.0, r), 1.55);
                float coreGlow = exp(-r * r * (3.2 - min(evo, 1.0) * 1.1));

                // Breathing pulse
                float breath = 0.90 + 0.10 * sin(uTime * 0.65 + uSeed);

                float density = clamp(f * radialMask * (1.15 + evo * 0.55) + coreGlow * (0.28 + evo * 0.25), 0.0, 1.0);
                // Filament ridges get richer as nebula evolves
                float ridge = smoothstep(0.32, 0.85, f) * radialMask;

                vec3 col = mix(uColor, uSecondaryColor, clamp(q.x * 0.75 + ridge * 0.45, 0.0, 1.0));
                col += vec3(1.0, 0.96, 1.0) * coreGlow * (0.14 + evo * 0.24) * ridge;

                float alpha = density * uOpacity * breath * (0.78 + evo * 0.34);
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });

    // Preserve compatibility with legacy Three.js material property access
    mat.color = primary;
    Object.defineProperty(mat, 'opacity', {
        get() { return this.uniforms.uOpacity.value; },
        set(v) { this.uniforms.uOpacity.value = v; }
    });
    return mat;
}

export function createNebulaRingShaderMaterial(hexColor, options = {}) {
    const THREE = getTHREE();
    const colObj = new THREE.Color(hexColor ?? 0x00f0ff);
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColor: { value: colObj },
            uOpacity: { value: options.opacity ?? 0.52 },
            uEvolution: { value: options.evolution ?? 0.15 },
            uSeed: { value: options.seed ?? (Math.random() * 20.0) }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColor;
            uniform float uOpacity;
            uniform float uEvolution;
            uniform float uSeed;
            varying vec2 vUv;
            void main() {
                vec2 c = (vUv - vec2(0.5)) * 2.0;
                float d = length(c);
                if (d >= 1.0 || d <= 0.64) discard;
                float ang = atan(c.y, c.x);
                float shimmer = 0.72 + 0.28 * sin(ang * 4.0 - uTime * 0.7 + uSeed) * cos(ang * 3.0 + uTime * 0.45);
                float ringIn = smoothstep(0.68, 0.91, d);
                float ringOut = 1.0 - smoothstep(0.91, 1.0, d);
                float evoBoost = 0.85 + clamp(uEvolution, 0.0, 1.5) * 0.35;
                gl_FragColor = vec4(uColor * (1.0 + uEvolution * 0.2), ringIn * ringOut * 0.55 * shimmer * evoBoost * uOpacity);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
    mat.color = colObj;
    Object.defineProperty(mat, 'opacity', {
        get() { return this.uniforms.uOpacity.value; },
        set(v) { this.uniforms.uOpacity.value = v; }
    });
    return mat;
}

// ============================================================================
// 4. OPTICAL GLOW & LIGHTWEIGHT SCREEN-SPACE BLOOM PASS (r147 safe)
// ============================================================================

export function createOpticalGlowMaterial(hexColor, options = {}) {
    const THREE = getTHREE();
    const col = new THREE.Color(hexColor ?? 0x00f0ff);
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColor: { value: col },
            uOpacity: { value: options.opacity ?? 0.8 },
            uSpikes: { value: options.spikes ?? 0.28 },
            uCoreSize: { value: options.coreSize ?? 0.22 }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColor;
            uniform float uOpacity;
            uniform float uSpikes;
            uniform float uCoreSize;
            varying vec2 vUv;
            void main() {
                vec2 p = (vUv - vec2(0.5)) * 2.0;
                float r = length(p);
                if (r >= 1.0) discard;

                // Soft optical Airy-like falloff
                float core = exp(-r * r / max(0.015, uCoreSize * uCoreSize));
                float halo = pow(1.0 - r, 2.8) * 0.65;

                // Subtle 4-point optical diffraction spikes
                float sx = exp(-abs(p.y) * 18.0) * pow(max(0.0, 1.0 - abs(p.x)), 2.2);
                float sy = exp(-abs(p.x) * 18.0) * pow(max(0.0, 1.0 - abs(p.y)), 2.2);
                float spikes = (sx + sy) * uSpikes * (0.9 + 0.1 * sin(uTime * 2.1));

                float intensity = core + halo + spikes;
                vec3 col = mix(uColor, vec3(1.0, 0.99, 0.96), clamp(core * 0.85, 0.0, 1.0));
                float alpha = clamp(intensity * uOpacity, 0.0, 1.0);
                gl_FragColor = vec4(col, alpha);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
    mat.color = col;
    Object.defineProperty(mat, 'opacity', {
        get() { return this.uniforms.uOpacity.value; },
        set(v) { this.uniforms.uOpacity.value = v; }
    });
    return mat;
}

// Screen-space bloom shader materials (used by OpticalBloomComposer in visualEffects.js)
export function createBloomExtractMaterial(threshold = 0.56) {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            tDiffuse: { value: null },
            uThreshold: { value: threshold },
            uSoftKnee: { value: 0.35 }
        },
        vertexShader: `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = vec4(position.xy, 0.0, 1.0);
            }
        `,
        fragmentShader: `
            uniform sampler2D tDiffuse;
            uniform float uThreshold;
            uniform float uSoftKnee;
            varying vec2 vUv;
            void main() {
                vec4 c = texture2D(tDiffuse, vUv);
                float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
                float knee = uThreshold * uSoftKnee + 0.0001;
                float soft = lum - uThreshold + knee;
                soft = clamp(soft, 0.0, 2.0 * knee);
                soft = (soft * soft) / (4.0 * knee);
                float contrib = max(soft, lum - uThreshold) / max(lum, 0.0001);
                gl_FragColor = vec4(c.rgb * clamp(contrib, 0.0, 1.0), 1.0);
            }
        `,
        depthTest: false,
        depthWrite: false
    });
}

export function createBloomBlurMaterial() {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            tDiffuse: { value: null },
            uTexelStep: { value: new THREE.Vector2(1 / 256, 0) }
        },
        vertexShader: `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = vec4(position.xy, 0.0, 1.0);
            }
        `,
        fragmentShader: `
            uniform sampler2D tDiffuse;
            uniform vec2 uTexelStep;
            varying vec2 vUv;
            void main() {
                // 9-tap separable Gaussian blur (WebGL1 compatible)
                vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
                sum += texture2D(tDiffuse, vUv + uTexelStep * 1.384615).rgb * 0.316216;
                sum += texture2D(tDiffuse, vUv - uTexelStep * 1.384615).rgb * 0.316216;
                sum += texture2D(tDiffuse, vUv + uTexelStep * 3.230769).rgb * 0.070270;
                sum += texture2D(tDiffuse, vUv - uTexelStep * 3.230769).rgb * 0.070270;
                gl_FragColor = vec4(sum, 1.0);
            }
        `,
        depthTest: false,
        depthWrite: false
    });
}

export function createBloomCompositeMaterial(strength = 0.55) {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            tScene: { value: null },
            tBloom: { value: null },
            uStrength: { value: strength }
        },
        vertexShader: `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = vec4(position.xy, 0.0, 1.0);
            }
        `,
        fragmentShader: `
            uniform sampler2D tScene;
            uniform sampler2D tBloom;
            uniform float uStrength;
            varying vec2 vUv;
            void main() {
                vec4 base = texture2D(tScene, vUv);
                vec3 bloom = texture2D(tBloom, vUv).rgb * uStrength;
                // Gentle highlight roll-off to keep saturated cosmic colors crisp
                vec3 combined = base.rgb + bloom;
                vec3 mapped = combined / (vec3(1.0) + combined * 0.14);
                gl_FragColor = vec4(mapped, 1.0);
            }
        `,
        depthTest: false,
        depthWrite: false
    });
}

// ============================================================================
// 5. PULSAR SHADERS (Magnetosphere Core + Relativistic Jets)
// ============================================================================

export function createPulsarCoreMaterial() {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorCore: { value: new THREE.Color(0xe6faff) },
            uColorRim: { value: new THREE.Color(0x00d9ff) },
            uColorPole: { value: new THREE.Color(0xb05cff) }
        },
        vertexShader: `
            varying vec3 vLocalPos;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                vLocalPos = normalize(position);
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vNormalView = normalize(normalMatrix * normal);
                vViewDir = normalize(-mvPos.xyz);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorCore;
            uniform vec3 uColorRim;
            uniform vec3 uColorPole;
            varying vec3 vLocalPos;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
                float fresnel = pow(1.0 - ndotv, 2.0);
                float poles = pow(abs(vLocalPos.y), 3.0);
                float pulse = 0.78 + 0.35 * pow(0.5 + 0.5 * sin(uTime * 7.5), 2.0);
                vec3 col = mix(uColorCore, uColorRim, fresnel * 0.75);
                col = mix(col, uColorPole * 1.4, poles * 0.7);
                gl_FragColor = vec4(col * pulse * 1.35, 1.0);
            }
        `
    });
}

export function createPulsarJetMaterial() {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorInner: { value: new THREE.Color(0xdcf8ff) },
            uColorOuter: { value: new THREE.Color(0x6b2dff) },
            uOpacity: { value: 0.82 }
        },
        vertexShader: `
            varying vec2 vUv;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                vUv = uv;
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vNormalView = normalize(normalMatrix * normal);
                vViewDir = normalize(-mvPos.xyz);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorInner;
            uniform vec3 uColorOuter;
            uniform float uOpacity;
            varying vec2 vUv;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            ${GLSL_NOISE_2D}
            void main() {
                // vUv.y: 0 at neutron star base, 1 at far jet tip
                float along = vUv.y;
                float fadeBase = smoothstep(0.0, 0.10, along);
                float fadeTip = pow(1.0 - smoothstep(0.15, 1.0, along), 1.7);
                float edgeSoft = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.65);

                // Helical streaming plasma
                float stream = fbm2D(vec2(vUv.x * 6.0 + along * 2.5, along * 5.0 - uTime * 3.8), 3.0);
                float pulse = 0.8 + 0.3 * sin(uTime * 7.5 - along * 9.0);

                vec3 col = mix(uColorOuter, uColorInner, smoothstep(0.25, 0.85, stream) * (1.0 - along * 0.55));
                float alpha = fadeBase * fadeTip * edgeSoft * (0.45 + 0.85 * stream) * pulse * uOpacity;
                gl_FragColor = vec4(col * 1.35, clamp(alpha, 0.0, 1.0));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    });
}

// ============================================================================
// 6. DISTANT GRAVITATIONAL BLACK HOLE (Horizon + Doppler Disk + Lens Ring)
// ============================================================================

export function createBlackHoleEventHorizonMaterial() {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uRimColor: { value: new THREE.Color(0xffb86c) },
            uRimOuter: { value: new THREE.Color(0x9b5cff) }
        },
        vertexShader: `
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vNormalView = normalize(normalMatrix * normal);
                vViewDir = normalize(-mvPos.xyz);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uRimColor;
            uniform vec3 uRimOuter;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
                // Pitch-black shadow core with razor-sharp photon sphere ring
                float photonRing = pow(1.0 - ndotv, 6.0);
                float outerAura = pow(1.0 - ndotv, 3.2) * 0.45;
                float shimmer = 0.9 + 0.1 * sin(uTime * 2.3);
                vec3 col = uRimColor * photonRing * 2.2 * shimmer + uRimOuter * outerAura;
                gl_FragColor = vec4(col, 1.0);
            }
        `
    });
}

export function createAccretionDiskMaterial() {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorHot: { value: new THREE.Color(0xfff4d6) },
            uColorMid: { value: new THREE.Color(0xff7b24) },
            uColorCool: { value: new THREE.Color(0x881866) },
            uDopplerBlue: { value: new THREE.Color(0x99d8ff) },
            uOpacity: { value: 0.92 }
        },
        vertexShader: `
            varying vec2 vLocalXY;
            varying vec3 vViewPos;
            void main() {
                vLocalXY = position.xy;
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vViewPos = mvPos.xyz;
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorHot;
            uniform vec3 uColorMid;
            uniform vec3 uColorCool;
            uniform vec3 uDopplerBlue;
            uniform float uOpacity;
            varying vec2 vLocalXY;
            varying vec3 vViewPos;
            ${GLSL_NOISE_2D}
            void main() {
                float r = length(vLocalXY);
                // Normalized radius from inner edge (0.28) to outer edge (1.0)
                float rn = clamp((r - 0.26) / 0.74, 0.0, 1.0);
                if (r < 0.25 || r > 1.0) discard;

                float angle = atan(vLocalXY.y, vLocalXY.x);
                // Differential Keplerian rotation: inner orbits much faster
                float spin = uTime * (1.85 / (0.35 + rn * 1.6));
                float spiral = angle + 5.5 * log(max(r, 0.1)) - spin;

                float bands = fbm2D(vec2(spiral * 1.4, rn * 9.0 - uTime * 0.35), 4.0);
                float rings = 0.65 + 0.35 * sin(rn * 28.0 - uTime * 1.4 + bands * 4.0);

                // Relativistic Doppler beaming (left/approaching side boosted & slightly blueshifted)
                float doppler = clamp(cos(angle - 0.35), -1.0, 1.0);
                float beamBoost = 0.68 + 0.58 * (doppler * 0.5 + 0.5);

                // Temperature gradient: blinding white-gold inner ISCO -> amber -> violet-crimson outer
                vec3 col = mix(uColorHot, uColorMid, smoothstep(0.02, 0.42, rn));
                col = mix(col, uColorCool, smoothstep(0.38, 0.92, rn));
                col = mix(col, uDopplerBlue, max(0.0, doppler) * (1.0 - rn) * 0.32);

                float innerFade = smoothstep(0.0, 0.09, rn);
                float outerFade = pow(1.0 - smoothstep(0.32, 1.0, rn), 1.85);
                float innerHotRing = exp(-pow((rn - 0.07) * 14.0, 2.0)) * 0.9;

                float alpha = (innerFade * outerFade * (0.38 + 0.85 * bands * rings) + innerHotRing) * uOpacity;
                gl_FragColor = vec4(col * beamBoost * (1.1 + innerHotRing), clamp(alpha, 0.0, 1.0));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    });
}

export function createGravitationalLensRingMaterial() {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorA: { value: new THREE.Color(0xffcc88) },
            uColorB: { value: new THREE.Color(0x9a4dff) },
            uOpacity: { value: 0.72 }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform float uOpacity;
            varying vec2 vUv;
            void main() {
                vec2 p = (vUv - vec2(0.5)) * 2.0;
                float r = length(p);
                if (r >= 1.0 || r <= 0.34) discard;
                float ang = atan(p.y, p.x);
                // Einstein ring peak around r = 0.52 with soft halo
                float ring = exp(-pow((r - 0.52) * 9.5, 2.0));
                float outerHalo = exp(-pow((r - 0.58) * 3.8, 2.0)) * 0.38;
                float asym = 0.75 + 0.25 * cos(ang + 0.5 - uTime * 0.3);
                vec3 col = mix(uColorB, uColorA, ring);
                float alpha = (ring + outerHalo) * asym * uOpacity;
                gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 1.0));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
}

// ============================================================================
// 7. ENHANCED COMET PLASMA TAIL SHADER
// ============================================================================

export function createCometTailShaderMaterial(options = {}) {
    const THREE = getTHREE();
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorHead: { value: new THREE.Color(options.colorHead ?? 0x80faff) },
            uColorTail: { value: new THREE.Color(options.colorTail ?? 0xff2a85) },
            uOpacity: { value: options.opacity ?? 0.68 }
        },
        vertexShader: `
            varying vec2 vUv;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            void main() {
                vUv = uv;
                vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
                vNormalView = normalize(normalMatrix * normal);
                vViewDir = normalize(-mvPos.xyz);
                gl_Position = projectionMatrix * mvPos;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorHead;
            uniform vec3 uColorTail;
            uniform float uOpacity;
            varying vec2 vUv;
            varying vec3 vNormalView;
            varying vec3 vViewDir;
            ${GLSL_NOISE_2D}
            void main() {
                // Cone UV: vUv.y = 1 near head, 0 near far tip (or vice versa depending on cone rotation)
                float tFade = pow(vUv.y, 1.35) * smoothstep(1.0, 0.88, vUv.y);
                float edge = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.6);
                float streak = fbm2D(vec2(vUv.x * 7.0, vUv.y * 4.5 + uTime * 2.6), 3.0);
                vec3 col = mix(uColorTail, uColorHead, smoothstep(0.15, 0.88, vUv.y));
                float alpha = tFade * edge * (0.45 + 0.8 * streak) * uOpacity;
                gl_FragColor = vec4(col * 1.2, clamp(alpha, 0.0, 1.0));
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    });
}
