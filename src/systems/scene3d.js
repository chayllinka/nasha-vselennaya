// 3D-сцена (Three.js r147) + 2D-fallback + камера, управление, raycasting, интеграция VFX и Audio/PhotoMode
import {
    state,
    BASE_STAR_RADIUS,
    NEBULA_EXPAND_THRESHOLD,
    NEBULA_EXPAND_STEP,
    MAX_ZOOM,
    STAR_FOCUS_ZOOM,
    STAR_ZOOM_DURATION,
    DEFAULT_3D_Z,
    MIN_3D_MAX_Z,
    STAR_FOCUS_DIST_3D,
    COMET_FLIGHT_MS,
    randomZCoord,
    safePrompt
} from '../config.js';
import { dbPut } from '../db.js';
import {
    applyExclusionRadius,
    computeNebulaIdForStar,
    checkNebulaCollision,
    computeTemplateConstellationProjection,
    updateZoomLimits,
    clearCometWishesOnBurn
} from './storage.js';
import {
    createRadialGlowTexture,
    createNebulaRingTexture,
    createNebulaHazeTexture,
    createSharedStarAssets,
    getStarTimestampMs,
    computeStarSpectralColor,
    getStarImportanceMetrics,
    createUpgradedStarMesh,
    syncStarVoiceWaveRing,
    createDimStarMesh,
    updateStarMeshAnimation,
    createUpgradedSun,
    createAsteroidBelt,
    createSolarSystemPlanets,
    createUpgradedPortalMesh,
    updatePortalMeshAnimation,
    createUpgradedComet,
    createVoyagerProbe
} from '../models/geometry.js';
import {
    initVisualEffects,
    updateVisualEffects,
    renderWithVisualEffects,
    setVisualQuality,
    setCameraDriftEnabled,
    cleanupVisualEffectForStar,
    getCosmicLandmarks,
    getLandmarkHitTargets
} from './visualEffects.js';
import { soundEngine } from '../audio/soundEngine.js';
import { initPhotoMode } from '../ui/photoMode.js';

export function startCameraFly(toX, toY, toZoom, duration, onComplete) {
    soundEngine?.play?.('whoosh');
    if (window.THREE && state.hooks.flyTo3DFn) {
        const targetZ = 150 / Math.max(0.05, toZoom || 1);
        state.hooks.flyTo3DFn(toX, -toY, targetZ, duration || STAR_ZOOM_DURATION, onComplete);
        return;
    }
    state.camera.vx = state.camera.vy = 0;
    state.camera.targetX = state.camera.targetY = state.camera.targetZoom = null;
    state.camera.flyAnim = {
        startX: state.camera.x,
        startY: state.camera.y,
        startZoom: state.camera.zoom,
        toX,
        toY,
        toZoom,
        startTime: performance.now(),
        duration,
        onComplete
    };
}

export function focusStarAndOpenS02(star) {
    if (state.camera.flyAnim) return;
    soundEngine?.play?.('star');
    if (window.THREE && state.hooks.flyTo3DFn) {
        state.camera.savedStateBeforeStar = { x: state.camera.x, y: state.camera.y, z: state.camera.z };
        const starZ = (typeof star.z === 'number') ? star.z : 0;
        state.hooks.flyTo3DFn(star.x, -star.y, starZ + STAR_FOCUS_DIST_3D, 850, () => state.ui.openChapterModal(star, true));
        return;
    }
    state.camera.savedStateBeforeStar = { x: state.camera.x, y: state.camera.y, zoom: state.camera.zoom };
    startCameraFly(star.x, star.y, Math.max(state.camera.zoom, STAR_FOCUS_ZOOM), STAR_ZOOM_DURATION, () => state.ui.openChapterModal(star, true));
}

function parseColorHex(val, fallback = 0x00f0ff) {
    if (typeof val === 'number' && Number.isFinite(val)) return val & 0xffffff;
    if (typeof val === 'string') {
        const cleaned = val.trim().replace(/^#/, '').replace(/^0x/i, '');
        if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
            const exp = cleaned.split('').map(ch => ch + ch).join('');
            return parseInt(exp, 16);
        }
        if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
            return parseInt(cleaned, 16);
        }
    }
    return fallback;
}

function getNebulaDisplayTag(neb) {
    if (!neb) return '';
    const title = (neb.title || neb.customTitle || '').trim();
    const tag = (neb.tag || neb.customTag || '').trim();
    if (title && tag) {
        if (title.toLowerCase().includes(tag.toLowerCase())) return title;
        return `${title} · ${tag}`;
    }
    return title || tag || '';
}

export function flyToStarById(id, opts = {}) {
    if (!id) return false;
    const item = (state.starIndex && state.starIndex.get(id)) || (state.stars || []).find(s => s && s.id === id);
    if (!item) return false;

    const objType = item.type || 'star';
    const duration = typeof opts.duration === 'number' ? opts.duration : 900;
    const onComplete = typeof opts.onComplete === 'function' ? opts.onComplete : null;

    if (opts.openCard && !item.isDim && objType === 'star') {
        focusStarAndOpenS02(item);
        return true;
    }

    if (window.THREE && state.hooks.flyTo3DFn) {
        const defaultDist = objType === 'nebula' ? 240 : (objType === 'portal' ? 120 : STAR_FOCUS_DIST_3D + 26);
        const dist = typeof opts.distance === 'number' ? opts.distance : defaultDist;
        const targetZ = (typeof item.z === 'number' ? item.z : 0) + dist;
        soundEngine?.play?.('whoosh');
        state.hooks.flyTo3DFn(item.x, -item.y, targetZ, duration, onComplete);
        return true;
    }

    const targetZoom = objType === 'nebula' ? 0.9 : Math.max(state.camera.zoom || 1, STAR_FOCUS_ZOOM);
    startCameraFly(item.x, item.y, targetZoom, duration, onComplete);
    return true;
}

// ============================================================================
// ЭТАП 2: Машина времени, Вояджер и Горизонт событий Гаргантюа (общий контракт)
// ============================================================================
const VOYAGER_COORDS = { x: -410, y: -295, z: -140 }; // Дальний пояс Койпера (~524 ед.)

let timelineCutoffMs = null;

function isVoyagerFound() {
    if (typeof window !== 'undefined' && typeof window.isVoyagerDiscovered === 'function') {
        return !!window.isVoyagerDiscovered();
    }
    return !!state.voyagerDiscovered;
}

function markVoyagerDiscovered() {
    state.voyagerDiscovered = true;
    if (typeof window !== 'undefined' && typeof window.setVoyagerDiscovered === 'function') {
        try { window.setVoyagerDiscovered(true); } catch {}
    }
    dbPut('meta', { key: 'voyagerDiscovered', value: true }).catch(() => {});
}

function isStarVisibleAtCutoff(star) {
    if (!star) return false;
    if (timelineCutoffMs === null) return true;
    const ts = getStarTimestampMs(star);
    if (ts <= 0) return true;
    return ts <= timelineCutoffMs;
}

export function setTimelineCutoff(timestampMs = null) {
    if (timestampMs === null || timestampMs === undefined) {
        timelineCutoffMs = null;
    } else {
        const num = Number(timestampMs);
        timelineCutoffMs = Number.isFinite(num) ? num : null;
    }
    if (typeof state.hooks.syncConstellations3DFn === 'function') {
        state.hooks.syncConstellations3DFn(true);
    }
    return timelineCutoffMs;
}

export function getVoyagerBearing() {
    let cx = 0, cy = 0, cz = 0;
    const threeCam = state.sceneCtx?.threeCamera;
    if (threeCam && threeCam.position) {
        cx = threeCam.position.x;
        cy = threeCam.position.y;
        cz = threeCam.position.z;
    } else if (state.camera) {
        cx = state.camera.x || 0;
        cy = -(state.camera.y || 0);
        cz = state.camera.z || 0;
    }
    const dx = VOYAGER_COORDS.x - cx;
    const dy = VOYAGER_COORDS.y - cy;
    const dz = VOYAGER_COORDS.z - cz;
    const distance = Math.round(Math.hypot(dx, dy, dz));
    const angleDeg = Math.round(((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360);
    return {
        distance,
        angleDeg,
        discovered: isVoyagerFound(),
        x: VOYAGER_COORDS.x,
        y: VOYAGER_COORDS.y,
        z: VOYAGER_COORDS.z
    };
}

export function flyToVoyager(onComplete = null) {
    soundEngine?.play?.('whoosh');
    if (window.THREE && state.hooks.flyTo3DFn) {
        state.hooks.flyTo3DFn(VOYAGER_COORDS.x, VOYAGER_COORDS.y, VOYAGER_COORDS.z + 92, 1150, onComplete);
        return true;
    }
    startCameraFly(VOYAGER_COORDS.x, -VOYAGER_COORDS.y, 1.4, 900, onComplete);
    return true;
}

export function playGargantuaRelease(text = '', onComplete = null) {
    soundEngine?.play?.('gargantuaRelease');
    if (typeof state.hooks.playGargantuaRelease3DFn === 'function') {
        state.hooks.playGargantuaRelease3DFn(text, onComplete);
        return true;
    }
    setTimeout(() => {
        if (typeof onComplete === 'function') onComplete();
    }, 950);
    return true;
}

state.hooks.startCameraFly = startCameraFly;
state.hooks.focusStarAndOpenS02 = focusStarAndOpenS02;
state.hooks.flyToStarById = flyToStarById;
state.hooks.setTimelineCutoff = setTimelineCutoff;
state.hooks.getVoyagerBearing = getVoyagerBearing;
state.hooks.flyToVoyager = flyToVoyager;
state.hooks.playGargantuaRelease = playGargantuaRelease;
if (typeof window !== 'undefined') {
    window.flyToStarById = flyToStarById;
    window.setTimelineCutoff = setTimelineCutoff;
    window.getVoyagerBearing = getVoyagerBearing;
    window.flyToVoyager = flyToVoyager;
    window.playGargantuaRelease = playGargantuaRelease;
}

// ============================================================================
// 2D FALLBACK (если Three.js недоступен)
// ============================================================================
export function init2D() {
    const canvas = document.getElementById('space-canvas');
    const threeContainer = document.getElementById('three-container');
    const ctx = canvas.getContext('2d');
    threeContainer.style.display = 'none';
    canvas.style.display = 'block';

    const bgStars = Array.from({ length: 220 }, () => ({
        x: (Math.random() - 0.5) * 3600,
        y: (Math.random() - 0.5) * 3600,
        size: Math.random() * 1.8 + 0.4,
        alpha: Math.random() * 0.65 + 0.2,
        color: Math.random() > 0.5 ? '#00f0ff' : '#ff2a85'
    }));
    const nebulae = [
        { x: -380, y: -240, r: 420, color: 'rgba(255, 42, 133, 0.11)' },
        { x: 420, y: 180, r: 480, color: 'rgba(0, 240, 255, 0.10)' },
        { x: 60, y: -520, r: 360, color: 'rgba(112, 0, 255, 0.12)' }
    ];

    function resizeCanvas() {
        state.width = window.innerWidth;
        state.height = window.innerHeight;
        canvas.width = state.width * window.devicePixelRatio;
        canvas.height = state.height * window.devicePixelRatio;
        ctx.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
        updateZoomLimits();
    }

    function screenToWorld(sx, sy) {
        return {
            x: (sx - state.width / 2) / state.camera.zoom + state.camera.x,
            y: (sy - state.height / 2) / state.camera.zoom + state.camera.y
        };
    }

    let isDragging = false, dragMoved = false, lastX = 0, lastY = 0, pinchDist = null;
    const constellationUIBounds = new Map();
    let potentialConstellationDrag = null;
    let draggingConstellationId = null;
    let dragStartData = null;

    function checkConstellationDragStart(clientX, clientY) {
        const worldPos = screenToWorld(clientX, clientY);
        potentialConstellationDrag = null;
        let hitEdit = false;
        for (const [, b] of constellationUIBounds.entries()) {
            if (worldPos.x >= b.btnX && worldPos.x <= b.btnX + b.btnSize &&
                worldPos.y >= b.btnY && worldPos.y <= b.btnY + b.btnSize) {
                hitEdit = true;
                break;
            }
        }
        if (!hitEdit) {
            for (const c of state.constellations) {
                const b = constellationUIBounds.get(c.id);
                if (b && Math.abs(worldPos.x - b.tx) < b.tw / 2 && Math.abs(worldPos.y - (b.ty - 5)) < 15) {
                    potentialConstellationDrag = c.id;
                    break;
                }
                const hitStar = c.starIds.find(sid => {
                    const s = state.starIndex.get(sid);
                    return s && Math.hypot(worldPos.x - s.x, worldPos.y - s.y) < 25 / state.camera.zoom;
                });
                if (hitStar) { potentialConstellationDrag = c.id; break; }
            }
        }
        if (potentialConstellationDrag) {
            const c = state.constellations.find(item => item.id === potentialConstellationDrag);
            if (c && Array.isArray(c.starIds)) {
                const initialStars = c.starIds
                    .map(sid => {
                        const s = state.starIndex.get(sid);
                        if (!s) return null;
                        return { id: sid, startX: s.x, startY: s.y };
                    })
                    .filter(Boolean);
                if (initialStars.length > 0) {
                    dragStartData = { startScreenX: clientX, startScreenY: clientY, initialStars };
                } else {
                    potentialConstellationDrag = null;
                }
            } else {
                potentialConstellationDrag = null;
            }
        }
    }

    function endDrag() {
        if (draggingConstellationId) {
            const c = state.constellations.find(item => item.id === draggingConstellationId);
            if (c) {
                let groupMoved = true, passes = 0;
                while (groupMoved && passes < 5) {
                    groupMoved = false;
                    passes++;
                    for (const sid of c.starIds) {
                        const s = state.starIndex.get(sid);
                        if (!s) continue;
                        for (const other of state.stars) {
                            if (other.constellationId === c.id) continue;
                            const dist = Math.hypot(s.x - other.x, s.y - other.y);
                            if (dist < 80) {
                                const push = 80 - dist + 1;
                                const angle = dist === 0 ? Math.random() * Math.PI * 2 : Math.atan2(s.y - other.y, s.x - other.x);
                                const pushX = Math.cos(angle) * push;
                                const pushY = Math.sin(angle) * push;
                                c.starIds.forEach(id2 => {
                                    const s2 = state.starIndex.get(id2);
                                    if (s2) { s2.x += pushX; s2.y += pushY; }
                                });
                                groupMoved = true;
                            }
                        }
                    }
                }
                c.starIds.forEach(sid => {
                    const s = state.starIndex.get(sid);
                    if (s) dbPut('stars', s);
                });
                updateZoomLimits();
            }
            draggingConstellationId = null;
        }
        potentialConstellationDrag = null;
        dragStartData = null;
    }

    function handleCanvasTap(sx, sy) {
        const worldPos = screenToWorld(sx, sy);
        for (const [cId, b] of constellationUIBounds.entries()) {
            if (worldPos.x >= b.btnX && worldPos.x <= b.btnX + b.btnSize &&
                worldPos.y >= b.btnY && worldPos.y <= b.btnY + b.btnSize) {
                const c = state.constellations.find(item => item.id === cId);
                if (c) {
                    const newName = safePrompt('Введите новое название созвездия:', c.title);
                    if (newName && newName.trim()) {
                        c.title = newName.trim();
                        dbPut('constellations', c).then(() => { state.ui.renderLibrary(); state.ui.renderArchive(); });
                    }
                }
                return;
            }
        }
        if (state.isCreatingConstellation) {
            const newPt = applyExclusionRadius(worldPos.x, worldPos.y, 0, [...state.stars, ...state.tempConstellationStars]);
            if (state.tempConstellationStars.length > 0) {
                const prev = state.tempConstellationStars[state.tempConstellationStars.length - 1];
                if (Math.hypot(newPt.x - prev.x, newPt.y - prev.y) > 400) {
                    alert('Слишком далеко, ближе к предыдущей звезде');
                    return;
                }
            }
            state.tempConstellationStars.push(newPt);
            return;
        }
        if (state.isPickingCoordsOnMap) {
            state.manualCoords = { x: worldPos.x, y: worldPos.y };
            state.ui.setPlacementMode('manual');
            state.isPickingCoordsOnMap = false;
            document.getElementById('pick-banner').classList.remove('active');
            canvas.classList.remove('picking-mode');
            threeContainer.classList.remove('picking-mode');
            document.getElementById('panel-create').classList.add('open');
            return;
        }
        if (state.photoModeActive) return;
        if (Math.hypot(worldPos.x, worldPos.y) <= 46 + 10 / state.camera.zoom) { state.ui.openGlobeNewsModal(); return; }
        const hitBright = state.stars.find(s => s && !s.isDim && (!s.type || s.type === 'star') && !s.portalHidden && isStarVisibleAtCutoff(s) && Math.hypot(worldPos.x - s.x, worldPos.y - s.y) <= ((s.radius || BASE_STAR_RADIUS) + 14) / state.camera.zoom);
        if (hitBright) { focusStarAndOpenS02(hitBright); return; }
        const hitDim = state.stars.find(s => s && s.isDim && !s.portalHidden && isStarVisibleAtCutoff(s) && Math.hypot(worldPos.x - s.x, worldPos.y - s.y) <= 20 / state.camera.zoom);
        if (hitDim) { state.ui.openFillDimStar(hitDim); return; }
        const hitPortal = state.stars.find(s => s && s.type === 'portal' && !s.portalHidden && isStarVisibleAtCutoff(s) && Math.hypot(worldPos.x - s.x, worldPos.y - s.y) <= 22 / state.camera.zoom);
        if (hitPortal) {
            soundEngine?.play?.('portal');
            if (hitPortal.portalReadyAt && hitPortal.portalReadyAt > Date.now()) {
                alert('Портал ещё закрыт! Откроется: ' + new Date(hitPortal.portalReadyAt).toLocaleString());
            } else if (typeof state.ui.openPortalLetterModal === 'function') {
                state.ui.openPortalLetterModal(hitPortal.id);
            }
            return;
        }
        const hitNebula = state.stars.find(s => s && s.type === 'nebula' && isStarVisibleAtCutoff(s) && Math.hypot(worldPos.x - s.x, worldPos.y - s.y) <= 110);
        if (hitNebula) {
            soundEngine?.play?.('open');
            if (typeof state.ui.openNebulaCardModal === 'function') {
                state.ui.openNebulaCardModal(hitNebula.id);
            }
            return;
        }
    }

    function animate2D(time) {
        const cam = state.camera;
        if (cam.flyAnim) {
            const anim = cam.flyAnim, rawT = Math.min(1, Math.max(0, (time - anim.startTime) / anim.duration));
            const ease = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
            cam.x = anim.startX + (anim.toX - anim.startX) * ease;
            cam.y = anim.startY + (anim.toY - anim.startY) * ease;
            cam.zoom = anim.startZoom + (anim.toZoom - anim.startZoom) * ease;
            if (rawT >= 1) { cam.x = anim.toX; cam.y = anim.toY; cam.zoom = anim.toZoom; const done = anim.onComplete; cam.flyAnim = null; if (done) done(); }
        } else if (!isDragging && cam.targetX === null) {
            cam.x += cam.vx; cam.y += cam.vy; cam.vx *= 0.92; cam.vy *= 0.92;
        }
        ctx.fillStyle = '#050511'; ctx.fillRect(0, 0, state.width, state.height);
        ctx.save(); ctx.translate(state.width / 2, state.height / 2); ctx.scale(cam.zoom, cam.zoom); ctx.translate(-cam.x, -cam.y);
        for (const n of nebulae) {
            const grad = ctx.createRadialGradient(n.x, n.y, 10, n.x, n.y, n.r);
            grad.addColorStop(0, n.color); grad.addColorStop(1, 'rgba(5, 5, 17, 0)');
            ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2); ctx.fill();
        }
        for (const p of bgStars) {
            ctx.globalAlpha = p.alpha; ctx.fillStyle = p.color;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        const R = 46 * (1 + Math.sin(time * 0.0018) * 0.035);
        ctx.save(); ctx.translate(0, 0);
        const halo = ctx.createRadialGradient(0, 0, R * 0.35, 0, 0, R * 2.35);
        halo.addColorStop(0, 'rgba(0,240,255,0.32)'); halo.addColorStop(1, 'rgba(5,5,17,0)');
        ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, R * 2.35, 0, Math.PI * 2); ctx.fill();
        const sGrad = ctx.createRadialGradient(-R * 0.28, -R * 0.28, R * 0.1, 0, 0, R);
        sGrad.addColorStop(0, '#1e2a6e'); sGrad.addColorStop(1, '#07081c');
        ctx.fillStyle = sGrad; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.78)'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
        ctx.font = `${12 / Math.max(0.6, Math.min(1.2, cam.zoom))}px sans-serif`;
        ctx.textAlign = 'center'; ctx.fillStyle = '#00f0ff'; ctx.fillText('Глобус', 0, R + 20);
        ctx.restore();

        constellationUIBounds.clear();
        state.constellations.forEach(c => {
            let cx = 0, cy = 0, count = 0, minY = Infinity;
            c.starIds.forEach(id => { const s = state.starIndex.get(id); if (s) { cx += s.x; cy += s.y; count++; if (s.y < minY) minY = s.y; } });
            if (count > 0) {
                const z = Math.max(0.6, Math.min(1.2, cam.zoom));
                const fz = 14 / z;
                ctx.font = `600 ${fz}px sans-serif`; ctx.textAlign = 'center'; ctx.fillStyle = '#00f0ff';
                const tx = cx / count, ty = minY - 30;
                ctx.fillText(c.title, tx, ty);
                const tw = ctx.measureText(c.title).width;
                const btnSize = 22 / z, btnX = tx + tw / 2 + 8 / z, btnY = ty - 16 / z;
                ctx.strokeStyle = 'rgba(0, 240, 255, 0.6)'; ctx.lineWidth = 1;
                ctx.beginPath(); ctx.rect(btnX, btnY, btnSize, btnSize); ctx.stroke();
                ctx.fillStyle = 'rgba(0, 240, 255, 0.1)'; ctx.fill();
                ctx.font = `${12 / z}px sans-serif`; ctx.fillText('✏️', btnX + btnSize / 2, btnY + btnSize * 0.75);
                constellationUIBounds.set(c.id, { tx, ty, tw, btnX, btnY, btnSize });
                const pairs = c.links && c.links.length > 0 ? c.links : c.starIds.slice(0, -1).map((id, idx) => [id, c.starIds[idx + 1]]);
                for (const [id1, id2] of pairs) {
                    const s1 = state.starIndex.get(id1), s2 = state.starIndex.get(id2);
                    if (s1 && s2 && !s1.isDim && !s2.isDim && isStarVisibleAtCutoff(s1) && isStarVisibleAtCutoff(s2)) {
                        ctx.beginPath(); ctx.moveTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.strokeStyle = 'rgba(0, 240, 255, 0.2)'; ctx.lineWidth = 6; ctx.stroke();
                        ctx.beginPath(); ctx.moveTo(s1.x, s1.y); ctx.lineTo(s2.x, s2.y); ctx.strokeStyle = '#00f0ff'; ctx.lineWidth = 1.5; ctx.stroke();
                    }
                }
            }
        });
        if (state.isCreatingConstellation) {
            state.tempConstellationStars.forEach(pt => { ctx.fillStyle = '#444'; ctx.beginPath(); ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#00f0ff'; ctx.lineWidth = 1; ctx.stroke(); });
            ctx.strokeStyle = 'rgba(0,240,255,0.4)'; ctx.lineWidth = 1; ctx.beginPath();
            for (let i = 0; i < state.tempConstellationStars.length - 1; i++) {
                ctx.moveTo(state.tempConstellationStars[i].x, state.tempConstellationStars[i].y);
                ctx.lineTo(state.tempConstellationStars[i + 1].x, state.tempConstellationStars[i + 1].y);
            }
            ctx.stroke();
        }
        for (const s of state.stars) {
            if (!s || s.portalHidden || !isStarVisibleAtCutoff(s)) continue;
            const sx = Number.isFinite(s.x) ? s.x : 0;
            const sy = Number.isFinite(s.y) ? s.y : 0;
            if (s.isDim) {
                ctx.fillStyle = '#444'; ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fill();
                ctx.strokeStyle = '#666'; ctx.lineWidth = 1; ctx.stroke();
                continue;
            }
            if (s.type === 'portal') {
                const pr = 14 * (1 + Math.sin(time * 0.003) * 0.12);
                const pGlow = ctx.createRadialGradient(sx, sy, 2, sx, sy, pr * 2.4);
                pGlow.addColorStop(0, 'rgba(255,255,255,0.9)');
                pGlow.addColorStop(0.4, 'rgba(130,60,255,0.65)');
                pGlow.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = pGlow; ctx.beginPath(); ctx.arc(sx, sy, pr * 2.4, 0, Math.PI * 2); ctx.fill();
                ctx.strokeStyle = '#00f0ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, pr, 0, Math.PI * 2); ctx.stroke();
                continue;
            }
            if (s.type === 'nebula') {
                const nebHex = '#' + parseColorHex(s.color, 0x00f0ff).toString(16).padStart(6, '0');
                const nr = 110;
                const nGlow = ctx.createRadialGradient(sx, sy, 8, sx, sy, nr);
                nGlow.addColorStop(0, nebHex + '55');
                nGlow.addColorStop(1, 'rgba(5,5,17,0)');
                ctx.fillStyle = nGlow; ctx.beginPath(); ctx.arc(sx, sy, nr, 0, Math.PI * 2); ctx.fill();
                const nTag = getNebulaDisplayTag(s);
                if (nTag) {
                    const zScale = Math.max(0.6, Math.min(1.2, cam.zoom));
                    ctx.textAlign = 'center';
                    ctx.font = `600 ${13 / zScale}px sans-serif`;
                    ctx.fillStyle = nebHex;
                    ctx.fillText(nTag, sx, sy - nr * 0.55);
                }
                continue;
            }
            const bpProg = Number.isFinite(s.birthProgress) ? s.birthProgress : 1;
            if (bpProg < 1) {
                s.birthProgress = Math.min(1, bpProg + 0.018);
                if (Array.isArray(s.birthParticles)) {
                    for (const bp of s.birthParticles) {
                        if (!bp || !Number.isFinite(bp.startX) || !Number.isFinite(bp.startY)) continue;
                        ctx.fillStyle = bp.color || '#00f0ff'; ctx.globalAlpha = 1 - s.birthProgress * 0.5;
                        ctx.beginPath(); ctx.arc(bp.startX + (sx - bp.startX) * s.birthProgress, bp.startY + (sy - bp.startY) * s.birthProgress, Math.max(0.5, bp.size || 1.5), 0, Math.PI * 2); ctx.fill();
                    }
                    ctx.globalAlpha = 1;
                }
            }
            const safeProg = Number.isFinite(s.birthProgress) ? Math.max(0.05, s.birthProgress) : 1;
            const baseRadius = (Number.isFinite(s.radius) && s.radius > 0) ? s.radius : BASE_STAR_RADIUS;
            const impScale = getStarImportanceMetrics(s).scale;
            const r = Math.max(1, baseRadius * impScale * safeProg * (1 + Math.sin(time * 0.003) * 0.08));
            const outerR = Math.max(4, r * 3.2);
            const innerR = Math.min(2, outerR * 0.25);
            const glow = ctx.createRadialGradient(sx, sy, innerR, sx, sy, outerR);
            const specHex = computeStarSpectralColor(s, null);
            const sr = (specHex >> 16) & 255, sg = (specHex >> 8) & 255, sb = specHex & 255;
            glow.addColorStop(0, 'rgba(255,255,255,0.95)'); glow.addColorStop(0.35, `rgba(${sr},${sg},${sb},0.68)`); glow.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, outerR, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(sx, sy, r * 0.55, 0, Math.PI * 2); ctx.fill();
            if (safeProg > 0.6) {
                const zScale = Math.max(0.6, Math.min(1.2, cam.zoom));
                ctx.textAlign = 'center';
                if (s.astroName) { ctx.font = `${10 / zScale}px sans-serif`; ctx.fillStyle = 'rgba(240, 244, 255, 0.6)'; ctx.fillText(s.astroName, sx, sy - r * 2.5 - 4 / zScale); }
                if (s.author) { ctx.font = `${12 / zScale}px sans-serif`; ctx.fillStyle = '#e2ebff'; ctx.fillText(s.author, sx, sy + r * 2.5 + 10 / zScale); }
            }
        }
        ctx.restore();
        requestAnimationFrame(animate2D);
    }

    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();
    canvas.addEventListener('mousedown', e => {
        if (state.camera.flyAnim) return;
        isDragging = true; dragMoved = false; lastX = e.clientX; lastY = e.clientY;
        state.camera.vx = state.camera.vy = 0; state.camera.targetX = state.camera.targetY = state.camera.targetZoom = null;
        checkConstellationDragStart(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', e => {
        if (!isDragging || state.camera.flyAnim) return;
        const dx = e.clientX - lastX, dy = e.clientY - lastY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
        if (potentialConstellationDrag && dragMoved && !draggingConstellationId) draggingConstellationId = potentialConstellationDrag;
        if (draggingConstellationId) {
            const worldDx = (e.clientX - dragStartData.startScreenX) / state.camera.zoom;
            const worldDy = (e.clientY - dragStartData.startScreenY) / state.camera.zoom;
            dragStartData.initialStars.forEach(is => { const s = state.starIndex.get(is.id); if (s) { s.x = is.startX + worldDx; s.y = is.startY + worldDy; } });
        } else {
            state.camera.x -= dx / state.camera.zoom; state.camera.y -= dy / state.camera.zoom;
            state.camera.vx = -dx / state.camera.zoom; state.camera.vy = -dy / state.camera.zoom;
        }
        lastX = e.clientX; lastY = e.clientY;
    });
    window.addEventListener('mouseup', e => {
        endDrag();
        if (isDragging && !dragMoved && !state.camera.flyAnim) handleCanvasTap(e.clientX, e.clientY);
        isDragging = false;
    });
    canvas.addEventListener('wheel', e => {
        e.preventDefault(); if (state.camera.flyAnim) return;
        state.camera.targetX = state.camera.targetY = state.camera.targetZoom = null;
        state.camera.zoom = Math.max(state.MIN_ZOOM, Math.min(MAX_ZOOM, state.camera.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    }, { passive: false });
    canvas.addEventListener('touchstart', e => {
        if (state.camera.flyAnim) return;
        state.camera.targetX = state.camera.targetY = state.camera.targetZoom = null;
        if (e.touches.length === 1) {
            isDragging = true; dragMoved = false; lastX = e.touches[0].clientX; lastY = e.touches[0].clientY; state.camera.vx = state.camera.vy = 0;
            checkConstellationDragStart(e.touches[0].clientX, e.touches[0].clientY);
        } else if (e.touches.length === 2) {
            isDragging = false; pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
            potentialConstellationDrag = null; draggingConstellationId = null;
        }
    }, { passive: false });
    canvas.addEventListener('touchmove', e => {
        e.preventDefault(); if (state.camera.flyAnim) return;
        if (e.touches.length === 1 && isDragging) {
            const tx = e.touches[0].clientX, ty = e.touches[0].clientY, dx = tx - lastX, dy = ty - lastY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
            if (potentialConstellationDrag && dragMoved && !draggingConstellationId) draggingConstellationId = potentialConstellationDrag;
            if (draggingConstellationId) {
                const worldDx = (tx - dragStartData.startScreenX) / state.camera.zoom;
                const worldDy = (ty - dragStartData.startScreenY) / state.camera.zoom;
                dragStartData.initialStars.forEach(is => { const s = state.starIndex.get(is.id); if (s) { s.x = is.startX + worldDx; s.y = is.startY + worldDy; } });
            } else {
                state.camera.x -= dx / state.camera.zoom; state.camera.y -= dy / state.camera.zoom;
                state.camera.vx = -dx / state.camera.zoom; state.camera.vy = -dy / state.camera.zoom;
            }
            lastX = tx; lastY = ty;
        } else if (e.touches.length === 2 && pinchDist) {
            const nDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
            state.camera.zoom = Math.max(state.MIN_ZOOM, Math.min(MAX_ZOOM, state.camera.zoom * (nDist / pinchDist)));
            pinchDist = nDist;
        }
    }, { passive: false });
    canvas.addEventListener('touchend', e => {
        endDrag();
        if (isDragging && !dragMoved && e.changedTouches.length === 1 && !state.camera.flyAnim) handleCanvasTap(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        if (e.touches.length < 2) pinchDist = null;
        if (e.touches.length === 0) isDragging = false;
    });
    canvas.addEventListener('touchcancel', () => {
        endDrag();
        pinchDist = null;
        isDragging = false;
    });
    requestAnimationFrame(animate2D);
}

// ============================================================================
// 3D-СЦЕНА (Three.js r147)
// ============================================================================
export function init3D() {
    const THREE = window.THREE;
    const canvas = document.getElementById('space-canvas');
    const threeContainer = document.getElementById('three-container');

    canvas.style.display = 'none';
    threeContainer.style.display = 'block';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050511);

    const threeCamera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 12000);
    state.camera.x = 0;
    state.camera.y = -80;
    state.camera.z = DEFAULT_3D_Z;
    state.camera.zoom = 150 / DEFAULT_3D_Z;
    threeCamera.position.set(state.camera.x, state.camera.y, state.camera.z);
    threeCamera.lookAt(state.camera.x, state.camera.y, -1000);

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    threeContainer.innerHTML = '';
    threeContainer.appendChild(renderer.domElement);

    renderer.domElement.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        console.warn('[scene3d] WebGL context lost');
    }, false);
    renderer.domElement.addEventListener('webglcontextrestored', () => {
        console.info('[scene3d] WebGL context restored');
        renderer.setSize(window.innerWidth, window.innerHeight);
        if (typeof state.hooks.sync3DStarsFn === 'function') state.hooks.sync3DStarsFn();
        if (typeof state.hooks.syncConstellations3DFn === 'function') state.hooks.syncConstellations3DFn(true);
    }, false);

    window.controls3D = null;
    window.animatedMaterials = window.animatedMaterials || [];

    // Состояние 1-го лица
    let firstPersonState = { x: 0, y: 0, z: 0, zoom: 1 };
    let firstPersonYaw = 0, firstPersonPitch = 0;
    let fpKeys = { w: false, a: false, s: false, d: false };
    const joystickData = { active: false, x: 0, y: 0, identifier: null };
    const fpTouchLook = { active: false, lastX: 0, lastY: 0, identifier: null };
    let fpMouseDrag = false;
    const FP_MAP = { KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd' };

    window.addEventListener('keydown', e => {
        const activeEl = document.activeElement;
        const tag = activeEl && activeEl.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (activeEl && activeEl.isContentEditable)) return;
        const k = FP_MAP[e.code];
        if (state.firstPersonMode && k) fpKeys[k] = true;
    });
    window.addEventListener('keyup', e => {
        const k = FP_MAP[e.code];
        if (k) fpKeys[k] = false;
    });
    window.addEventListener('blur', () => {
        fpKeys = { w: false, a: false, s: false, d: false };
    });

    state.hooks.cancelManualPlacement3D = () => { state.isManualPlacement = false; };
    window.cancelManualPlacement3D = state.hooks.cancelManualPlacement3D;

    const manualPlaceBtn = document.getElementById('opt-place-manual');
    if (manualPlaceBtn) {
        manualPlaceBtn.addEventListener('click', () => {
            state.isManualPlacement = true;
            state.isPickingCoordsOnMap = true;
            document.getElementById('panel-create').classList.remove('open');
            document.getElementById('pick-banner').classList.add('active');
            threeContainer.classList.add('picking-mode');
        });
    }

    // 1-е лицо и джойстик
    const fpBtn = document.getElementById('btn-first-person');
    if (fpBtn) {
        fpBtn.style.display = 'block';
        fpBtn.addEventListener('click', () => {
            soundEngine?.play?.('click');
            state.firstPersonMode = !state.firstPersonMode;
            const joystick = document.getElementById('joystick-zone');
            if (state.firstPersonMode) {
                isDragging3D = false;
                fpBtn.textContent = 'Выйти в 3 лицо';
                firstPersonState = { x: state.camera.x, y: state.camera.y, z: state.camera.z, zoom: state.camera.zoom };
                firstPersonYaw = 0; firstPersonPitch = 0;
                document.getElementById('bottom-nav').style.display = 'none';
                document.getElementById('btn-home').style.display = 'none';
                document.getElementById('user-badge').style.display = 'none';
                document.getElementById('profile-dropdown').classList.remove('open');
                document.getElementById('pick-banner').classList.remove('active');
                document.getElementById('constellation-banner').classList.remove('active');
                document.getElementById('ui-pulsar').style.display = 'none';
                document.querySelectorAll('.screen-panel').forEach(p => p.classList.remove('open'));
                if (('ontouchstart' in window) || navigator.maxTouchPoints > 0) {
                    joystick.style.display = 'block';
                }
            } else {
                fpBtn.textContent = '👁 1 лицо';
                state.camera.x = firstPersonState.x; state.camera.y = firstPersonState.y;
                state.camera.z = firstPersonState.z; state.camera.zoom = firstPersonState.zoom;
                if (document.exitPointerLock) document.exitPointerLock();
                fpKeys = { w: false, a: false, s: false, d: false };
                document.getElementById('bottom-nav').style.display = '';
                document.getElementById('btn-home').style.display = '';
                document.getElementById('user-badge').style.display = '';
                document.getElementById('ui-pulsar').style.display = '';
                if (joystick) joystick.style.display = 'none';
            }
        });
    }

    const joystickZone = document.getElementById('joystick-zone');
    const joystickStick = document.getElementById('joystick-stick');
    let jzRect = null;
    function updateJoystick(touch) {
        const cx = jzRect.left + jzRect.width / 2, cy = jzRect.top + jzRect.height / 2;
        let dx = touch.clientX - cx, dy = touch.clientY - cy;
        const dist = Math.hypot(dx, dy), maxDist = jzRect.width / 2 - 20;
        if (dist > maxDist) { dx = (dx / dist) * maxDist; dy = (dy / dist) * maxDist; }
        joystickStick.style.transform = `translate(${dx}px, ${dy}px)`;
        joystickData.x = dx / maxDist; joystickData.y = dy / maxDist;
    }
    if (joystickZone) {
        joystickZone.addEventListener('touchstart', (e) => {
            if (!state.firstPersonMode) return;
            e.preventDefault(); e.stopPropagation();
            if (!joystickData.active) {
                joystickData.active = true; joystickData.identifier = e.changedTouches[0].identifier;
                jzRect = joystickZone.getBoundingClientRect(); updateJoystick(e.changedTouches[0]);
            }
        }, { passive: false });
        joystickZone.addEventListener('touchmove', (e) => {
            if (!state.firstPersonMode) return;
            e.preventDefault(); e.stopPropagation();
            for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === joystickData.identifier) updateJoystick(e.changedTouches[i]);
            }
        }, { passive: false });
        const endJoystick = (e) => {
            for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === joystickData.identifier) {
                    joystickData.active = false; joystickData.x = 0; joystickData.y = 0;
                    if (joystickStick) joystickStick.style.transform = 'translate(0px, 0px)';
                }
            }
        };
        joystickZone.addEventListener('touchend', endJoystick);
        joystickZone.addEventListener('touchcancel', endJoystick);
    }

    let fpSkipMove = 0;
    document.addEventListener('pointerlockchange', () => { fpSkipMove = 3; });
    document.addEventListener('mousemove', (e) => {
        if (state.firstPersonMode) {
            if (fpSkipMove > 0) { fpSkipMove--; return; }
            const mx = Math.max(-30, Math.min(30, e.movementX || 0));
            const my = Math.max(-30, Math.min(30, e.movementY || 0));
            if (document.pointerLockElement === threeContainer) {
                firstPersonYaw -= mx * 0.002; firstPersonPitch -= my * 0.002;
            } else if (fpMouseDrag) {
                firstPersonYaw -= mx * 0.004; firstPersonPitch -= my * 0.004;
            }
            firstPersonPitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, firstPersonPitch));
        }
    });

    // Превью размещения (Туманность, с поддержкой customTag / customColor / customTitle от @core_ui)
    const previewGroup = new THREE.Group();
    scene.add(previewGroup);
    let previewLabelSprite = null;
    let previewLastLabelKey = '';

    function disposePreviewMesh() {
        if (previewLabelSprite) {
            if (previewLabelSprite.parent) previewLabelSprite.parent.remove(previewLabelSprite);
            if (previewLabelSprite.material) {
                if (previewLabelSprite.material.map) previewLabelSprite.material.map.dispose();
                previewLabelSprite.material.dispose();
            }
            previewLabelSprite = null;
            previewLastLabelKey = '';
        }
        if (state.previewMode.mesh) {
            state.previewMode.mesh.traverse(child => {
                if (child === state.previewMode.mesh) return;
                if (child.geometry) child.geometry.dispose();
                if (child.material) {
                    if (child.material.map) child.material.map.dispose();
                    child.material.dispose();
                }
            });
            previewGroup.remove(state.previewMode.mesh);
            if (state.previewMode.mesh.geometry) state.previewMode.mesh.geometry.dispose();
            if (state.previewMode.mesh.material) state.previewMode.mesh.material.dispose();
            state.previewMode.mesh = null;
        }
    }

    function updatePreviewCustomVisuals(isValid = true) {
        if (!state.previewMode.mesh) return;
        const customColor = parseColorHex(state.previewMode.customColor, 0x00f0ff);
        const invalidColor = customColor === 0xff2a85 ? 0xff4433 : 0xff2a85;
        const activeColor = isValid ? customColor : invalidColor;
        state.previewMode.mesh.material.color.setHex(activeColor);
        if (state.previewMode.mesh.userData.previewRing && state.previewMode.mesh.userData.previewRing.material) {
            state.previewMode.mesh.userData.previewRing.material.color.setHex(activeColor);
        }
        const labelText = getNebulaDisplayTag({
            title: state.previewMode.customTitle,
            tag: state.previewMode.customTag
        });
        const nextKey = `${labelText}|${activeColor}`;
        if (nextKey !== previewLastLabelKey) {
            previewLastLabelKey = nextKey;
            if (previewLabelSprite) {
                state.previewMode.mesh.remove(previewLabelSprite);
                if (previewLabelSprite.material) {
                    if (previewLabelSprite.material.map) previewLabelSprite.material.map.dispose();
                    previewLabelSprite.material.dispose();
                }
                previewLabelSprite = null;
            }
            if (labelText) {
                previewLabelSprite = createNebulaTagSprite(labelText, activeColor);
                const tagWidth = Math.max(120, labelText.length * 14);
                previewLabelSprite.scale.set(tagWidth, 34, 1);
                previewLabelSprite.position.set(0, 34, 0);
                state.previewMode.mesh.add(previewLabelSprite);
            }
        }
    }

    window.addEventListener('start-preview', () => {
        disposePreviewMesh();
        if (!state.previewMode.pos) state.previewMode.pos = new THREE.Vector3();
        const customColor = parseColorHex(state.previewMode.customColor, 0x00f0ff);
        const geo = new THREE.SphereGeometry(15, 16, 16);
        const mat = new THREE.MeshBasicMaterial({ color: customColor, wireframe: true, transparent: true, opacity: 0.85 });
        const previewMesh = new THREE.Mesh(geo, mat);
        const ringGeo = new THREE.RingGeometry(22, 24, 36);
        const ringMat = new THREE.MeshBasicMaterial({ color: customColor, side: THREE.DoubleSide, transparent: true, opacity: 0.55, depthWrite: false });
        const previewRing = new THREE.Mesh(ringGeo, ringMat);
        previewMesh.add(previewRing);
        previewMesh.userData.previewRing = previewRing;
        state.previewMode.mesh = previewMesh;
        previewGroup.add(previewMesh);
        updatePreviewCustomVisuals(true);
    });
    window.addEventListener('end-preview', () => {
        disposePreviewMesh();
    });

    // Фоновое звёздное поле + слой звёздной пыли
    const bgParticleCount = 1600;
    let activeBgParticleCount = bgParticleCount;
    const positions = new Float32Array(bgParticleCount * 3);
    const colors = new Float32Array(bgParticleCount * 3);
    const bgBaseColors = new Float32Array(bgParticleCount * 3);
    const bgTwinklePhases = new Float32Array(bgParticleCount);
    const bgTwinkleSpeeds = new Float32Array(bgParticleCount);
    for (let i = 0; i < bgParticleCount; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 8000;
        positions[i * 3 + 1] = (Math.random() - 0.5) * 8000;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 8000;
        const brightness = 0.35 + Math.random() * 0.65;
        const isCyanTint = Math.random() > 0.45;
        const r = isCyanTint ? 0.25 * brightness : 1.0 * brightness;
        const g = isCyanTint ? 0.94 * brightness : 1.0 * brightness;
        const b = 1.0 * brightness;
        colors[i * 3] = bgBaseColors[i * 3] = r;
        colors[i * 3 + 1] = bgBaseColors[i * 3 + 1] = g;
        colors[i * 3 + 2] = bgBaseColors[i * 3 + 2] = b;
        bgTwinklePhases[i] = Math.random() * Math.PI * 2;
        bgTwinkleSpeeds[i] = 0.0007 + Math.random() * 0.0023;
    }
    const bgGeometry = new THREE.BufferGeometry();
    bgGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    bgGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const bgMaterial = new THREE.PointsMaterial({ size: 1.8, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false });
    const starField = new THREE.Points(bgGeometry, bgMaterial);
    scene.add(starField);

    const dustCount = 800;
    const dustPositions = new Float32Array(dustCount * 3);
    const dustColors = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
        dustPositions[i * 3] = (Math.random() - 0.5) * 6000;
        dustPositions[i * 3 + 1] = (Math.random() - 0.5) * 6000;
        dustPositions[i * 3 + 2] = -200 - Math.random() * 3000;
        const db = 0.3 + Math.random() * 0.45;
        dustColors[i * 3] = 0.55 * db;
        dustColors[i * 3 + 1] = 0.85 * db;
        dustColors[i * 3 + 2] = 1.0 * db;
    }
    const starDustGeometry = new THREE.BufferGeometry();
    starDustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    starDustGeometry.setAttribute('color', new THREE.BufferAttribute(dustColors, 3));
    const starDustMaterial = new THREE.PointsMaterial({ size: 1.1, vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false });
    const starDustField = new THREE.Points(starDustGeometry, starDustMaterial);
    scene.add(starDustField);

    // Солнечная система (прокачанное Солнце + астероидный пояс + 8 планет с атмосферами и лунами)
    const solarSystemGroup = new THREE.Group();
    solarSystemGroup.position.set(0, 0, 0);
    solarSystemGroup.rotation.x = 22 * Math.PI / 180;
    scene.add(solarSystemGroup);

    const sunRig = createUpgradedSun(THREE, window.animatedMaterials);
    solarSystemGroup.add(sunRig.sunGroup);
    const sunHitMesh = sunRig.sunHitMesh;

    const asteroidBelt = createAsteroidBelt(THREE, 340);
    solarSystemGroup.add(asteroidBelt);

    const planets3D = createSolarSystemPlanets(THREE, solarSystemGroup, window.animatedMaterials);
    planets3D.forEach((p, idx) => {
        const key = `planet_${idx}`;
        if (p && p.mesh) {
            p.mesh.userData = { ...(p.mesh.userData || {}), landmarkKey: key };
            p.mesh.traverse(child => {
                if (child && child.isMesh) {
                    child.userData = { ...(child.userData || {}), landmarkKey: key };
                }
            });
        }
    });

    // Скрытый межзвёздный зонд «Вояджер» в дальнем поясе Койпера
    const voyagerGroup = createVoyagerProbe(THREE);
    voyagerGroup.position.set(VOYAGER_COORDS.x, VOYAGER_COORDS.y, VOYAGER_COORDS.z);
    scene.add(voyagerGroup);

    let currentBloomMultiplier = 1.0;

    // Прокачанная комета
    const cometGroup = createUpgradedComet(THREE);
    scene.add(cometGroup);
    state.cometActive = true;
    cometGroup.visible = true;

    // Анимация Чёрной дыры при удалении звезды
    state.hooks.playBlackHoleAnimationFn = function (targetPosition, starId, onComplete) {
        if (typeof starId === 'function') { onComplete = starId; starId = null; }
        const bhGroup = new THREE.Group();
        bhGroup.position.copy(targetPosition);
        scene.add(bhGroup);
        let targetMesh = null;
        if (starId && meshMap.has(starId)) {
            targetMesh = meshMap.get(starId);
            targetMesh.userData.isDying = true;
        }
        const core = new THREE.Mesh(new THREE.SphereGeometry(2, 32, 32), new THREE.MeshBasicMaterial({ color: 0x000000 }));
        bhGroup.add(core);
        const ringGeo = new THREE.RingGeometry(2.5, 3.5, 32);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0x7000ff, side: THREE.DoubleSide, transparent: true });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = Math.PI / 2;
        bhGroup.add(ring);
        const ptsGeo = new THREE.BufferGeometry();
        const pos = new Float32Array(100 * 3);
        for (let i = 0; i < 100; i++) {
            pos[i * 3] = (Math.random() - 0.5) * 30;
            pos[i * 3 + 1] = (Math.random() - 0.5) * 30;
            pos[i * 3 + 2] = (Math.random() - 0.5) * 30;
        }
        ptsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(ptsGeo, new THREE.PointsMaterial({ color: 0x00f0ff, size: 0.8, transparent: true }));
        bhGroup.add(pts);
        const startTime = performance.now();
        function animStep(time) {
            const progress = Math.min((time - startTime) / 3000, 1);
            core.scale.setScalar(1 + progress * 5);
            ring.scale.setScalar(1 + progress * 5);
            ring.rotation.z += 0.1; pts.rotation.y += 0.05;
            pts.scale.setScalar(Math.max(0.01, 1 - progress));
            pts.material.opacity = 1 - progress; ring.material.opacity = 1 - progress;
            if (targetMesh) targetMesh.scale.setScalar(Math.max(0.01, 1 - progress));
            if (progress < 1) requestAnimationFrame(animStep);
            else {
                scene.remove(bhGroup); core.geometry.dispose(); core.material.dispose();
                ringGeo.dispose(); ringMat.dispose(); ptsGeo.dispose(); pts.material.dispose();
                if (onComplete) onComplete();
            }
        }
        requestAnimationFrame(animStep);
    };

    // Ритуал «Горизонт событий Гаргантюа»: фокус на Чёрной дыре + искра втягивается с красным смещением
    state.hooks.playGargantuaRelease3DFn = function (_text, onComplete) {
        const lm = getCosmicLandmarks();
        const bh = (lm && lm.blackHole) ? lm.blackHole : { x: 760, y: -240, z: -360 };
        if (typeof state.hooks.flyTo3DFn === 'function') {
            state.hooks.flyTo3DFn(bh.x, bh.y, bh.z + 255, 920);
        }

        const relGroup = new THREE.Group();
        relGroup.position.set(bh.x, bh.y, bh.z);
        scene.add(relGroup);

        const sparkGeo = new THREE.SphereGeometry(3.4, 16, 16);
        const sparkMat = new THREE.MeshBasicMaterial({ color: 0xb8f4ff, transparent: true, opacity: 1.0 });
        const sparkMesh = new THREE.Mesh(sparkGeo, sparkMat);
        relGroup.add(sparkMesh);

        const sparkGlowMat = createRadialGlowTexture(THREE, 0x8ef0ff, 1.0, 0.95, 0x8ef0ff);
        const sparkGlow = new THREE.Sprite(sparkGlowMat);
        sparkGlow.scale.set(28, 28, 1);
        sparkMesh.add(sparkGlow);

        const trailCount = 44;
        const trailPos = new Float32Array(trailCount * 3);
        const trailCol = new Float32Array(trailCount * 3);
        const trailGeo = new THREE.BufferGeometry();
        trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
        trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
        const trailMat = new THREE.PointsMaterial({
            size: 2.6, vertexColors: true, transparent: true, opacity: 0.9,
            blending: THREE.AdditiveBlending, depthWrite: false
        });
        const trailPoints = new THREE.Points(trailGeo, trailMat);
        relGroup.add(trailPoints);

        const colHot = new THREE.Color(0xb8f4ff);
        const colAmber = new THREE.Color(0xff8c24);
        const colRed = new THREE.Color(0x9e0b1f);
        const tmpCol = new THREE.Color();

        const startTime = performance.now();
        const duration = 2400;
        const startAngle = Math.random() * Math.PI * 2;

        function stepRelease(now) {
            const t = Math.min(1, (now - startTime) / duration);
            const easeIn = t * t;
            const radius = 140 * (1 - easeIn * 0.85);
            const angle = startAngle + t * Math.PI * 4.2 + easeIn * 2.4;
            const yOff = Math.sin(angle * 0.8) * 18 * (1 - t);

            sparkMesh.position.set(Math.cos(angle) * radius, yOff, Math.sin(angle) * radius * 0.48);
            const sScale = Math.max(0.08, (1 - t * 0.85));
            sparkMesh.scale.setScalar(sScale);

            // Гравитационное красное смещение цвета
            if (t < 0.5) tmpCol.copy(colHot).lerp(colAmber, t * 2);
            else tmpCol.copy(colAmber).lerp(colRed, (t - 0.5) * 2);
            sparkMat.color.copy(tmpCol);
            sparkMat.opacity = 1 - Math.pow(t, 3);
            if (sparkGlowMat.color) sparkGlowMat.color.copy(tmpCol);
            sparkGlowMat.opacity = Math.max(0, 0.95 * (1 - t));

            const posAttr = trailGeo.getAttribute('position');
            const colAttr = trailGeo.getAttribute('color');
            for (let i = 0; i < trailCount; i++) {
                const lag = i / trailCount;
                const ptT = Math.max(0, t - lag * 0.22);
                const ptEase = ptT * ptT;
                const ptR = 140 * (1 - ptEase * 0.85);
                const ptAng = startAngle + ptT * Math.PI * 4.2 + ptEase * 2.4;
                const ptY = Math.sin(ptAng * 0.8) * 18 * (1 - ptT);
                posAttr.setXYZ(i, Math.cos(ptAng) * ptR, ptY, Math.sin(ptAng) * ptR * 0.48);
                const fade = (1 - lag) * (1 - t * 0.65);
                colAttr.setXYZ(i, tmpCol.r * fade, tmpCol.g * fade, tmpCol.b * fade);
            }
            posAttr.needsUpdate = true;
            colAttr.needsUpdate = true;
            trailMat.opacity = Math.max(0, 0.9 * (1 - Math.pow(t, 2.5)));

            if (t < 1) {
                requestAnimationFrame(stepRelease);
            } else {
                scene.remove(relGroup);
                sparkGeo.dispose();
                sparkMat.dispose();
                sparkGlowMat.dispose();
                trailGeo.dispose();
                trailMat.dispose();
                if (typeof onComplete === 'function') onComplete();
            }
        }
        requestAnimationFrame(stepRelease);
    };

    // Фоновые туманности
    const nebulae3D = [];
    const nColors = [0xff2a85, 0x00f0ff, 0x7000ff];
    for (let i = 0; i < 3; i++) {
        const nMat = createNebulaHazeTexture(THREE, nColors[i], 0.22);
        const nMesh = new THREE.Sprite(nMat);
        const angle = Math.random() * Math.PI * 2, dist = 200 + Math.random() * 300;
        const bx = Math.cos(angle) * dist, by = Math.sin(angle) * dist, bz = (Math.random() - 0.5) * 100;
        nMesh.position.set(bx, by, bz);
        const baseScale = 240 + Math.random() * 80;
        nMesh.scale.set(baseScale, baseScale, 1);
        scene.add(nMesh);
        const nBloomMat = createRadialGlowTexture(THREE, nColors[i], 0.85, 0.22, nColors[i]);
        const nBloomMesh = new THREE.Sprite(nBloomMat);
        nBloomMesh.position.set(bx, by, bz);
        nBloomMesh.scale.set(baseScale * 1.32, baseScale * 1.32, 1);
        nBloomMesh.raycast = () => {};
        scene.add(nBloomMesh);
        nebulae3D.push({ mesh: nMesh, bloomMesh: nBloomMesh, color: nColors[i], phase: Math.random() * Math.PI * 2, baseSize: baseScale, baseX: bx, baseY: by });
    }

    // Редкий медленный звездопад
    const shootGeo = new THREE.BufferGeometry();
    shootGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, -200, 0, 0, -200]), 3));
    shootGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array([0.15, 0.55, 0.75, 1.0, 1.0, 1.0]), 3));
    const shootMat = new THREE.LineBasicMaterial({
        vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false
    });
    const shootingStarLine = new THREE.Line(shootGeo, shootMat);
    shootingStarLine.visible = false;
    scene.add(shootingStarLine);
    const shootingStarState = {
        active: false,
        nextSpawnTime: performance.now() + 20000 + Math.random() * 20000,
        startPos: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        elapsed: 0,
        duration: 2800,
        speed: 0.18,
        length: 95
    };

    const starsGroup = new THREE.Group(); scene.add(starsGroup);
    const constellationsGroup = new THREE.Group(); scene.add(constellationsGroup);
    const tempConstGroup = new THREE.Group(); scene.add(tempConstGroup);
    const birthGroup = new THREE.Group(); scene.add(birthGroup);

    const assets = createSharedStarAssets(THREE);
    const { sharedGeometries, sharedMaterials } = assets;

    function createNebulaTagSprite(text, colorNum) {
        const cvs = document.createElement('canvas'); cvs.width = 1024; cvs.height = 144; const c = cvs.getContext('2d');
        const hex = '#' + ((typeof colorNum === 'number' ? colorNum : 0x00f0ff) & 0xffffff).toString(16).padStart(6, '0');
        c.clearRect(0, 0, cvs.width, cvs.height); c.textAlign = 'center'; c.textBaseline = 'middle';
        let fontSize = 54;
        c.font = `700 ${fontSize}px sans-serif`;
        while (fontSize > 26 && c.measureText(text).width > 940) {
            fontSize -= 4;
            c.font = `700 ${fontSize}px sans-serif`;
        }
        c.fillStyle = hex; c.shadowColor = hex; c.shadowBlur = 14; c.fillText(text, 512, 72);
        const tex = new THREE.CanvasTexture(cvs); tex.needsUpdate = true;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }));
        sp.renderOrder = 11;
        sp.userData.isLabel = true;
        sp.userData.textLength = (text || '').length;
        return sp;
    }

    function createStarLabelSprite(astroName, authorName) {
        const cvs = document.createElement('canvas'); cvs.width = 512; cvs.height = 256; const c = cvs.getContext('2d');
        c.clearRect(0, 0, cvs.width, cvs.height); c.textAlign = 'center';
        if (astroName) { c.font = '500 24px sans-serif'; c.fillStyle = 'rgba(240, 244, 255, 0.65)'; c.shadowColor = 'rgba(0, 240, 255, 0.45)'; c.shadowBlur = 6; c.fillText(astroName, 256, 44); }
        if (authorName) { c.font = '600 28px sans-serif'; c.fillStyle = '#e2ebff'; c.shadowColor = 'rgba(0, 240, 255, 0.7)'; c.shadowBlur = 8; c.fillText(authorName, 256, 224); }
        const texture = new THREE.CanvasTexture(cvs); texture.needsUpdate = true;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }));
        sprite.renderOrder = 10;
        sprite.userData.isLabel = true;
        return sprite;
    }

    function createConstellationTitleSprite(titleText) {
        const cvs = document.createElement('canvas'); cvs.width = 512; cvs.height = 128; const c = cvs.getContext('2d');
        c.clearRect(0, 0, cvs.width, cvs.height); c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = '600 32px sans-serif'; c.fillStyle = '#00f0ff'; c.shadowColor = 'rgba(0, 240, 255, 0.85)'; c.shadowBlur = 10; c.fillText(titleText, 256, 64);
        const tex = new THREE.CanvasTexture(cvs); tex.needsUpdate = true;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
        sp.renderOrder = 12;
        sp.userData.isLabel = true;
        return sp;
    }

    function createConstellationEditSprite(constId) {
        const cvs = document.createElement('canvas'); cvs.width = 128; cvs.height = 128; const c = cvs.getContext('2d');
        c.clearRect(0, 0, cvs.width, cvs.height); c.fillStyle = 'rgba(0, 240, 255, 0.16)'; c.strokeStyle = 'rgba(0, 240, 255, 0.85)'; c.lineWidth = 4;
        c.beginPath(); c.roundRect ? c.roundRect(14, 14, 100, 100, 18) : c.rect(14, 14, 100, 100); c.fill(); c.stroke();
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '64px sans-serif'; c.fillText('✏️', 64, 68);
        const tex = new THREE.CanvasTexture(cvs); tex.needsUpdate = true;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
        sp.renderOrder = 15; sp.userData = { editConstellationId: constId, isLabel: true };
        return sp;
    }

    function createConstellationDragSprite(constId) {
        const cvs = document.createElement('canvas'); cvs.width = 128; cvs.height = 128; const c = cvs.getContext('2d');
        c.clearRect(0, 0, cvs.width, cvs.height); c.fillStyle = 'rgba(0, 240, 255, 0.16)'; c.strokeStyle = 'rgba(0, 240, 255, 0.85)'; c.lineWidth = 4;
        c.beginPath(); c.roundRect ? c.roundRect(14, 14, 100, 100, 18) : c.rect(14, 14, 100, 100); c.fill(); c.stroke();
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#00f0ff'; c.shadowColor = 'rgba(0, 240, 255, 0.85)'; c.shadowBlur = 8; c.font = '600 54px sans-serif'; c.fillText('✥', 64, 66);
        const tex = new THREE.CanvasTexture(cvs); tex.needsUpdate = true;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
        sp.renderOrder = 15; sp.userData = { dragConstellationId: constId, isLabel: true };
        return sp;
    }

    function removeAnimatedMaterial(mat) {
        if (!mat || !Array.isArray(window.animatedMaterials)) return;
        const idx = window.animatedMaterials.indexOf(mat);
        if (idx !== -1) window.animatedMaterials.splice(idx, 1);
    }

    function disposeSpriteResources(sprite) {
        if (!sprite) return;
        if (sprite.material) {
            removeAnimatedMaterial(sprite.material);
            if (sprite.material.map) sprite.material.map.dispose();
            if (!sharedMaterials.has(sprite.material)) sprite.material.dispose();
        }
    }

    function disposeStarMeshResources(obj) {
        if (!obj) return;
        if (obj.userData && obj.userData.labelSprite) {
            disposeSpriteResources(obj.userData.labelSprite);
            obj.userData.labelSprite = null;
        }
        obj.traverse(child => {
            if (child === obj) return;
            if (child.isSprite) disposeSpriteResources(child);
            else {
                if (child.geometry && !sharedGeometries.has(child.geometry)) child.geometry.dispose();
                if (child.material && !sharedMaterials.has(child.material)) {
                    removeAnimatedMaterial(child.material);
                    if (child.material.map) child.material.map.dispose();
                    child.material.dispose();
                }
            }
        });
        if (obj.geometry && !sharedGeometries.has(obj.geometry)) obj.geometry.dispose();
        if (obj.material && !sharedMaterials.has(obj.material)) {
            removeAnimatedMaterial(obj.material);
            if (obj.material.map) obj.material.map.dispose();
            obj.material.dispose();
        }
    }

    const meshMap = new Map();
    const birthParticleMeshes = new Map();
    let lastConstellationsSignature = '';
    let editButtonEntries = [];

    state.hooks.cleanupStar3DFn = function (id) {
        if (birthParticleMeshes.has(id)) {
            const pGroup = birthParticleMeshes.get(id);
            if (pGroup) {
                pGroup.children.forEach(m => { if (m.material && !sharedMaterials.has(m.material)) m.material.dispose(); });
                birthGroup.remove(pGroup);
            }
            birthParticleMeshes.delete(id);
        }
        if (meshMap.has(id)) {
            const mesh = meshMap.get(id);
            cleanupVisualEffectForStar(id, mesh);
            disposeStarMeshResources(mesh);
            starsGroup.remove(mesh);
            meshMap.delete(id);
        } else {
            cleanupVisualEffectForStar(id, null);
        }
    };

    function layoutPortalsAboveSun() {
        const activePortals = state.stars
            .filter(s => s && s.type === 'portal' && !s.portalHidden)
            .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        const total = activePortals.length;
        const MAX_PER_ARC = 5;
        const BASE_ARC_RADIUS = 115;
        const ROW_RADIUS_STEP = 52;
        const ARC_STEP_RAD = 0.46;
        activePortals.forEach((p, idx) => {
            const row = Math.floor(idx / MAX_PER_ARC);
            const countInRow = Math.min(MAX_PER_ARC, total - row * MAX_PER_ARC);
            const idxInRow = idx % MAX_PER_ARC;
            const offsetIndex = idxInRow - (countInRow - 1) / 2;
            const radius = BASE_ARC_RADIUS + row * ROW_RADIUS_STEP;
            const angleFromTop = offsetIndex * ARC_STEP_RAD;
            const targetX = Math.round(Math.sin(angleFromTop) * radius * 10) / 10;
            const targetY = -Math.round(Math.cos(angleFromTop) * radius * 10) / 10;
            const targetZ = 0;
            if (p.x !== targetX || p.y !== targetY || p.z !== targetZ) {
                p.x = targetX; p.y = targetY; p.z = targetZ;
                dbPut('stars', p).catch(() => {});
            }
        });
    }

    state.hooks.sync3DStarsFn = function () {
        layoutPortalsAboveSun();
        const activeIds = new Set();
        state.stars.forEach(s => {
            if (typeof s.z !== 'number' || Number.isNaN(s.z)) {
                s.z = s.type === 'portal' ? 0 : randomZCoord();
                dbPut('stars', s).catch(() => {});
            }
            activeIds.add(s.id);
            const isDim = !!s.isDim;
            const objType = s.type || 'star';
            const labelKey = isDim ? 'DIM' : `${objType}|${s.astroName || ''}|${s.author || ''}`;

            let starMesh = meshMap.get(s.id);
            if (starMesh && (starMesh.userData.isDim !== isDim || starMesh.userData.objType !== objType)) {
                cleanupVisualEffectForStar(s.id, starMesh);
                disposeStarMeshResources(starMesh);
                starsGroup.remove(starMesh);
                meshMap.delete(s.id);
                starMesh = null;
            }

            if (!starMesh) {
                if (isDim) {
                    starMesh = createDimStarMesh(THREE, s, assets, labelKey);
                } else if (objType === 'nebula') {
                    const nebColor = parseColorHex(s.color, 0x00f0ff);
                    const nebDisplayTag = getNebulaDisplayTag(s);
                    const nebSprite = new THREE.Sprite(createNebulaHazeTexture(THREE, nebColor, 0.35));
                    const attachedCount = state.stars.filter(st => st.nebulaId === s.id && !st.isDim).length;
                    const expandFactor = 1 + Math.min(1, Math.max(0, (attachedCount - NEBULA_EXPAND_THRESHOLD)) * NEBULA_EXPAND_STEP / 320);
                    nebSprite.scale.set(320 * expandFactor, 320 * expandFactor, 1);
                    nebSprite.userData = { starId: s.id };
                    starMesh = new THREE.Group();
                    starMesh.add(nebSprite);
                    const nebRing = new THREE.Sprite(createNebulaRingTexture(THREE, nebColor, 0.5));
                    nebRing.scale.set(340 * expandFactor, 340 * expandFactor, 1);
                    nebRing.userData = { starId: s.id };
                    starMesh.add(nebRing);
                    const nebBloom = new THREE.Sprite(createRadialGlowTexture(THREE, nebColor, 0.9, 0.36 * currentBloomMultiplier, nebColor));
                    nebBloom.scale.set(420 * expandFactor, 420 * expandFactor, 1);
                    nebBloom.visible = currentBloomMultiplier > 0;
                    nebBloom.raycast = () => {};
                    starMesh.add(nebBloom);
                    let nebTagSprite;
                    if (nebDisplayTag) {
                        nebTagSprite = createNebulaTagSprite(nebDisplayTag, nebColor);
                        nebTagSprite.scale.set(355, 50, 1);
                        nebTagSprite.position.set(0, 200 * expandFactor, 0);
                        starMesh.add(nebTagSprite);
                    }
                    starMesh.userData = {
                        starId: s.id, isDim: false, isCustom: true, labelKey, objType,
                        nebColor, nebDisplayTag,
                        nebSprite, nebRing, nebBloom, nebTagSprite
                    };
                } else if (objType === 'portal') {
                    starMesh = createUpgradedPortalMesh(THREE, s, labelKey, window.animatedMaterials);
                } else {
                    const parentNeb = s.nebulaId ? state.starIndex.get(s.nebulaId) : null;
                    const parentNebColor = parentNeb ? parseColorHex(parentNeb.color, null) : null;
                    const labelSprite = createStarLabelSprite(s.astroName, s.author);
                    starMesh = createUpgradedStarMesh(THREE, s, assets, parentNebColor, currentBloomMultiplier, labelSprite);
                    starMesh.userData.labelKey = labelKey;
                    starMesh.userData.objType = objType;
                }
                starsGroup.add(starMesh);
                meshMap.set(s.id, starMesh);
            } else if (objType === 'nebula') {
                const nebColor = parseColorHex(s.color, 0x00f0ff);
                const nebDisplayTag = getNebulaDisplayTag(s);
                const attachedCount = state.stars.filter(st => st.nebulaId === s.id && !st.isDim).length;
                const expandFactor = 1 + Math.min(1, Math.max(0, (attachedCount - NEBULA_EXPAND_THRESHOLD)) * NEBULA_EXPAND_STEP / 320);
                if (starMesh.userData.nebSprite) {
                    starMesh.userData.nebSprite.scale.set(320 * expandFactor, 320 * expandFactor, 1);
                    if (starMesh.userData.nebColor !== nebColor && starMesh.userData.nebSprite.material?.color) {
                        starMesh.userData.nebSprite.material.color.setHex(nebColor);
                    }
                }
                if (starMesh.userData.nebRing) {
                    starMesh.userData.nebRing.scale.set(340 * expandFactor, 340 * expandFactor, 1);
                    if (starMesh.userData.nebColor !== nebColor && starMesh.userData.nebRing.material?.color) {
                        starMesh.userData.nebRing.material.color.setHex(nebColor);
                    }
                }
                if (starMesh.userData.nebBloom) {
                    starMesh.userData.nebBloom.scale.set(420 * expandFactor, 420 * expandFactor, 1);
                    if (starMesh.userData.nebColor !== nebColor && starMesh.userData.nebBloom.material) {
                        if (starMesh.userData.nebBloom.material.color) starMesh.userData.nebBloom.material.color.setHex(nebColor);
                        if (starMesh.userData.nebBloom.material.uniforms?.uTexColor) starMesh.userData.nebBloom.material.uniforms.uTexColor.value.setHex(nebColor);
                    }
                }
                if (starMesh.userData.nebDisplayTag !== nebDisplayTag || starMesh.userData.nebColor !== nebColor) {
                    if (starMesh.userData.nebTagSprite) {
                        disposeSpriteResources(starMesh.userData.nebTagSprite);
                        starMesh.remove(starMesh.userData.nebTagSprite);
                        starMesh.userData.nebTagSprite = null;
                    }
                    if (nebDisplayTag) {
                        const newTagSprite = createNebulaTagSprite(nebDisplayTag, nebColor);
                        newTagSprite.scale.set(355, 50, 1);
                        starMesh.add(newTagSprite);
                        starMesh.userData.nebTagSprite = newTagSprite;
                    }
                    starMesh.userData.nebDisplayTag = nebDisplayTag;
                    starMesh.userData.nebColor = nebColor;
                }
                if (starMesh.userData.nebTagSprite) starMesh.userData.nebTagSprite.position.set(0, 200 * expandFactor, 0);
            } else if (!isDim && !starMesh.userData.isCustom) {
                const imp = getStarImportanceMetrics(s);
                if (starMesh.userData.importance !== imp.level) {
                    starMesh.userData.importance = imp.level;
                    starMesh.userData.importanceScale = imp.scale;
                    starMesh.userData.importanceBloomBoost = imp.bloomBoost;
                    starMesh.userData.importanceBloomScaleMult = imp.bloomScaleMult;
                    if (starMesh.userData.bloomSprite) {
                        const bSize = BASE_STAR_RADIUS * 5.4 * imp.bloomScaleMult;
                        starMesh.userData.bloomSprite.scale.set(bSize, bSize, 1);
                        starMesh.userData.bloomSprite.material.opacity = Math.min(1.0, 0.62 * imp.bloomBoost * currentBloomMultiplier);
                    }
                }
                const parentNeb = s.nebulaId ? state.starIndex.get(s.nebulaId) : null;
                const parentNebHex = parentNeb ? parseColorHex(parentNeb.color, null) : null;
                const targetSpectralHex = computeStarSpectralColor(s, parentNebHex);
                if (starMesh.userData.nebulaId !== s.nebulaId || starMesh.userData.spectralHex !== targetSpectralHex) {
                    if (starMesh.material === assets.starMat) starMesh.material = assets.starMat.clone();
                    starMesh.material.color.setHex(targetSpectralHex);
                    starMesh.userData.starMat = starMesh.material;
                    if (starMesh.userData.ringPrimary) {
                        if (starMesh.userData.ringPrimary.material === assets.starRingMat) {
                            starMesh.userData.ringPrimary.material = assets.starRingMat.clone();
                        }
                        starMesh.userData.ringPrimary.material.color.setHex(targetSpectralHex);
                    }
                    if (starMesh.userData.bloomSprite) starMesh.userData.bloomSprite.material.color.setHex(targetSpectralHex);
                    starMesh.userData.nebulaId = s.nebulaId;
                    starMesh.userData.spectralHex = targetSpectralHex;
                }
                if (starMesh.userData.labelKey !== labelKey) {
                    if (starMesh.userData.labelSprite) {
                        const oldSprite = starMesh.userData.labelSprite;
                        if (oldSprite.material && oldSprite.material.map) oldSprite.material.map.dispose();
                        if (oldSprite.material) oldSprite.material.dispose();
                        starMesh.remove(oldSprite);
                    }
                    const newSprite = createStarLabelSprite(s.astroName, s.author);
                    starMesh.add(newSprite);
                    starMesh.userData.labelSprite = newSprite;
                    starMesh.userData.labelKey = labelKey;
                }
                syncStarVoiceWaveRing(THREE, starMesh, Boolean(s.voiceBlobId));
            }
            starMesh.position.set(s.x, -s.y, s.z || 0);
            starMesh.visible = !s.portalHidden;
        });

        for (const [id, mesh] of meshMap.entries()) {
            if (!activeIds.has(id)) {
                cleanupVisualEffectForStar(id, mesh);
                disposeStarMeshResources(mesh);
                starsGroup.remove(mesh);
                meshMap.delete(id);
            }
        }
    };

    function syncConstellations3D(forceRebuild = false) {
        const sigParts = state.constellations.map(c => {
            const starsPart = (c.starIds || []).map(sid => {
                const st = state.starIndex.get(sid);
                return st ? `${sid}:${st.isDim ? 1 : 0}:${isStarVisibleAtCutoff(st) ? 1 : 0}:${Math.round(st.x)},${Math.round(st.y)},${Math.round(st.z || 0)}` : `${sid}:null`;
            }).join(';');
            const linksPart = (c.links || []).map(lk => lk.join('-')).join(',');
            return `${c.id}|${c.title}|${starsPart}|${linksPart}`;
        });
        const currentSig = `${timelineCutoffMs ?? 'ALL'}::` + sigParts.join('||');
        if (!forceRebuild && currentSig === lastConstellationsSignature) return;
        lastConstellationsSignature = currentSig;
        constellationsGroup.children.forEach(child => {
            if (child.isSprite) { if (child.material && child.material.map) child.material.map.dispose(); if (child.material) child.material.dispose(); }
            else if (child.isLineSegments || child.isLine) { if (child.geometry) child.geometry.dispose(); }
        });
        while (constellationsGroup.children.length > 0) constellationsGroup.remove(constellationsGroup.children[0]);
        editButtonEntries = [];

        state.constellations.forEach(c => {
            let sumX = 0, sumY3D = 0, sumZ = 0, count = 0, maxY3D = -Infinity;
            c.starIds.forEach(sid => {
                const s = state.starIndex.get(sid);
                if (s && isStarVisibleAtCutoff(s)) { sumX += s.x; sumY3D += -s.y; sumZ += s.z || 0; count++; if (-s.y > maxY3D) maxY3D = -s.y; }
            });
            if (count === 0) return;
            const linePoints = [];
            if (c.links && c.links.length > 0) {
                for (const link of c.links) {
                    const s1 = state.starIndex.get(link[0]), s2 = state.starIndex.get(link[1]);
                    if (s1 && s2 && !s1.isDim && !s2.isDim && isStarVisibleAtCutoff(s1) && isStarVisibleAtCutoff(s2)) {
                        linePoints.push(new THREE.Vector3(s1.x, -s1.y, s1.z || 0));
                        linePoints.push(new THREE.Vector3(s2.x, -s2.y, s2.z || 0));
                    }
                }
            } else {
                for (let i = 0; i < c.starIds.length - 1; i++) {
                    const s1 = state.starIndex.get(c.starIds[i]), s2 = state.starIndex.get(c.starIds[i + 1]);
                    if (s1 && s2 && !s1.isDim && !s2.isDim && isStarVisibleAtCutoff(s1) && isStarVisibleAtCutoff(s2)) {
                        linePoints.push(new THREE.Vector3(s1.x, -s1.y, s1.z || 0));
                        linePoints.push(new THREE.Vector3(s2.x, -s2.y, s2.z || 0));
                    }
                }
            }
            if (linePoints.length >= 2) {
                const lineSegments = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(linePoints), assets.lineMat);
                lineSegments.renderOrder = 8;
                constellationsGroup.add(lineSegments);
            }
            const centerX = sumX / count, topY3D = maxY3D + 32, centerZ = sumZ / count;
            const titleSprite = createConstellationTitleSprite(c.title);
            titleSprite.position.set(centerX, topY3D, centerZ);
            titleSprite.userData = { ...titleSprite.userData, isLabel: true, dragConstellationId: c.id };
            constellationsGroup.add(titleSprite);
            const textHalfSpan = Math.max(20, Math.min(75, (c.title || '').length * 3.4 + 14));
            const dragSprite = createConstellationDragSprite(c.id);
            dragSprite.position.set(centerX - textHalfSpan, topY3D, centerZ);
            constellationsGroup.add(dragSprite);
            const editSprite = createConstellationEditSprite(c.id);
            editSprite.position.set(centerX + textHalfSpan, topY3D, centerZ);
            constellationsGroup.add(editSprite);
            editButtonEntries.push({ constellationId: c.id, titleSprite, dragSprite, editSprite, baseCenterX: centerX, baseTopY3D: topY3D, baseCenterZ: centerZ, textHalfSpan });
        });
    }
    state.hooks.syncConstellations3DFn = syncConstellations3D;

    let lastTempSignature = '';
    function syncTempConstellation3D() {
        let curSig = '';
        if (state.isCreatingConstellation) {
            if (state.isTemplateConstellationPreview && state.activeTemplateKey) {
                curSig = `TPL:${state.activeTemplateKey}:${Math.round(state.templatePreviewCenter.x * 2)}:${Math.round(state.templatePreviewCenter.y * 2)}`;
            } else {
                curSig = `CUST:${state.continuingConstellationId || ''}:${state.tempConstellationStars.length}:${state.tempConstellationStars.map(p => `${Math.round(p.x * 5)},${Math.round(p.y * 5)},${p.existingId ? 1 : 0}`).join(';')}`;
            }
        }
        if (curSig === lastTempSignature) return;
        lastTempSignature = curSig;
        tempConstGroup.children.forEach(child => {
            if (child.isLine || child.isLineSegments) {
                if (child.geometry) child.geometry.dispose();
                if (child.material && !sharedMaterials.has(child.material)) child.material.dispose();
            }
        });
        while (tempConstGroup.children.length > 0) tempConstGroup.remove(tempConstGroup.children[0]);
        if (!state.isCreatingConstellation) return;

        if (state.isTemplateConstellationPreview && state.activeTemplateKey) {
            const proj = computeTemplateConstellationProjection(state.activeTemplateKey, state.templatePreviewCenter.x, state.templatePreviewCenter.y);
            if (!proj) return;
            proj.placedCoords.forEach(pc => {
                const g = new THREE.Group();
                g.position.set(pc.x, -pc.y, 0);
                g.add(new THREE.Mesh(assets.previewSphereGeo, assets.previewSphereMat));
                g.add(new THREE.Mesh(assets.previewRingGeo, assets.previewRingMat));
                tempConstGroup.add(g);
            });
            if (proj.linePoints3D.length >= 2) {
                const segs = new THREE.LineSegments(
                    new THREE.BufferGeometry().setFromPoints(proj.linePoints3D),
                    new THREE.LineBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.65, depthTest: false })
                );
                segs.renderOrder = 8;
                tempConstGroup.add(segs);
            }
            return;
        }

        if (state.tempConstellationStars.length === 0) return;
        const pts = [];
        state.tempConstellationStars.forEach(pt => {
            const ptZ = (typeof pt.z === 'number') ? pt.z : 0;
            const g = new THREE.Group();
            g.position.set(pt.x, -pt.y, ptZ);
            if (!pt.existingId) g.add(new THREE.Mesh(assets.dimStarGeo, assets.dimStarMat));
            g.add(new THREE.Mesh(assets.previewRingGeo, assets.previewRingMat));
            tempConstGroup.add(g);
            pts.push(new THREE.Vector3(pt.x, -pt.y, ptZ));
        });
        if (pts.length >= 2) {
            const line = new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(pts),
                new THREE.LineBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.55, depthTest: false })
            );
            line.renderOrder = 8;
            tempConstGroup.add(line);
        }
    }
    state.hooks.syncTempConstellation3DFn = syncTempConstellation3D;
    window.syncTempConstellation3DFn = syncTempConstellation3D;

    // Переключатель качества графики
    function applyGraphicsQuality(level) {
        const q = (level === 'low' || level === 'medium' || level === 'high') ? level : 'high';
        localStorage.setItem('graphicsQuality', q);
        const dpr = window.devicePixelRatio || 1;
        let targetPixelRatio = Math.min(dpr, 2);
        let targetBgStars = 1600;
        let targetDust = 800;
        let targetOctaves = 5;
        currentBloomMultiplier = 1.0;
        if (q === 'medium') {
            targetPixelRatio = Math.min(dpr, 1.25);
            targetBgStars = 900;
            targetDust = 450;
            targetOctaves = 3;
            currentBloomMultiplier = 0.45;
        } else if (q === 'low') {
            targetPixelRatio = Math.min(dpr, 0.85);
            targetBgStars = 400;
            targetDust = 200;
            targetOctaves = 2;
            currentBloomMultiplier = 0.0;
        }
        renderer.setPixelRatio(targetPixelRatio);
        renderer.setSize(window.innerWidth, window.innerHeight);
        activeBgParticleCount = targetBgStars;
        bgGeometry.setDrawRange(0, targetBgStars);
        starDustGeometry.setDrawRange(0, targetDust);
        asteroidBelt.count = q === 'high' ? 340 : (q === 'medium' ? 200 : 90);
        planets3D.forEach(p => {
            if (p.mesh?.material?.uniforms?.uOctaves) {
                p.mesh.material.uniforms.uOctaves.value = targetOctaves;
            }
        });
        if (cometGroup && cometGroup.userData) {
            if (cometGroup.userData.cBloomAura) {
                cometGroup.userData.cBloomAura.visible = currentBloomMultiplier > 0;
                cometGroup.userData.cBloomAura.material.opacity = 0.65 * currentBloomMultiplier;
            }
            if (cometGroup.userData.cGlowCyan) cometGroup.userData.cGlowCyan.material.opacity = 0.5 + 0.45 * currentBloomMultiplier;
            if (cometGroup.userData.cGlowPink) cometGroup.userData.cGlowPink.material.opacity = 0.3 + 0.38 * currentBloomMultiplier;
        }
        nebulae3D.forEach(neb => {
            if (neb.bloomMesh) {
                neb.bloomMesh.visible = currentBloomMultiplier > 0;
                neb.bloomMesh.material.opacity = 0.22 * currentBloomMultiplier;
            }
        });
        if (assets.glowMat?.uniforms?.opacity) {
            assets.glowMat.uniforms.opacity.value = 0.20 + 0.16 * currentBloomMultiplier;
        }
        for (const m of meshMap.values()) {
            if (!m || !m.userData) continue;
            if (m.userData.bloomSprite) {
                const impBoost = m.userData.importanceBloomBoost || 1.0;
                m.userData.bloomSprite.visible = currentBloomMultiplier > 0;
                m.userData.bloomSprite.material.opacity = Math.min(1.0, 0.62 * impBoost * currentBloomMultiplier);
            }
            if (m.userData.nebBloom) {
                m.userData.nebBloom.visible = currentBloomMultiplier > 0;
                m.userData.nebBloom.material.opacity = 0.36 * currentBloomMultiplier;
            }
        }
        if (typeof setVisualQuality === 'function') {
            try { setVisualQuality(q); } catch (e) { console.warn('setVisualQuality error:', e); }
        }
        const sel = document.getElementById('graphics-quality-select');
        if (sel && sel.value !== q) sel.value = q;
    }
    state.hooks.applyGraphicsQuality = applyGraphicsQuality;
    window.applyGraphicsQuality = applyGraphicsQuality;

    state.hooks.sync3DStarsFn();
    syncConstellations3D(true);

    state.hooks.flyTo3DFn = function (toX, toY, toZ, duration = 800, onComplete = null) {
        if (window.controls3D) window.controls3D.enabled = false;
        state.camera.vx = 0; state.camera.vy = 0;
        const distXY = Math.hypot(toX - state.camera.x, toY - state.camera.y);
        state.camera.flyAnim = {
            startX: state.camera.x, startY: state.camera.y, startZ: state.camera.z,
            toX, toY, toZ,
            cinematicArc: distXY > 150 ? Math.min(110, distXY * 0.12) : 0,
            startTime: performance.now(),
            duration,
            onComplete: () => {
                if (window.controls3D) {
                    window.controls3D.enabled = true;
                    window.controls3D.target.set(toX, toY, toZ - 200);
                    window.controls3D.update();
                }
                if (onComplete) onComplete();
            }
        };
    };

    function get3DZoomBounds() {
        const minZ = Math.max(-60, 150 / MAX_ZOOM);
        const maxZ = 3.5 * Math.max(MIN_3D_MAX_Z, 150 / Math.max(0.03, state.MIN_ZOOM));
        return { minZ, maxZ };
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const planeZ0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

    function hitTest3DEditButton(clientX, clientY) {
        if (editButtonEntries.length === 0) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, threeCamera);
        const hitEdits = raycaster.intersectObjects(editButtonEntries.map(e => e.editSprite), false);
        if (hitEdits.length > 0) return hitEdits[0].object.userData.editConstellationId;
        for (const entry of editButtonEntries) {
            const spPos = entry.editSprite.position.clone().project(threeCamera);
            if (spPos.z > 1) continue;
            const sx = (spPos.x * 0.5 + 0.5) * rect.width + rect.left;
            const sy = (-spPos.y * 0.5 + 0.5) * rect.height + rect.top;
            if (Math.hypot(clientX - sx, clientY - sy) <= 28) return entry.constellationId;
        }
        return null;
    }

    function hitTest3DConstellationDragZone(clientX, clientY) {
        if (state.isPickingCoordsOnMap || state.isCreatingConstellation || state.previewMode.active) return null;
        if (editButtonEntries.length === 0) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, threeCamera);
        if (raycaster.intersectObject(sunHitMesh, false).length > 0) return null;
        if (hitTest3DEditButton(clientX, clientY)) return null;
        if (raycaster.intersectObjects(starsGroup.children, true).length > 0) return null;
        const dragTargets = [];
        editButtonEntries.forEach(e => { if (e.dragSprite) dragTargets.push(e.dragSprite); if (e.titleSprite) dragTargets.push(e.titleSprite); });
        const hits = raycaster.intersectObjects(dragTargets, false);
        if (hits.length > 0 && hits[0].object.userData.dragConstellationId) return hits[0].object.userData.dragConstellationId;
        for (const entry of editButtonEntries) {
            if (entry.dragSprite) {
                const dPos = entry.dragSprite.position.clone().project(threeCamera);
                if (dPos.z <= 1) {
                    const dsx = (dPos.x * 0.5 + 0.5) * rect.width + rect.left, dsy = (-dPos.y * 0.5 + 0.5) * rect.height + rect.top;
                    if (Math.hypot(clientX - dsx, clientY - dsy) <= 30) return entry.constellationId;
                }
            }
            if (entry.titleSprite) {
                const tPos = entry.titleSprite.position.clone().project(threeCamera);
                if (tPos.z <= 1) {
                    const tsx = (tPos.x * 0.5 + 0.5) * rect.width + rect.left, tsy = (-tPos.y * 0.5 + 0.5) * rect.height + rect.top;
                    if (Math.abs(clientX - tsx) <= 78 && Math.abs(clientY - tsy) <= 26) return entry.constellationId;
                }
            }
        }
        return null;
    }

    function handle3DTap(clientX, clientY) {
        if (state.firstPersonMode || state.photoModeActive) return;
        if (state.isManualPlacement || state.isPickingCoordsOnMap) {
            raycaster.setFromCamera(new THREE.Vector2(0, 0), threeCamera);
            const intersectPoint = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(planeZ0, intersectPoint)) {
                state.manualCoords = { x: intersectPoint.x, y: -intersectPoint.y };
                state.ui.setPlacementMode('manual');
                state.isManualPlacement = false;
                state.isPickingCoordsOnMap = false;
                document.getElementById('pick-banner').classList.remove('active');
                canvas.classList.remove('picking-mode');
                threeContainer.classList.remove('picking-mode');
                document.getElementById('panel-create').classList.add('open');
                soundEngine?.play?.('click');
            }
            return;
        }
        if (state.previewMode.active) return;
        if (state.isCreatingConstellation) {
            if (state.isTemplateConstellationPreview) return;
            raycaster.setFromCamera(new THREE.Vector2(0, 0), threeCamera);
            const intersectPoint = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(planeZ0, intersectPoint)) {
                const worldX = intersectPoint.x, worldY = -intersectPoint.y;
                const newPt = applyExclusionRadius(worldX, worldY, 0, [...state.stars, ...state.tempConstellationStars]);
                if (state.tempConstellationStars.length > 0) {
                    const prev = state.tempConstellationStars[state.tempConstellationStars.length - 1];
                    if (Math.hypot(newPt.x - prev.x, newPt.y - prev.y) > 400) {
                        alert('Слишком далеко, ближе к предыдущей звезде');
                        return;
                    }
                }
                state.tempConstellationStars.push(newPt);
                soundEngine?.play?.('star');
                const subEl = document.getElementById('constellation-banner-sub');
                if (subEl) {
                    if (state.continuingConstellationId) {
                        const addedCount = state.tempConstellationStars.filter(p => !p.existingId).length;
                        subEl.textContent = `Добавлено новых звёзд: ${addedCount} (всего в созвездии: ${state.tempConstellationStars.length}). Наведите сферу с кольцом для следующей или нажмите «Сохранить звёзды».`;
                    } else {
                        subEl.textContent = `Поставлено звёзд: ${state.tempConstellationStars.length}. Наведите сферу с кольцом и коснитесь карты для следующей звезды (минимум 2), затем нажмите «Завершить создание».`;
                    }
                }
                syncTempConstellation3D();
            }
            return;
        }

        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, threeCamera);

        if (raycaster.intersectObject(sunHitMesh, false).length > 0) {
            soundEngine?.play?.('open');
            state.ui.openGlobeNewsModal();
            return;
        }
        const targetConstId = hitTest3DEditButton(clientX, clientY);
        if (targetConstId) {
            const c = state.constellations.find(item => item.id === targetConstId);
            if (c) {
                const newName = safePrompt('Введите новое название созвездия:', c.title);
                if (newName && newName.trim()) {
                    c.title = newName.trim();
                    dbPut('constellations', c).then(() => { syncConstellations3D(true); state.ui.renderLibrary(); state.ui.renderArchive(); });
                }
            }
            return;
        }
        // 1. Звёзды
        const starMeshes = starsGroup.children.filter(c => c.userData.starId && !c.userData.isCustom);
        const starHits = raycaster.intersectObjects(starMeshes, true);
        if (starHits.length > 0) {
            let hitObj = starHits[0].object;
            while (hitObj && !hitObj.userData.starId && hitObj.parent) hitObj = hitObj.parent;
            const hitId = hitObj && hitObj.userData ? hitObj.userData.starId : null;
            const starObj = hitId ? state.starIndex.get(hitId) : null;
            if (starObj) {
                if (starObj.isDim) state.ui.openFillDimStar(starObj);
                else focusStarAndOpenS02(starObj);
                return;
            }
        }
        // 2. Порталы
        const portalMeshes = starsGroup.children.filter(c => c.userData.objType === 'portal');
        const portalHits = raycaster.intersectObjects(portalMeshes, true);
        if (portalHits.length > 0) {
            let hitObj = portalHits[0].object;
            while (hitObj && !hitObj.userData.starId && hitObj.parent) hitObj = hitObj.parent;
            const hitId = hitObj && hitObj.userData ? hitObj.userData.starId : null;
            const portalObj = hitId ? state.starIndex.get(hitId) : null;
            if (portalObj) {
                soundEngine?.play?.('portal');
                if (portalObj.portalReadyAt && portalObj.portalReadyAt > Date.now()) {
                    alert('Портал ещё закрыт! Откроется: ' + new Date(portalObj.portalReadyAt).toLocaleString());
                } else {
                    state.ui.openPortalLetterModal(portalObj.id);
                }
                return;
            }
        }
        // 3. Комета
        if (state.cometActive && cometGroup && cometGroup.visible) {
            const cometHits = raycaster.intersectObjects(cometGroup.children, true);
            if (cometHits.length > 0) {
                soundEngine?.play?.('comet');
                state.ui.openCometWishModal();
                return;
            }
        }
        // 4. Скрытый зонд «Вояджер»
        if (voyagerGroup) {
            const voyagerHits = raycaster.intersectObjects([voyagerGroup], true);
            if (voyagerHits.length > 0) {
                markVoyagerDiscovered();
                soundEngine?.play?.('wish');
                if (typeof window.openVoyagerModal === 'function') window.openVoyagerModal();
                return;
            }
        }
        // 5. Лендмарки: 8 планет + Пульсар PSR-Vela + Гаргантюа
        const landmarkTargets = [
            ...planets3D.map(p => p && p.mesh).filter(Boolean),
            ...getLandmarkHitTargets()
        ];
        if (landmarkTargets.length > 0) {
            const lmHits = raycaster.intersectObjects(landmarkTargets, true);
            if (lmHits.length > 0) {
                let hitObj = lmHits[0].object;
                while (hitObj && !(hitObj.userData && hitObj.userData.landmarkKey) && hitObj.parent) {
                    hitObj = hitObj.parent;
                }
                const landmarkKey = hitObj && hitObj.userData ? hitObj.userData.landmarkKey : null;
                if (landmarkKey && typeof window.openLandmarkCard === 'function') {
                    soundEngine?.play?.('open');
                    window.openLandmarkCard(landmarkKey);
                    return;
                }
            }
        }
    }

    let isDragging3D = false, dragMoved3D = false, last3DX = 0, last3DY = 0, pinchDist3D = null;
    let draggingConstellationId3D = null, dragStartData3D = null, hoveredConstellationId3D = null;
    let dragRAF3DPending = false, lastTouchEndTime3D = 0;
    let draggingNebulaId = null, nebulaDragStart = null, nebulaDragMoved = false;

    const fovRad = THREE.MathUtils.degToRad(threeCamera.fov);
    function getPanWorldFactor() {
        return (2 * Math.max(45, Math.abs(state.camera.z)) * Math.tan(fovRad / 2)) / Math.max(1, window.innerHeight);
    }

    function startConstellationDrag3D(cId, clientX, clientY) {
        const c = state.constellations.find(item => item.id === cId);
        if (!c) return false;
        const starIdsSet = new Set([...(Array.isArray(c.starIds) ? c.starIds : []), ...state.stars.filter(s => s.constellationId === cId).map(s => s.id)]);
        const initialStars = [];
        starIdsSet.forEach(sid => { const s = state.starIndex.get(sid); if (s) initialStars.push({ id: sid, startX: s.x, startY: s.y }); });
        if (initialStars.length === 0) return false;
        draggingConstellationId3D = cId; dragMoved3D = false;
        dragStartData3D = { startScreenX: clientX, startScreenY: clientY, initialStars };
        state.camera.vx = 0; state.camera.vy = 0;
        threeContainer.style.cursor = 'grabbing';
        return true;
    }

    function updateConstellationDrag3D(clientX, clientY) {
        if (!draggingConstellationId3D || !dragStartData3D) return;
        const screenDx = clientX - dragStartData3D.startScreenX, screenDy = clientY - dragStartData3D.startScreenY;
        if (Math.abs(screenDx) > 3 || Math.abs(screenDy) > 3) dragMoved3D = true;
        const factor = getPanWorldFactor(), worldDx = screenDx * factor, worldDy = -screenDy * factor;
        dragStartData3D.initialStars.forEach(item => {
            const s = state.starIndex.get(item.id);
            if (s) { s.x = item.startX + worldDx; s.y = item.startY - worldDy; }
        });
        if (!dragRAF3DPending) {
            dragRAF3DPending = true;
            requestAnimationFrame(() => {
                dragRAF3DPending = false;
                state.hooks.sync3DStarsFn();
                syncConstellations3D(true);
            });
        }
    }

    function endConstellationDrag3D() {
        if (!draggingConstellationId3D) return;
        const cId = draggingConstellationId3D, savedData = dragStartData3D;
        draggingConstellationId3D = null; dragStartData3D = null;
        if (dragMoved3D && savedData) {
            const c = state.constellations.find(item => item.id === cId);
            const starIdsToSave = c && Array.isArray(c.starIds) && c.starIds.length > 0 ? [...new Set(c.starIds)] : savedData.initialStars.map(is => is.id);
            let groupMoved = true, passes = 0;
            while (groupMoved && passes < 5) {
                groupMoved = false; passes++;
                for (const sid of starIdsToSave) {
                    const s = state.starIndex.get(sid); if (!s) continue;
                    for (const other of state.stars) {
                        if (other.constellationId === cId || starIdsToSave.includes(other.id)) continue;
                        const dist = Math.hypot(s.x - other.x, s.y - other.y);
                        if (dist < 80) {
                            const push = 80 - dist + 1;
                            const angle = dist === 0 ? Math.random() * Math.PI * 2 : Math.atan2(s.y - other.y, s.x - other.x);
                            starIdsToSave.forEach(id2 => {
                                const s2 = state.starIndex.get(id2);
                                if (s2) { s2.x += Math.cos(angle) * push; s2.y += Math.sin(angle) * push; }
                            });
                            groupMoved = true;
                        }
                    }
                }
            }
            let anyCollision = false;
            starIdsToSave.forEach(sid => {
                const s = state.starIndex.get(sid);
                if (s) {
                    const newNebId = computeNebulaIdForStar(s.x, s.y, s.z);
                    if (s.nebulaId !== newNebId) {
                        if (newNebId) {
                            const attachedCount = state.stars.filter(st => st.nebulaId === newNebId && !st.isDim).length + 1;
                            if (checkNebulaCollision(newNebId, attachedCount)) {
                                s.nebulaId = undefined;
                                anyCollision = true;
                            } else {
                                s.nebulaId = newNebId;
                            }
                        } else {
                            s.nebulaId = undefined;
                        }
                    }
                    dbPut('stars', s);
                }
            });
            if (anyCollision) alert('Часть звёзд не привязана: расширение туманности вызвало бы пересечение с другими объектами');
            state.hooks.sync3DStarsFn();
            syncConstellations3D(true);
            updateZoomLimits();
        }
        threeContainer.style.cursor = hoveredConstellationId3D ? 'move' : '';
    }

    renderer.domElement.addEventListener('mousedown', (e) => {
        if (lastTouchEndTime3D > 0 && (performance.now() - lastTouchEndTime3D) < 700) return;
        if (state.camera.flyAnim) return;
        if (state.firstPersonMode) {
            if (document.pointerLockElement !== threeContainer && threeContainer.requestPointerLock) threeContainer.requestPointerLock();
            fpMouseDrag = true;
            return;
        }
        if (!state.photoModeActive && !state.isManualPlacement && !state.isPickingCoordsOnMap && !state.isCreatingConstellation && !state.previewMode.active) {
            const hitDragConstId = hitTest3DConstellationDragZone(e.clientX, e.clientY);
            if (hitDragConstId && startConstellationDrag3D(hitDragConstId, e.clientX, e.clientY)) { isDragging3D = false; return; }

            const rect = renderer.domElement.getBoundingClientRect();
            pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(pointer, threeCamera);
            const starMeshes = starsGroup.children.filter(c => c.userData.starId && !c.userData.isCustom);
            if (raycaster.intersectObjects(starMeshes, true).length > 0) {
                isDragging3D = true; dragMoved3D = false; last3DX = e.clientX; last3DY = e.clientY; state.camera.vx = 0; state.camera.vy = 0;
                return;
            }
            const nebulaMeshes = starsGroup.children.filter(c => c.userData.objType === 'nebula');
            const nebulaHits = raycaster.intersectObjects(nebulaMeshes, true);
            if (nebulaHits.length > 0) {
                let hitObj = nebulaHits[0].object;
                while (hitObj && !hitObj.userData.starId && hitObj.parent) hitObj = hitObj.parent;
                const nebula = (hitObj?.userData?.starId) ? state.starIndex.get(hitObj.userData.starId) : null;
                if (nebula && nebula.type === 'nebula') {
                    draggingNebulaId = nebula.id;
                    nebulaDragMoved = false;
                    const linkedStars = state.stars.filter(st => st.nebulaId === draggingNebulaId).map(st => ({ id: st.id, startX: st.x, startY: st.y }));
                    nebulaDragStart = { screenX: e.clientX, screenY: e.clientY, nebulaStartX: nebula.x, nebulaStartY: nebula.y, linkedStars };
                    isDragging3D = false;
                    return;
                }
            }
        }
        isDragging3D = true; dragMoved3D = false; last3DX = e.clientX; last3DY = e.clientY; state.camera.vx = 0; state.camera.vy = 0;
    });

    window.addEventListener('mousemove', (e) => {
        if (state.firstPersonMode || state.camera.flyAnim) return;
        if (draggingConstellationId3D) { updateConstellationDrag3D(e.clientX, e.clientY); return; }
        if (draggingNebulaId && nebulaDragStart) {
            const cx = e.clientX, cy = e.clientY;
            if (!nebulaDragMoved && (Math.abs(cx - nebulaDragStart.screenX) > 3 || Math.abs(cy - nebulaDragStart.screenY) > 3)) nebulaDragMoved = true;
            if (!nebulaDragMoved) return;
            const factor = getPanWorldFactor();
            const worldDx = (cx - nebulaDragStart.screenX) * factor;
            const worldDy = (cy - nebulaDragStart.screenY) * factor;
            const nebula = state.starIndex.get(draggingNebulaId);
            if (nebula) {
                nebula.x = nebulaDragStart.nebulaStartX + worldDx;
                nebula.y = nebulaDragStart.nebulaStartY + worldDy;
                nebulaDragStart.linkedStars.forEach(ls => {
                    const st = state.starIndex.get(ls.id);
                    if (st) { st.x = ls.startX + worldDx; st.y = ls.startY + worldDy; }
                });
                state.hooks.sync3DStarsFn();
            }
            return;
        }
        if (!isDragging3D) {
            if (!state.isPickingCoordsOnMap && !state.isCreatingConstellation && !state.previewMode.active) {
                const hoverEditId = hitTest3DEditButton(e.clientX, e.clientY);
                if (hoverEditId) { hoveredConstellationId3D = null; threeContainer.style.cursor = 'pointer'; }
                else { const hoverDragId = hitTest3DConstellationDragZone(e.clientX, e.clientY); hoveredConstellationId3D = hoverDragId; threeContainer.style.cursor = hoverDragId ? 'move' : ''; }
            } else { hoveredConstellationId3D = null; threeContainer.style.cursor = ''; }
            return;
        }
        const dx = e.clientX - last3DX, dy = e.clientY - last3DY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragMoved3D = true;
        const factor = getPanWorldFactor(), moveX = -dx * factor, moveY = dy * factor;
        state.camera.x += moveX; state.camera.y += moveY; state.camera.vx = moveX; state.camera.vy = moveY;
        last3DX = e.clientX; last3DY = e.clientY;
    });

    window.addEventListener('mouseup', async (e) => {
        if (lastTouchEndTime3D > 0 && (performance.now() - lastTouchEndTime3D) < 700) { isDragging3D = false; return; }
        if (state.firstPersonMode) fpMouseDrag = false;
        if (draggingConstellationId3D) { endConstellationDrag3D(); isDragging3D = false; return; }
        if (draggingNebulaId) {
            const id = draggingNebulaId, st0 = nebulaDragStart, moved = nebulaDragMoved;
            draggingNebulaId = null; nebulaDragStart = null; nebulaDragMoved = false;
            if (moved) {
                const nebula = state.starIndex.get(id);
                if (nebula) await dbPut('stars', nebula);
                for (const ls of st0.linkedStars) {
                    const st = state.starIndex.get(ls.id);
                    if (st) await dbPut('stars', st);
                }
            } else if (!state.camera.flyAnim && !state.photoModeActive) {
                if (state.isManualPlacement || state.isPickingCoordsOnMap || state.isCreatingConstellation || state.previewMode.active) {
                    handle3DTap(e.clientX, e.clientY);
                } else {
                    soundEngine?.play?.('open');
                    state.ui.openNebulaCardModal(id);
                }
            }
            return;
        }
        if (isDragging3D && !dragMoved3D && !state.camera.flyAnim) handle3DTap(e.clientX, e.clientY);
        isDragging3D = false;
    });

    renderer.domElement.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (state.camera.flyAnim) return;
        const { minZ, maxZ } = get3DZoomBounds(), zoomStep = e.deltaY * 0.22;
        state.camera.z = Math.max(minZ, Math.min(maxZ, state.camera.z + zoomStep));
        state.camera.zoom = 150 / Math.max(1, state.camera.z);
    }, { passive: false });

    renderer.domElement.addEventListener('touchstart', (e) => {
        if (state.camera.flyAnim) return;
        if (state.firstPersonMode) {
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (joystickData.active && t.identifier === joystickData.identifier) continue;
                if (!fpTouchLook.active) {
                    fpTouchLook.active = true; fpTouchLook.identifier = t.identifier;
                    fpTouchLook.lastX = t.clientX; fpTouchLook.lastY = t.clientY;
                }
            }
            return;
        }
        if (e.touches.length === 1) {
            const tx = e.touches[0].clientX, ty = e.touches[0].clientY;
            if (!state.photoModeActive && !state.isManualPlacement && !state.isPickingCoordsOnMap && !state.isCreatingConstellation && !state.previewMode.active) {
                const hitDragConstId = hitTest3DConstellationDragZone(tx, ty);
                if (hitDragConstId && startConstellationDrag3D(hitDragConstId, tx, ty)) { isDragging3D = false; return; }

                const rect = renderer.domElement.getBoundingClientRect();
                pointer.x = ((tx - rect.left) / rect.width) * 2 - 1;
                pointer.y = -((ty - rect.top) / rect.height) * 2 + 1;
                raycaster.setFromCamera(pointer, threeCamera);
                const starMeshes = starsGroup.children.filter(c => c.userData.starId && !c.userData.isCustom);
                if (raycaster.intersectObjects(starMeshes, true).length > 0) {
                    isDragging3D = true; dragMoved3D = false; last3DX = tx; last3DY = ty; state.camera.vx = 0; state.camera.vy = 0;
                    return;
                }
                const nebulaMeshes = starsGroup.children.filter(c => c.userData.objType === 'nebula');
                const nebulaHits = raycaster.intersectObjects(nebulaMeshes, true);
                if (nebulaHits.length > 0) {
                    let hitObj = nebulaHits[0].object;
                    while (hitObj && !hitObj.userData.starId && hitObj.parent) hitObj = hitObj.parent;
                    const nebula = (hitObj?.userData?.starId) ? state.starIndex.get(hitObj.userData.starId) : null;
                    if (nebula && nebula.type === 'nebula') {
                        draggingNebulaId = nebula.id;
                        nebulaDragMoved = false;
                        const linkedStars = state.stars.filter(st => st.nebulaId === draggingNebulaId).map(st => ({ id: st.id, startX: st.x, startY: st.y }));
                        nebulaDragStart = { screenX: tx, screenY: ty, nebulaStartX: nebula.x, nebulaStartY: nebula.y, linkedStars };
                        isDragging3D = false;
                        return;
                    }
                }
            }
            isDragging3D = true; dragMoved3D = false; last3DX = tx; last3DY = ty; state.camera.vx = 0; state.camera.vy = 0;
        } else if (e.touches.length === 2) {
            if (draggingConstellationId3D) endConstellationDrag3D();
            isDragging3D = false;
            pinchDist3D = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        }
    }, { passive: false });

    renderer.domElement.addEventListener('touchmove', (e) => {
        e.preventDefault(); if (state.camera.flyAnim) return;
        if (state.firstPersonMode) {
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (fpTouchLook.active && t.identifier === fpTouchLook.identifier) {
                    firstPersonYaw -= (t.clientX - fpTouchLook.lastX) * 0.005;
                    firstPersonPitch -= (t.clientY - fpTouchLook.lastY) * 0.005;
                    firstPersonPitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, firstPersonPitch));
                    fpTouchLook.lastX = t.clientX; fpTouchLook.lastY = t.clientY;
                }
            }
            return;
        }
        if (e.touches.length === 1 && draggingConstellationId3D) { updateConstellationDrag3D(e.touches[0].clientX, e.touches[0].clientY); return; }
        if (e.touches.length === 1 && draggingNebulaId && nebulaDragStart) {
            const tx = e.touches[0].clientX, ty = e.touches[0].clientY;
            if (!nebulaDragMoved && (Math.abs(tx - nebulaDragStart.screenX) > 6 || Math.abs(ty - nebulaDragStart.screenY) > 6)) nebulaDragMoved = true;
            if (!nebulaDragMoved) return;
            const factor = getPanWorldFactor();
            const worldDx = (tx - nebulaDragStart.screenX) * factor;
            const worldDy = (ty - nebulaDragStart.screenY) * factor;
            const nebula = state.starIndex.get(draggingNebulaId);
            if (nebula) {
                nebula.x = nebulaDragStart.nebulaStartX + worldDx;
                nebula.y = nebulaDragStart.nebulaStartY + worldDy;
                nebulaDragStart.linkedStars.forEach(ls => {
                    const st = state.starIndex.get(ls.id);
                    if (st) { st.x = ls.startX + worldDx; st.y = ls.startY + worldDy; }
                });
                state.hooks.sync3DStarsFn();
            }
            return;
        }
        if (e.touches.length === 1 && isDragging3D) {
            const tx = e.touches[0].clientX, ty = e.touches[0].clientY, dx = tx - last3DX, dy = ty - last3DY;
            if (Math.abs(dx) > 8 || Math.abs(dy) > 8) dragMoved3D = true;
            const factor = getPanWorldFactor(), moveX = -dx * factor, moveY = dy * factor;
            state.camera.x += moveX; state.camera.y += moveY; state.camera.vx = moveX; state.camera.vy = moveY;
            last3DX = tx; last3DY = ty;
        } else if (e.touches.length === 2 && pinchDist3D) {
            const newDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
            if (newDist > 0) {
                const { minZ, maxZ } = get3DZoomBounds();
                state.camera.z = Math.max(minZ, Math.min(maxZ, state.camera.z * (pinchDist3D / newDist)));
                state.camera.zoom = 150 / Math.max(1, state.camera.z);
                pinchDist3D = newDist;
            }
        }
    }, { passive: false });

    renderer.domElement.addEventListener('touchend', async (e) => {
        lastTouchEndTime3D = performance.now();
        if (state.firstPersonMode) {
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (fpTouchLook.active && t.identifier === fpTouchLook.identifier) fpTouchLook.active = false;
            }
            return;
        }
        if (draggingConstellationId3D && e.touches.length === 0) { endConstellationDrag3D(); isDragging3D = false; return; }
        if (draggingNebulaId && e.touches.length === 0) {
            const id = draggingNebulaId, st0 = nebulaDragStart, moved = nebulaDragMoved;
            draggingNebulaId = null; nebulaDragStart = null; nebulaDragMoved = false;
            if (moved) {
                const nebula = state.starIndex.get(id);
                if (nebula) await dbPut('stars', nebula);
                for (const ls of st0.linkedStars) {
                    const st = state.starIndex.get(ls.id);
                    if (st) await dbPut('stars', st);
                }
            } else if (!state.camera.flyAnim && !state.photoModeActive) {
                const cx = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0].clientX : 0;
                const cy = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0].clientY : 0;
                if (state.isManualPlacement || state.isPickingCoordsOnMap || state.isCreatingConstellation || state.previewMode.active) {
                    handle3DTap(cx, cy);
                } else {
                    soundEngine?.play?.('open');
                    state.ui.openNebulaCardModal(id);
                }
            }
            return;
        }
        if (isDragging3D && !dragMoved3D && e.changedTouches.length === 1 && !state.camera.flyAnim) {
            handle3DTap(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        }
        if (e.touches.length < 2) pinchDist3D = null;
        if (e.touches.length === 0) isDragging3D = false;
        lastTouchEndTime3D = performance.now();
    });

    renderer.domElement.addEventListener('touchcancel', () => {
        fpTouchLook.active = false;
        if (draggingConstellationId3D) endConstellationDrag3D();
        draggingNebulaId = null;
        nebulaDragStart = null;
        nebulaDragMoved = false;
        pinchDist3D = null;
        isDragging3D = false;
        lastTouchEndTime3D = performance.now();
    });

    window.addEventListener('resize', () => {
        state.width = window.innerWidth;
        state.height = window.innerHeight;
        threeCamera.aspect = state.width / state.height;
        threeCamera.updateProjectionMatrix();
        renderer.setSize(state.width, state.height);
        updateZoomLimits();
    });

    // Контекст 3D-сцены для @visuals и @ux_audio
    const sceneCtx = {
        THREE,
        scene,
        threeCamera,
        renderer,
        starsGroup,
        constellationsGroup,
        solarSystemGroup,
        planets3D,
        nebulae3D,
        cometGroup,
        starField,
        starDustField,
        meshMap,
        stars: state.stars,
        camera: state.camera,
        state,
        applyGraphicsQuality,
        flyTo3D: state.hooks.flyTo3DFn,
        startCameraFly,
        renderFrame: () => renderWithVisualEffects(sceneCtx),
        setCameraDriftEnabled,
        getBloomMultiplier: () => currentBloomMultiplier,
        setBloomMultiplier: (v) => { currentBloomMultiplier = v; },
        get firstPersonMode() { return state.firstPersonMode; },
        get isDragging() { return isDragging3D || !!draggingConstellationId3D || !!draggingNebulaId; },
        get isPicking() { return state.isPickingCoordsOnMap || state.isManualPlacement; },
        get isCreatingConstellation() { return state.isCreatingConstellation; },
        get previewActive() { return state.previewMode.active; }
    };
        state.sceneCtx = sceneCtx;

    // Чистый публичный API 3D-сцены для @core_ui и внешних хуков
    const scene3DApi = {
        scene,
        threeCamera,
        renderer,
        starsGroup,
        constellationsGroup,
        solarSystemGroup,
        planets3D,
        meshMap,
        flyTo3D: state.hooks.flyTo3DFn,
        flyToStarById,
        setTimelineCutoff,
        playGargantuaRelease,
        getVoyagerBearing,
        flyToVoyager,
        syncStars: state.hooks.sync3DStarsFn,
        syncConstellations: syncConstellations3D,
        applyGraphicsQuality,
        getStats: () => ({
            stars: state.stars.filter(s => (!s.type || s.type === 'star') && !s.isDim).length,
            dimStars: state.stars.filter(s => (!s.type || s.type === 'star') && s.isDim).length,
            constellations: state.constellations.length,
            nebulae: state.stars.filter(s => s.type === 'nebula').length,
            portals: state.stars.filter(s => s.type === 'portal' && !s.portalHidden).length,
            totalObjects: state.stars.length
        }),
        getCameraPosition: () => ({
            x: threeCamera.position.x,
            y: threeCamera.position.y,
            z: threeCamera.position.z
        })
    };
    window.flyToStarById = flyToStarById;
    window.getScene3DApi = () => scene3DApi;

    // Инициализация визуальных эффектов (@visuals) и фоторежима/HUD (@ux_audio)
    try {
        initVisualEffects(sceneCtx);
    } catch (err) {
        console.error('initVisualEffects error:', err);
    }
    try {
        initPhotoMode(sceneCtx);
    } catch (err) {
        console.error('initPhotoMode error:', err);
    }

    let lastTime3D = 0;
    function animate3D(time) {
        requestAnimationFrame(animate3D);
        const rawDelta = lastTime3D ? (time - lastTime3D) : 16.6;
        const delta = Math.max(0, Math.min(rawDelta, 50));
        lastTime3D = time;

        if (window.animatedMaterials) {
            window.animatedMaterials.forEach(m => { if (m.uniforms && m.uniforms.uTime) m.uniforms.uTime.value = time * 0.001; });
        }

        const cam = state.camera;
        if (cam.flyAnim) {
            const anim = cam.flyAnim, rawT = Math.min(1, Math.max(0, (time - anim.startTime) / anim.duration));
            const ease = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
            const arcZ = anim.cinematicArc ? Math.sin(rawT * Math.PI) * anim.cinematicArc : 0;
            cam.x = anim.startX + (anim.toX - anim.startX) * ease;
            cam.y = anim.startY + (anim.toY - anim.startY) * ease;
            cam.z = anim.startZ + (anim.toZ - anim.startZ) * ease + arcZ;
            cam.zoom = 150 / Math.max(1, Math.abs(cam.z));
            if (rawT >= 1) { cam.x = anim.toX; cam.y = anim.toY; cam.z = anim.toZ; const done = anim.onComplete; cam.flyAnim = null; if (done) done(); }
            threeCamera.position.set(cam.x, cam.y, cam.z);
            threeCamera.lookAt(cam.x, cam.y, cam.z - 200);
        } else if (state.firstPersonMode) {
            const speed = 60 * (delta / 1000);
            const vec = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(firstPersonPitch, firstPersonYaw, 0, 'YXZ'));
            const right = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(firstPersonPitch, firstPersonYaw, 0, 'YXZ'));
            let moveZ = 0, moveX = 0;
            if (fpKeys.w) moveZ += 1;
            if (fpKeys.s) moveZ -= 1;
            if (fpKeys.a) moveX -= 1;
            if (fpKeys.d) moveX += 1;
            if (joystickData.active) { moveX = joystickData.x; moveZ = -joystickData.y; }
            if (moveZ !== 0 || moveX !== 0) {
                const dir = new THREE.Vector3().addScaledVector(vec, moveZ).addScaledVector(right, moveX).normalize();
                cam.x += dir.x * speed; cam.y += dir.y * speed; cam.z += dir.z * speed;
            }
            threeCamera.position.set(cam.x, cam.y, cam.z);
            threeCamera.rotation.set(firstPersonPitch, firstPersonYaw, 0, 'YXZ');
        } else if (!isDragging3D && !draggingConstellationId3D) {
            const dtFactor = Math.min(delta, 50) / 16.667;
            const damp = Math.pow(0.92, dtFactor);
            cam.x += cam.vx * dtFactor; cam.y += cam.vy * dtFactor;
            cam.vx *= damp; cam.vy *= damp;
            if (Math.abs(cam.vx) < 0.001) cam.vx = 0;
            if (Math.abs(cam.vy) < 0.001) cam.vy = 0;
            threeCamera.position.set(cam.x, cam.y, cam.z);
            threeCamera.lookAt(cam.x, cam.y, cam.z - 200);
        } else {
            threeCamera.position.set(cam.x, cam.y, cam.z);
            threeCamera.lookAt(cam.x, cam.y, cam.z - 200);
        }

        // Проекция под прицелом (ручной выбор / произвольное созвездие)
        if (state.isManualPlacement || state.isPickingCoordsOnMap || (state.isCreatingConstellation && !state.isTemplateConstellationPreview)) {
            raycaster.setFromCamera(new THREE.Vector2(0, 0), threeCamera);
            const intersectPoint = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(planeZ0, intersectPoint)) {
                if (!window.manualSphere) {
                    const sightGroup = new THREE.Group();
                    sightGroup.add(new THREE.Mesh(
                        new THREE.SphereGeometry(BASE_STAR_RADIUS, 24, 24),
                        new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.36, depthWrite: false })
                    ));
                    sightGroup.add(new THREE.Mesh(
                        new THREE.RingGeometry(BASE_STAR_RADIUS * 1.32, BASE_STAR_RADIUS * 1.56, 48),
                        new THREE.MeshBasicMaterial({ color: 0x00f0ff, side: THREE.DoubleSide, transparent: true, opacity: 0.88, depthWrite: false })
                    ));
                    window.manualSphere = sightGroup;
                    scene.add(window.manualSphere);
                }
                window.manualSphere.position.copy(intersectPoint);
                window.manualSphere.visible = true;
            }
        } else if (window.manualSphere) {
            window.manualSphere.visible = false;
        }

        if (state.isCreatingConstellation && state.isTemplateConstellationPreview) {
            raycaster.setFromCamera(new THREE.Vector2(0, 0), threeCamera);
            const intersectPoint = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(planeZ0, intersectPoint)) {
                state.templatePreviewCenter.x = intersectPoint.x;
                state.templatePreviewCenter.y = -intersectPoint.y;
            }
        }

        // Превью размещения туманности
        if (state.previewMode.active && state.previewMode.mesh) {
            raycaster.setFromCamera(new THREE.Vector2(0, 0), threeCamera);
            const intersectPoint = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(planeZ0, intersectPoint)) {
                state.previewMode.mesh.position.copy(intersectPoint);
                if (!state.previewMode.pos) state.previewMode.pos = new THREE.Vector3();
                state.previewMode.pos.copy(intersectPoint);
                const MIN_RADIUS = 120;
                let isValid = true;
                for (const s of state.stars) {
                    if (Math.hypot(s.x - intersectPoint.x, (-s.y) - intersectPoint.y) < MIN_RADIUS) { isValid = false; break; }
                }
                state.previewMode.valid = isValid;
                updatePreviewCustomVisuals(isValid);
                const statusDiv = document.getElementById('preview-status');
                if (statusDiv) {
                    const customPreviewColor = parseColorHex(state.previewMode.customColor, 0x00f0ff);
                    const validCss = '#' + customPreviewColor.toString(16).padStart(6, '0');
                    statusDiv.textContent = isValid ? 'Позиция подходит' : 'Слишком близко (нужно 120 ед.)';
                    statusDiv.style.color = isValid ? validCss : '#ff2a85';
                }
            }
        }

        // Солнечная система: Солнце + астероидный пояс + планеты + луны
        solarSystemGroup.rotation.y += 0.00045 * delta;
        if (sunRig.prominenceGroup) sunRig.prominenceGroup.rotation.y -= 0.0003 * delta;
        asteroidBelt.rotation.y += 0.00018 * delta;
        planets3D.forEach(p => {
            p.angle += p.speed * delta;
            p.mesh.position.x = Math.cos(p.angle) * p.distance;
            p.mesh.position.z = Math.sin(p.angle) * p.distance;
            if (p.mesh.userData.ringGroup) {
                p.mesh.userData.ringGroup.rotation.z += p.mesh.userData.ringGroup.userData.spin * delta;
            }
            if (p.moons && p.moons.length > 0) {
                p.moons.forEach(m => {
                    m.angle += m.speed * delta;
                    m.pivot.rotation.y = m.angle;
                });
            }
        });

        // Комета
        if (state.cometActive && cometGroup && cometGroup.userData.curve) {
            cometGroup.userData.t += (1 / COMET_FLIGHT_MS) * delta;
            if (cometGroup.userData.t >= 1) {
                state.cometActive = false;
                cometGroup.visible = false;
                clearCometWishesOnBurn();
            } else {
                const pt = cometGroup.userData.curve.getPointAt(cometGroup.userData.t);
                cometGroup.position.copy(pt);
                const tangent = cometGroup.userData.curve.getTangentAt(cometGroup.userData.t);
                cometGroup.lookAt(pt.clone().add(tangent));
                if (cometGroup.userData.cHead) cometGroup.userData.cHead.rotation.y += 0.002 * delta;
                if (cometGroup.userData.tailParticles) cometGroup.userData.tailParticles.rotation.z += 0.002 * delta;
            }
        }

        // Мерцание фоновых звёзд
        const cAttr = bgGeometry.getAttribute('color');
        if (cAttr) {
            const arr = cAttr.array;
            for (let i = 0; i < activeBgParticleCount; i++) {
                const tw = 0.6 + 0.4 * Math.sin(time * bgTwinkleSpeeds[i] + bgTwinklePhases[i]);
                const i3 = i * 3;
                arr[i3] = bgBaseColors[i3] * tw;
                arr[i3 + 1] = bgBaseColors[i3 + 1] * tw;
                arr[i3 + 2] = bgBaseColors[i3 + 2] * tw;
            }
            cAttr.needsUpdate = true;
        }

        // Редкий звездопад
        if (!shootingStarState.active) {
            if (time >= shootingStarState.nextSpawnTime) {
                shootingStarState.active = true;
                shootingStarState.elapsed = 0;
                shootingStarState.duration = 2600 + Math.random() * 900;
                shootingStarState.speed = 0.16 + Math.random() * 0.06;
                shootingStarState.length = 85 + Math.random() * 30;
                shootingStarState.startPos.set((Math.random() - 0.5) * 1100, (Math.random() - 0.3) * 800, -120 - Math.random() * 180);
                const angle = -Math.PI * (0.18 + Math.random() * 0.64);
                shootingStarState.dir.set(Math.cos(angle), Math.sin(angle), (Math.random() - 0.5) * 0.15).normalize();
                shootingStarLine.visible = true;
            }
        } else {
            shootingStarState.elapsed += delta;
            const prog = shootingStarState.elapsed / shootingStarState.duration;
            if (prog >= 1) {
                shootingStarState.active = false;
                shootingStarLine.visible = false;
                shootingStarLine.material.opacity = 0;
                shootingStarState.nextSpawnTime = time + 20000 + Math.random() * 20000;
            } else {
                const dist = shootingStarState.elapsed * shootingStarState.speed;
                const tailDist = Math.max(0, dist - shootingStarState.length);
                const posAttr = shootingStarLine.geometry.getAttribute('position');
                posAttr.setXYZ(0, shootingStarState.startPos.x + shootingStarState.dir.x * tailDist, shootingStarState.startPos.y + shootingStarState.dir.y * tailDist, shootingStarState.startPos.z + shootingStarState.dir.z * tailDist);
                posAttr.setXYZ(1, shootingStarState.startPos.x + shootingStarState.dir.x * dist, shootingStarState.startPos.y + shootingStarState.dir.y * dist, shootingStarState.startPos.z + shootingStarState.dir.z * dist);
                posAttr.needsUpdate = true;
                shootingStarLine.material.opacity = Math.sin(prog * Math.PI) * 0.78;
            }
        }

        // Параллакс
        const camOffsetX = threeCamera.position.x;
        const camOffsetY = threeCamera.position.y + 80;
        starField.position.set(camOffsetX * 0.11, camOffsetY * 0.11, 0);
        starField.rotation.z += 0.00005 * delta;
        starDustField.position.set(camOffsetX * 0.056, camOffsetY * 0.056, 0);
        const dynScale = 1 + state.stars.length / 100;
        nebulae3D.forEach(neb => {
            neb.mesh.material.opacity = 0.18 + Math.sin(time * 0.0006 + neb.phase) * 0.08;
            neb.mesh.scale.set(neb.baseSize * dynScale, neb.baseSize * dynScale, 1);
            if (neb.bloomMesh) neb.bloomMesh.scale.set(neb.baseSize * dynScale * 1.32, neb.baseSize * dynScale * 1.32, 1);
            const nx = neb.baseX + camOffsetX * 0.028;
            const ny = neb.baseY + camOffsetY * 0.028;
            neb.mesh.position.x = nx; neb.mesh.position.y = ny;
            if (neb.bloomMesh) { neb.bloomMesh.position.x = nx; neb.bloomMesh.position.y = ny; }
        });

        syncConstellations3D(false);
        syncTempConstellation3D();

        const hideLabels = !!state.photoHideLabels;
        for (const entry of editButtonEntries) {
            if (entry.titleSprite) entry.titleSprite.visible = !hideLabels;
            if (entry.editSprite) entry.editSprite.visible = !hideLabels;
            if (entry.dragSprite) entry.dragSprite.visible = !hideLabels;
            if (hideLabels) continue;
            const cDist = threeCamera.position.distanceTo(entry.titleSprite.position);
            const cScale = Math.max(0.55, Math.min(2.6, cDist / 145));
            const isHighlighted = (draggingConstellationId3D === entry.constellationId) || (hoveredConstellationId3D === entry.constellationId);
            const boost = isHighlighted ? 1.08 : 1.0;
            entry.titleSprite.scale.set(68 * cScale * boost, 17 * cScale * boost, 1);
            entry.editSprite.scale.set(16 * cScale, 16 * cScale, 1);
            entry.editSprite.position.x = entry.baseCenterX + entry.textHalfSpan * Math.max(0.75, cScale * 0.85);
            if (entry.dragSprite) {
                entry.dragSprite.scale.set(16 * cScale * boost, 16 * cScale * boost, 1);
                entry.dragSprite.position.x = entry.baseCenterX - entry.textHalfSpan * Math.max(0.75, cScale * 0.85);
            }
        }

        for (const s of state.stars) {
            const mesh = meshMap.get(s.id);
            if (!mesh) continue;
            const timeVis = !s.portalHidden && isStarVisibleAtCutoff(s);
            const curAlpha = typeof mesh.userData.timelineAlpha === 'number' ? mesh.userData.timelineAlpha : (timeVis ? 1 : 0);
            const nextAlpha = curAlpha + ((timeVis ? 1 : 0) - curAlpha) * 0.14;
            mesh.userData.timelineAlpha = Math.abs(nextAlpha - (timeVis ? 1 : 0)) < 0.008 ? (timeVis ? 1 : 0) : nextAlpha;
            mesh.visible = mesh.userData.timelineAlpha > 0.02;
            if (!mesh.visible) continue;
            if (mesh.userData.objType === 'portal') {
                if (!isDragging3D && !draggingConstellationId3D && !draggingNebulaId) mesh.lookAt(threeCamera.position);
                updatePortalMeshAnimation(mesh, delta);
                const pPulse = 1 + Math.sin(time * 0.003) * 0.14;
                const pAlpha = 0.85 + Math.sin(time * 0.003) * 0.15;
                const distBoost = Math.max(1.0, Math.min(2.2, threeCamera.position.distanceTo(mesh.position) / 360));
                if (mesh.userData.pGlowSprite) {
                    const gScale = 92 * pPulse * distBoost;
                    mesh.userData.pGlowSprite.scale.set(gScale, gScale, 1);
                    mesh.userData.pGlowSprite.material.opacity = 0.78 * pAlpha;
                }
                if (mesh.userData.pOuterHalo) {
                    const oScale = 152 * (1 + Math.sin(time * 0.0022 + 0.9) * 0.16) * distBoost;
                    mesh.userData.pOuterHalo.scale.set(oScale, oScale, 1);
                    mesh.userData.pOuterHalo.material.opacity = 0.48 * pAlpha;
                }
            }
            if (mesh.userData.objType === 'nebula') {
                const pX = camOffsetX * 0.024, pY = camOffsetY * 0.024;
                if (mesh.userData.nebSprite) mesh.userData.nebSprite.position.set(pX, pY, 0);
                if (mesh.userData.nebRing) mesh.userData.nebRing.position.set(pX, pY, 0);
                if (mesh.userData.nebBloom) mesh.userData.nebBloom.position.set(pX, pY, 0);
                if (mesh.userData.nebTagSprite) mesh.userData.nebTagSprite.visible = !hideLabels;
            }
            updateStarMeshAnimation(mesh, delta);
            if (s.isDim || mesh.userData.isCustom) {
                if (!mesh.userData.isDying) mesh.scale.setScalar(1);
                continue;
            }
            if (typeof s.birthProgress === 'number' && s.birthProgress < 1) {
                s.birthProgress = Math.min(1, s.birthProgress + 0.018);
                let pGroup = birthParticleMeshes.get(s.id);
                if (!pGroup && Array.isArray(s.birthParticles) && s.birthParticles.length > 0) {
                    pGroup = new THREE.Group();
                    const starZ = s.z || 0;
                    s.birthParticles.forEach((bp, idx) => {
                        const pMesh = new THREE.Mesh(assets.birthParticleGeo, (idx % 2 === 0 ? assets.birthMatCyan : assets.birthMatPink).clone());
                        pMesh.scale.setScalar(bp.size || 1.8);
                        pMesh.userData = { startX: bp.startX, startY3D: -bp.startY, startZ: starZ + ((idx % 7) - 3) * 8 };
                        pGroup.add(pMesh);
                    });
                    birthGroup.add(pGroup);
                    birthParticleMeshes.set(s.id, pGroup);
                }
                if (pGroup) {
                    pGroup.children.forEach(pMesh => {
                        const u = pMesh.userData;
                        pMesh.position.set(
                            u.startX + (s.x - u.startX) * s.birthProgress,
                            u.startY3D + (-s.y - u.startY3D) * s.birthProgress,
                            u.startZ + ((s.z || 0) - u.startZ) * s.birthProgress
                        );
                        pMesh.material.opacity = Math.max(0, 1 - s.birthProgress * 0.65);
                    });
                }
                if (s.birthProgress >= 1 && pGroup) {
                    pGroup.children.forEach(m => m.material.dispose());
                    birthGroup.remove(pGroup);
                    birthParticleMeshes.delete(s.id);
                }
            } else if (birthParticleMeshes.has(s.id)) {
                const pGroup = birthParticleMeshes.get(s.id);
                pGroup.children.forEach(m => m.material.dispose());
                birthGroup.remove(pGroup);
                birthParticleMeshes.delete(s.id);
            }
            const progress = (typeof s.birthProgress === 'number') ? Math.max(0.05, s.birthProgress) : 1;
            const pulse = 1 + Math.sin(time * 0.003) * 0.08;
            const impScale = mesh.userData.importanceScale || 1.0;
            const tlAlpha = typeof mesh.userData.timelineAlpha === 'number' ? mesh.userData.timelineAlpha : 1;
            const finalScale = progress * pulse * impScale * Math.max(0.01, tlAlpha);
            if (!mesh.userData.isDying) mesh.scale.setScalar(finalScale);
            const sprite = mesh.userData.labelSprite;
            if (sprite) {
                if (mesh.userData.isDying || hideLabels) sprite.visible = false;
                else {
                    sprite.visible = progress > 0.6;
                    const sRatio = Math.max(0.42, Math.min(2.2, threeCamera.position.distanceTo(mesh.position) / 145)) / Math.max(0.35, finalScale);
                    sprite.scale.set(52 * sRatio, 26 * sRatio, 1);
                }
            }
        }

        // Анимация дрейфующего зонда «Вояджер» + авто-обнаружение в 1-м лице
        if (voyagerGroup) {
            voyagerGroup.rotation.y += 0.00032 * delta;
            voyagerGroup.rotation.z = Math.sin(time * 0.0004) * 0.18;
            if (voyagerGroup.userData.beaconSprite) {
                const blink = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(time * 0.0042), 2);
                voyagerGroup.userData.beaconSprite.material.opacity = 0.25 + 0.7 * blink;
                const bSize = 26 + 16 * blink;
                voyagerGroup.userData.beaconSprite.scale.set(bSize, bSize, 1);
            }
            if (state.firstPersonMode && !isVoyagerFound()) {
                const vDist = threeCamera.position.distanceTo(voyagerGroup.position);
                if (vDist < 130) {
                    markVoyagerDiscovered();
                    soundEngine?.play?.('wish');
                    if (typeof window.showCosmicToast === 'function') {
                        window.showCosmicToast('📡 Обнаружен межзвёздный зонд «Вояджер»!', 'cyan', 3600);
                    }
                    if (typeof window.openVoyagerModal === 'function') {
                        window.openVoyagerModal();
                    }
                }
            }
        }

        // Пространственная сонификация «Музыка сфер» (Пульсар, Гаргантюа, Вояджер)
        if (soundEngine && typeof soundEngine.updateSpatialAudio === 'function') {
            const lm = getCosmicLandmarks();
            soundEngine.updateSpatialAudio({
                cameraPos: threeCamera.position,
                pulsarPos: lm?.pulsar,
                blackHolePos: lm?.blackHole,
                voyagerPos: voyagerGroup ? voyagerGroup.position : VOYAGER_COORDS,
                firstPersonMode: state.firstPersonMode,
                time
            });
        }

        // Хук @visuals: обновление шейдеров, пульсара, чёрной дыры, метеоров, эволюции туманностей, дрейфа
        try {
            updateVisualEffects(sceneCtx, time, delta);
        } catch (err) {
            console.error('updateVisualEffects error:', err);
        }

        // Рендер с оптическим bloom (@visuals) или стандартный fallback
        try {
            renderWithVisualEffects(sceneCtx);
        } catch (err) {
            renderer.render(scene, threeCamera);
        }
    }

    const savedQuality = localStorage.getItem('graphicsQuality') || 'high';
    const qualitySelectEl = document.getElementById('graphics-quality-select');
    if (qualitySelectEl) {
        qualitySelectEl.value = savedQuality;
        qualitySelectEl.onchange = (e) => applyGraphicsQuality(e.target.value);
    }
    applyGraphicsQuality(savedQuality);
    requestAnimationFrame(animate3D);
    return sceneCtx;
}
