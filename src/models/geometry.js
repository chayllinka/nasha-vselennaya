// Прокачанные 3D-модели и геометрия для «Нашей Вселенной» (Three.js r147)
import { BASE_STAR_RADIUS, PLANET_PRESETS, PLANET_SIZES, PLANET_DISTANCES, PLANET_SPEEDS } from '../config.js';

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

export function createRadialGlowTexture(THREE, hexColor, alphaCenter = 1.0, initialOpacity = 1.0, tintHex = null) {
    const texCol = new THREE.Color(hexColor);
    const tintCol = new THREE.Color(tintHex !== null ? tintHex : hexColor);
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTexColor: { value: texCol },
            uColor: { value: tintCol },
            uAlphaCenter: { value: alphaCenter },
            uOpacity: { value: initialOpacity }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform vec3 uTexColor;
            uniform vec3 uColor;
            uniform float uAlphaCenter;
            uniform float uOpacity;
            varying vec2 vUv;
            void main() {
                float d = length(vUv - vec2(0.5)) * 2.0;
                if (d >= 1.0) discard;
                float coreMix = 1.0 - smoothstep(0.0, 0.35, d);
                vec3 col = mix(uTexColor, vec3(1.0), coreMix) * uColor;
                float s1 = 1.0 - smoothstep(0.0, 0.35, d);
                float s2 = 1.0 - smoothstep(0.35, 0.70, d);
                float s3 = 1.0 - smoothstep(0.70, 1.0, d);
                float falloff = 0.25 * s3 + 0.60 * s2 + 0.15 * s1;
                gl_FragColor = vec4(col, falloff * uAlphaCenter * uOpacity);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
    mat.color = tintCol;
    Object.defineProperty(mat, 'opacity', {
        get() { return this.uniforms.uOpacity.value; },
        set(v) { this.uniforms.uOpacity.value = v; }
    });
    return mat;
}

export function createNebulaRingTexture(THREE, hexColor, initialOpacity = 0.5) {
    const colObj = new THREE.Color(hexColor);
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uColor: { value: colObj },
            uOpacity: { value: initialOpacity }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform vec3 uColor;
            uniform float uOpacity;
            varying vec2 vUv;
            void main() {
                float d = length(vUv - vec2(0.5)) * 2.0;
                if (d >= 1.0 || d <= 0.68) discard;
                float ringIn = smoothstep(0.70, 0.92, d);
                float ringOut = 1.0 - smoothstep(0.92, 1.0, d);
                gl_FragColor = vec4(uColor, ringIn * ringOut * 0.5 * uOpacity);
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

export function createNebulaHazeTexture(THREE, hexColor, initialOpacity = 0.35) {
    const colObj = new THREE.Color(hexColor);
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uColor: { value: colObj },
            uOpacity: { value: initialOpacity }
        },
        vertexShader: SPRITE_BILLBOARD_VERT,
        fragmentShader: `
            uniform vec3 uColor;
            uniform float uOpacity;
            varying vec2 vUv;
            void main() {
                float d = length(vUv - vec2(0.5)) * 2.0;
                if (d >= 1.0) discard;
                float s1 = 1.0 - smoothstep(0.0, 0.45, d);
                float s2 = 1.0 - smoothstep(0.45, 0.80, d);
                float s3 = 1.0 - smoothstep(0.80, 1.0, d);
                float gradAlpha = 0.12 * s3 + 0.30 * s2 + 0.43 * s1;
                gl_FragColor = vec4(uColor, gradAlpha * uOpacity);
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

// Детерминированный хеш из строки для индивидуального наклона орбит звёзд
function hashString(str) {
    let h = 2166136261;
    const s = String(str || 'star');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
}

// Создаёт набор общих геометрий и материалов для оптимизации памяти и отрисовки
export function createSharedStarAssets(THREE) {
    const starCoreGeo = new THREE.IcosahedronGeometry(BASE_STAR_RADIUS * 0.72, 1);
    const starShellGeo = new THREE.SphereGeometry(BASE_STAR_RADIUS, 28, 28);
    const starGlowGeo = new THREE.SphereGeometry(BASE_STAR_RADIUS * 1.42, 24, 24);
    const starRingPrimaryGeo = new THREE.TorusGeometry(BASE_STAR_RADIUS * 1.55, 0.55, 10, 48);
    const starRingSecondaryGeo = new THREE.TorusGeometry(BASE_STAR_RADIUS * 1.92, 0.32, 8, 48);
    const starSatelliteGeo = new THREE.OctahedronGeometry(1.75, 0);

    const starCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const starMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.78 });
    const starRingMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const starRingPinkMat = new THREE.MeshBasicMaterial({
        color: 0xff2a85,
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });

    const glowMat = new THREE.ShaderMaterial({
        uniforms: {
            color: { value: new THREE.Color(0xff2a85) },
            opacity: { value: 0.28 }
        },
        vertexShader: `
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
                vNormal = normalize(normalMatrix * normal);
                vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                vViewDir = -normalize(mvPosition.xyz);
                gl_Position = projectionMatrix * mvPosition;
            }
        `,
        fragmentShader: `
            uniform vec3 color;
            uniform float opacity;
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
                float fresnel = pow(1.0 - max(dot(vNormal, vViewDir), 0.0), 2.3);
                gl_FragColor = vec4(color, fresnel * opacity);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });

    // Дим-звезда: гранёный спящий кристалл + тонкий каркас
    const dimStarGeo = new THREE.OctahedronGeometry(BASE_STAR_RADIUS * 0.56, 0);
    const dimStarMat = new THREE.MeshBasicMaterial({ color: 0x7b82a8, transparent: true, opacity: 0.75 });
    const dimCageGeo = new THREE.OctahedronGeometry(BASE_STAR_RADIUS * 0.78, 0);
    const dimCageMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, wireframe: true, transparent: true, opacity: 0.26, depthWrite: false });
    const dimHitGeo = new THREE.SphereGeometry(BASE_STAR_RADIUS * 1.15, 16, 16);
    const dimHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });

    const birthParticleGeo = new THREE.SphereGeometry(1, 10, 10);
    const birthMatCyan = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.9 });
    const birthMatPink = new THREE.MeshBasicMaterial({ color: 0xff2a85, transparent: true, opacity: 0.9 });
    const lineMat = new THREE.LineBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.78, depthTest: false, depthWrite: false });

    const previewSphereGeo = new THREE.SphereGeometry(BASE_STAR_RADIUS * 0.82, 20, 20);
    const previewSphereMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.36, depthWrite: false });
    const previewRingGeo = new THREE.RingGeometry(BASE_STAR_RADIUS * 1.12, BASE_STAR_RADIUS * 1.34, 36);
    const previewRingMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false });

    const sharedGeometries = new Set([
        starCoreGeo, starShellGeo, starGlowGeo, starRingPrimaryGeo, starRingSecondaryGeo, starSatelliteGeo,
        dimStarGeo, dimCageGeo, dimHitGeo, birthParticleGeo, previewSphereGeo, previewRingGeo
    ]);
    const sharedMaterials = new Set([
        starCoreMat, starMat, starRingMat, starRingPinkMat, glowMat,
        dimStarMat, dimCageMat, dimHitMat, birthMatCyan, birthMatPink, lineMat, previewSphereMat, previewRingMat
    ]);

    return {
        starCoreGeo, starShellGeo, starGlowGeo, starRingPrimaryGeo, starRingSecondaryGeo, starSatelliteGeo,
        starCoreMat, starMat, starRingMat, starRingPinkMat, glowMat,
        dimStarGeo, dimCageGeo, dimHitGeo, dimStarMat, dimCageMat, dimHitMat,
        birthParticleGeo, birthMatCyan, birthMatPink, lineMat,
        previewSphereGeo, previewSphereMat, previewRingGeo, previewRingMat,
        sharedGeometries, sharedMaterials
    };
}

// Извлекает timestamp (ms) из star.date (YYYY-MM-DD как локальный полдень) или star.createdAt
export function getStarTimestampMs(star) {
    if (!star) return 0;
    if (typeof star.date === 'number' && Number.isFinite(star.date)) return star.date;
    if (typeof star.date === 'string') {
        const m = star.date.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) {
            return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0).getTime();
        }
        const parsed = Date.parse(star.date);
        if (Number.isFinite(parsed)) return parsed;
    }
    if (Number.isFinite(star.createdAt)) return star.createdAt;
    return Date.now();
}

// Спектральный возраст звезды: свежие — бело-голубые, со временем теплеют к золотому и янтарному
export function computeStarSpectralColor(star, parentNebColor = null) {
    const ts = getStarTimestampMs(star);
    const ageDays = ts > 0 ? Math.max(0, (Date.now() - ts) / 86400000) : 0;

    // 4 ключевых спектральных класса: O/B (0д) -> A/F (21д) -> G (120д) -> K/M (365д+)
    const stops = [
        { day: 0,   r: 0.72, g: 0.94, b: 1.00 }, // горячий бело-голубой (#b8f0ff)
        { day: 21,  r: 0.42, g: 0.94, b: 1.00 }, // яркий ледяной циан (#6bf0ff)
        { day: 120, r: 1.00, g: 0.87, b: 0.58 }, // тёплое золото (#ffde94)
        { day: 365, r: 1.00, g: 0.64, b: 0.28 }  // глубокий янтарь (#ffa347)
    ];

    let r = stops[stops.length - 1].r;
    let g = stops[stops.length - 1].g;
    let b = stops[stops.length - 1].b;
    for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i];
        const next = stops[i + 1];
        if (ageDays <= next.day) {
            const t = Math.max(0, Math.min(1, (ageDays - a.day) / Math.max(1, next.day - a.day)));
            r = a.r + (next.r - a.r) * t;
            g = a.g + (next.g - a.g) * t;
            b = a.b + (next.b - a.b) * t;
            break;
        }
    }

    // Если звезда в туманности — мягко смешиваем цвет туманности (55%) со спектральным возрастом (45%)
    if (typeof parentNebColor === 'number' && Number.isFinite(parentNebColor)) {
        const nr = ((parentNebColor >> 16) & 255) / 255;
        const ng = ((parentNebColor >> 8) & 255) / 255;
        const nb = (parentNebColor & 255) / 255;
        r = nr * 0.55 + r * 0.45;
        g = ng * 0.55 + g * 0.45;
        b = nb * 0.55 + b * 0.45;
    }

    const ri = Math.max(0, Math.min(255, Math.round(r * 255)));
    const gi = Math.max(0, Math.min(255, Math.round(g * 255)));
    const bi = Math.max(0, Math.min(255, Math.round(b * 255)));
    return (ri << 16) | (gi << 8) | bi;
}

// Метрики важности звезды (1 = обычная, 2 = важная, 3 = ключевая)
export function getStarImportanceMetrics(star) {
    const raw = Number(star && star.importance);
    const level = raw >= 3 ? 3 : raw === 2 ? 2 : 1;
    const scale = level === 3 ? 1.45 : level === 2 ? 1.22 : 1.0;
    const bloomBoost = level === 3 ? 1.45 : level === 2 ? 1.22 : 1.0;
    const bloomScaleMult = level === 3 ? 1.32 : level === 2 ? 1.15 : 1.0;
    return { level, scale, bloomBoost, bloomScaleMult };
}

// 1. Многослойная кристаллическая/ядерная звезда с короной и орбитальными кольцами
export function createUpgradedStarMesh(THREE, star, assets, parentNebColor, bloomMultiplier, labelSprite) {
    const baseHex = computeStarSpectralColor(star, parentNebColor);
    const shellMat = assets.starMat.clone();
    shellMat.color.setHex(baseHex);

    const ringMat = assets.starRingMat.clone();
    ringMat.color.setHex(baseHex);

    const starMesh = new THREE.Mesh(assets.starShellGeo, shellMat);

    // Внутреннее кристаллическое ядро
    const crystalCore = new THREE.Mesh(assets.starCoreGeo, assets.starCoreMat);
    crystalCore.userData = { starId: star.id };
    starMesh.add(crystalCore);

    // Внешняя корона (Fresnel)
    const haloMesh = new THREE.Mesh(assets.starGlowGeo, assets.glowMat);
    haloMesh.userData = { starId: star.id };
    starMesh.add(haloMesh);

    // Двойные орбитальные кольца + кристаллический спутник
    const h1 = hashString(star.id);
    const h2 = hashString(star.id + '_b');
    const ringPivot = new THREE.Group();
    ringPivot.rotation.set(0.45 + h1 * 1.1, h2 * Math.PI * 2, (h1 - 0.5) * 0.9);

    const ringPrimary = new THREE.Mesh(assets.starRingPrimaryGeo, ringMat);
    ringPrimary.raycast = () => {};
    ringPivot.add(ringPrimary);

    const ringSecondary = new THREE.Mesh(assets.starRingSecondaryGeo, assets.starRingPinkMat);
    ringSecondary.rotation.x = Math.PI * 0.34;
    ringSecondary.rotation.y = 0.55;
    ringSecondary.raycast = () => {};
    ringPivot.add(ringSecondary);

    const satellite = new THREE.Mesh(assets.starSatelliteGeo, assets.starCoreMat);
    satellite.position.set(BASE_STAR_RADIUS * 1.55, 0, 0);
    satellite.raycast = () => {};
    ringPivot.add(satellite);

    starMesh.add(ringPivot);

    // Оптический bloom-спрайт с учётом важности звезды (importance 1/2/3)
    const imp = getStarImportanceMetrics(star);
    const bMult = typeof bloomMultiplier === 'number' ? bloomMultiplier : 1.0;
    const bloomOpacity = Math.min(1.0, 0.62 * imp.bloomBoost * bMult);
    const bloomSprite = new THREE.Sprite(createRadialGlowTexture(THREE, 0xffffff, 0.95, bloomOpacity, baseHex));
    const bloomSize = BASE_STAR_RADIUS * 5.4 * imp.bloomScaleMult;
    bloomSprite.scale.set(bloomSize, bloomSize, 1);
    bloomSprite.visible = bMult > 0;
    bloomSprite.raycast = () => {};
    starMesh.add(bloomSprite);

    if (labelSprite) starMesh.add(labelSprite);

    starMesh.userData = {
        starId: star.id,
        isDim: false,
        labelSprite,
        haloMesh,
        bloomSprite,
        crystalCore,
        ringPivot,
        ringPrimary,
        ringSecondary,
        ringMat,
        nebulaId: star.nebulaId,
        starMat: shellMat,
        importance: imp.level,
        importanceScale: imp.scale,
        importanceBloomBoost: imp.bloomBoost,
        importanceBloomScaleMult: imp.bloomScaleMult,
        spinSpeed: 0.0005 + h1 * 0.0007
    };
    syncStarVoiceWaveRing(THREE, starMesh, Boolean(star.voiceBlobId));
    return starMesh;
}

export function syncStarVoiceWaveRing(THREE, starMesh, hasVoice) {
    if (!starMesh || !starMesh.userData || starMesh.userData.isDim || starMesh.userData.isCustom) return;
    const u = starMesh.userData;
    const existing = u.voiceWaveRing;
    if (hasVoice && !existing) {
        const ringGeo = new THREE.RingGeometry(BASE_STAR_RADIUS * 1.45, BASE_STAR_RADIUS * 1.68, 36);
        const ringMat = new THREE.MeshBasicMaterial({
            color: 0x00f0ff,
            transparent: true,
            opacity: 0.65,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });
        const waveRing = new THREE.Mesh(ringGeo, ringMat);
        waveRing.raycast = () => {};
        waveRing.userData = { phase: Math.random() };
        starMesh.add(waveRing);
        u.voiceWaveRing = waveRing;
    } else if (!hasVoice && existing) {
        starMesh.remove(existing);
        if (existing.geometry) existing.geometry.dispose();
        if (existing.material) existing.material.dispose();
        u.voiceWaveRing = null;
    }
}

export function createDimStarMesh(THREE, star, assets, labelKey) {
    const starMesh = new THREE.Mesh(assets.dimStarGeo, assets.dimStarMat);
    const cage = new THREE.Mesh(assets.dimCageGeo, assets.dimCageMat);
    cage.raycast = () => {};
    starMesh.add(cage);
    const hitHelper = new THREE.Mesh(assets.dimHitGeo, assets.dimHitMat);
    hitHelper.userData = { starId: star.id };
    starMesh.add(hitHelper);
    starMesh.userData = {
        starId: star.id,
        isDim: true,
        labelSprite: null,
        haloMesh: null,
        cageMesh: cage,
        labelKey,
        objType: star.type || 'star'
    };
    return starMesh;
}

export function updateStarMeshAnimation(mesh, delta) {
    if (!mesh || !mesh.userData) return;
    const u = mesh.userData;
    if (u.crystalCore) {
        u.crystalCore.rotation.y += (u.spinSpeed || 0.0008) * delta;
        u.crystalCore.rotation.x += (u.spinSpeed || 0.0008) * 0.45 * delta;
    }
    if (u.ringPivot) {
        u.ringPivot.rotation.z += (u.spinSpeed || 0.0007) * 0.75 * delta;
    }
    if (u.ringSecondary) {
        u.ringSecondary.rotation.z -= (u.spinSpeed || 0.0007) * 1.15 * delta;
    }
    if (u.cageMesh) {
        u.cageMesh.rotation.y += 0.0004 * delta;
        u.cageMesh.rotation.x += 0.0002 * delta;
    }
    if (u.voiceWaveRing) {
        const phase = ((u.voiceWaveRing.userData.phase || 0) + delta * 0.00045) % 1;
        u.voiceWaveRing.userData.phase = phase;
        const s = 1.0 + phase * 1.65;
        u.voiceWaveRing.scale.set(s, s, 1);
        u.voiceWaveRing.rotation.z += delta * 0.0003;
        if (u.voiceWaveRing.material) {
            u.voiceWaveRing.material.opacity = Math.sin(phase * Math.PI) * 0.62;
        }
    }
}

// 2. Улучшенное Солнце (многослойное: фотосфера + хромосфера + протуберанцы + двойная корона)
export function createUpgradedSun(THREE, animatedMaterials) {
    const sunGroup = new THREE.Group();

    const sunCoreGeo = new THREE.SphereGeometry(46, 48, 48);
    const sunCoreMat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorBase: { value: new THREE.Color(0xffd233) },
            uColorDark: { value: new THREE.Color(0xff6a00) }
        },
        vertexShader: `
            varying vec2 vUv;
            varying vec3 vPosition;
            varying vec3 vNormal;
            varying vec3 vViewDir;
            void main() {
                vUv = uv;
                vPosition = position;
                vNormal = normalize(normalMatrix * normal);
                vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                vViewDir = -normalize(mvPosition.xyz);
                gl_Position = projectionMatrix * mvPosition;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorBase;
            uniform vec3 uColorDark;
            varying vec2 vUv;
            varying vec3 vPosition;
            varying vec3 vNormal;
            varying vec3 vViewDir;

            float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
            float noise(vec3 x) { vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f); return mix(mix(mix(hash(i+vec3(0,0,0)), hash(i+vec3(1,0,0)),f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)),f.x),f.y), mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)),f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
            float fbm(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.0; a *= 0.5; } return v; }

            void main() {
                vec3 p = normalize(vPosition) * 3.2;
                float n1 = fbm(p + vec3(uTime * 0.18, -uTime * 0.12, uTime * 0.09));
                float n2 = fbm(p * 2.1 - uTime * 0.25 + n1);
                float pulse = 1.0 + sin(uTime * 1.4) * 0.08;
                vec3 col = mix(uColorDark, uColorBase, smoothstep(0.18, 0.82, n1 * 0.65 + n2 * 0.35));
                float hotSpot = smoothstep(0.68, 0.92, n2);
                col = mix(col, vec3(1.0, 0.98, 0.86), hotSpot * 0.65);
                float rim = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.2);
                col += vec3(1.0, 0.55, 0.12) * rim * 0.65;
                gl_FragColor = vec4(col * pulse, 1.0);
            }
        `
    });
    animatedMaterials.push(sunCoreMat);
    const sunCoreMesh = new THREE.Mesh(sunCoreGeo, sunCoreMat);
    sunGroup.add(sunCoreMesh);

    // Слой 2: Кипящая хромосфера (аддитивная оболочка Френеля)
    const chromoMat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorA: { value: new THREE.Color(0xff9900) },
            uColorB: { value: new THREE.Color(0xff3300) }
        },
        vertexShader: `
            varying vec3 vNormal;
            varying vec3 vViewDir;
            varying vec3 vPos;
            void main() {
                vPos = position;
                vNormal = normalize(normalMatrix * normal);
                vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                vViewDir = -normalize(mvPosition.xyz);
                gl_Position = projectionMatrix * mvPosition;
            }
        `,
        fragmentShader: `
            uniform float uTime;
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            varying vec3 vNormal;
            varying vec3 vViewDir;
            varying vec3 vPos;
            void main() {
                float rim = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.6);
                float wave = 0.72 + 0.28 * sin(vPos.y * 0.22 + uTime * 2.2) * cos(vPos.x * 0.18 - uTime * 1.7);
                vec3 col = mix(uColorB, uColorA, rim);
                gl_FragColor = vec4(col * wave, rim * 0.75);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
    animatedMaterials.push(chromoMat);
    const chromoMesh = new THREE.Mesh(new THREE.SphereGeometry(49.2, 36, 36), chromoMat);
    chromoMesh.raycast = () => {};
    sunGroup.add(chromoMesh);

    // Слой 3: Дуги протуберанцев вокруг Солнца
    const prominenceGroup = new THREE.Group();
    const promSpecs = [
        { r: 12, tube: 0.7, arc: Math.PI, rx: 0.4, ry: 0.8, rz: 0.2, px: 42, py: 10, pz: 0 },
        { r: 15, tube: 0.6, arc: Math.PI, rx: -0.6, ry: 2.4, rz: 0.9, px: -36, py: -22, pz: 14 },
        { r: 11, tube: 0.55, arc: Math.PI, rx: 1.1, ry: -1.1, rz: -0.5, px: 12, py: 38, pz: -20 }
    ];
    promSpecs.forEach(ps => {
        const pGeo = new THREE.TorusGeometry(ps.r, ps.tube, 8, 32, ps.arc);
        const pMat = new THREE.MeshBasicMaterial({
            color: 0xff7722,
            transparent: true,
            opacity: 0.45,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const pMesh = new THREE.Mesh(pGeo, pMat);
        pMesh.position.set(ps.px, ps.py, ps.pz);
        pMesh.rotation.set(ps.rx, ps.ry, ps.rz);
        pMesh.raycast = () => {};
        prominenceGroup.add(pMesh);
    });
    sunGroup.add(prominenceGroup);

    // Слой 4: Объёмная корона (два аддитивных спрайта)
    const innerCorona = new THREE.Sprite(createRadialGlowTexture(THREE, 0xffcc44, 0.85, 0.48, 0xffaa22));
    innerCorona.scale.set(145, 145, 1);
    innerCorona.raycast = () => {};
    sunGroup.add(innerCorona);

    const outerCorona = new THREE.Sprite(createRadialGlowTexture(THREE, 0xff6600, 0.65, 0.26, 0xff4400));
    outerCorona.scale.set(225, 225, 1);
    outerCorona.raycast = () => {};
    sunGroup.add(outerCorona);

    // Hit-сфера (клик по Солнцу -> Глобус-новости)
    const sunHitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(56, 24, 24),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    sunHitMesh.userData = { isSun: true };
    sunGroup.add(sunHitMesh);

    return { sunGroup, sunCoreMesh, chromoMesh, prominenceGroup, innerCorona, outerCorona, sunHitMesh };
}

// 3. Астероидный пояс вокруг Солнечной системы (InstancedMesh для 60 FPS)
export function createAsteroidBelt(THREE, count = 340) {
    const rockGeo = new THREE.DodecahedronGeometry(1.0, 0);
    const rockMat = new THREE.MeshBasicMaterial({
        color: 0x8d889c,
        transparent: true,
        opacity: 0.78
    });
    const instanced = new THREE.InstancedMesh(rockGeo, rockMat, count);
    instanced.raycast = () => {};
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
        // Основной пояс между 4-й (120) и 5-й (160) планетами + редкий внешний пояс Койпера (~295)
        const isKuiper = i >= Math.floor(count * 0.78);
        const radius = isKuiper
            ? 288 + Math.random() * 28
            : 133 + Math.random() * 16;
        const yOff = (Math.random() - 0.5) * (isKuiper ? 14 : 6.5);
        dummy.position.set(Math.cos(angle) * radius, yOff, Math.sin(angle) * radius);
        dummy.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
        const sx = (0.35 + Math.random() * 0.85) * (isKuiper ? 1.15 : 0.9);
        dummy.scale.set(sx, sx * (0.6 + Math.random() * 0.6), sx * (0.6 + Math.random() * 0.6));
        dummy.updateMatrix();
        instanced.setMatrixAt(i, dummy.matrix);

        const shade = isKuiper ? (0.55 + Math.random() * 0.35) : (0.45 + Math.random() * 0.45);
        color.setRGB(shade * (isKuiper ? 0.75 : 1.0), shade * 0.9, shade * (isKuiper ? 1.15 : 0.95));
        if (instanced.setColorAt) instanced.setColorAt(i, color);
    }
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    return instanced;
}

// 4. Улучшенные планеты (8 процедурных планет + объёмные атмосферные оболочки + луны + кольца)
export function createSolarSystemPlanets(THREE, solarSystemGroup, animatedMaterials) {
    const planets3D = [];
    const moonGeo = new THREE.SphereGeometry(1, 14, 14);

    // Спецификации лун для части планет (индексы 2, 4, 5, 6)
    const moonSpecsByPlanet = {
        2: [{ size: 0.75, dist: 5.8, speed: 0.0028, color: 0xd0e4f5, tilt: 0.2 }],
        4: [
            { size: 1.05, dist: 14.5, speed: 0.0022, color: 0xf5dfb8, tilt: 0.12 },
            { size: 0.75, dist: 20.5, speed: 0.0014, color: 0xc2d8ee, tilt: -0.25 }
        ],
        5: [{ size: 0.95, dist: 12.2, speed: 0.0019, color: 0xdcc498, tilt: 0.18 }],
        6: [{ size: 0.82, dist: 9.8, speed: 0.0024, color: 0x9de4ff, tilt: -0.32 }]
    };

    for (let i = 0; i < 8; i++) {
        const orbitGeo = new THREE.RingGeometry(PLANET_DISTANCES[i], PLANET_DISTANCES[i] + 0.32, 96);
        const orbitMat = new THREE.MeshBasicMaterial({
            color: 0x00f0ff,
            transparent: true,
            opacity: 0.15,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        const orbit = new THREE.Mesh(orbitGeo, orbitMat);
        orbit.rotation.x = Math.PI / 2;
        solarSystemGroup.add(orbit);

        const pGeo = new THREE.SphereGeometry(PLANET_SIZES[i], 32, 32);
        const pMat = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uSeed: { value: i * 13.7 },
                uColorA: { value: new THREE.Color(PLANET_PRESETS[i].a) },
                uColorB: { value: new THREE.Color(PLANET_PRESETS[i].b) },
                uColorC: { value: new THREE.Color(PLANET_PRESETS[i].c) },
                uType: { value: i },
                uOctaves: { value: 5 }
            },
            vertexShader: `
                varying vec2 vUv;
                varying vec3 vPosition;
                varying vec3 vNormal;
                varying vec3 vWorldPos;
                varying vec3 vWorldNormal;
                varying vec3 vViewDir;
                void main() {
                    vUv = uv;
                    vPosition = position;
                    vNormal = normalize(normalMatrix * normal);
                    vec4 worldPos = modelMatrix * vec4(position, 1.0);
                    vWorldPos = worldPos.xyz;
                    vWorldNormal = normalize(mat3(modelMatrix) * normal);
                    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                    vViewDir = -normalize(mvPosition.xyz);
                    gl_Position = projectionMatrix * mvPosition;
                }
            `,
            fragmentShader: `
                uniform float uTime;
                uniform float uSeed;
                uniform vec3 uColorA;
                uniform vec3 uColorB;
                uniform vec3 uColorC;
                uniform int uType;
                uniform int uOctaves;

                varying vec2 vUv;
                varying vec3 vPosition;
                varying vec3 vNormal;
                varying vec3 vWorldPos;
                varying vec3 vWorldNormal;
                varying vec3 vViewDir;

                float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
                float noise(vec3 x) { vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f); return mix(mix(mix(hash(i+vec3(0,0,0)), hash(i+vec3(1,0,0)),f.x), mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)),f.x),f.y), mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)),f.x), mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
                float fbm(vec3 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { if (i >= uOctaves) break; v += a * noise(p); p *= 2.0; a *= 0.5; } return v; }

                void main() {
                    vec3 p = normalize(vPosition) * 2.0 + uSeed;
                    float n = 0.0;
                    vec3 col = uColorA;

                    if (uType == 0) {
                        n = fbm(p + uTime * 0.05);
                        col = mix(uColorB, uColorA, smoothstep(0.3, 0.7, n));
                        col = mix(uColorC, col, smoothstep(0.0, 0.4, n));
                    } else if (uType == 1) {
                        float band = sin(p.y * 10.0 + fbm(p * 2.0 + uTime * 0.1) * 2.0);
                        n = fbm(p * 3.0 + uTime * 0.05);
                        col = mix(uColorB, uColorA, smoothstep(-1.0, 1.0, band));
                        col = mix(uColorC, col, n);
                    } else if (uType == 2) {
                        n = fbm(p * 4.0 + uTime * 0.02);
                        float cracks = smoothstep(0.4, 0.45, abs(fbm(p * 8.0) - 0.5));
                        col = mix(uColorA, uColorB, n);
                        col = mix(uColorC, col, cracks);
                    } else if (uType == 3) {
                        n = fbm(p * 3.0 + fbm(p * 5.0 - vec3(0.0, uTime * 0.2, 0.0)));
                        col = mix(uColorB, uColorA, smoothstep(0.2, 0.8, n));
                        col = mix(uColorC, col, smoothstep(0.4, 0.6, n));
                    } else if (uType == 4) {
                        float band = sin(p.y * 12.0 + fbm(p * 3.0 + uTime * 0.05) * 1.5);
                        col = mix(uColorB, uColorA, smoothstep(-0.5, 0.5, band));
                        col = mix(uColorC, col, fbm(p * 5.0));
                    } else if (uType == 5) {
                        n = fbm(vec3(p.x * 0.5, p.y * 4.0, p.z * 0.5) + uTime * 0.05);
                        col = mix(uColorB, uColorA, smoothstep(0.2, 0.8, n));
                        col = mix(uColorC, col, smoothstep(0.0, 0.4, n));
                    } else if (uType == 6) {
                        n = fbm(p * 3.0 + uTime * 0.08);
                        float land = smoothstep(0.55, 0.65, n);
                        col = mix(uColorB, uColorA, smoothstep(0.2, 0.5, n));
                        col = mix(uColorC, col, land);
                    } else if (uType == 7) {
                        float n1 = fbm(p * 2.0 + uTime * 0.1);
                        float n2 = fbm(p * 4.0 - uTime * 0.15);
                        n = (n1 + n2) * 0.5;
                        col = mix(uColorB, uColorA, smoothstep(0.3, 0.7, n));
                        col = mix(uColorC, col, smoothstep(0.6, 0.9, n2));
                    }

                    vec3 sunDir = normalize(-vWorldPos);
                    float sunLight = max(dot(normalize(vWorldNormal), sunDir), 0.0);
                    float diffuse = 0.22 + 0.92 * smoothstep(0.0, 1.0, sunLight);
                    float rim = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.5);
                    vec3 atmoRim = mix(uColorA, uColorC, 0.65) * rim * (0.35 + 0.55 * sunLight);
                    gl_FragColor = vec4(col * diffuse + atmoRim, 1.0);
                }
            `
        });
        animatedMaterials.push(pMat);
        const pMesh = new THREE.Mesh(pGeo, pMat);

        // Объёмная атмосферная оболочка (Fresnel)
        if (PLANET_PRESETS[i].atmo) {
            const atmoGeo = new THREE.SphereGeometry(PLANET_SIZES[i] * 1.16, 24, 24);
            const atmoMat = new THREE.ShaderMaterial({
                uniforms: {
                    uColor: { value: new THREE.Color(PLANET_PRESETS[i].atmo) }
                },
                vertexShader: `
                    varying vec3 vNormal;
                    varying vec3 vViewDir;
                    void main() {
                        vNormal = normalize(normalMatrix * normal);
                        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                        vViewDir = -normalize(mvPosition.xyz);
                        gl_Position = projectionMatrix * mvPosition;
                    }
                `,
                fragmentShader: `
                    uniform vec3 uColor;
                    varying vec3 vNormal;
                    varying vec3 vViewDir;
                    void main() {
                        float rim = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.8);
                        gl_FragColor = vec4(uColor, rim * 0.68);
                    }
                `,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending
            });
            const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
            atmoMesh.raycast = () => {};
            pMesh.add(atmoMesh);
        }

        // Кольца у 5-й планеты (индекс 4) + тонкое ледяное кольцо у 7-й (индекс 6)
        if (i === 4) {
            const ringGroup = new THREE.Group();
            const ringColor = 0xe8c890;
            const ringColorDark = 0xa08050;
            const baseRadius = PLANET_SIZES[i];
            const ringSpecs = [
                { inner: 1.35, outer: 1.55, opacity: 0.55, color: ringColor },
                { inner: 1.60, outer: 1.75, opacity: 0.30, color: ringColorDark },
                { inner: 1.80, outer: 2.00, opacity: 0.65, color: ringColor },
                { inner: 2.05, outer: 2.20, opacity: 0.20, color: ringColorDark },
                { inner: 2.25, outer: 2.35, opacity: 0.40, color: ringColor }
            ];
            ringSpecs.forEach(spec => {
                const rGeo = new THREE.RingGeometry(baseRadius * spec.inner, baseRadius * spec.outer, 96);
                const rMat = new THREE.MeshBasicMaterial({
                    color: spec.color,
                    transparent: true,
                    opacity: spec.opacity,
                    side: THREE.DoubleSide,
                    depthWrite: false,
                    blending: THREE.AdditiveBlending
                });
                ringGroup.add(new THREE.Mesh(rGeo, rMat));
            });
            ringGroup.rotation.x = Math.PI / 2 + 0.35;
            ringGroup.userData.spin = 0.00015;
            pMesh.add(ringGroup);
            pMesh.userData.ringGroup = ringGroup;
        } else if (i === 6) {
            const iceRingGroup = new THREE.Group();
            const baseRadius = PLANET_SIZES[i];
            const iceGeo = new THREE.RingGeometry(baseRadius * 1.45, baseRadius * 1.72, 64);
            const iceMat = new THREE.MeshBasicMaterial({
                color: 0x6ee7ff,
                transparent: true,
                opacity: 0.28,
                side: THREE.DoubleSide,
                depthWrite: false,
                blending: THREE.AdditiveBlending
            });
            iceRingGroup.add(new THREE.Mesh(iceGeo, iceMat));
            iceRingGroup.rotation.x = Math.PI / 2 - 0.55;
            iceRingGroup.userData.spin = -0.0002;
            pMesh.add(iceRingGroup);
            pMesh.userData.ringGroup = iceRingGroup;
        }

        // Луны у части планет
        const moons = [];
        const specs = moonSpecsByPlanet[i];
        if (specs) {
            specs.forEach(ms => {
                const moonPivot = new THREE.Group();
                moonPivot.rotation.z = ms.tilt;
                const mMesh = new THREE.Mesh(moonGeo, new THREE.MeshBasicMaterial({ color: ms.color }));
                mMesh.scale.setScalar(ms.size);
                mMesh.position.set(ms.dist, 0, 0);
                mMesh.raycast = () => {};
                moonPivot.add(mMesh);

                // Тонкая орбита луны
                const mOrbit = new THREE.Mesh(
                    new THREE.RingGeometry(ms.dist - 0.08, ms.dist + 0.08, 36),
                    new THREE.MeshBasicMaterial({ color: ms.color, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })
                );
                mOrbit.rotation.x = Math.PI / 2;
                mOrbit.raycast = () => {};
                moonPivot.add(mOrbit);

                pMesh.add(moonPivot);
                moons.push({ pivot: moonPivot, speed: ms.speed, angle: Math.random() * Math.PI * 2 });
            });
        }

        const pGlowSprite = new THREE.Sprite(createRadialGlowTexture(THREE, PLANET_PRESETS[i].c, 1.0, 0.3, PLANET_PRESETS[i].c));
        pGlowSprite.scale.setScalar(PLANET_SIZES[i] * 4.2);
        pGlowSprite.raycast = () => {};
        pMesh.add(pGlowSprite);

        solarSystemGroup.add(pMesh);
        planets3D.push({
            mesh: pMesh,
            glow: pGlowSprite,
            moons,
            distance: PLANET_DISTANCES[i],
            angle: Math.random() * Math.PI * 2,
            speed: PLANET_SPEEDS[i]
        });
    }

    return planets3D;
}

// 5. Детализированная конструкция Портала (двойные вращающиеся рунические кольца + вихревое ядро)
export function createUpgradedPortalMesh(THREE, star, labelKey, animatedMaterials) {
    const portalGroup = new THREE.Group();

    // Внешнее руническое/энергетическое кольцо + 8 кристаллических пилонов
    const outerRingGroup = new THREE.Group();
    const outerTorus = new THREE.Mesh(
        new THREE.TorusGeometry(19.2, 1.55, 16, 64),
        new THREE.MeshBasicMaterial({ color: 0x9b30ff })
    );
    outerTorus.userData = { starId: star.id };
    outerRingGroup.add(outerTorus);

    const pylonGeo = new THREE.OctahedronGeometry(2.1, 0);
    const pylonMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        const pylon = new THREE.Mesh(pylonGeo, pylonMat);
        pylon.position.set(Math.cos(ang) * 19.2, Math.sin(ang) * 19.2, 0);
        pylon.rotation.z = ang;
        pylon.scale.set(1.35, 0.65, 0.65);
        pylon.userData = { starId: star.id };
        outerRingGroup.add(pylon);
    }
    portalGroup.add(outerRingGroup);

    // Внутреннее контр-вращающееся энергетическое кольцо
    const innerRingGroup = new THREE.Group();
    const innerTorus = new THREE.Mesh(
        new THREE.TorusGeometry(14.8, 0.85, 12, 56),
        new THREE.MeshBasicMaterial({ color: 0xff2a85, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    innerTorus.userData = { starId: star.id };
    innerRingGroup.add(innerTorus);
    portalGroup.add(innerRingGroup);

    // Наклонное гироскопическое кольцо-стабилизатор
    const gyroRing = new THREE.Mesh(
        new THREE.TorusGeometry(22.4, 0.35, 8, 64),
        new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    gyroRing.rotation.x = 0.55;
    gyroRing.raycast = () => {};
    portalGroup.add(gyroRing);

    // Вихревое ядро (шейдерный диск)
    const vortexMat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uColorA: { value: new THREE.Color(0x9b30ff) },
            uColorB: { value: new THREE.Color(0xff2a85) },
            uColorC: { value: new THREE.Color(0x00f0ff) }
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
            uniform vec3 uColorC;
            varying vec2 vUv;
            void main() {
                vec2 p = (vUv - 0.5) * 2.0;
                float r = length(p);
                if (r > 1.0) discard;
                float ang = atan(p.y, p.x);
                float swirl = sin(ang * 5.0 - r * 11.0 + uTime * 3.2) * 0.5 + 0.5;
                float core = 1.0 - smoothstep(0.0, 0.38, r);
                vec3 col = mix(uColorA, uColorB, swirl);
                col = mix(col, uColorC, core * 0.85);
                col += vec3(1.0) * smoothstep(0.18, 0.0, r) * 0.7;
                float alpha = (1.0 - smoothstep(0.75, 1.0, r)) * (0.48 + 0.42 * swirl);
                gl_FragColor = vec4(col, alpha);
            }
        `,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    });
    if (animatedMaterials) animatedMaterials.push(vortexMat);
    const vortexDisc = new THREE.Mesh(new THREE.CircleGeometry(14.6, 40), vortexMat);
    vortexDisc.userData = { starId: star.id };
    portalGroup.add(vortexDisc);

    // Спиральный поток частиц
    const pSpiralGeo = new THREE.BufferGeometry();
    const pSpiralPos = new Float32Array(220 * 3);
    for (let j = 0; j < 220; j++) {
        const frac = j / 220;
        const t = frac * Math.PI * 11;
        const r = frac * 17.5;
        pSpiralPos[j * 3] = Math.cos(t) * r;
        pSpiralPos[j * 3 + 1] = Math.sin(t) * r;
        pSpiralPos[j * 3 + 2] = (Math.random() - 0.5) * 5;
    }
    pSpiralGeo.setAttribute('position', new THREE.BufferAttribute(pSpiralPos, 3));
    const pSpiral = new THREE.Points(
        pSpiralGeo,
        new THREE.PointsMaterial({ color: 0xff2a85, size: 2.1, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    pSpiral.userData = { starId: star.id };
    portalGroup.add(pSpiral);

    const pGlowSprite = new THREE.Sprite(createRadialGlowTexture(THREE, 0xff2a85, 1.0, 0.78, 0xd040ff));
    pGlowSprite.scale.set(92, 92, 1);
    pGlowSprite.raycast = () => {};
    portalGroup.add(pGlowSprite);

    const pOuterHalo = new THREE.Sprite(createRadialGlowTexture(THREE, 0x9b30ff, 0.9, 0.48, 0xff2a85));
    pOuterHalo.scale.set(152, 152, 1);
    pOuterHalo.raycast = () => {};
    portalGroup.add(pOuterHalo);

    portalGroup.userData = {
        starId: star.id,
        isDim: false,
        isCustom: true,
        labelKey,
        objType: 'portal',
        outerRingGroup,
        innerRingGroup,
        gyroRing,
        vortexDisc,
        pSpiral,
        pGlowSprite,
        pOuterHalo
    };
    return portalGroup;
}

export function updatePortalMeshAnimation(mesh, delta) {
    const u = mesh.userData;
    if (u.outerRingGroup) u.outerRingGroup.rotation.z += 0.00045 * delta;
    if (u.innerRingGroup) u.innerRingGroup.rotation.z -= 0.0009 * delta;
    if (u.gyroRing) {
        u.gyroRing.rotation.y += 0.0012 * delta;
        u.gyroRing.rotation.x += 0.0005 * delta;
    }
    if (u.pSpiral) u.pSpiral.rotation.z += 0.0012 * delta;
}

// 6. Улучшенная геометрия кометы (неправильное ледяное ядро + кома + двойной хвост + шлейф частиц)
export function createUpgradedComet(THREE) {
    const cometGroup = new THREE.Group();

    const cHitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(22, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.0, depthWrite: false })
    );
    cometGroup.add(cHitMesh);

    // Неправильное гранёное ледяное ядро кометы
    const nucleusGeo = new THREE.IcosahedronGeometry(2.8, 1);
    const posAttr = nucleusGeo.getAttribute('position');
    for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i), vy = posAttr.getY(i), vz = posAttr.getZ(i);
        const deform = 0.82 + 0.36 * Math.abs(Math.sin(vx * 2.7 + vy * 1.9 + vz * 3.1));
        posAttr.setXYZ(i, vx * deform, vy * deform, vz * deform * 1.25);
    }
    nucleusGeo.computeVertexNormals();
    const cHead = new THREE.Mesh(nucleusGeo, new THREE.MeshBasicMaterial({ color: 0xeefaff }));
    cometGroup.add(cHead);

    // Внутренняя кома
    const cComa = new THREE.Mesh(
        new THREE.SphereGeometry(4.8, 24, 24),
        new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.48, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    cometGroup.add(cComa);

    // Спрайты свечения
    const cGlowCyan = new THREE.Sprite(createRadialGlowTexture(THREE, 0x00f0ff, 1.0, 0.85, 0x00f0ff));
    cGlowCyan.scale.set(24, 24, 1);
    cometGroup.add(cGlowCyan);

    const cGlowPink = new THREE.Sprite(createRadialGlowTexture(THREE, 0xff2a85, 0.85, 0.55, 0xff2a85));
    cGlowPink.scale.set(34, 34, 1);
    cometGroup.add(cGlowPink);

    const cBloomAura = new THREE.Sprite(createRadialGlowTexture(THREE, 0x00f0ff, 0.95, 0.65, 0x00f0ff));
    cBloomAura.scale.set(58, 58, 1);
    cBloomAura.raycast = () => {};
    cometGroup.add(cBloomAura);

    // Внутренний голубой ионный хвост
    const cTailCyanGeo = new THREE.ConeGeometry(2.6, 56, 20, 1, true);
    cTailCyanGeo.translate(0, -28, 0);
    cTailCyanGeo.rotateX(Math.PI / 2);
    cometGroup.add(new THREE.Mesh(cTailCyanGeo, new THREE.MeshBasicMaterial({
        color: 0x00f0ff, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    })));

    // Внешний розовый плазменный хвост
    const cTailPinkGeo = new THREE.ConeGeometry(7.2, 68, 20, 1, true);
    cTailPinkGeo.translate(0, -34, 0);
    cTailPinkGeo.rotateX(Math.PI / 2);
    cometGroup.add(new THREE.Mesh(cTailPinkGeo, new THREE.MeshBasicMaterial({
        color: 0xff2a85, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    })));

    // Смещённый пылевой хвост (золотисто-голубой)
    const cTailDustGeo = new THREE.ConeGeometry(4.5, 50, 16, 1, true);
    cTailDustGeo.translate(0, -25, 0);
    cTailDustGeo.rotateX(Math.PI / 2 + 0.08);
    cometGroup.add(new THREE.Mesh(cTailDustGeo, new THREE.MeshBasicMaterial({
        color: 0xffe6aa, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    })));

    // Частицы шлейфа кометы
    const cPtsCount = 150;
    const cPtsGeo = new THREE.BufferGeometry();
    const cPtsPos = new Float32Array(cPtsCount * 3);
    const cPtsCol = new Float32Array(cPtsCount * 3);
    const cColCyan = new THREE.Color(0x00f0ff), cColPink = new THREE.Color(0xff2a85), cColWhite = new THREE.Color(0xffffff);
    for (let i = 0; i < cPtsCount; i++) {
        const distBack = Math.pow(Math.random(), 0.72) * 74;
        const spread = (distBack / 74) * 8.5 + 0.6;
        const ang = Math.random() * Math.PI * 2;
        const rad = Math.random() * spread;
        cPtsPos[i * 3] = Math.cos(ang) * rad;
        cPtsPos[i * 3 + 1] = Math.sin(ang) * rad;
        cPtsPos[i * 3 + 2] = -distBack;
        const cPick = i % 3 === 0 ? cColCyan : (i % 3 === 1 ? cColPink : cColWhite);
        cPtsCol[i * 3] = cPick.r;
        cPtsCol[i * 3 + 1] = cPick.g;
        cPtsCol[i * 3 + 2] = cPick.b;
    }
    cPtsGeo.setAttribute('position', new THREE.BufferAttribute(cPtsPos, 3));
    cPtsGeo.setAttribute('color', new THREE.BufferAttribute(cPtsCol, 3));
    const cTailParticles = new THREE.Points(cPtsGeo, new THREE.PointsMaterial({
        size: 1.9, vertexColors: true, transparent: true, opacity: 0.88, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    cometGroup.add(cTailParticles);

    cometGroup.userData.cHead = cHead;
    cometGroup.userData.cBloomAura = cBloomAura;
    cometGroup.userData.cGlowCyan = cGlowCyan;
    cometGroup.userData.cGlowPink = cGlowPink;
    cometGroup.userData.tailParticles = cTailParticles;
    cometGroup.userData.curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-1000, 500, 200),
        new THREE.Vector3(-300, 200, -100),
        new THREE.Vector3(200, -100, 300),
        new THREE.Vector3(800, -400, -200)
    ]);
    cometGroup.userData.t = 0;

    return cometGroup;
}

// 7. Легендарный межзвёздный зонд «Вояджер» (параболическая антенна + корпус + Золотая пластинка + радиомаяк)
export function createVoyagerProbe(THREE) {
    const voyagerGroup = new THREE.Group();
    voyagerGroup.name = 'voyager-probe';

    const goldDishMat = new THREE.MeshBasicMaterial({
        color: 0xf4d27a,
        side: THREE.DoubleSide
    });
    const goldAccentMat = new THREE.MeshBasicMaterial({
        color: 0xffd54f
    });
    const darkBusMat = new THREE.MeshBasicMaterial({
        color: 0x2d3448
    });
    const strutMat = new THREE.MeshBasicMaterial({
        color: 0xaab7d4
    });

    // Параболическая антенна высокого усиления (LatheGeometry)
    const dishPoints = [];
    for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const r = t * 11.5;
        const y = t * t * 3.6;
        dishPoints.push(new THREE.Vector2(r, y));
    }
    const dishGeo = new THREE.LatheGeometry(dishPoints, 32);
    const dishMesh = new THREE.Mesh(dishGeo, goldDishMat);
    dishMesh.position.y = 2.2;
    dishMesh.userData.isVoyager = true;
    voyagerGroup.add(dishMesh);

    // Ободок антенны
    const dishRim = new THREE.Mesh(
        new THREE.TorusGeometry(11.5, 0.28, 8, 36),
        goldAccentMat
    );
    dishRim.rotation.x = Math.PI / 2;
    dishRim.position.y = 5.8;
    voyagerGroup.add(dishRim);

    // Тренога и облучатель в фокусе параболы
    const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.65, 2.0, 12), goldAccentMat);
    feedHorn.position.y = 7.6;
    voyagerGroup.add(feedHorn);
    for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * Math.PI * 2;
        const legGeo = new THREE.CylinderGeometry(0.16, 0.16, 7.2, 6);
        const leg = new THREE.Mesh(legGeo, strutMat);
        leg.position.set(Math.cos(ang) * 3.6, 5.2, Math.sin(ang) * 3.6);
        leg.lookAt(0, 7.6, 0);
        leg.rotateX(Math.PI / 2);
        voyagerGroup.add(leg);
    }

    // Десятиугольный корпус (bus)
    const busMesh = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 3.8, 10), darkBusMat);
    busMesh.position.y = -0.2;
    busMesh.userData.isVoyager = true;
    voyagerGroup.add(busMesh);

    // Знаменитая Золотая пластинка Вояджера на борту корпуса
    const recordGroup = new THREE.Group();
    recordGroup.position.set(4.85, -0.2, 0);
    recordGroup.rotation.z = Math.PI / 2;
    const recordDisk = new THREE.Mesh(
        new THREE.CylinderGeometry(2.3, 2.3, 0.35, 28),
        new THREE.MeshBasicMaterial({ color: 0xffe066 })
    );
    const recordGroove = new THREE.Mesh(
        new THREE.TorusGeometry(1.45, 0.12, 8, 28),
        new THREE.MeshBasicMaterial({ color: 0xffa62b })
    );
    recordGroove.rotation.x = Math.PI / 2;
    recordGroove.position.y = 0.2;
    recordGroup.add(recordDisk, recordGroove);
    recordGroup.userData.isVoyager = true;
    voyagerGroup.add(recordGroup);

    // Длинная штанга магнитометра
    const magBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, 24, 6), strutMat);
    magBoom.rotation.z = Math.PI / 2;
    magBoom.position.set(-14.5, -0.5, 0);
    voyagerGroup.add(magBoom);

    // Штанга РИТЭГ (источник энергии)
    const rtgBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 11, 8), darkBusMat);
    rtgBoom.rotation.z = -Math.PI / 3;
    rtgBoom.position.set(6.5, -4.2, 3.5);
    voyagerGroup.add(rtgBoom);

    // Две тонкие дипольные радиоантенны (V-образные)
    [-0.45, 0.45].forEach(ang => {
        const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 18, 6), goldAccentMat);
        whip.rotation.x = ang;
        whip.rotation.z = Math.PI * 0.22;
        whip.position.set(-4.5, -6.5, Math.sin(ang) * 6.5);
        voyagerGroup.add(whip);
    });

    // Тонкий золотисто-голубой радиомаяк (пульсирует в animate3D)
    const beaconSprite = new THREE.Sprite(createRadialGlowTexture(THREE, 0xffe07a, 0.95, 0.72, 0x00f0ff));
    beaconSprite.scale.set(34, 34, 1);
    beaconSprite.position.set(0, 8.2, 0);
    beaconSprite.raycast = () => {};
    voyagerGroup.add(beaconSprite);

    // Невидимая сфера для удобного клика/скана
    const hitSphere = new THREE.Mesh(
        new THREE.SphereGeometry(26, 16, 16),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    hitSphere.userData = { isVoyager: true, landmarkKey: 'voyager' };
    voyagerGroup.add(hitSphere);

    voyagerGroup.userData = {
        isVoyager: true,
        beaconSprite,
        hitSphere
    };
    return voyagerGroup;
}
