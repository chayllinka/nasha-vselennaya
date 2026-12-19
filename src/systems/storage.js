// Система хранения и бизнес-логика данных (звёзды, созвездия, заметки, порталы, комета, авторизация)
import {
    state,
    NEBULA_TAGS,
    NEBULA_COLORS,
    BASE_STAR_RADIUS,
    NEBULA_BIND_RADIUS,
    NEBULA_EXPAND_THRESHOLD,
    NEBULA_EXPAND_STEP,
    BASE_MIN_ZOOM,
    constellationTemplates,
    randomZCoord,
    createNeutralPlaceholderSVG,
    sanitizeImageSrc,
    safeConfirm
} from '../config.js';
import { dbGet, dbGetAll, dbPut, dbDelete, dbGetMeta, dbSetMeta, dbClear, dbBulkPut } from '../db.js';

// ============================================================================
// ХРАНЕНИЕ МЕДИА КАК BLOB В INDEXEDDB (DB_VERSION = 7) + КЭШ OBJECT URL
// ============================================================================
const mediaObjectUrlCache = new Map();
const pendingMediaPromises = new Map();

export function isBlobRef(ref) {
    if (typeof ref !== 'string') return false;
    const trimmed = ref.trim();
    return trimmed.startsWith('blob-id:') || /^blob-[a-zA-Z0-9_-]+$/.test(trimmed);
}

export function extractBlobId(ref) {
    if (typeof ref !== 'string') return '';
    const trimmed = ref.trim();
    return trimmed.startsWith('blob-id:') ? trimmed.slice(8) : trimmed;
}

export function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        if (!(blob instanceof Blob)) return resolve('');
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export function dataUrlToBlob(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(5, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const isBase64 = header.includes(';base64');
    const mime = header.split(';')[0] || 'application/octet-stream';
    if (isBase64) {
        const binStr = atob(body);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(body)], { type: mime });
}

function compressImageToBlob(fileOrDataUrl, maxSize = 800, quality = 0.82) {
    return new Promise((resolve, reject) => {
        const loadImg = (src, revokeAfter = false) => {
            const img = new Image();
            img.onload = () => {
                let w = img.width;
                let h = img.height;
                if (w > maxSize || h > maxSize) {
                    if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
                    else { w = Math.round(w * maxSize / h); h = maxSize; }
                }
                const cvs = document.createElement('canvas');
                cvs.width = Math.max(1, w);
                cvs.height = Math.max(1, h);
                const ctx = cvs.getContext('2d');
                ctx.drawImage(img, 0, 0, cvs.width, cvs.height);
                if (revokeAfter) URL.revokeObjectURL(src);
                if (typeof cvs.toBlob === 'function') {
                    cvs.toBlob((blob) => {
                        if (blob) resolve(blob);
                        else resolve(dataUrlToBlob(cvs.toDataURL('image/jpeg', quality)));
                    }, 'image/jpeg', quality);
                } else {
                    resolve(dataUrlToBlob(cvs.toDataURL('image/jpeg', quality)));
                }
            };
            img.onerror = (err) => {
                if (revokeAfter) URL.revokeObjectURL(src);
                if (fileOrDataUrl instanceof Blob) resolve(fileOrDataUrl);
                else if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:image/')) {
                    const fallback = dataUrlToBlob(fileOrDataUrl);
                    if (fallback) resolve(fallback);
                    else reject(err);
                } else {
                    reject(err);
                }
            };
            img.src = src;
        };

        if (fileOrDataUrl instanceof Blob) {
            const tempUrl = URL.createObjectURL(fileOrDataUrl);
            loadImg(tempUrl, true);
        } else if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:image/')) {
            loadImg(fileOrDataUrl, false);
        } else {
            reject(new Error('Неподдерживаемый источник изображения'));
        }
    });
}

export async function saveMediaBlob(fileOrDataUrl, maxSize = 800) {
    const blob = await compressImageToBlob(fileOrDataUrl, maxSize, 0.82);
    if (!(blob instanceof Blob)) {
        throw new Error('Не удалось подготовить Blob изображения');
    }
    const id = 'blob-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    await dbPut('blobs', {
        id,
        blob,
        mime: blob.type || 'image/jpeg',
        createdAt: Date.now()
    });
    const objectUrl = URL.createObjectURL(blob);
    mediaObjectUrlCache.set(id, objectUrl);
    return id;
}

export async function saveAudioBlob(blob) {
    if (!(blob instanceof Blob)) {
        throw new Error('Некорректный аудио-файл');
    }
    const id = 'blob-aud-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    await dbPut('blobs', {
        id,
        blob,
        mime: blob.type || 'audio/webm',
        createdAt: Date.now()
    });
    const objectUrl = URL.createObjectURL(blob);
    mediaObjectUrlCache.set(id, objectUrl);
    return id;
}

export async function resolveMediaUrl(photoRef) {
    if (!photoRef || typeof photoRef !== 'string') return '';
    const trimmed = photoRef.trim();
    if (!trimmed) return '';

    if (trimmed.startsWith('blob:') || trimmed.startsWith('data:image/') || trimmed.startsWith('./')) {
        return sanitizeImageSrc(trimmed);
    }

    if (isBlobRef(trimmed)) {
        const blobId = extractBlobId(trimmed);
        if (mediaObjectUrlCache.has(blobId)) {
            return mediaObjectUrlCache.get(blobId);
        }
        if (pendingMediaPromises.has(blobId)) {
            return pendingMediaPromises.get(blobId);
        }
        const promise = (async () => {
            try {
                let rec = await dbGet('blobs', blobId);
                if ((!rec || !(rec.blob instanceof Blob)) && typeof state.hooks.fetchCloudBlobFn === 'function') {
                    const cloudBlob = await state.hooks.fetchCloudBlobFn(blobId);
                    if (cloudBlob instanceof Blob) {
                        rec = { id: blobId, blob: cloudBlob };
                    }
                }
                if (rec && rec.blob instanceof Blob) {
                    const url = URL.createObjectURL(rec.blob);
                    mediaObjectUrlCache.set(blobId, url);
                    return url;
                }
                return '';
            } catch (err) {
                console.error('resolveMediaUrl error:', err);
                return '';
            } finally {
                pendingMediaPromises.delete(blobId);
            }
        })();
        pendingMediaPromises.set(blobId, promise);
        return promise;
    }

    return sanitizeImageSrc(trimmed);
}

export async function deleteMediaBlob(photoRef) {
    if (!isBlobRef(photoRef)) return;
    const blobId = extractBlobId(photoRef);
    const cached = mediaObjectUrlCache.get(blobId);
    if (cached) {
        URL.revokeObjectURL(cached);
        mediaObjectUrlCache.delete(blobId);
    }
    try {
        await dbDelete('blobs', blobId);
    } catch (err) {
        console.error('deleteMediaBlob error:', err);
    }
}

export function revokeAllMediaUrls() {
    for (const url of mediaObjectUrlCache.values()) {
        try { URL.revokeObjectURL(url); } catch (_) {}
    }
    mediaObjectUrlCache.clear();
    pendingMediaPromises.clear();
}

function isBlobStillReferenced(blobId, excludeStarIds = new Set()) {
    if (state.currentUser && isBlobRef(state.currentUser.avatar) && extractBlobId(state.currentUser.avatar) === blobId) {
        return true;
    }
    for (const st of state.stars) {
        if (excludeStarIds.has(st.id)) continue;
        if (st.photo && isBlobRef(st.photo) && extractBlobId(st.photo) === blobId) return true;
        if (st.voiceBlobId && isBlobRef(st.voiceBlobId) && extractBlobId(st.voiceBlobId) === blobId) return true;
        if (Array.isArray(st.photos) && st.photos.some(p => isBlobRef(p) && extractBlobId(p) === blobId)) return true;
    }
    return false;
}

async function cleanupStarMedia(star, excludeStarIds = new Set()) {
    if (!star) return;
    const refs = [];
    if (star.photo && isBlobRef(star.photo)) refs.push(star.photo);
    if (star.voiceBlobId && isBlobRef(star.voiceBlobId)) refs.push(star.voiceBlobId);
    if (Array.isArray(star.photos)) {
        for (const p of star.photos) {
            if (isBlobRef(p)) refs.push(p);
        }
    }
    for (const ref of refs) {
        const blobId = extractBlobId(ref);
        if (!isBlobStillReferenced(blobId, excludeStarIds)) {
            await deleteMediaBlob(blobId);
        }
    }
}

export async function setVoyagerDiscovered(val = true) {
    state.voyagerDiscovered = Boolean(val);
    try {
        await dbSetMeta('voyagerDiscovered', state.voyagerDiscovered);
    } catch (err) {
        console.error('setVoyagerDiscovered error:', err);
    }
}

export function checkNebulaCollision(nebulaId, attachedCountAfterAdd) {
    const targetNeb = state.starIndex.get(nebulaId);
    if (!targetNeb) return false;
    const expandFactor = 1 + Math.min(1, Math.max(0, (attachedCountAfterAdd - NEBULA_EXPAND_THRESHOLD)) * NEBULA_EXPAND_STEP / 320);
    for (const otherNeb of state.stars) {
        if (otherNeb.type !== 'nebula' || otherNeb.id === nebulaId) continue;
        const otherAttachedCount = state.stars.filter(st => st.nebulaId === otherNeb.id && !st.isDim).length;
        const otherExpandFactor = 1 + Math.min(1, Math.max(0, (otherAttachedCount - NEBULA_EXPAND_THRESHOLD)) * NEBULA_EXPAND_STEP / 320);
        const minDist = (160 * expandFactor) + (160 * otherExpandFactor);
        if (Math.hypot(targetNeb.x - otherNeb.x, targetNeb.y - otherNeb.y, (targetNeb.z || 0) - (otherNeb.z || 0)) < minDist) {
            return true;
        }
    }
    return false;
}

export function computeNebulaIdForStar(x, y, z, excludeNebulaId) {
    let best = null;
    let bestDist = Infinity;
    for (const n of state.stars) {
        if (n.type !== 'nebula') continue;
        if (excludeNebulaId && n.id === excludeNebulaId) continue;
        const d = Math.hypot(x - n.x, y - n.y, (z || 0) - (n.z || 0));
        if (d > NEBULA_BIND_RADIUS) continue;
        if (d < bestDist || (d === bestDist && n.createdAt < (best ? best.createdAt : Infinity))) {
            best = n;
            bestDist = d;
        }
    }
    return best ? best.id : undefined;
}

export function applyExclusionRadius(x, y, z, existingPoints) {
    let cx = x, cy = y;
    const insideNebula = existingPoints.some(p => p.type === 'nebula' && Math.hypot(x - p.x, y - p.y, (z || 0) - (p.z || 0)) < NEBULA_BIND_RADIUS);
    const MIN = insideNebula ? 40 : 80;
    for (let pass = 0; pass < 5; pass++) {
        let moved = false;
        for (const p of existingPoints) {
            if (p.type === 'nebula') continue;
            const dx = cx - p.x;
            const dy = cy - p.y;
            const dist = Math.hypot(dx, dy);
            if (dist < MIN) {
                if (dist === 0) {
                    cx += MIN;
                } else {
                    const push = MIN - dist + 1;
                    cx += (dx / dist) * push;
                    cy += (dy / dist) * push;
                }
                moved = true;
            }
        }
        if (!moved) break;
    }
    return { x: cx, y: cy };
}

export function computeTemplateConstellationProjection(tplKey, baseX, baseY) {
    const tpl = constellationTemplates[tplKey];
    if (!tpl) return null;
    const rawCoords = [];
    for (let i = 0; i < tpl.points.length; i++) {
        const pt = tpl.points[i];
        if (pt.linkToIndex === undefined) {
            rawCoords.push({ index: i, x: baseX + pt.x, y: baseY + pt.y, name: pt.name });
        }
    }
    const standaloneStars = state.stars.filter(s => !s.constellationId);
    const otherConstStars = state.stars.filter(s => s.constellationId);
    const MIN = 80;
    let shiftX = 0, shiftY = 0;
    let placedCoords = [];
    let fitFound = false;
    for (let attempt = 0; attempt < 10; attempt++) {
        placedCoords = rawCoords.map(rc => {
            const adj = applyExclusionRadius(rc.x + shiftX, rc.y + shiftY, 0, standaloneStars);
            return { index: rc.index, x: adj.x, y: adj.y, name: rc.name };
        });
        let overlapStar = null, overlapCandidate = null;
        for (const pc of placedCoords) {
            for (const other of otherConstStars) {
                const dist = Math.hypot(pc.x - other.x, pc.y - other.y);
                if (dist < MIN) { overlapStar = other; overlapCandidate = pc; break; }
            }
            if (overlapStar) break;
        }
        if (!overlapStar) { fitFound = true; break; }
        const cx = placedCoords.reduce((acc, p) => acc + p.x, 0) / placedCoords.length;
        const cy = placedCoords.reduce((acc, p) => acc + p.y, 0) / placedCoords.length;
        let dx = cx - overlapStar.x, dy = cy - overlapStar.y;
        let len = Math.hypot(dx, dy);
        if (len < 1) {
            const ang = (attempt * 2.39996) % (Math.PI * 2);
            dx = Math.cos(ang); dy = Math.sin(ang); len = 1;
        }
        const curDist = Math.hypot(overlapCandidate.x - overlapStar.x, overlapCandidate.y - overlapStar.y);
        const pushDist = Math.max(MIN - curDist + 45, 95 + attempt * 35);
        shiftX += (dx / len) * pushDist;
        shiftY += (dy / len) * pushDist;
    }
    const coordByIndex = new Map(placedCoords.map(pc => [pc.index, pc]));
    const resolvedCoords = [];
    const linePoints3D = [];
    for (let i = 0; i < tpl.points.length; i++) {
        const pt = tpl.points[i];
        const cPt = (pt.linkToIndex !== undefined) ? resolvedCoords[pt.linkToIndex] : coordByIndex.get(i);
        resolvedCoords.push(cPt);
        if (i > 0 && resolvedCoords[i - 1] && cPt && window.THREE) {
            linePoints3D.push(new window.THREE.Vector3(resolvedCoords[i - 1].x, -resolvedCoords[i - 1].y, 0));
            linePoints3D.push(new window.THREE.Vector3(cPt.x, -cPt.y, 0));
        }
    }
    return { tpl, placedCoords, coordByIndex, linePoints3D, fitFound };
}

export function addStar(obj) {
    state.stars.push(obj);
    state.starIndex.set(obj.id, obj);
    if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
    return obj;
}

export function removeStarById(id) {
    const i = state.stars.findIndex(s => s.id === id);
    if (i !== -1) state.stars.splice(i, 1);
    state.starIndex.delete(id);
    if (state.hooks.cleanupStar3DFn) state.hooks.cleanupStar3DFn(id);
    if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
}

export function updateZoomLimits() {
    if (state.stars.length === 0) {
        state.MIN_ZOOM = BASE_MIN_ZOOM;
        return;
    }
    const maxDist = Math.max(...state.stars.map(s => Math.hypot(s.x, s.y)), 0);
    const halfViewport = Math.min(state.width, state.height) / 2;
    const requiredWorldRadius = maxDist + 220 + state.stars.length * 12;
    const fittedMinZoom = halfViewport / Math.max(1, requiredWorldRadius);
    state.MIN_ZOOM = Math.max(0.03, Math.min(BASE_MIN_ZOOM, fittedMinZoom));
}

export async function createNotification(type, data) {
    const n = {
        id: 'notif-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        type,
        data,
        createdAt: Date.now(),
        read: false
    };
    await dbPut('notifications', n);
    state.notifications.unshift(n);
    state.ui.updateMailBadgeUI();
    state.ui.renderMailList();
}

export async function checkAuth() {
    const uid = await dbGetMeta('currentUserId');
    const users = await dbGetAll('users');
    let user = uid ? (users.find(u => u.id === uid) || null) : null;
    if (!user) {
        user = users.find(u => u.id === 'local-user') || users[0] || null;
    }
    if (!user) {
        user = {
            id: 'local-user',
            nickname: 'Пилот',
            avatar: '🧑‍🚀',
            createdAt: Date.now()
        };
        await dbPut('users', user);
    } else if ('password' in user || 'email' in user) {
        // Убираем устаревшие поля фейк-логина без потери ника и аватара
        const cleaned = {
            id: user.id || 'local-user',
            nickname: user.nickname || 'Пилот',
            avatar: user.avatar || '🧑‍🚀',
            createdAt: user.createdAt || Date.now()
        };
        user = cleaned;
        await dbPut('users', user);
    }
    state.currentUser = user;
    state.currentAuthor = user.nickname || 'Пилот';
    await dbSetMeta('currentUserId', user.id);
    state.ui.updateUserBadge();
}

export async function checkReadyPortals() {
    const now = Date.now();
    let updated = false;
    for (const s of state.stars) {
        if (s.type === 'portal' && s.portalReadyAt && s.portalReadyAt <= now && !s.portalNotified) {
            s.portalNotified = true;
            await dbPut('stars', s);
            await createNotification('portal_ready', {
                author: s.author,
                targetId: s.id,
                text: 'Портал открыт! Письмо ждёт вас.'
            });
            updated = true;
        }
    }
    if (updated) state.ui.renderLibrary();
}

export async function checkExpiredPortals() {
    const now = Date.now();
    const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
    let updated = false;
    for (const s of state.stars) {
        // Не скрываем непрочитанные порталы автоматически: ждём явного действия пользователя
        if (s.type === 'portal' && s.portalRead === true && s.portalReadyAt && (now - s.portalReadyAt >= THREE_DAYS_MS) && !s.portalHidden) {
            s.portalHidden = true;
            await dbPut('stars', s);
            updated = true;
        }
    }
    if (updated) {
        if (typeof state.hooks.sync3DStarsFn === 'function') state.hooks.sync3DStarsFn();
        state.ui.renderLibrary();
    }
}

// Желания кометы (O-22)
export function getCometMskCycleKey(nowMs = Date.now()) {
    const MSK_OFFSET_MS = 3 * 3600 * 1000;
    const RESET_HOUR_MS = 3 * 3600 * 1000;
    return new Date(nowMs + MSK_OFFSET_MS - RESET_HOUR_MS).toISOString().slice(0, 10);
}

export function getCometUserKey() {
    if (state.currentUser && state.currentUser.id) return String(state.currentUser.id);
    if (state.currentUser && state.currentUser.nickname) return 'nick_' + state.currentUser.nickname;
    return 'author_' + (state.currentAuthor || 'Гость');
}

export function getCometUserNick() {
    if (state.currentUser && state.currentUser.nickname) return state.currentUser.nickname;
    return state.currentAuthor || 'Путник';
}

export async function loadCometWishesState() {
    const cycleKey = getCometMskCycleKey();
    const storedWishes = await dbGetMeta('cometWishes');
    const storedLimits = await dbGetMeta('cometWishLimits');
    state.cometWishLimits = (storedLimits && typeof storedLimits === 'object') ? storedLimits : {};
    if (Array.isArray(storedWishes)) {
        state.cometWishes = storedWishes.filter(w => w && w.cycleKey === cycleKey);
        if (state.cometWishes.length !== storedWishes.length) {
            await dbSetMeta('cometWishes', state.cometWishes);
        }
    } else {
        state.cometWishes = [];
    }
}

export async function clearCometWishesOnBurn() {
    state.cometWishes = [];
    try {
        await dbDelete('meta', 'cometWishes');
    } catch (e) {
        console.error(e);
    }
    const modal = document.getElementById('comet-wish-modal');
    if (modal && modal.classList.contains('open')) {
        modal.classList.remove('open');
    }
}

export function hasUserWishedToday() {
    const cycleKey = getCometMskCycleKey();
    const userKey = getCometUserKey();
    if (state.cometWishLimits[userKey] === cycleKey) return true;
    return state.cometWishes.some(w => w.userKey === userKey && w.cycleKey === cycleKey);
}

export async function deleteStar(id) {
    const s = state.starIndex.get(id);
    if (!s) return;
    if (s.type === 'nebula') { alert('Туманность нельзя удалить. Это воспоминание.'); return; }
    const confirmMsg = (s.type === 'portal') ? 'Удалить Портал?' : 'Удалить звезду?';
    if (!safeConfirm(confirmMsg)) return;
    const isPanelOpen = document.getElementById('panel-library')?.classList.contains('open') || document.getElementById('panel-archive')?.classList.contains('open');
    const finalizeStarDelete = async () => {
        try {
            const allComments = await dbGetAll('comments');
            const starComments = allComments.filter(cm => cm.starId === id);
            for (const cm of starComments) await dbDelete('comments', cm.id);
        } catch (err) { console.error('delete comments error:', err); }
        await cleanupStarMedia(s, new Set([id]));
        await dbDelete('stars', id);
        removeStarById(id);
        updateZoomLimits();
        state.ui.renderArchive();
        state.ui.renderLibrary();
    };
    if (!s.isDim && !isPanelOpen && window.THREE && typeof state.hooks.playBlackHoleAnimationFn === 'function') {
        state.hooks.playBlackHoleAnimationFn(new window.THREE.Vector3(s.x, -s.y, s.z || 0), id, finalizeStarDelete);
    } else {
        await finalizeStarDelete();
    }
}

export async function deleteConstellation(cId) {
    const c = state.constellations.find(item => item.id === cId);
    const allIds = new Set([
        ...state.stars.filter(s => s.constellationId === cId).map(s => s.id),
        ...(c && Array.isArray(c.starIds) ? c.starIds : [])
    ]);
    if (allIds.size === 0 && !c) return;
    const existingStarsCount = [...allIds].filter(id => state.starIndex.has(id)).length;
    if (c && (allIds.size === 0 || existingStarsCount === 0)) {
        for (const sId of allIds) {
            await dbDelete('stars', sId);
            removeStarById(sId);
        }
        await dbDelete('constellations', cId);
        const actualIdx = state.constellations.findIndex(item => item.id === cId);
        if (actualIdx !== -1) state.constellations.splice(actualIdx, 1);
        if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
        if (state.hooks.syncConstellations3DFn) state.hooks.syncConstellations3DFn(true);
        updateZoomLimits();
        state.ui.renderArchive();
        state.ui.renderLibrary();
        return;
    }
    const confirmMsg = c
        ? `Удалить всё созвездие "${c.title}"? Все звёзды в нём будут удалены.`
        : `Удалить звёзды удалённого созвездия (${allIds.size} шт.)?`;
    if (!safeConfirm(confirmMsg)) return;
    for (const sId of allIds) {
        const st = state.starIndex.get(sId);
        if (st) await cleanupStarMedia(st, allIds);
        await dbDelete('stars', sId);
        removeStarById(sId);
    }
    if (c) {
        await dbDelete('constellations', cId);
        const actualIdx = state.constellations.findIndex(item => item.id === cId);
        if (actualIdx !== -1) state.constellations.splice(actualIdx, 1);
    }
    if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
    if (state.hooks.syncConstellations3DFn) state.hooks.syncConstellations3DFn(true);
    updateZoomLimits();
    state.ui.renderArchive();
    state.ui.renderLibrary();
}

export async function cleanOrphansFromLab() {
    const orphanConstellations = state.constellations.filter(c => {
        const hasTitle = c.title && String(c.title).trim().length > 0;
        const sIds = Array.isArray(c.starIds) ? c.starIds : [];
        const hasAnyStarInStars = sIds.some(sid => state.starIndex.has(sid)) || state.stars.some(s => s.constellationId === c.id);
        return !hasTitle || sIds.length === 0 || !hasAnyStarInStars;
    });
    const orphanConstIds = new Set(orphanConstellations.map(c => c.id));
    const validConstIds = new Set(
        state.constellations.filter(c => !orphanConstIds.has(c.id)).map(c => c.id)
    );
    const orphanDimStars = [];
    const orphanBrightStars = [];
    for (const s of state.stars) {
        const belongsToOrphanConst = s.constellationId && (!validConstIds.has(s.constellationId) || orphanConstIds.has(s.constellationId));
        const listedInOrphanConst = orphanConstellations.some(c => Array.isArray(c.starIds) && c.starIds.includes(s.id));
        if (belongsToOrphanConst || listedInOrphanConst) {
            if (s.isDim === true) orphanDimStars.push(s);
            else orphanBrightStars.push(s);
        }
    }
    if (orphanBrightStars.length > 0) {
        console.warn(`Найдены яркие звёзды-сироты (${orphanBrightStars.length} шт.), не удаляются:`, orphanBrightStars.map(s => s.id));
    }
    const totalOrphansCount = orphanDimStars.length + orphanConstellations.length;
    if (totalOrphansCount === 0) {
        alert('Сирот нет');
        return;
    }
    if (!confirm(`Удалить ${totalOrphansCount} сирот? Это необратимо.`)) return;
    for (const s of orphanDimStars) {
        await dbDelete('stars', s.id);
        removeStarById(s.id);
    }
    for (const c of orphanConstellations) {
        if (Array.isArray(c.starIds)) {
            for (const sid of c.starIds) {
                const st = state.starIndex.get(sid);
                if (!st || st.isDim === true) {
                    await dbDelete('stars', sid);
                    removeStarById(sid);
                }
            }
        }
        await dbDelete('constellations', c.id);
        const idx = state.constellations.findIndex(item => item.id === c.id);
        if (idx !== -1) state.constellations.splice(idx, 1);
    }
    if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
    if (state.hooks.syncConstellations3DFn) state.hooks.syncConstellations3DFn(true);
    state.ui.renderArchive();
    state.ui.renderLibrary();
    updateZoomLimits();
    alert(`Очищено: ${totalOrphansCount} сирот`);
}

export async function initStorageData() {
    try {
        await checkAuth();
        const storedStars = await dbGetAll('stars');
        for (const item of storedStars) {
            if (item.type === 'cluster') {
                item.type = 'nebula';
                item.tag = item.tag || NEBULA_TAGS[Math.floor(Math.random() * NEBULA_TAGS.length)];
                item.color = (typeof item.color === 'number') ? item.color : NEBULA_COLORS[Math.floor(Math.random() * NEBULA_COLORS.length)];
                await dbPut('stars', item);
            }
        }
        if (storedStars.length === 0) {
            const demoStar = {
                id: 'star-demo-1', x: 35, y: -25, z: randomZCoord(),
                title: 'Первое воспоминание', date: '2026-11-04', text: 'Текст воспоминания',
                author: state.currentAuthor, photo: '', createdAt: 1, isDim: false, importance: 2
            };
            await dbPut('stars', demoStar);
            storedStars.push(demoStar);
        }
        const existingNebulae = storedStars.filter(s => s.type === 'nebula');
        for (const neb of existingNebulae) {
            let updated = false;
            if (!neb.tag) { neb.tag = NEBULA_TAGS[Math.floor(Math.random() * NEBULA_TAGS.length)]; updated = true; }
            if (typeof neb.color !== 'number') { neb.color = NEBULA_COLORS[Math.floor(Math.random() * NEBULA_COLORS.length)]; updated = true; }
            if (updated) await dbPut('stars', neb);
        }
        if (existingNebulae.length < 5) {
            const usedTags = new Set(
                existingNebulae
                    .map(n => String(n.tag || '').trim().toLowerCase().replace(/^#+/, ''))
                    .filter(Boolean)
            );
            const availableTags = NEBULA_TAGS
                .filter(t => !usedTags.has(String(t).trim().toLowerCase().replace(/^#+/, '')))
                .sort(() => Math.random() - 0.5);
            const needCount = Math.min(5 - existingNebulae.length, availableTags.length);
            for (let i = 0; i < needCount; i++) {
                const randTag = availableTags[i];
                const randColor = NEBULA_COLORS[(existingNebulae.length + i) % NEBULA_COLORS.length];
                const angle = (Math.PI * 2 * (existingNebulae.length + i)) / 5 + (Math.random() - 0.5) * 0.5;
                const dist = 220 + Math.random() * 260;
                const newNeb = {
                    id: 'nebula-init-' + Date.now() + '-' + i,
                    type: 'nebula',
                    x: Math.round(Math.cos(angle) * dist),
                    y: Math.round(Math.sin(angle) * dist),
                    z: randomZCoord(),
                    tag: randTag,
                    color: randColor,
                    title: 'Туманность ' + randTag,
                    date: new Date().toISOString().slice(0, 10),
                    text: 'Эмоциональная туманность ' + randTag,
                    author: state.currentAuthor,
                    photo: '',
                    createdAt: Date.now() + i,
                    isDim: false
                };
                await dbPut('stars', newNeb);
                storedStars.push(newNeb);
            }
        }
        storedStars.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        storedStars.forEach(s => {
            addStar({
                ...s,
                radius: BASE_STAR_RADIUS,
                birthProgress: 1,
                birthParticles: []
            });
        });
        updateZoomLimits();

        const storedNotes = await dbGetAll('notes');
        storedNotes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        storedNotes.forEach(n => state.quietNotes.push(n));

        const storedConsts = await dbGetAll('constellations');
        storedConsts.forEach(c => state.constellations.push(c));

        const constIds = new Set(state.constellations.map(c => c.id));
        const orphans = state.stars.filter(s => s.constellationId && !constIds.has(s.constellationId));
        const dimOrphans = orphans.filter(s => s.isDim === true);
        const brightOrphans = orphans.filter(s => !s.isDim);

        console.info(
            'Созвездий:', state.constellations.length,
            'Звёзд:', state.stars.length,
            'Дим:', state.stars.filter(s => s.isDim).length,
            'Сирот-дим:', dimOrphans.length
        );
        for (const s of dimOrphans) {
            await dbDelete('stars', s.id);
            removeStarById(s.id);
        }
        if (brightOrphans.length > 0) {
            console.warn(`Найдены яркие звёзды-сироты (${brightOrphans.length} шт.):`, brightOrphans.map(s => s.id));
        }
        if (dimOrphans.length > 0) updateZoomLimits();

        const storedNotifications = await dbGetAll('notifications');
        storedNotifications.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        storedNotifications.forEach(n => state.notifications.push(n));

        const storedSavedNews = await dbGetMeta('savedNewsRegistry');
        if (Array.isArray(storedSavedNews)) {
            state.savedNewsRegistry.splice(0, state.savedNewsRegistry.length, ...storedSavedNews);
        }

        state.voyagerDiscovered = Boolean(await dbGetMeta('voyagerDiscovered'));

        await loadCometWishesState();
        state.ui.updateSavedNewsCounterUI();
        state.ui.renderSavedNewsList();
        state.ui.renderArchive();
        state.ui.renderQuietNotes();
        state.ui.renderLibrary();
        state.ui.renderMailList();
        state.ui.updateMailBadgeUI();

        await checkReadyPortals();
        await checkExpiredPortals();
        setInterval(checkReadyPortals, 60000);
        setInterval(checkExpiredPortals, 60000);

        if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
    } catch (err) {
        console.error(err);
    }
}

const BACKUP_STORES = ['stars', 'notes', 'constellations', 'notifications', 'comments', 'meta'];

export async function exportUniverseBackupData() {
    const stores = {};
    for (const name of BACKUP_STORES) {
        stores[name] = await dbGetAll(name);
    }
    // Сериализуем все Blob-записи в base64 dataUrl для полной переносимости бэкапа
    const rawBlobs = await dbGetAll('blobs');
    const serializedBlobs = [];
    for (const rec of rawBlobs) {
        if (!rec || !rec.id || !(rec.blob instanceof Blob)) continue;
        try {
            const dataUrl = await blobToDataUrl(rec.blob);
            serializedBlobs.push({
                id: rec.id,
                mime: rec.mime || rec.blob.type || 'image/jpeg',
                createdAt: rec.createdAt || Date.now(),
                dataUrl
            });
        } catch (err) {
            console.warn('Skip blob in backup:', rec.id, err);
        }
    }
    stores.blobs = serializedBlobs;

    return {
        app: 'NashaVselennaya',
        schemaVersion: 7,
        exportedAt: new Date().toISOString(),
        stores
    };
}

export async function importUniverseBackupData(payload) {
    if (!payload || typeof payload !== 'object' || !payload.stores || typeof payload.stores !== 'object') {
        throw new Error('Некорректный формат файла бэкапа.');
    }
    const stores = payload.stores;
    const savedCurrentUserId = await dbGetMeta('currentUserId');
    const existingIds = state.stars.map(s => s.id);
    for (const id of existingIds) {
        if (state.hooks.cleanupStar3DFn) state.hooks.cleanupStar3DFn(id);
    }
    revokeAllMediaUrls();

    for (const name of BACKUP_STORES) {
        if (!Array.isArray(stores[name])) continue;
        await dbClear(name);
        await dbBulkPut(name, stores[name]);
    }

    // Восстанавливаем blobs из base64 обратно в Blob в IDB (и не ломаем локальный профиль)
    if (Array.isArray(stores.blobs)) {
        await dbClear('blobs');
        const restoredBlobs = [];
        for (const item of stores.blobs) {
            if (!item || !item.id || typeof item.dataUrl !== 'string') continue;
            const rawUrl = item.dataUrl.trim();
            const isSafeAudio = /^data:audio\/(webm|mp4|mpeg|ogg|wav|aac|x-m4a|mp3)(;[a-z0-9=._+\s-]+)*;base64,/i.test(rawUrl);
            const safeUrl = isSafeAudio ? rawUrl : sanitizeImageSrc(rawUrl);
            if (!safeUrl || (!safeUrl.startsWith('data:image/') && !isSafeAudio)) continue;
            const blob = dataUrlToBlob(safeUrl);
            if (blob) {
                restoredBlobs.push({
                    id: String(item.id),
                    blob,
                    mime: item.mime || blob.type || (isSafeAudio ? 'audio/webm' : 'image/jpeg'),
                    createdAt: item.createdAt || Date.now()
                });
            }
        }
        if (restoredBlobs.length > 0) {
            await dbBulkPut('blobs', restoredBlobs);
        }
    }

    // Сохраняем текущий локальный профиль, чтобы импорт не сломал currentUserId
    if (savedCurrentUserId) {
        await dbSetMeta('currentUserId', savedCurrentUserId);
    } else if (state.currentUser && state.currentUser.id) {
        await dbSetMeta('currentUserId', state.currentUser.id);
    }

    // Перезагружаем состояние из IDB
    state.stars.length = 0;
    state.starIndex.clear();
    const storedStars = await dbGetAll('stars');
    storedStars.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    storedStars.forEach(s => {
        const obj = {
            ...s,
            radius: BASE_STAR_RADIUS,
            birthProgress: 1,
            birthParticles: []
        };
        state.stars.push(obj);
        state.starIndex.set(obj.id, obj);
    });

    state.quietNotes.length = 0;
    const storedNotes = await dbGetAll('notes');
    storedNotes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    storedNotes.forEach(n => state.quietNotes.push(n));

    state.constellations.length = 0;
    const storedConsts = await dbGetAll('constellations');
    storedConsts.forEach(c => state.constellations.push(c));

    state.notifications.length = 0;
    const storedNotifications = await dbGetAll('notifications');
    storedNotifications.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    storedNotifications.forEach(n => state.notifications.push(n));

    const storedSavedNews = await dbGetMeta('savedNewsRegistry');
    state.savedNewsRegistry.splice(0, state.savedNewsRegistry.length, ...(Array.isArray(storedSavedNews) ? storedSavedNews : []));

    state.voyagerDiscovered = Boolean(await dbGetMeta('voyagerDiscovered'));

    await loadCometWishesState();
    updateZoomLimits();

    if (state.hooks.sync3DStarsFn) state.hooks.sync3DStarsFn();
    if (state.hooks.syncConstellations3DFn) state.hooks.syncConstellations3DFn(true);

    state.ui.updateUserBadge();
    state.ui.updateSavedNewsCounterUI();
    state.ui.renderSavedNewsList();
    state.ui.renderArchive();
    state.ui.renderQuietNotes();
    state.ui.renderLibrary();
    state.ui.renderMailList();
    state.ui.updateMailBadgeUI();

    return {
        stars: state.stars.length,
        notes: state.quietNotes.length,
        constellations: state.constellations.length,
        notifications: state.notifications.length
    };
}
