// Visual Effects, Cosmic Landmarks, Nebula Evolution, Optical Bloom & Cinematic Camera
// Three.js r147 compatible

import {
    createEnhancedSunMaterial,
    createSunCoronaMaterial,
    createSunProminenceMaterial,
    createGalacticSkyMaterial,
    createEvolvingNebulaMaterial,
    createNebulaRingShaderMaterial,
    createOpticalGlowMaterial,
    createBloomExtractMaterial,
    createBloomBlurMaterial,
    createBloomCompositeMaterial,
    createPulsarCoreMaterial,
    createPulsarJetMaterial,
    createBlackHoleEventHorizonMaterial,
    createAccretionDiskMaterial,
    createGravitationalLensRingMaterial,
    createCometTailShaderMaterial
} from '../shaders/cosmicShaders.js';

function getTHREE() {
    if (typeof window !== 'undefined' && window.THREE) return window.THREE;
    if (typeof globalThis !== 'undefined' && globalThis.THREE) return globalThis.THREE;
    throw new Error('Three.js (window.THREE) is not loaded');
}

// Module-level visual state
const vfxState = {
    initialized: false,
    quality: 'high',           // 'high' | 'medium' | 'low'
    bloomUserMultiplier: 1.0,  // 0.0 .. 1.6 (controllable from UI slider)
    eventsEnabled: true,       // meteor showers & cosmic events toggle
    nebulaeEnabled: true,      // background & shader nebulae visibility
    cameraDriftEnabled: true,  // subtle idle camera breathing drift toggle
    animatedShaders: [],
    galacticSkyMesh: null,
    galacticSkyMat: null,
    sunGroup: null,
    sunCoreMat: null,
    sunCoronaMat: null,
    sunOpticalGlows: [],
    pulsarGroup: null,
    pulsarRotor: null,
    pulsarHitMesh: null,
    pulsarCoreMat: null,
    pulsarJetMats: [],
    pulsarGlow: null,
    blackHoleGroup: null,
    blackHoleHitMesh: null,
    blackHoleDiskMesh: null,
    blackHoleParticles: null,
    blackHoleParticleData: null,
    blackHoleLensSprite: null,
    meteorGroup: null,
    meteors: [],
    nextShowerTime: 0,
    bloomPipeline: null,
    landmarks: {
        sun: { name: 'Солнце', x: 0, y: 0, z: 0, viewDist: 230 },
        pulsar: { name: 'Пульсар PSR-Vela', x: -680, y: 310, z: -320, viewDist: 210 },
        blackHole: { name: 'Гаргантюа (Чёрная дыра)', x: 760, y: -240, z: -360, viewDist: 260 }
    },
    nebulaEvoMap: new Map(), // starId -> smoothed evolution value
    lastNebulaScanTime: 0,
    camDrift: { x: 0, y: 0 }
};

// ============================================================================
// OPTICAL BLOOM PIPELINE (Lightweight, WebGL1/WebGL2 safe, zero black screen)
// ============================================================================

class OpticalBloomPipeline {
    constructor(renderer) {
        const THREE = getTHREE();
        this.renderer = renderer;
        this.valid = false;
        this.width = 0;
        this.height = 0;
        this.scale = 0.25; // Quarter-res blur for silky 60fps performance

        try {
            this.quadScene = new THREE.Scene();
            this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
            this.quadGeo = new THREE.PlaneGeometry(2, 2);

            this.extractMat = createBloomExtractMaterial(0.62);
            this.blurMat = createBloomBlurMaterial();
            this.compositeMat = createBloomCompositeMaterial(0.42);

            this.quadMesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
            this.quadMesh.frustumCulled = false;
            this.quadScene.add(this.quadMesh);

            const size = new THREE.Vector2();
            renderer.getDrawingBufferSize(size);
            this._createTargets(Math.max(2, Math.floor(size.x)), Math.max(2, Math.floor(size.y)));
            this.valid = true;
        } catch (err) {
            console.warn('[visualEffects] Optical bloom init fallback to direct render:', err);
            this.valid = false;
        }
    }

    _createTargets(w, h) {
        const THREE = getTHREE();
        this._disposeTargets();
        this.width = w;
        this.height = h;
        const bw = Math.max(2, Math.floor(w * this.scale));
        const bh = Math.max(2, Math.floor(h * this.scale));

        const rtOpts = {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat,
            type: THREE.UnsignedByteType,
            stencilBuffer: false
        };

        this.sceneRT = new THREE.WebGLRenderTarget(w, h, { ...rtOpts, depthBuffer: true });
        this.blurRTA = new THREE.WebGLRenderTarget(bw, bh, { ...rtOpts, depthBuffer: false });
        this.blurRTB = new THREE.WebGLRenderTarget(bw, bh, { ...rtOpts, depthBuffer: false });
        this.bloomW = bw;
        this.bloomH = bh;
    }

    _disposeTargets() {
        if (this.sceneRT) { this.sceneRT.dispose(); this.sceneRT = null; }
        if (this.blurRTA) { this.blurRTA.dispose(); this.blurRTA = null; }
        if (this.blurRTB) { this.blurRTB.dispose(); this.blurRTB = null; }
    }

    ensureSize() {
        if (!this.valid || !this.renderer) return;
        const THREE = getTHREE();
        const size = new THREE.Vector2();
        this.renderer.getDrawingBufferSize(size);
        const w = Math.max(2, Math.floor(size.x));
        const h = Math.max(2, Math.floor(size.y));
        if (w !== this.width || h !== this.height) {
            this._createTargets(w, h);
        }
    }

    render(scene, camera, strength, blurPasses = 2) {
        if (!this.valid || strength <= 0.01) {
            this.renderer.render(scene, camera);
            return;
        }

        try {
            this.ensureSize();
            const r = this.renderer;
            const prevTarget = r.getRenderTarget();

            // 1. Render main 3D scene to offscreen target
            r.setRenderTarget(this.sceneRT);
            r.clear();
            r.render(scene, camera);

            // 2. Bright-pass extract into blurRTA
            this.extractMat.uniforms.tDiffuse.value = this.sceneRT.texture;
            this.quadMesh.material = this.extractMat;
            r.setRenderTarget(this.blurRTA);
            r.render(this.quadScene, this.quadCamera);

            // 3. Separable Gaussian blur ping-pong
            this.quadMesh.material = this.blurMat;
            for (let i = 0; i < blurPasses; i++) {
                const spread = 1.0 + i * 0.85;
                // Horizontal pass: blurRTA -> blurRTB
                this.blurMat.uniforms.tDiffuse.value = this.blurRTA.texture;
                this.blurMat.uniforms.uTexelStep.value.set(spread / this.bloomW, 0);
                r.setRenderTarget(this.blurRTB);
                r.render(this.quadScene, this.quadCamera);

                // Vertical pass: blurRTB -> blurRTA
                this.blurMat.uniforms.tDiffuse.value = this.blurRTB.texture;
                this.blurMat.uniforms.uTexelStep.value.set(0, spread / this.bloomH);
                r.setRenderTarget(this.blurRTA);
                r.render(this.quadScene, this.quadCamera);
            }

            // 4. Composite base scene + bloom to screen (or previous target)
            this.compositeMat.uniforms.tScene.value = this.sceneRT.texture;
            this.compositeMat.uniforms.tBloom.value = this.blurRTA.texture;
            this.compositeMat.uniforms.uStrength.value = strength;
            this.quadMesh.material = this.compositeMat;
            r.setRenderTarget(prevTarget);
            r.render(this.quadScene, this.quadCamera);
        } catch (err) {
            console.warn('[visualEffects] Bloom render error, falling back:', err);
            this.valid = false;
            this.renderer.setRenderTarget(null);
            this.renderer.render(scene, camera);
        }
    }

    dispose() {
        this._disposeTargets();
        if (this.quadGeo) this.quadGeo.dispose();
        if (this.extractMat) this.extractMat.dispose();
        if (this.blurMat) this.blurMat.dispose();
        if (this.compositeMat) this.compositeMat.dispose();
        this.valid = false;
    }
}

// ============================================================================
// COSMIC OBJECT BUILDERS
// ============================================================================

function buildGalacticSky(scene) {
    const THREE = getTHREE();
    const skyGeo = new THREE.SphereGeometry(7200, 40, 28);
    const skyMat = createGalacticSkyMaterial({ intensity: 1.0, octaves: 4.0 });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    skyMesh.name = 'galactic-sky-dome';
    skyMesh.renderOrder = -20;
    skyMesh.frustumCulled = false;
    skyMesh.raycast = () => {};
    scene.add(skyMesh);

    vfxState.galacticSkyMesh = skyMesh;
    vfxState.galacticSkyMat = skyMat;
    vfxState.animatedShaders.push(skyMat);
}

function enhanceSun(solarSystemGroup) {
    if (!solarSystemGroup) return;
    const THREE = getTHREE();

    // Find existing sun core mesh (radius ~46 sphere without isSun hit flag) and upgrade its material
    const sunCoreMat = createEnhancedSunMaterial({ octaves: 5.0 });
    let replacedCore = false;
    solarSystemGroup.traverse(obj => {
        if (replacedCore) return;
        if (obj.isMesh && !obj.userData?.isSun && obj.geometry?.type === 'SphereGeometry') {
            const radius = obj.geometry.parameters?.radius;
            if (radius && radius >= 40 && radius <= 52) {
                const oldMat = obj.material;
                if (oldMat) {
                    if (typeof window !== 'undefined' && Array.isArray(window.animatedMaterials)) {
                        const idx = window.animatedMaterials.indexOf(oldMat);
                        if (idx !== -1) window.animatedMaterials.splice(idx, 1);
                    }
                    if (oldMat.dispose) oldMat.dispose();
                }
                obj.material = sunCoreMat;
                replacedCore = true;
            }
        }
    });

    const sunEnhancements = new THREE.Group();
    sunEnhancements.name = 'sun-vfx-enhancements';

    if (!replacedCore) {
        // Fallback: add enhanced photosphere shell if not found
        const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(46.2, 48, 48), sunCoreMat);
        coreMesh.raycast = () => {};
        sunEnhancements.add(coreMesh);
    }
    vfxState.sunCoreMat = sunCoreMat;
    vfxState.animatedShaders.push(sunCoreMat);

    // Volumetric Fresnel corona shell
    const coronaMat = createSunCoronaMaterial({ opacity: 0.56 });
    const coronaMesh = new THREE.Mesh(new THREE.SphereGeometry(58, 40, 40), coronaMat);
    coronaMesh.raycast = () => {};
    sunEnhancements.add(coronaMesh);
    vfxState.sunCoronaMat = coronaMat;
    vfxState.animatedShaders.push(coronaMat);

    // 3 Magnetic Solar Prominence Arches around the sun's limb
    const archConfigs = [
        { rotX: 0.25, rotY: 0.4, rotZ: 0.15, span: 0.55, height: 63, seed: 1.3 },
        { rotX: -0.45, rotY: 2.5, rotZ: -0.3, span: 0.65, height: 66, seed: 7.8 },
        { rotX: 0.85, rotY: 4.3, rotZ: 0.5, span: 0.48, height: 60, seed: 14.2 }
    ];
    archConfigs.forEach(cfg => {
        const r = 45.2;
        const p0 = new THREE.Vector3(Math.cos(-cfg.span) * r, Math.sin(-cfg.span) * r, 0);
        const p1 = new THREE.Vector3(cfg.height, 0, 8);
        const p2 = new THREE.Vector3(Math.cos(cfg.span) * r, Math.sin(cfg.span) * r, 0);
        const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
        const tubeGeo = new THREE.TubeGeometry(curve, 24, 2.2, 8, false);
        const promMat = createSunProminenceMaterial({ seed: cfg.seed, opacity: 0.58 });
        const promMesh = new THREE.Mesh(tubeGeo, promMat);
        promMesh.rotation.set(cfg.rotX, cfg.rotY, cfg.rotZ);
        promMesh.raycast = () => {};
        sunEnhancements.add(promMesh);
        vfxState.animatedShaders.push(promMat);
    });

    // Subtle optical diffraction flare sprite (complements geometry.js inner/outer corona)
    const outerGlowMat = createOpticalGlowMaterial(0xffaa33, { opacity: 0.34, spikes: 0.42, coreSize: 0.15 });
    const outerGlow = new THREE.Sprite(outerGlowMat);
    outerGlow.scale.set(310, 310, 1);
    outerGlow.raycast = () => {};
    sunEnhancements.add(outerGlow);

    vfxState.sunOpticalGlows = [
        { sprite: outerGlow, baseOpacity: 0.34 }
    ];
    vfxState.animatedShaders.push(outerGlowMat);

    solarSystemGroup.add(sunEnhancements);
    vfxState.sunGroup = sunEnhancements;
}

function buildPulsar(scene) {
    const THREE = getTHREE();
    const lm = vfxState.landmarks.pulsar;
    const pulsarGroup = new THREE.Group();
    pulsarGroup.name = 'cosmic-pulsar';
    pulsarGroup.position.set(lm.x, lm.y, lm.z);

    // Tilted rotating lighthouse frame
    const rotor = new THREE.Group();
    rotor.rotation.z = 0.52;
    rotor.rotation.x = 0.34;
    pulsarGroup.add(rotor);

    // Neutron star core
    const coreMat = createPulsarCoreMaterial();
    const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(12, 32, 32), coreMat);
    coreMesh.raycast = () => {};
    rotor.add(coreMesh);
    vfxState.pulsarCoreMat = coreMat;
    vfxState.animatedShaders.push(coreMat);

    // Dual relativistic jets (+Y and -Y)
    const jetHeight = 230;
    const jetGeo = new THREE.CylinderGeometry(24, 3.2, jetHeight, 24, 1, true);
    // Shift geometry so base starts at origin and extends along +Y
    jetGeo.translate(0, jetHeight * 0.5, 0);

    const jetMatTop = createPulsarJetMaterial();
    const jetTop = new THREE.Mesh(jetGeo, jetMatTop);
    jetTop.raycast = () => {};
    rotor.add(jetTop);

    const jetMatBot = createPulsarJetMaterial();
    const jetBot = new THREE.Mesh(jetGeo, jetMatBot);
    jetBot.rotation.z = Math.PI;
    jetBot.raycast = () => {};
    rotor.add(jetBot);

    vfxState.pulsarJetMats = [jetMatTop, jetMatBot];
    vfxState.animatedShaders.push(jetMatTop, jetMatBot);

    // Pulsing magnetic field rings (equatorial + dipole)
    const ringGeo = new THREE.TorusGeometry(28, 0.7, 12, 64);
    const ringMat = new THREE.MeshBasicMaterial({
        color: 0x00e5ff,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const ring1 = new THREE.Mesh(ringGeo, ringMat);
    ring1.rotation.x = Math.PI * 0.5;
    ring1.raycast = () => {};
    rotor.add(ring1);

    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(40, 0.45, 10, 64), ringMat.clone());
    ring2.material.color.setHex(0x9b5cff);
    ring2.material.opacity = 0.28;
    ring2.rotation.y = Math.PI * 0.35;
    ring2.raycast = () => {};
    rotor.add(ring2);

    // Optical core glow sprite
    const glowMat = createOpticalGlowMaterial(0x38e8ff, { opacity: 0.85, spikes: 0.55, coreSize: 0.20 });
    const glowSprite = new THREE.Sprite(glowMat);
    glowSprite.scale.set(135, 135, 1);
    glowSprite.raycast = () => {};
    pulsarGroup.add(glowSprite);
    vfxState.pulsarGlow = glowSprite;
    vfxState.animatedShaders.push(glowMat);

    scene.add(pulsarGroup);
    const pulsarHit = new THREE.Mesh(
        new THREE.SphereGeometry(52, 16, 16),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    pulsarHit.userData = { landmarkKey: 'pulsar' };
    pulsarGroup.add(pulsarHit);
    vfxState.pulsarHitMesh = pulsarHit;
    vfxState.pulsarGroup = pulsarGroup;
    vfxState.pulsarRotor = rotor;
}

function buildDistantBlackHole(scene) {
    const THREE = getTHREE();
    const lm = vfxState.landmarks.blackHole;
    const bhGroup = new THREE.Group();
    bhGroup.name = 'cosmic-black-hole';
    bhGroup.position.set(lm.x, lm.y, lm.z);

    // Pitch-black event horizon with razor-sharp photon ring
    const horizonMat = createBlackHoleEventHorizonMaterial();
    const horizonMesh = new THREE.Mesh(new THREE.SphereGeometry(24, 40, 40), horizonMat);
    horizonMesh.raycast = () => {};
    bhGroup.add(horizonMesh);
    vfxState.animatedShaders.push(horizonMat);

    // Relativistic Doppler accretion disk (RingGeometry in unit space 0.26..1.0 scaled to 105)
    const diskMat = createAccretionDiskMaterial();
    const diskGeo = new THREE.RingGeometry(0.26, 1.0, 96, 2);
    const diskMesh = new THREE.Mesh(diskGeo, diskMat);
    diskMesh.scale.set(108, 108, 1);
    diskMesh.rotation.x = Math.PI * 0.39;
    diskMesh.rotation.y = -0.22;
    diskMesh.raycast = () => {};
    bhGroup.add(diskMesh);
    vfxState.blackHoleDiskMesh = diskMesh;
    vfxState.animatedShaders.push(diskMat);

    // Secondary warped upper/lower gravitational lensing Einstein halo (billboarded)
    const lensMat = createGravitationalLensRingMaterial();
    const lensSprite = new THREE.Sprite(lensMat);
    lensSprite.scale.set(112, 112, 1);
    lensSprite.raycast = () => {};
    bhGroup.add(lensSprite);
    vfxState.blackHoleLensSprite = lensSprite;
    vfxState.animatedShaders.push(lensMat);

    // Subtle outer violet-amber glow
    const bhGlowMat = createOpticalGlowMaterial(0xff7b24, { opacity: 0.42, spikes: 0.08, coreSize: 0.30 });
    const bhGlow = new THREE.Sprite(bhGlowMat);
    bhGlow.scale.set(220, 220, 1);
    bhGlow.raycast = () => {};
    bhGroup.add(bhGlow);
    vfxState.animatedShaders.push(bhGlowMat);

    // Infalling swirling matter particles
    const pCount = 220;
    const positions = new Float32Array(pCount * 3);
    const colors = new Float32Array(pCount * 3);
    const pData = [];
    for (let i = 0; i < pCount; i++) {
        const radius = 32 + Math.random() * 115;
        const angle = Math.random() * Math.PI * 2;
        const yOff = (Math.random() - 0.5) * 14 * (radius / 120);
        const speed = 0.0005 + (1.0 - radius / 150) * 0.0018;
        pData.push({ radius, angle, yOff, speed, pull: 0.006 + Math.random() * 0.012 });

        positions[i * 3] = Math.cos(angle) * radius;
        positions[i * 3 + 1] = yOff;
        positions[i * 3 + 2] = Math.sin(angle) * radius;

        const hot = Math.max(0, 1.0 - (radius - 30) / 115);
        colors[i * 3] = 0.75 + 0.25 * hot;
        colors[i * 3 + 1] = 0.35 + 0.58 * hot;
        colors[i * 3 + 2] = 0.25 + 0.65 * (1.0 - hot);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const pMat = new THREE.PointsMaterial({
        size: 2.1,
        vertexColors: true,
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const particles = new THREE.Points(pGeo, pMat);
    particles.rotation.x = Math.PI * 0.39 - Math.PI * 0.5;
    particles.rotation.z = -0.22;
    particles.raycast = () => {};
    bhGroup.add(particles);

    vfxState.blackHoleParticles = particles;
    vfxState.blackHoleParticleData = pData;

    scene.add(bhGroup);
    const bhHit = new THREE.Mesh(
        new THREE.SphereGeometry(74, 16, 16),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    bhHit.userData = { landmarkKey: 'blackhole' };
    bhGroup.add(bhHit);
    vfxState.blackHoleHitMesh = bhHit;
    vfxState.blackHoleGroup = bhGroup;
}

function enhanceComet(cometGroup) {
    if (!cometGroup) return;
    const THREE = getTHREE();
    // Add volumetric plasma shader tail cone aligned with comet's tail direction (-Z)
    const tailGeo = new THREE.ConeGeometry(8.5, 92, 20, 1, true);
    // Orient cone so base/tip align with existing comet tail along -Z
    tailGeo.rotateX(Math.PI * 0.5);
    tailGeo.translate(0, 0, -46);
    const tailMat = createCometTailShaderMaterial({ opacity: 0.62 });
    const tailMesh = new THREE.Mesh(tailGeo, tailMat);
    tailMesh.name = 'comet-plasma-tail-vfx';
    tailMesh.raycast = () => {};
    cometGroup.add(tailMesh);
    vfxState.animatedShaders.push(tailMat);
}

function buildMeteorShowerSystem(scene) {
    const THREE = getTHREE();
    const group = new THREE.Group();
    group.name = 'meteor-shower-vfx';
    const palettes = [
        [0x00f0ff, 0xffffff],
        [0xff2a85, 0xffd1ec],
        [0xffcc33, 0xfff8dc],
        [0x9b5cff, 0xd8f5ff]
    ];

    const poolSize = 6;
    const meteors = [];
    for (let i = 0; i < poolSize; i++) {
        const pal = palettes[i % palettes.length];
        const tailCol = new THREE.Color(pal[0]);
        const headCol = new THREE.Color(pal[1]);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([
            tailCol.r * 0.2, tailCol.g * 0.2, tailCol.b * 0.2,
            headCol.r, headCol.g, headCol.b
        ]), 3));

        const mat = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        const line = new THREE.Line(geo, mat);
        line.visible = false;
        line.raycast = () => {};
        group.add(line);

        const headGlowMat = createOpticalGlowMaterial(pal[0], { opacity: 0.9, spikes: 0.35, coreSize: 0.22 });
        const headSprite = new THREE.Sprite(headGlowMat);
        headSprite.scale.set(16, 16, 1);
        headSprite.visible = false;
        headSprite.raycast = () => {};
        group.add(headSprite);

        meteors.push({
            line,
            headSprite,
            active: false,
            delay: 0,
            elapsed: 0,
            duration: 1800,
            speed: 0.38,
            length: 125,
            startPos: new THREE.Vector3(),
            dir: new THREE.Vector3()
        });
    }

    scene.add(group);
    vfxState.meteorGroup = group;
    vfxState.meteors = meteors;
    vfxState.nextShowerTime = performance.now() + 5500; // First meteor shower soon after launch
}

function upgradeBackgroundNebulae(nebulae3D) {
    if (!Array.isArray(nebulae3D)) return;
    nebulae3D.forEach((neb, idx) => {
        if (!neb || !neb.mesh || neb.mesh.userData?.vfxUpgraded) return;
        const baseColor = neb.mesh.material?.color ? neb.mesh.material.color.getHex() : [0xff2a85, 0x00f0ff, 0x7000ff][idx % 3];
        const evoMat = createEvolvingNebulaMaterial(baseColor, {
            opacity: 0.32,
            evolution: 0.35,
            seed: 10.0 + idx * 17.3
        });
        if (neb.mesh.material && neb.mesh.material.dispose) neb.mesh.material.dispose();
        neb.mesh.material = evoMat;
        neb.mesh.userData.vfxUpgraded = true;
        vfxState.animatedShaders.push(evoMat);
    });
}

// Upgrade & evolve user nebulae in meshMap based on attached star count
function updateUserNebulaeEvolution(ctx, timeSec) {
    const meshMap = ctx.meshMap;
    const stars = ctx.stars || ctx.state?.stars || (typeof window !== 'undefined' ? window.stars : null);
    if (!meshMap || typeof meshMap.entries !== 'function') return;

    // Count attached lit stars per nebula
    const attachedCounts = new Map();
    if (Array.isArray(stars)) {
        for (let i = 0; i < stars.length; i++) {
            const st = stars[i];
            if (st && st.nebulaId && !st.isDim) {
                attachedCounts.set(st.nebulaId, (attachedCounts.get(st.nebulaId) || 0) + 1);
            }
        }
    }

    // Count completed constellations (all stars lit, >= 2 stars) for world-wide uEvolution boost
    const constellations = ctx.state?.constellations || [];
    const starIndex = ctx.state?.starIndex || null;
    let completedConstellations = 0;
    if (Array.isArray(constellations)) {
        for (let i = 0; i < constellations.length; i++) {
            const c = constellations[i];
            if (!c || !Array.isArray(c.starIds) || c.starIds.length < 2) continue;
            const allLit = c.starIds.every(sid => {
                const st = starIndex ? starIndex.get(sid) : (Array.isArray(stars) ? stars.find(x => x && x.id === sid) : null);
                return st && !st.isDim;
            });
            if (allLit) completedConstellations++;
        }
    }
    const constellationEvoBonus = Math.min(0.65, completedConstellations * 0.16);

    // Enrich background nebulae & galactic sky subtly as constellations are completed
    if (Array.isArray(ctx.nebulae3D)) {
        for (let i = 0; i < ctx.nebulae3D.length; i++) {
            const bgNeb = ctx.nebulae3D[i];
            if (bgNeb?.mesh?.material?.uniforms?.uEvolution) {
                const targetBg = 0.35 + constellationEvoBonus;
                bgNeb.mesh.material.uniforms.uEvolution.value += (targetBg - bgNeb.mesh.material.uniforms.uEvolution.value) * 0.03;
            }
        }
    }
    if (vfxState.galacticSkyMat?.uniforms?.uIntensity && vfxState.nebulaeEnabled) {
        const targetSky = 1.0 + constellationEvoBonus * 0.32;
        vfxState.galacticSkyMat.uniforms.uIntensity.value += (targetSky - vfxState.galacticSkyMat.uniforms.uIntensity.value) * 0.03;
    }

    const octaves = vfxState.quality === 'high' ? 4.0 : (vfxState.quality === 'medium' ? 3.0 : 2.0);

    for (const [id, mesh] of meshMap.entries()) {
        if (!mesh || !mesh.userData || mesh.userData.objType !== 'nebula') continue;

        const count = attachedCounts.get(id) || 0;
        // Target evolution ramps smoothly from 0.12 (empty) up to 1.65 (rich star cluster + completed constellations)
        const targetEvo = Math.min(1.65, 0.12 + count * 0.14 + constellationEvoBonus * 0.55);
        const prevEvo = vfxState.nebulaEvoMap.get(id) ?? targetEvo;
        const smoothEvo = prevEvo + (targetEvo - prevEvo) * 0.04;
        vfxState.nebulaEvoMap.set(id, smoothEvo);

        // Upgrade legacy nebula sprite to domain-warped FBM evolving shader if not yet upgraded
        const nebSprite = mesh.userData.nebSprite;
        if (nebSprite && !nebSprite.userData.vfxUpgraded) {
            const hex = nebSprite.material?.color ? nebSprite.material.color.getHex() : 0x00f0ff;
            const seed = (String(id).split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 97) + 1.5;
            const evoMat = createEvolvingNebulaMaterial(hex, {
                opacity: 0.44,
                evolution: smoothEvo,
                seed,
                octaves
            });
            if (nebSprite.material && nebSprite.material.dispose) nebSprite.material.dispose();
            evoMat.userData = { ...(evoMat.userData || {}), ownerStarId: id };
            nebSprite.material = evoMat;
            nebSprite.userData.vfxUpgraded = true;
            vfxState.animatedShaders.push(evoMat);
        }

        if (nebSprite && nebSprite.material && nebSprite.material.uniforms) {
            const u = nebSprite.material.uniforms;
            if (u.uTime) u.uTime.value = timeSec;
            if (u.uEvolution) u.uEvolution.value = smoothEvo;
            if (u.uOctaves) u.uOctaves.value = octaves;
        }

        // Upgrade nebula ring to animated shimmering ring shader
        const nebRing = mesh.userData.nebRing;
        if (nebRing && !nebRing.userData.vfxUpgraded) {
            const hex = nebRing.material?.color ? nebRing.material.color.getHex() : 0x00f0ff;
            const ringMat = createNebulaRingShaderMaterial(hex, { opacity: 0.54, evolution: smoothEvo });
            if (nebRing.material && nebRing.material.dispose) nebRing.material.dispose();
            ringMat.userData = { ...(ringMat.userData || {}), ownerStarId: id };
            nebRing.material = ringMat;
            nebRing.userData.vfxUpgraded = true;
            vfxState.animatedShaders.push(ringMat);
        }
        if (nebRing && nebRing.material && nebRing.material.uniforms) {
            if (nebRing.material.uniforms.uTime) nebRing.material.uniforms.uTime.value = timeSec;
            if (nebRing.material.uniforms.uEvolution) nebRing.material.uniforms.uEvolution.value = smoothEvo;
        }
    }
}

// ============================================================================
// PUBLIC API
// ============================================================================

export function initVisualEffects(ctx = {}) {
    if (!ctx || !ctx.scene) return;
    if (vfxState.initialized) return;

    const savedQuality = (typeof localStorage !== 'undefined' && localStorage.getItem('graphicsQuality')) || 'high';
    const savedBloom = typeof localStorage !== 'undefined' ? parseFloat(localStorage.getItem('bloomIntensity')) : NaN;
    if (!Number.isNaN(savedBloom)) {
        vfxState.bloomUserMultiplier = Math.max(0, Math.min(1.6, savedBloom));
    }

    buildGalacticSky(ctx.scene);
    enhanceSun(ctx.solarSystemGroup);
    buildPulsar(ctx.scene);
    buildDistantBlackHole(ctx.scene);
    enhanceComet(ctx.cometGroup);
    buildMeteorShowerSystem(ctx.scene);
    upgradeBackgroundNebulae(ctx.nebulae3D);

    if (ctx.renderer) {
        vfxState.bloomPipeline = new OpticalBloomPipeline(ctx.renderer);
    }

    vfxState.initialized = true;
    setVisualQuality(savedQuality);

    // Expose clean runtime API for UI/settings/photoMode/auto-tour
    if (typeof window !== 'undefined') {
        window.visualEffects = {
            setQuality: setVisualQuality,
            setBloomIntensity,
            getBloomIntensity: () => vfxState.bloomUserMultiplier,
            setCosmicEventsEnabled,
            getCosmicEventsEnabled: () => vfxState.eventsEnabled,
            setNebulaeEnabled,
            getNebulaeEnabled: () => vfxState.nebulaeEnabled,
            setCameraDriftEnabled,
            getCameraDriftEnabled: () => vfxState.cameraDriftEnabled,
            cleanupVisualEffectForStar,
            renderWithVisualEffects,
            getCosmicLandmarks,
            getLandmarkHitTargets,
            flyCameraCinematic
        };
    }
}

export function setVisualQuality(level) {
    const q = (level === 'low' || level === 'medium' || level === 'high') ? level : 'high';
    vfxState.quality = q;

    const octaves = q === 'high' ? 5.0 : (q === 'medium' ? 3.0 : 2.0);
    const skyOctaves = q === 'high' ? 4.0 : (q === 'medium' ? 3.0 : 2.0);
    const qualityGlowMult = q === 'high' ? 1.0 : (q === 'medium' ? 0.65 : 0.35);

    if (vfxState.sunCoreMat?.uniforms?.uOctaves) {
        vfxState.sunCoreMat.uniforms.uOctaves.value = octaves;
    }
    if (vfxState.galacticSkyMat?.uniforms?.uOctaves) {
        vfxState.galacticSkyMat.uniforms.uOctaves.value = skyOctaves;
    }
    vfxState.sunOpticalGlows.forEach(g => {
        if (g.sprite?.material) {
            g.sprite.material.opacity = g.baseOpacity * qualityGlowMult * Math.min(1.3, vfxState.bloomUserMultiplier + 0.25);
        }
    });
    if (vfxState.blackHoleParticles?.geometry) {
        const count = q === 'high' ? 220 : (q === 'medium' ? 120 : 50);
        vfxState.blackHoleParticles.geometry.setDrawRange(0, count);
    }
}

export function setBloomIntensity(value) {
    const num = Number(value);
    if (Number.isNaN(num)) return;
    vfxState.bloomUserMultiplier = Math.max(0, Math.min(1.6, num));
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem('bloomIntensity', String(vfxState.bloomUserMultiplier));
    }
    setVisualQuality(vfxState.quality);
}

export function setCosmicEventsEnabled(enabled) {
    vfxState.eventsEnabled = !!enabled;
    if (vfxState.meteorGroup) {
        vfxState.meteorGroup.visible = vfxState.eventsEnabled;
    }
}

export function setNebulaeEnabled(enabled) {
    vfxState.nebulaeEnabled = !!enabled;
    if (vfxState.galacticSkyMat?.uniforms?.uIntensity) {
        vfxState.galacticSkyMat.uniforms.uIntensity.value = vfxState.nebulaeEnabled ? 1.0 : 0.42;
    }
}

export function setCameraDriftEnabled(enabled) {
    vfxState.cameraDriftEnabled = !!enabled;
}

export function cleanupVisualEffectForStar(id, mesh = null) {
    if (id != null) {
        vfxState.nebulaEvoMap.delete(id);
    }

    const matsToRemove = new Set();
    if (mesh && typeof mesh.traverse === 'function') {
        mesh.traverse(child => {
            if (!child || !child.material) return;
            if (Array.isArray(child.material)) {
                child.material.forEach(m => { if (m) matsToRemove.add(m); });
            } else {
                matsToRemove.add(child.material);
            }
        });
    }

    if (vfxState.animatedShaders.length > 0) {
        vfxState.animatedShaders = vfxState.animatedShaders.filter(mat => {
            if (!mat) return false;
            if (matsToRemove.has(mat)) return false;
            if (id != null && mat.userData && mat.userData.ownerStarId === id) return false;
            return true;
        });
    }

    if (typeof window !== 'undefined' && Array.isArray(window.animatedMaterials) && matsToRemove.size > 0) {
        window.animatedMaterials = window.animatedMaterials.filter(mat => mat && !matsToRemove.has(mat));
    }
}

export function getCosmicLandmarks() {
    return {
        sun: { ...vfxState.landmarks.sun },
        pulsar: { ...vfxState.landmarks.pulsar },
        blackHole: { ...vfxState.landmarks.blackHole }
    };
}

export function getLandmarkHitTargets() {
    const targets = [];
    if (vfxState.pulsarHitMesh) targets.push(vfxState.pulsarHitMesh);
    if (vfxState.blackHoleHitMesh) targets.push(vfxState.blackHoleHitMesh);
    return targets;
}

// Smooth cinematic camera fly-to curve with subtle parabolic depth arc
export function flyCameraCinematic(cameraObj, target, duration = 1150, onComplete = null) {
    if (!cameraObj || !target) return;
    cameraObj.vx = 0;
    cameraObj.vy = 0;
    cameraObj.flyAnim = {
        startTime: performance.now(),
        duration,
        startX: cameraObj.x,
        startY: cameraObj.y,
        startZ: cameraObj.z,
        toX: target.x,
        toY: target.y,
        toZ: target.z,
        cinematicArc: Math.min(140, Math.hypot(target.x - cameraObj.x, target.y - cameraObj.y) * 0.14),
        onComplete
    };
}

function updateMeteorShowers(time, delta) {
    if (!vfxState.meteorGroup || !vfxState.eventsEnabled) return;

    const anyActive = vfxState.meteors.some(m => m.active);
    if (!anyActive && time >= vfxState.nextShowerTime) {
        // Spawn a radiant meteor shower burst (3-6 meteors on high, 2-3 on medium, 1-2 on low)
        const maxCount = vfxState.quality === 'high' ? 6 : (vfxState.quality === 'medium' ? 3 : 2);
        const count = Math.max(1, Math.min(maxCount, 2 + Math.floor(Math.random() * maxCount)));
        const baseAngle = -Math.PI * (0.16 + Math.random() * 0.62);
        const radiantX = (Math.random() - 0.5) * 1400;
        const radiantY = 260 + Math.random() * 520;

        for (let i = 0; i < count; i++) {
            const m = vfxState.meteors[i];
            m.active = true;
            m.delay = i * (260 + Math.random() * 420);
            m.elapsed = 0;
            m.duration = 1500 + Math.random() * 900;
            m.speed = 0.34 + Math.random() * 0.16;
            m.length = 110 + Math.random() * 65;
            m.startPos.set(
                radiantX + (Math.random() - 0.5) * 420,
                radiantY + (Math.random() - 0.5) * 240,
                -220 - Math.random() * 450
            );
            const ang = baseAngle + (Math.random() - 0.5) * 0.14;
            m.dir.set(Math.cos(ang), Math.sin(ang), (Math.random() - 0.5) * 0.12).normalize();
            m.line.visible = false;
            m.headSprite.visible = false;
        }
        vfxState.nextShowerTime = time + 22000 + Math.random() * 18000;
    }

    for (let i = 0; i < vfxState.meteors.length; i++) {
        const m = vfxState.meteors[i];
        if (!m.active) continue;
        if (m.delay > 0) {
            m.delay -= delta;
            continue;
        }
        m.elapsed += delta;
        const prog = m.elapsed / m.duration;
        if (prog >= 1) {
            m.active = false;
            m.line.visible = false;
            m.headSprite.visible = false;
            continue;
        }
        const dist = m.elapsed * m.speed;
        const hx = m.startPos.x + m.dir.x * dist;
        const hy = m.startPos.y + m.dir.y * dist;
        const hz = m.startPos.z + m.dir.z * dist;
        const tDist = Math.max(0, dist - m.length);
        const tx = m.startPos.x + m.dir.x * tDist;
        const ty = m.startPos.y + m.dir.y * tDist;
        const tz = m.startPos.z + m.dir.z * tDist;

        const posAttr = m.line.geometry.getAttribute('position');
        posAttr.setXYZ(0, tx, ty, tz);
        posAttr.setXYZ(1, hx, hy, hz);
        posAttr.needsUpdate = true;

        const fade = Math.sin(prog * Math.PI);
        m.line.material.opacity = fade * 0.88;
        m.line.visible = true;

        m.headSprite.position.set(hx, hy, hz);
        m.headSprite.material.opacity = fade * 0.92;
        m.headSprite.visible = true;
    }
}

export function updateVisualEffects(ctx = {}, time = 0, delta = 16.6) {
    if (!vfxState.initialized) return;
    const clampedDelta = Math.min(delta || 16.6, 80);
    const timeSec = time * 0.001;

    // 1. Update all shader uTime uniforms
    for (let i = 0; i < vfxState.animatedShaders.length; i++) {
        const mat = vfxState.animatedShaders[i];
        if (mat && mat.uniforms && mat.uniforms.uTime) {
            mat.uniforms.uTime.value = timeSec;
        }
    }

    // 2. Keep galactic sky dome centered on camera with gentle parallax offset
    if (vfxState.galacticSkyMesh && ctx.threeCamera) {
        vfxState.galacticSkyMesh.position.copy(ctx.threeCamera.position);
        if (vfxState.galacticSkyMat?.uniforms?.uParallax) {
            vfxState.galacticSkyMat.uniforms.uParallax.value.set(
                ctx.threeCamera.position.x,
                ctx.threeCamera.position.y + 80,
                ctx.threeCamera.position.z
            );
        }
    }

    // 3. Pulsar lighthouse spin & subtle pulse
    if (vfxState.pulsarRotor) {
        vfxState.pulsarRotor.rotation.y += 0.0018 * clampedDelta;
        vfxState.pulsarRotor.rotation.x = 0.34 + Math.sin(timeSec * 0.7) * 0.08;
    }
    if (vfxState.pulsarGlow) {
        const pScale = 126 + Math.sin(timeSec * 7.5) * 16;
        vfxState.pulsarGlow.scale.set(pScale, pScale, 1);
    }

    // 4. Black Hole infalling matter particles
    if (vfxState.blackHoleParticles && vfxState.blackHoleParticleData) {
        const posAttr = vfxState.blackHoleParticles.geometry.getAttribute('position');
        const arr = posAttr.array;
        const pData = vfxState.blackHoleParticleData;
        const activeCount = vfxState.quality === 'high' ? pData.length : (vfxState.quality === 'medium' ? 120 : 50);
        for (let i = 0; i < activeCount; i++) {
            const p = pData[i];
            p.angle += p.speed * clampedDelta;
            p.radius -= p.pull * clampedDelta;
            if (p.radius < 26) {
                p.radius = 125 + Math.random() * 25;
                p.angle = Math.random() * Math.PI * 2;
            }
            const idx = i * 3;
            arr[idx] = Math.cos(p.angle) * p.radius;
            arr[idx + 1] = p.yOff * (p.radius / 110);
            arr[idx + 2] = Math.sin(p.angle) * p.radius;
        }
        posAttr.needsUpdate = true;
    }

    // 5. Meteor showers
    updateMeteorShowers(time, clampedDelta);

    // 6. Real-time evolution of user nebulae
    updateUserNebulaeEvolution(ctx, timeSec);

    // Toggle background nebulae visibility if changed in settings
    if (Array.isArray(ctx.nebulae3D)) {
        ctx.nebulae3D.forEach(neb => {
            if (neb?.mesh) neb.mesh.visible = vfxState.nebulaeEnabled;
            if (neb?.bloomMesh) neb.bloomMesh.visible = vfxState.nebulaeEnabled && vfxState.quality !== 'low';
        });
    }

    // 7. Cinematic idle micro-drift (gentle, never interferes with taps, aiming, dragging, or 1st-person)
    const cam = ctx.camera;
    const threeCam = ctx.threeCamera;
    const driftEnabled = vfxState.cameraDriftEnabled
        && (typeof window === 'undefined' || !window.__cosmicGraphicsPrefs || window.__cosmicGraphicsPrefs.cameraDrift !== false);
    const isSettled = cam && Math.abs(cam.vx || 0) < 0.05 && Math.abs(cam.vy || 0) < 0.05;
    const isIdle = driftEnabled
        && ctx.isIdle !== false
        && cam && !cam.flyAnim
        && isSettled
        && !ctx.firstPersonMode
        && !ctx.isDragging
        && !ctx.isPicking
        && !ctx.isCreatingConstellation
        && !ctx.previewActive;

    if (threeCam && cam && isIdle) {
        // Subtle organic breathing drift (<= 1.6 world units)
        const targetDx = Math.sin(timeSec * 0.27) * 1.45 + Math.cos(timeSec * 0.13) * 0.45;
        const targetDy = Math.cos(timeSec * 0.21) * 1.15;
        vfxState.camDrift.x += (targetDx - vfxState.camDrift.x) * 0.03;
        vfxState.camDrift.y += (targetDy - vfxState.camDrift.y) * 0.03;
        threeCam.position.x = cam.x + vfxState.camDrift.x;
        threeCam.position.y = cam.y + vfxState.camDrift.y;
        threeCam.lookAt(cam.x + vfxState.camDrift.x * 0.35, cam.y + vfxState.camDrift.y * 0.35, cam.z - 200);
    } else {
        vfxState.camDrift.x *= 0.85;
        vfxState.camDrift.y *= 0.85;
    }
}

export function renderWithVisualEffects(ctx = {}) {
    const { renderer, scene, threeCamera } = ctx;
    if (!renderer || !scene || !threeCamera) return;

    const baseStrength = vfxState.quality === 'high' ? 0.42 : (vfxState.quality === 'medium' ? 0.24 : 0.0);
    const effectiveStrength = baseStrength * vfxState.bloomUserMultiplier;
    const blurPasses = vfxState.quality === 'high' ? 2 : 1;

    if (vfxState.bloomPipeline && vfxState.bloomPipeline.valid && effectiveStrength > 0.02) {
        vfxState.bloomPipeline.render(scene, threeCamera, effectiveStrength, blurPasses);
    } else {
        renderer.render(scene, threeCamera);
    }
}
