// ============================================================================
// ОБЛАЧНАЯ СИНХРОНИЗАЦИЯ «ОБЩАЯ ВСЕЛЕННАЯ» (Supabase REST/RPC + Storage)
// Zero-SDK, работает на ПК / iOS Safari / Android Chrome + офлайн PWA
// ============================================================================
import { state, BASE_STAR_RADIUS } from '../config.js';
import { dbGet, dbGetAll, dbPut, dbDelete, dbClear, registerDbChangeListener } from '../db.js';
import {
    addStar,
    removeStarById,
    updateZoomLimits,
    isBlobRef,
    extractBlobId
} from './storage.js';
import { soundEngine } from '../audio/soundEngine.js';

const SUPABASE_URL = 'https://skaynwuzygybfepjzlhv.supabase.co';
const SUPABASE_KEY = 'sb_publishable_K4R1v9pQjpEhJlRfyP-tog_fQBZ1VfU';
const MEDIA_BUCKET = 'universe-media';
const SYNC_STORES = new Set(['stars', 'constellations', 'comments']);

const KEY_ROOM_CODE = 'our_universe_cloud_room_code';
const KEY_LAST_SYNC = 'our_universe_cloud_last_sync';

let activeRoomCode = '';
let lastSyncTs = 0;
let pollTimer = null;
let pushDebounceTimer = null;
let isSyncing = false;
let cloudInitialized = false;

const pendingPushMap = new Map(); // key: `${storeName}:${itemId}` -> { store_name, item_id, payload, deleted }
const uploadedBlobs = new Set();
const inflightDownloads = new Map();

function toast(msg, tone = 'cyan', duration = 3200) {
    if (typeof window.showCosmicToast === 'function') {
        window.showCosmicToast(msg, tone, duration);
    } else {
        console.info('[CloudSync]', msg);
    }
}

function buildHeaders(extra = {}) {
    const headers = {
        apikey: SUPABASE_KEY,
        ...extra
    };
    // Новые ключи sb_publishable_* не являются JWT — отправляем Authorization только для 3-частных JWT
    if (SUPABASE_KEY.split('.').length === 3) {
        headers.Authorization = `Bearer ${SUPABASE_KEY}`;
    }
    return headers;
}

async function callRpc(fnName, params) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params || {})
    });
    if (!res.ok) {
        let detail = '';
        try {
            const j = await res.json();
            detail = j?.message || j?.hint || j?.error || '';
        } catch (_) {}
        throw new Error(detail || `HTTP ${res.status}`);
    }
    return res.json();
}

function generateRoomCode() {
    const prefixes = ['NOVA', 'ORION', 'VEGA', 'LYRA', 'AURA', 'STAR'];
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const randChunk = (len) => {
        const bytes = new Uint8Array(len);
        crypto.getRandomValues(bytes);
        let out = '';
        for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
        return out;
    };
    const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    return `${prefix}-${randChunk(4)}-${randChunk(4)}-${randChunk(4)}`;
}

function normalizeRoomCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

function getJoinLink(code) {
    return `${location.origin}${location.pathname}#join=${encodeURIComponent(code)}`;
}

// ============================================================================
// СИНХРОНИЗАЦИЯ МЕДИА-БЛОБОВ (ФОТО И ГОЛОС) ЧЕРЕЗ SUPABASE STORAGE
// ============================================================================
function extractStarBlobIds(star) {
    if (!star || typeof star !== 'object') return [];
    const ids = [];
    if (star.photo && isBlobRef(star.photo)) ids.push(extractBlobId(star.photo));
    if (star.voiceBlobId && isBlobRef(star.voiceBlobId)) ids.push(extractBlobId(star.voiceBlobId));
    if (Array.isArray(star.photos)) {
        for (const p of star.photos) {
            if (isBlobRef(p)) ids.push(extractBlobId(p));
        }
    }
    return [...new Set(ids)];
}

async function uploadBlobToCloud(blobId) {
    if (!activeRoomCode || !blobId || uploadedBlobs.has(blobId)) return;
    try {
        const rec = await dbGet('blobs', blobId);
        if (!rec || !(rec.blob instanceof Blob)) return;
        const mime = rec.mime || rec.blob.type || 'application/octet-stream';
        const objectPath = `${encodeURIComponent(activeRoomCode)}/${encodeURIComponent(blobId)}`;
        const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${MEDIA_BUCKET}/${objectPath}`, {
            method: 'POST',
            headers: buildHeaders({
                'Content-Type': mime,
                'x-upsert': 'true'
            }),
            body: rec.blob
        });
        if (res.ok) {
            uploadedBlobs.add(blobId);
        } else {
            console.warn('Cloud blob upload failed:', blobId, res.status);
        }
    } catch (err) {
        console.warn('Cloud blob upload error:', blobId, err);
    }
}

export async function fetchCloudBlobIfMissing(blobId) {
    if (!activeRoomCode || !blobId) return null;
    if (inflightDownloads.has(blobId)) return inflightDownloads.get(blobId);

    const promise = (async () => {
        try {
            const objectPath = `${encodeURIComponent(activeRoomCode)}/${encodeURIComponent(blobId)}`;
            const res = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${objectPath}`);
            if (!res.ok) return null;
            const blob = await res.blob();
            if (!blob || blob.size === 0) return null;
            await dbPut('blobs', {
                id: blobId,
                blob,
                mime: blob.type || 'application/octet-stream',
                createdAt: Date.now()
            }, { fromCloud: true });
            uploadedBlobs.add(blobId);
            return blob;
        } catch (err) {
            console.warn('fetchCloudBlobIfMissing error:', blobId, err);
            return null;
        } finally {
            inflightDownloads.delete(blobId);
        }
    })();

    inflightDownloads.set(blobId, promise);
    return promise;
}

// ============================================================================
// ОЧЕРЕДЬ ОТПРАВКИ (PUSH) И ПРИЁМА (PULL) ИЗМЕНЕНИЙ
// ============================================================================
function stripRuntimeStarFields(item) {
    if (!item || typeof item !== 'object') return item;
    const copy = { ...item };
    delete copy.birthParticles;
    delete copy.birthProgress;
    delete copy.radius;
    return copy;
}

function queueLocalChange({ op, storeName, item, id }) {
    if (!activeRoomCode || !SYNC_STORES.has(storeName)) return;
    const itemId = op === 'delete' ? id : item?.id;
    if (!itemId) return;

    const key = `${storeName}:${itemId}`;
    pendingPushMap.set(key, {
        store_name: storeName,
        item_id: String(itemId),
        payload: op === 'delete' ? null : (storeName === 'stars' ? stripRuntimeStarFields(item) : item),
        deleted: op === 'delete'
    });

    if (pushDebounceTimer) clearTimeout(pushDebounceTimer);
    pushDebounceTimer = setTimeout(() => {
        pushDebounceTimer = null;
        flushPendingPush();
    }, 350);
}

async function flushPendingPush() {
    if (!activeRoomCode || pendingPushMap.size === 0 || navigator.onLine === false) return;
    const batch = Array.from(pendingPushMap.values());
    pendingPushMap.clear();

    try {
        // Сначала загружаем все новые фото/голос в Storage
        for (const entry of batch) {
            if (!entry.deleted && entry.store_name === 'stars' && entry.payload) {
                const blobIds = extractStarBlobIds(entry.payload);
                for (const bid of blobIds) {
                    await uploadBlobToCloud(bid);
                }
            }
        }
        const serverNow = await callRpc('rpc_push_room_items', {
            p_code: activeRoomCode,
            p_items: batch
        });
        if (typeof serverNow === 'number' && serverNow > lastSyncTs) {
            // Сдвигаем курсор на 1 мс назад, чтобы не пропустить параллельные записи другого устройства
            lastSyncTs = Math.max(lastSyncTs, serverNow - 1);
            saveRoomPrefs();
        }
    } catch (err) {
        console.warn('Cloud push failed, will retry:', err);
        // Возвращаем в очередь, чтобы повторить позже
        for (const entry of batch) {
            pendingPushMap.set(`${entry.store_name}:${entry.item_id}`, entry);
        }
    }
}

async function pushAllLocalToRoom() {
    if (!activeRoomCode) return;
    const items = [];
    for (const storeName of ['stars', 'constellations', 'comments']) {
        const all = await dbGetAll(storeName);
        for (const rec of all) {
            if (!rec || !rec.id) continue;
            if (storeName === 'stars') {
                const blobIds = extractStarBlobIds(rec);
                for (const bid of blobIds) {
                    await uploadBlobToCloud(bid);
                }
            }
            items.push({
                store_name: storeName,
                item_id: String(rec.id),
                payload: storeName === 'stars' ? stripRuntimeStarFields(rec) : rec,
                deleted: false
            });
        }
    }
    // Отправляем батчами по 60 записей
    for (let i = 0; i < items.length; i += 60) {
        const chunk = items.slice(i, i + 60);
        await callRpc('rpc_push_room_items', {
            p_code: activeRoomCode,
            p_items: chunk
        });
    }
}

function normalizeNebulaTag(neb) {
    return String(neb?.tag || neb?.title || '')
        .trim()
        .toLowerCase()
        .replace(/^туманность\s+/i, '')
        .replace(/^#+/, '')
        .trim();
}

function countRealUserStars() {
    return state.stars.filter(s => !s.isDim && (!s.type || s.type === 'star') && s.id !== 'star-demo-1').length;
}

// Схлопывает туманности с одинаковым хэштегом в одну общую, перепривязывая их звёзды
async function deduplicateNebulaeByTag(syncToCloud = true) {
    const nebulae = state.stars.filter(s => s && s.type === 'nebula');
    if (nebulae.length <= 1) return 0;

    const groups = new Map();
    for (const neb of nebulae) {
        const key = normalizeNebulaTag(neb);
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(neb);
    }

    let removedCount = 0;
    const dbOpts = syncToCloud ? undefined : { fromCloud: true };

    for (const group of groups.values()) {
        if (group.length <= 1) continue;

        // Считаем число привязанных звёзд для каждой туманности
        const attachedCounts = new Map();
        for (const neb of group) {
            const cnt = state.stars.filter(s => s && s.nebulaId === neb.id && !s.isDim).length;
            attachedCounts.set(neb.id, cnt);
        }

        // Выбираем детерминированного «хранителя»: больше звёзд -> раньше создан -> меньше id
        group.sort((a, b) => {
            const diffCnt = (attachedCounts.get(b.id) || 0) - (attachedCounts.get(a.id) || 0);
            if (diffCnt !== 0) return diffCnt;
            const diffTs = (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
            if (diffTs !== 0) return diffTs;
            return String(a.id).localeCompare(String(b.id));
        });

        const keeper = group[0];
        const duplicates = group.slice(1);

        for (const dup of duplicates) {
            // Перепривязываем звёзды из дубля к основной туманности
            for (const s of state.stars) {
                if (s && s.nebulaId === dup.id) {
                    s.nebulaId = keeper.id;
                    await dbPut('stars', stripRuntimeStarFields(s), dbOpts);
                }
            }
            await dbDelete('stars', dup.id, dbOpts);
            removeStarById(dup.id);
            removedCount++;
        }
    }

    if (removedCount > 0) {
        updateZoomLimits();
        state.hooks.sync3DStarsFn?.();
        state.ui.renderLibrary?.();
        state.ui.renderArchive?.();
    }
    return removedCount;
}

async function applyRemoteRows(rows, silent = false) {
    if (!Array.isArray(rows) || rows.length === 0) return 0;

    let maxUpdated = lastSyncTs;
    let starsChanged = false;
    let nebulaeTouched = false;
    let constChanged = false;
    let commentsChangedForOpenStar = false;
    let addedStarsCount = 0;

    for (const row of rows) {
        const { store_name: storeName, item_id: itemId, payload, deleted, updated_at: upd } = row;
        if (typeof upd === 'number' && upd > maxUpdated) maxUpdated = upd;
        if (!SYNC_STORES.has(storeName) || !itemId) continue;

        if (deleted) {
            await dbDelete(storeName, itemId, { fromCloud: true });
            if (storeName === 'stars') {
                if (state.starIndex.has(itemId)) {
                    removeStarById(itemId);
                    starsChanged = true;
                }
            } else if (storeName === 'constellations') {
                const idx = state.constellations.findIndex(c => c.id === itemId);
                if (idx !== -1) {
                    state.constellations.splice(idx, 1);
                    constChanged = true;
                }
            } else if (storeName === 'comments') {
                if (state.currentChapterStar) commentsChangedForOpenStar = true;
            }
        } else if (payload && typeof payload === 'object') {
            await dbPut(storeName, payload, { fromCloud: true });
            if (storeName === 'stars') {
                if (payload.type === 'nebula') nebulaeTouched = true;
                const existing = state.starIndex.get(itemId);
                if (existing) {
                    Object.assign(existing, payload);
                    if (!('voiceBlobId' in payload)) delete existing.voiceBlobId;
                    if (!('voiceDuration' in payload)) delete existing.voiceDuration;
                    if (!('nebulaId' in payload)) delete existing.nebulaId;
                } else {
                    addStar({
                        ...payload,
                        radius: BASE_STAR_RADIUS,
                        birthProgress: 1,
                        birthParticles: []
                    });
                    if (!payload.isDim && (!payload.type || payload.type === 'star')) {
                        addedStarsCount++;
                    }
                }
                starsChanged = true;
            } else if (storeName === 'constellations') {
                const idx = state.constellations.findIndex(c => c.id === itemId);
                if (idx !== -1) state.constellations[idx] = payload;
                else state.constellations.push(payload);
                constChanged = true;
            } else if (storeName === 'comments') {
                if (state.currentChapterStar && payload.starId === state.currentChapterStar.id) {
                    commentsChangedForOpenStar = true;
                }
            }
        }
    }

    lastSyncTs = maxUpdated;
    saveRoomPrefs();

    if (nebulaeTouched) {
        await deduplicateNebulaeByTag(Boolean(activeRoomCode));
    }

    if (starsChanged) {
        updateZoomLimits();
        state.hooks.sync3DStarsFn?.();
        state.ui.renderArchive?.();
        state.ui.renderLibrary?.();
    }
    if (constChanged || starsChanged) {
        state.hooks.syncConstellations3DFn?.(true);
        state.ui.renderLibrary?.();
    }
    if (commentsChangedForOpenStar && state.currentChapterStar && typeof window.renderCommentsForOpenStar === 'function') {
        window.renderCommentsForOpenStar(state.currentChapterStar.id);
    }
    if (!silent && addedStarsCount > 0) {
        soundEngine?.play?.('star');
        toast(`🪐 В общей Вселенной зажглось новых звёзд: +${addedStarsCount}`, 'cyan', 3400);
    }
    return rows.length;
}

export async function syncCloudNow(silent = true) {
    if (!activeRoomCode || isSyncing || navigator.onLine === false) return 0;
    isSyncing = true;
    try {
        await flushPendingPush();
        const rows = await callRpc('rpc_pull_room_changes', {
            p_code: activeRoomCode,
            p_since: lastSyncTs
        });
        const count = await applyRemoteRows(rows, silent);
        updateCloudUI();
        return count;
    } catch (err) {
        if (!silent) {
            toast('⚠️ Ошибка синхронизации: ' + (err?.message || 'нет сети'), 'pink', 3800);
        } else {
            console.warn('Cloud poll error:', err?.message || err);
        }
        return 0;
    } finally {
        isSyncing = false;
    }
}

function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
        if (activeRoomCode && document.visibilityState === 'visible' && navigator.onLine !== false) {
            syncCloudNow(false);
        }
    }, 5500);
}

function stopPolling() {
    if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

function saveRoomPrefs() {
    try {
        if (activeRoomCode) {
            localStorage.setItem(KEY_ROOM_CODE, activeRoomCode);
            localStorage.setItem(KEY_LAST_SYNC, String(lastSyncTs));
        } else {
            localStorage.removeItem(KEY_ROOM_CODE);
            localStorage.removeItem(KEY_LAST_SYNC);
        }
    } catch (_) {}
}

// ============================================================================
// СОЗДАНИЕ / ВХОД / ВЫХОД ИЗ ОБЩЕЙ ВСЕЛЕННОЙ
// ============================================================================
async function createSharedUniverse() {
    const code = generateRoomCode();
    await callRpc('rpc_create_or_join_room', {
        p_code: code,
        p_title: `Вселенная · ${state.currentAuthor || 'Пилот'}`
    });
    activeRoomCode = code;
    lastSyncTs = 0;
    uploadedBlobs.clear();
    saveRoomPrefs();

    await pushAllLocalToRoom();
    await syncCloudNow(true);
    startPolling();
    updateCloudUI();
    soundEngine?.play?.('portal');
    toast('🪐 Общая Вселенная создана! Скиньте ссылку другу', 'cyan', 3800);
}

async function clearLocalSyncedStores() {
    for (const s of [...state.stars]) {
        state.hooks.cleanupStar3DFn?.(s.id);
    }
    state.stars.length = 0;
    state.starIndex.clear();
    state.constellations.length = 0;
    await dbClear('stars');
    await dbClear('constellations');
    await dbClear('comments');
}

async function joinSharedUniverse(rawCode, mode = 'auto') {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 10) {
        toast('Введите корректный код Вселенной (например: NOVA-XXXX-XXXX-XXXX)', 'pink', 3200);
        return false;
    }

    // Проверяем, существует ли комната, и тянем её текущее содержимое
    const remoteRows = await callRpc('rpc_pull_room_changes', {
        p_code: code,
        p_since: 0
    });

    const localMemoryStars = countRealUserStars();
    const shouldReplaceLocal = mode === 'replace' || (mode === 'auto' && localMemoryStars === 0 && remoteRows.length > 0);

    if (shouldReplaceLocal) {
        await clearLocalSyncedStores();
    }

    activeRoomCode = code;
    lastSyncTs = 0;
    uploadedBlobs.clear();
    saveRoomPrefs();

    await applyRemoteRows(remoteRows, true);
    await deduplicateNebulaeByTag(true);

    if (mode === 'merge' || (!shouldReplaceLocal && localMemoryStars > 0)) {
        await pushAllLocalToRoom();
    }

    startPolling();
    updateCloudUI();
    clearJoinHash();
    soundEngine?.play?.('portal');
    toast(`🪐 Вы в общей Вселенной ${code}!`, 'cyan', 3600);
    return true;
}

function leaveSharedUniverse() {
    stopPolling();
    activeRoomCode = '';
    lastSyncTs = 0;
    pendingPushMap.clear();
    uploadedBlobs.clear();
    saveRoomPrefs();
    updateCloudUI();
    toast('Вы отключились от общей Вселенной (локальная копия сохранена)', 'cyan', 3200);
}

function clearJoinHash() {
    if (location.hash && location.hash.startsWith('#join=')) {
        try {
            history.replaceState(null, '', location.pathname + location.search);
        } catch (_) {
            location.hash = '';
        }
    }
}

// ============================================================================
// UI МОДАЛКИ «🪐 ОБЩАЯ ВСЕЛЕННАЯ»
// ============================================================================
function injectCloudStyles() {
    if (document.getElementById('cloud-sync-styles')) return;
    const style = document.createElement('style');
    style.id = 'cloud-sync-styles';
    style.textContent = `
        .cloud-status-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 10px;
            border-radius: 999px;
            font-size: 0.76rem;
            font-weight: 600;
            background: rgba(0, 240, 255, 0.12);
            border: 1px solid rgba(0, 240, 255, 0.35);
            color: #9bf4ff;
        }
        .cloud-status-pill.connected {
            background: rgba(0, 255, 140, 0.14);
            border-color: rgba(0, 255, 140, 0.5);
            color: #8dffcb;
        }
        .cloud-code-box {
            display: flex;
            gap: 8px;
            align-items: center;
            margin: 10px 0;
        }
        .cloud-code-box input {
            flex: 1;
            font-family: monospace;
            font-size: 0.9rem;
            letter-spacing: 0.06em;
        }
        .cloud-divider {
            border-top: 1px solid rgba(0, 240, 255, 0.18);
            margin: 14px 0;
        }
        .cloud-note {
            font-size: 0.8rem;
            color: var(--text-muted);
            line-height: 1.45;
        }
    `;
    document.head.appendChild(style);
}

function mountCloudModal() {
    if (document.getElementById('cloud-sync-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'cloud-sync-modal';
    modal.className = 'globe-modal-backdrop';
    modal.innerHTML = `
        <div class="news-card-modal" style="max-width: 500px;">
            <div class="news-card-top">
                <span class="news-card-badge">🪐 Общая Вселенная (Облако)</span>
                <button type="button" class="close-btn" id="cloud-modal-close">Закрыть</button>
            </div>
            <div style="margin-bottom: 10px;">
                <span id="cloud-status-pill" class="cloud-status-pill">Локальный режим</span>
            </div>

            <!-- Блок, когда НЕ подключено -->
            <div id="cloud-disconnected-view">
                <div class="cloud-note" style="margin-bottom: 12px;">
                    Создайте общую Вселенную и отправьте ссылку другу — ваши звёзды, фото, голосовые, созвездия и комментарии будут синхронизироваться между ПК, iPhone и Android. «Тихий уголок» остаётся личным.
                </div>
                <button type="button" class="btn-primary" id="btn-cloud-create" style="width:100%;">✨ Создать общую Вселенную</button>
                <div class="cloud-divider"></div>
                <div class="form-group" style="margin-bottom: 8px;">
                    <label for="cloud-join-input">Или войдите по коду друга</label>
                    <input type="text" id="cloud-join-input" class="form-control" placeholder="Например: NOVA-7X4K-9M2P-Q3R8" autocomplete="off" />
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button type="button" class="btn-secondary" id="btn-cloud-join-merge" style="flex:1;">🔗 Войти и объединить</button>
                    <button type="button" class="btn-secondary" id="btn-cloud-join-replace" style="flex:1;">🪐 Открыть только общую</button>
                </div>
            </div>

            <!-- Блок, когда ПОДКЛЮЧЕНО -->
            <div id="cloud-connected-view" style="display:none;">
                <div class="cloud-note">
                    Скиньте эту ссылку-приглашение другу (или сохраните код себе, чтобы восстановить Вселенную на новом телефоне):
                </div>
                <div class="cloud-code-box">
                    <input type="text" id="cloud-link-output" class="form-control" readonly />
                    <button type="button" class="btn-primary" id="btn-cloud-copy-link">Копировать</button>
                </div>
                <div class="cloud-code-box">
                    <input type="text" id="cloud-code-output" class="form-control" readonly />
                    <button type="button" class="btn-secondary" id="btn-cloud-copy-code">Код</button>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top: 12px;">
                    <button type="button" class="btn-secondary" id="btn-cloud-sync-now" style="flex:1;">🔄 Синхронизировать сейчас</button>
                    <button type="button" class="btn-secondary" id="btn-cloud-leave" style="color:#ff94b8; border-color:rgba(255,42,133,0.45);">Выйти</button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.classList.remove('open');
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.getElementById('cloud-modal-close')?.addEventListener('click', close);

    document.getElementById('btn-cloud-create')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-cloud-create');
        if (btn) { btn.disabled = true; btn.textContent = 'Создаём и загружаем…'; }
        try {
            await createSharedUniverse();
        } catch (err) {
            toast('⚠️ Не удалось создать комнату: ' + (err?.message || 'проверьте SQL и сеть'), 'pink', 4500);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '✨ Создать общую Вселенную'; }
        }
    });

    const handleJoin = async (mode) => {
        const code = document.getElementById('cloud-join-input')?.value || '';
        const btnM = document.getElementById('btn-cloud-join-merge');
        const btnR = document.getElementById('btn-cloud-join-replace');
        if (btnM) btnM.disabled = true;
        if (btnR) btnR.disabled = true;
        try {
            await joinSharedUniverse(code, mode);
        } catch (err) {
            toast('⚠️ Не удалось войти: ' + (err?.message || 'проверьте код'), 'pink', 4200);
        } finally {
            if (btnM) btnM.disabled = false;
            if (btnR) btnR.disabled = false;
        }
    };

    document.getElementById('btn-cloud-join-merge')?.addEventListener('click', () => handleJoin('merge'));
    document.getElementById('btn-cloud-join-replace')?.addEventListener('click', () => handleJoin('replace'));

    document.getElementById('btn-cloud-copy-link')?.addEventListener('click', async () => {
        const val = document.getElementById('cloud-link-output')?.value;
        if (!val) return;
        try {
            await navigator.clipboard.writeText(val);
            toast('🔗 Ссылка-приглашение скопирована!', 'cyan', 2400);
        } catch (_) {
            toast('Скопируйте ссылку из поля вручную', 'cyan', 2400);
        }
    });

    document.getElementById('btn-cloud-copy-code')?.addEventListener('click', async () => {
        const val = document.getElementById('cloud-code-output')?.value;
        if (!val) return;
        try {
            await navigator.clipboard.writeText(val);
            toast('📋 Код Вселенной скопирован!', 'cyan', 2400);
        } catch (_) {}
    });

    document.getElementById('btn-cloud-sync-now')?.addEventListener('click', async () => {
        const n = await syncCloudNow(false);
        toast(n > 0 ? `🔄 Обновлено объектов: ${n}` : '✅ Всё уже актуально!', 'cyan', 2200);
    });

    document.getElementById('btn-cloud-leave')?.addEventListener('click', () => {
        leaveSharedUniverse();
    });
}

function updateCloudUI() {
    const pill = document.getElementById('cloud-status-pill');
    const discView = document.getElementById('cloud-disconnected-view');
    const connView = document.getElementById('cloud-connected-view');
    const menuBtn = document.getElementById('btn-menu-cloud-sync');

    if (activeRoomCode) {
        if (pill) {
            pill.classList.add('connected');
            pill.textContent = `● Подключено · ${activeRoomCode}`;
        }
        if (discView) discView.style.display = 'none';
        if (connView) connView.style.display = 'block';
        const linkEl = document.getElementById('cloud-link-output');
        const codeEl = document.getElementById('cloud-code-output');
        if (linkEl) linkEl.value = getJoinLink(activeRoomCode);
        if (codeEl) codeEl.value = activeRoomCode;
        if (menuBtn) menuBtn.textContent = '🟢 Общая Вселенная (Онлайн)';
    } else {
        if (pill) {
            pill.classList.remove('connected');
            pill.textContent = 'Локальный режим (только на этом устройстве)';
        }
        if (discView) discView.style.display = 'block';
        if (connView) connView.style.display = 'none';
        if (menuBtn) menuBtn.textContent = '🪐 Общая Вселенная (Синхр.)';
    }
}

export function openCloudSyncModal(prefillCode = '') {
    injectCloudStyles();
    mountCloudModal();
    updateCloudUI();
    if (prefillCode) {
        const inp = document.getElementById('cloud-join-input');
        if (inp) inp.value = normalizeRoomCode(prefillCode);
    }
    document.getElementById('cloud-sync-modal')?.classList.add('open');
    soundEngine?.play?.('open');
}

export async function checkIncomingJoinHash() {
    if (!location.hash || !location.hash.startsWith('#join=')) return;
    try {
        const rawCode = decodeURIComponent(location.hash.slice(6));
        const code = normalizeRoomCode(rawCode);
        if (code.length < 10) return;

        // Если уже в этой комнате — просто очищаем hash и синкаемся
        if (activeRoomCode === code) {
            clearJoinHash();
            await syncCloudNow(true);
            return;
        }

        const localMemoryStars = countRealUserStars();
        if (localMemoryStars === 0 && !activeRoomCode) {
            // Новый пользователь по ссылке — подключаем сразу в 1 шаг!
            await joinSharedUniverse(code, 'auto');
        } else {
            // У пользователя уже есть свои звёзды — открываем модалку с подставленным кодом, чтобы он сам выбрал «Объединить» или «Только общую»
            openCloudSyncModal(code);
            toast('🪐 Вас пригласили в общую Вселенную — выберите режим входа', 'cyan', 4200);
        }
    } catch (err) {
        console.warn('checkIncomingJoinHash error:', err);
        clearJoinHash();
        toast('⚠️ Не удалось подключиться по ссылке приглашения', 'pink', 3600);
    }
}

export function initCloudSync() {
    if (cloudInitialized) return;
    cloudInitialized = true;

    injectCloudStyles();
    mountCloudModal();

    // Добавляем пункт в меню профиля
    const dropdown = document.getElementById('profile-dropdown');
    if (dropdown && !document.getElementById('btn-menu-cloud-sync')) {
        const item = document.createElement('div');
        item.className = 'profile-item';
        item.id = 'btn-menu-cloud-sync';
        item.textContent = '🪐 Общая Вселенная (Синхр.)';
        item.addEventListener('click', () => {
            dropdown.classList.remove('open');
            openCloudSyncModal();
        });
        const firstItem = dropdown.querySelector('.profile-item');
        dropdown.insertBefore(item, firstItem || null);
    }

    // Регистрируем перехватчик изменений IndexedDB и загрузчик облачных блобов
    registerDbChangeListener(queueLocalChange);
    state.hooks.fetchCloudBlobFn = fetchCloudBlobIfMissing;

    // Восстанавливаем сохранённую комнату (если уже подключались)
    try {
        const savedCode = normalizeRoomCode(localStorage.getItem(KEY_ROOM_CODE) || '');
        const savedTs = Number(localStorage.getItem(KEY_LAST_SYNC) || 0);
        if (savedCode.length >= 10) {
            activeRoomCode = savedCode;
            lastSyncTs = Number.isFinite(savedTs) ? savedTs : 0;
        }
    } catch (_) {}

    updateCloudUI();

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && activeRoomCode) {
            syncCloudNow(false);
        }
    });
    window.addEventListener('online', () => {
        if (activeRoomCode) syncCloudNow(false);
    });
    window.addEventListener('hashchange', () => {
        checkIncomingJoinHash();
    });
}

export async function startCloudSyncAfterInit() {
    if (activeRoomCode) {
        await syncCloudNow(true);
        const merged = await deduplicateNebulaeByTag(true);
        if (merged > 0) {
            await flushPendingPush();
        }
        startPolling();
    } else {
        await deduplicateNebulaeByTag(false);
    }
    await checkIncomingJoinHash();
}
