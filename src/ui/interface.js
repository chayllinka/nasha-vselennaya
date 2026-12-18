// Вся логика UI-панелей, модалок, форм, Архива, Библиотеки, Почты, Тихого уголка, Лаборатории, Глобуса, Туманностей, Порталов, Кометы и Созвездий
import {
    state,
    NEBULA_TAGS,
    NEBULA_COLORS,
    BASE_STAR_RADIUS,
    NEBULA_EXPAND_THRESHOLD,
    NEBULA_EXPAND_STEP,
    STAR_ZOOM_DURATION,
    DEFAULT_3D_Z,
    MAIL_SAVED_LIMIT,
    constellationTemplates,
    randomZCoord,
    createNeutralPlaceholderSVG,
    escapeHtml,
    sanitizeImageSrc,
    safePrompt,
    readFileAsDataURL
} from '../config.js';
import { dbGetAll, dbPut, dbDelete, dbSetMeta } from '../db.js';
import {
    checkNebulaCollision,
    computeNebulaIdForStar,
    applyExclusionRadius,
    computeTemplateConstellationProjection,
    addStar,
    removeStarById,
    updateZoomLimits,
    createNotification,
    getCometMskCycleKey,
    getCometUserKey,
    getCometUserNick,
    loadCometWishesState,
    hasUserWishedToday,
    deleteStar,
    deleteConstellation,
    cleanOrphansFromLab,
    saveMediaBlob,
    resolveMediaUrl,
    deleteMediaBlob,
    isBlobRef
} from '../systems/storage.js';
import { startCameraFly, focusStarAndOpenS02 } from '../systems/scene3d.js';
import { soundEngine } from '../audio/soundEngine.js';
import {
    PLACEHOLDER_SVG,
    flyToObject3D,
    buildLazyThumbHtml,
    observeLazyImages,
    downloadPortalICS,
    igniteQuietNoteAsStar,
    buildUniverseGlobeCards,
    renderHawkingEchoes,
    recordHawkingEcho
} from './stage1Features.js';
import { renderChapterVoiceSection, stopChapterVoicePlayback, stopVoiceRecording } from './sprint3Features.js';

let portalPhotos = [];
let pendingAvatarFile = null;
let pendingAvatarPreviewUrl = '';
let currentCommentsRenderToken = 0;
let currentNewsIndex = 0;
let currentGlobeCards = [];
let currentNewsImgToken = 0;
let currentPortalModalToken = 0;

// ============================================================================
// ПРОФИЛЬ И АВТОРИЗАЦИЯ (ЛОКАЛЬНО НА УСТРОЙСТВЕ)
// ============================================================================
export function renderAvatar(val, container) {
    if (!container) return;
    if (!val) val = '🧑‍🚀';
    const setImg = (safeUrl) => {
        container.textContent = '';
        if (!safeUrl) {
            container.textContent = '🧑‍🚀';
            return;
        }
        const img = document.createElement('img');
        img.src = safeUrl;
        img.alt = 'Аватар';
        container.appendChild(img);
    };

    if (typeof val === 'string' && isBlobRef(val)) {
        container.textContent = '🧑‍🚀';
        const reqVal = val;
        container.dataset.avatarRef = reqVal;
        resolveMediaUrl(reqVal).then((url) => {
            if (container.dataset.avatarRef !== reqVal) return;
            setImg(sanitizeImageSrc(url));
        }).catch(() => {});
        return;
    }

    delete container.dataset.avatarRef;
    if (typeof val === 'string' && (val.startsWith('data:image/') || val.startsWith('blob:') || val.startsWith('./'))) {
        setImg(sanitizeImageSrc(val));
    } else {
        container.textContent = String(val);
    }
}

export function updateUserBadge() {
    if (state.currentUser) {
        state.currentAuthor = state.currentUser.nickname || 'Пилот';
        const nameEl = document.getElementById('current-username');
        if (nameEl) nameEl.textContent = state.currentAuthor;
        renderAvatar(state.currentUser.avatar, document.getElementById('badge-avatar'));
    }
}

async function openProfileEditorModal() {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    pendingAvatarFile = null;
    if (pendingAvatarPreviewUrl) {
        try { URL.revokeObjectURL(pendingAvatarPreviewUrl); } catch (_) {}
        pendingAvatarPreviewUrl = '';
    }
    const user = state.currentUser || { nickname: 'Пилот', avatar: '🧑‍🚀' };
    const nickInp = document.getElementById('auth-nick');
    if (nickInp) nickInp.value = user.nickname || 'Пилот';
    state.selectedAuthAvatar = user.avatar || '🧑‍🚀';

    const options = modal.querySelectorAll('.avatar-option');
    options.forEach(o => o.classList.remove('selected'));
    const upOpt = document.getElementById('auth-avatar-upload');
    if (upOpt) upOpt.textContent = '📁';

    const matchedPreset = Array.from(options).find(o => o.id !== 'auth-avatar-upload' && o.dataset.val === state.selectedAuthAvatar);
    if (matchedPreset) {
        matchedPreset.classList.add('selected');
    } else if (upOpt && state.selectedAuthAvatar) {
        upOpt.classList.add('selected');
        renderAvatar(state.selectedAuthAvatar, upOpt);
    }
    modal.classList.add('open');
}

// ============================================================================
// НАВИГАЦИЯ И ПАНЕЛИ
// ============================================================================
export function closeAllPanels() {
    stopChapterVoicePlayback();
    stopVoiceRecording();
    const canvas = document.getElementById('space-canvas');
    const threeContainer = document.getElementById('three-container');
    document.getElementById('constellation-choice-modal')?.classList.remove('open');
    state.fillingDimStarId = null;
    const placeWrap = document.getElementById('placement-group-wrap');
    if (placeWrap) placeWrap.style.display = 'block';
    const queueWrap = document.getElementById('queue-header-wrap');
    if (queueWrap) queueWrap.style.display = 'flex';
    state.isPickingCoordsOnMap = false;
    document.getElementById('pick-banner')?.classList.remove('active');
    canvas?.classList.remove('picking-mode');
    threeContainer?.classList.remove('picking-mode');
    document.querySelectorAll('.screen-panel').forEach(p => p.classList.remove('open'));
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.target === 'map'));
}

export function openLabTarget(tId) {
    soundEngine?.play?.('open');
    document.querySelectorAll('.screen-panel').forEach(p => p.classList.remove('open'));
    document.getElementById(tId)?.classList.add('open');
    const titleEl = document.getElementById('panel-create-title');
    if (titleEl) titleEl.textContent = 'Создать звезду';
    state.fillingDimStarId = null;
    const placeWrap = document.getElementById('placement-group-wrap');
    if (placeWrap) placeWrap.style.display = 'block';
    const queueWrap = document.getElementById('queue-header-wrap');
    if (queueWrap) queueWrap.style.display = 'flex';
    document.getElementById('reset-queue-btn')?.click();
}

// ============================================================================
// СОЗВЕЗДИЯ (создание произвольных/шаблонных и продолжение)
// ============================================================================
export function showConstellationChoice() {
    soundEngine?.play?.('open');
    closeAllPanels();
    const nameInp = document.getElementById('constellation-name-input');
    if (nameInp) nameInp.value = '';
    document.getElementById('constellation-choice-modal')?.classList.add('open');
}

export async function startConstellationCreation(type) {
    const canvas = document.getElementById('space-canvas');
    const threeContainer = document.getElementById('three-container');
    const nameInp = document.getElementById('constellation-name-input');
    const customInputVal = nameInp ? nameInp.value.trim() : '';
    document.getElementById('constellation-choice-modal')?.classList.remove('open');
    const titleEl = document.getElementById('constellation-banner-title');
    const subEl = document.getElementById('constellation-banner-sub');
    const finishBtn = document.getElementById('btn-finish-constellation');
    state.continuingConstellationId = null;
    if (titleEl) titleEl.textContent = 'Расстановка созвездия';

    if (type === 'custom') {
        const cName = customInputVal || safePrompt('Введите название созвездия:', 'Новое созвездие');
        if (!cName || !cName.trim()) return;
        state.isCreatingConstellation = true;
        state.isTemplateConstellationPreview = false;
        state.activeTemplateKey = null;
        state.tempConstellationName = cName.trim();
        state.tempConstellationStars = [];
        if (subEl) subEl.textContent = 'Наведите сферу с кольцом под прицелом и коснитесь карты, чтобы поставить следующую звезду (минимум 2), затем нажмите «Завершить создание»';
        if (finishBtn) finishBtn.textContent = 'Завершить создание';
        document.getElementById('constellation-banner')?.classList.add('active');
        canvas?.classList.add('picking-mode');
        threeContainer?.classList.add('picking-mode');
        if (typeof state.hooks.syncTempConstellation3DFn === 'function') state.hooks.syncTempConstellation3DFn();
    } else if (type === 'template') {
        const tplKey = document.getElementById('template-select')?.value;
        const tpl = constellationTemplates[tplKey];
        if (!tpl) return;
        const cName = customInputVal || safePrompt('Введите название созвездия:', tpl.name);
        if (!cName || !cName.trim()) return;
        state.isCreatingConstellation = true;
        state.isTemplateConstellationPreview = true;
        state.activeTemplateKey = tplKey;
        state.tempConstellationName = cName.trim();
        state.tempConstellationStars = [];
        state.templatePreviewCenter = { x: state.camera.x, y: window.THREE ? -state.camera.y : state.camera.y };
        if (subEl) subEl.textContent = `Проекция созвездия «${state.tempConstellationName}»: сдвиньте карту, чтобы выбрать место, и нажмите «Утвердить созвездие»`;
        if (finishBtn) finishBtn.textContent = 'Утвердить созвездие';
        document.getElementById('constellation-banner')?.classList.add('active');
        canvas?.classList.add('picking-mode');
        threeContainer?.classList.add('picking-mode');
        if (typeof state.hooks.syncTempConstellation3DFn === 'function') state.hooks.syncTempConstellation3DFn();
    }
}

export function startConstellationContinuation(cId) {
    const canvas = document.getElementById('space-canvas');
    const threeContainer = document.getElementById('three-container');
    const c = state.constellations.find(item => item.id === cId);
    if (!c) return;
    const existingStars = (Array.isArray(c.starIds) ? c.starIds : [])
        .map(id => state.starIndex.get(id))
        .filter(Boolean);
    closeAllPanels();
    state.continuingConstellationId = c.id;
    state.isCreatingConstellation = true;
    state.isTemplateConstellationPreview = false;
    state.activeTemplateKey = null;
    state.tempConstellationName = c.title || 'Созвездие';
    state.tempConstellationStars = existingStars.map(s => ({
        x: s.x,
        y: s.y,
        z: typeof s.z === 'number' ? s.z : 0,
        existingId: s.id
    }));
    const titleEl = document.getElementById('constellation-banner-title');
    const subEl = document.getElementById('constellation-banner-sub');
    const finishBtn = document.getElementById('btn-finish-constellation');
    if (titleEl) titleEl.textContent = `Продолжение: ${state.tempConstellationName}`;
    if (subEl) subEl.textContent = `Существующих звёзд: ${existingStars.length}. Наведите сферу с кольцом и коснитесь карты, чтобы добавить звёзды в конец, затем нажмите «Сохранить звёзды»`;
    if (finishBtn) finishBtn.textContent = 'Сохранить звёзды';
    document.getElementById('constellation-banner')?.classList.add('active');
    canvas?.classList.add('picking-mode');
    threeContainer?.classList.add('picking-mode');
    if (existingStars.length > 0) {
        let cx = 0, cy = 0;
        existingStars.forEach(s => { cx += s.x; cy += s.y; });
        cx /= existingStars.length;
        cy /= existingStars.length;
        // Перелёт без приближения камеры (сохраняем текущий camera.z / camera.zoom)
        if (window.THREE && state.hooks.flyTo3DFn) {
            state.hooks.flyTo3DFn(cx, -cy, state.camera.z, STAR_ZOOM_DURATION, null);
        } else {
            startCameraFly(cx, cy, state.camera.zoom, STAR_ZOOM_DURATION, null);
        }
    }
    if (typeof state.hooks.syncTempConstellation3DFn === 'function') state.hooks.syncTempConstellation3DFn();
}

// ============================================================================
// ЗАГРУЗКА / ЗАЖИГАНИЕ ЗВЁЗД
// ============================================================================
export function setPlacementMode(mode) {
    state.placementMode = mode;
    document.getElementById('opt-place-auto')?.classList.toggle('active', mode === 'auto');
    document.getElementById('opt-place-manual')?.classList.toggle('active', mode === 'manual');
    document.getElementById('manual-coords-box')?.classList.toggle('visible', mode === 'manual');
    const label = document.getElementById('manual-coords-label');
    if (label) {
        label.textContent = state.manualCoords
            ? `Точка выбрана (X: ${Math.round(state.manualCoords.x)}, Y: ${Math.round(state.manualCoords.y)})`
            : 'Точка на карте ещё не выбрана';
    }
}

export function openFillDimStar(star) {
    soundEngine?.play?.('open');
    state.fillingDimStarId = star.id;
    const titleEl = document.getElementById('panel-create-title');
    if (titleEl) titleEl.textContent = 'Зажечь звезду созвездия';
    const stepFiles = document.getElementById('step-select-files');
    const formStep = document.getElementById('form-star-step');
    if (stepFiles) stepFiles.style.display = 'block';
    if (formStep) formStep.style.display = 'none';
    const photosInp = document.getElementById('star-photos-input');
    if (photosInp) photosInp.value = '';
    const placeWrap = document.getElementById('placement-group-wrap');
    if (placeWrap) placeWrap.style.display = 'none';
    const queueWrap = document.getElementById('queue-header-wrap');
    if (queueWrap) queueWrap.style.display = 'none';
    document.querySelectorAll('.screen-panel').forEach(p => p.classList.remove('open'));
    document.getElementById('panel-create')?.classList.add('open');
}

function openQueueStep(index) {
    state.currentQueueIndex = index;
    const total = state.uploadQueue.length;
    document.getElementById('step-select-files').style.display = 'none';
    document.getElementById('form-star-step').style.display = 'block';
    document.getElementById('queue-step-counter').textContent = `Фото ${index + 1} из ${total}`;
    const qItem = state.uploadQueue[index];
    const previewSrc = (qItem && typeof qItem === 'object') ? qItem.previewUrl : qItem;
    document.getElementById('queue-preview-img').src = sanitizeImageSrc(previewSrc) || PLACEHOLDER_SVG;
    document.getElementById('star-title').value = '';
    document.getElementById('star-text').value = '';
    const starDateInput = document.getElementById('star-date');
    if (!starDateInput.value) starDateInput.value = new Date().toISOString().slice(0, 10);
    const submitBtn = document.getElementById('queue-submit-btn');
    if (!state.fillingDimStarId) {
        state.manualCoords = null;
        setPlacementMode('auto');
        submitBtn.textContent = (index + 1 < total)
            ? `Далее (к фото ${index + 2} из ${total})`
            : (total > 1 ? `Зажечь все звёзды (${total})` : 'Зажечь звезду');
    } else {
        submitBtn.textContent = 'Зажечь звезду';
    }
}

function createBirthParticles(x, y) {
    const parts = [];
    for (let i = 0; i < 42; i++) {
        const ang = Math.random() * Math.PI * 2, dist = 55 + Math.random() * 90;
        parts.push({
            startX: x + Math.cos(ang) * dist,
            startY: y + Math.sin(ang) * dist,
            color: i % 2 === 0 ? '#00f0ff' : '#ff2a85',
            size: Math.random() * 2.5 + 1.2
        });
    }
    return parts;
}

// ============================================================================
// ГЛОБУС (НОВОСТИ), АРХИВ, ГЛАВА S-02, КОММЕНТАРИИ, ТИХИЙ УГОЛОК
// ============================================================================
export function renderCurrentNews() {
    if (!currentGlobeCards.length) currentGlobeCards = buildUniverseGlobeCards();
    if (currentNewsIndex >= currentGlobeCards.length) currentNewsIndex = 0;
    const news = currentGlobeCards[currentNewsIndex];
    if (!news) return;
    const badgeLabel = news.badge || 'Сводка Вселенной';
    document.getElementById('news-step-indicator').textContent = `${badgeLabel} · ${currentNewsIndex + 1} / ${currentGlobeCards.length}`;
    document.getElementById('news-card-title').textContent = news.title;
    document.getElementById('news-card-date').textContent = news.date;
    document.getElementById('news-card-text').textContent = news.text;
    const newsImgEl = document.getElementById('news-card-img');
    const imgToken = ++currentNewsImgToken;
    if (newsImgEl) {
        newsImgEl.src = PLACEHOLDER_SVG;
        if (news.img && news.img !== PLACEHOLDER_SVG) {
            resolveMediaUrl(news.img).then((url) => {
                if (imgToken !== currentNewsImgToken) return;
                newsImgEl.src = sanitizeImageSrc(url) || PLACEHOLDER_SVG;
            }).catch(() => {});
        }
    }

    const extraWrap = document.getElementById('news-card-extra-actions');
    const flyBtn = document.getElementById('news-fly-star-btn');
    if (extraWrap && flyBtn) {
        if (news.targetStar) {
            extraWrap.style.display = 'block';
            flyBtn.onclick = () => {
                document.getElementById('globe-news-modal')?.classList.remove('open');
                flyToObject3D(news.targetStar);
            };
        } else {
            extraWrap.style.display = 'none';
            flyBtn.onclick = null;
        }
    }
}

export function openGlobeNewsModal() {
    closeAllPanels();
    currentGlobeCards = buildUniverseGlobeCards();
    currentNewsIndex = 0;
    renderCurrentNews();
    const m = document.getElementById('globe-news-modal');
    if (m) {
        m.style.zIndex = '1000';
        m.classList.add('open');
    }
}

export function updateSavedNewsCounterUI() {
    const sc = document.getElementById('saved-news-count');
    const smc = document.getElementById('saved-modal-count');
    if (sc) sc.textContent = state.savedNewsRegistry.length;
    if (smc) smc.textContent = state.savedNewsRegistry.length;
}

export function renderSavedNewsList() {
    const c = document.getElementById('saved-news-list');
    if (!c) return;
    c.innerHTML = '';
    state.savedNewsRegistry.forEach(news => {
        const div = document.createElement('div');
        div.className = 'saved-news-item';
        div.innerHTML = `<div class="saved-news-info"><div class="saved-news-title">${escapeHtml(news.title || 'Новость')}</div><div class="saved-news-snippet">${escapeHtml(news.date || '')}</div></div>`;
        c.appendChild(div);
    });
}

export function renderArchive() {
    const c = document.getElementById('archive-list');
    if (!c) return;
    c.innerHTML = '';
    const vStars = state.stars.filter(s => !s.isDim).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    vStars.forEach(s => {
        const row = document.createElement('div');
        row.className = 'archive-card';
        const thumbHtml = buildLazyThumbHtml(s.photo, 'archive-thumb', s.title || 'Звезда');
        row.innerHTML = `${thumbHtml}<div class="archive-meta"><div class="archive-name">${escapeHtml(s.title || '')}</div><div class="archive-date">${escapeHtml(s.date || '')}</div><div class="archive-text">${escapeHtml(s.text || '')}</div><div style="margin-top:8px; display:flex; justify-content:flex-end;"><button type="button" class="btn-fly-star" data-fly-star="${s.id}">🧭 Прилететь</button></div></div>`;
        row.onclick = (e) => {
            if (e.target.closest('[data-fly-star]')) {
                e.stopPropagation();
                flyToObject3D(s);
                return;
            }
            if (s.type === 'nebula') {
                openNebulaCardModal(s.id);
            } else if (s.type === 'portal') {
                if (s.portalReadyAt && s.portalReadyAt > Date.now()) {
                    alert('Портал ещё закрыт! Откроется: ' + new Date(s.portalReadyAt).toLocaleString());
                } else {
                    openPortalLetterModal(s.id);
                }
            } else {
                openChapterModal(s, false);
            }
        };
        c.appendChild(row);
    });
    observeLazyImages(c);
}

export function openChapterModal(star) {
    closeAllPanels();
    state.currentChapterStar = star;
    document.getElementById('chapter-title').textContent = star.title || '';
    document.getElementById('chapter-date').textContent = star.date || '';
    document.getElementById('chapter-author').textContent = 'Автор: ' + (star.author || 'Неизвестен');
    document.getElementById('chapter-text').textContent = star.text || '';
    const imgEl = document.getElementById('chapter-img');
    if (imgEl) {
        imgEl.src = PLACEHOLDER_SVG;
        if (star.photo) {
            const targetId = star.id;
            resolveMediaUrl(star.photo).then((url) => {
                if (state.currentChapterStar?.id !== targetId) return;
                imgEl.src = sanitizeImageSrc(url) || PLACEHOLDER_SVG;
            }).catch(() => {});
        }
    }
    document.getElementById('chapter-modal').classList.add('open');
    renderChapterVoiceSection(star);
    renderComments(star.id);
}
window.renderCommentsForOpenStar = renderComments;

export async function renderComments(starId) {
    const c = document.getElementById('comments-list');
    if (!c) return;
    c.innerHTML = '';
    const token = ++currentCommentsRenderToken;
    try {
        const allComments = await dbGetAll('comments');
        if (token !== currentCommentsRenderToken) return;
        const starComments = allComments.filter(cm => cm.starId === starId).sort((a, b) => a.createdAt - b.createdAt);
        if (token !== currentCommentsRenderToken) return;
        if (starComments.length === 0) {
            c.innerHTML = '<div style="color:var(--text-muted); font-size:0.82rem; padding:8px 0;">Пока нет комментариев. Будьте первым!</div>';
            return;
        }
        starComments.forEach(cm => {
            const row = document.createElement('div');
            row.className = 'comment-item';
            row.innerHTML = `<div class="comment-avatar">💬</div><div class="comment-content"><div class="comment-header"><span class="comment-author-name">${escapeHtml(cm.author || 'Неизвестен')}</span><span>${new Date(cm.createdAt).toLocaleString()}</span></div><div class="comment-text">${escapeHtml(cm.text)}</div></div>`;
            c.appendChild(row);
        });
    } catch (err) {
        console.error('renderComments error:', err);
        c.innerHTML = '<div style="color:var(--neon-pink); font-size:0.82rem; padding:8px 0;">Не удалось загрузить комментарии.</div>';
    }
}

export function renderQuietNotes() {
    const c = document.getElementById('quiet-list');
    if (!c) return;
    c.innerHTML = '';
    state.quietNotes.forEach(n => {
        const row = document.createElement('div');
        row.className = 'note-item';
        row.innerHTML = `<div class="note-header"><span>${escapeHtml(n.date)}</span><span>${escapeHtml(n.author)}</span></div><div class="note-body">${escapeHtml(n.text)}</div><div class="note-actions" style="display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap;"><button type="button" class="btn-ignite-note" data-ignite-id="${n.id}">✨ Зажечь как звезду</button><button type="button" class="btn-gargantua-release" data-release-id="${n.id}">🕳 Отпустить в Чёрную дыру</button><button class="btn-delete" data-id="${n.id}">Удалить</button></div>`;
        row.querySelector('.btn-ignite-note').onclick = async () => {
            await igniteQuietNoteAsStar(n);
        };
        row.querySelector('.btn-gargantua-release').onclick = async () => {
            const completeRelease = async () => {
                await dbDelete('notes', n.id);
                const idx = state.quietNotes.findIndex(x => x.id === n.id);
                if (idx > -1) state.quietNotes.splice(idx, 1);
                await recordHawkingEcho();
                renderQuietNotes();
                renderLibrary();
                window.showCosmicToast?.('🕳 Мысль ушла за горизонт событий. Осталось лишь излучение Хокинга.', 'pink', 3600);
            };
            if (typeof window.playGargantuaRelease === 'function') {
                closeAllPanels();
                window.playGargantuaRelease(n.text, completeRelease);
            } else {
                await completeRelease();
            }
        };
        row.querySelector('.btn-delete').onclick = async () => {
            await dbDelete('notes', n.id);
            const idx = state.quietNotes.findIndex(x => x.id === n.id);
            if (idx > -1) state.quietNotes.splice(idx, 1);
            renderQuietNotes();
            renderLibrary();
        };
        c.appendChild(row);
    });
    renderHawkingEchoes();
}

// ============================================================================
// ПОЧТА И UI-ПУЛЬСАР
// ============================================================================
function getMailTypeIcon(type) {
    if (type === 'portal_ready' || type === 'portal') return '🌀';
    if (type === 'star_created') return '⭐';
    if (type === 'new_comment') return '💬';
    return '🔔';
}

export function startPulsarChameleon() {
    if (state.pulsarChameleonInterval) return;
    const sphere = document.querySelector('#ui-pulsar .ui-pulsar-sphere');
    if (!sphere) return;
    const chameleonColors = ['#ff2a85', '#00f0ff', '#7000ff', '#ffdd00', '#00ff70', '#ff5500'];
    state.pulsarChameleonInterval = setInterval(() => {
        const randColor = chameleonColors[Math.floor(Math.random() * chameleonColors.length)];
        sphere.style.background = `radial-gradient(circle, #ffffff 0%, ${randColor} 45%, rgba(255, 42, 133, 0.7) 80%, transparent 100%)`;
        sphere.style.boxShadow = `0 0 16px ${randColor}, 0 0 32px rgba(255, 42, 133, 0.6)`;
    }, 2000);
}

export function stopPulsarChameleon() {
    if (state.pulsarChameleonInterval) { clearInterval(state.pulsarChameleonInterval); state.pulsarChameleonInterval = null; }
    const sphere = document.querySelector('#ui-pulsar .ui-pulsar-sphere');
    if (sphere) {
        sphere.style.background = 'radial-gradient(circle, #ffffff 0%, #00f0ff 45%, rgba(255, 42, 133, 0.7) 80%, transparent 100%)';
        sphere.style.boxShadow = '0 0 16px #00f0ff, 0 0 32px rgba(255, 42, 133, 0.6)';
    }
}

export function updatePulsarChameleon() {
    if (state.notifications.some(n => (n.type === 'portal_ready' || n.type === 'portal') && !n.read)) startPulsarChameleon();
    else stopPulsarChameleon();
}

export function updatePulsarRhythm(isSomeoneOnMap = false) {
    const sphere = document.querySelector('#ui-pulsar .ui-pulsar-sphere');
    if (!sphere) return;
    sphere.classList.toggle('pulsar-fast', Boolean(isSomeoneOnMap));
}

export function updateMailSavedCounter() {
    const el = document.getElementById('mail-saved-counter');
    if (el) el.textContent = 'Сохранено: ' + state.notifications.filter(x => x.saved === true).length + ' / ' + MAIL_SAVED_LIMIT;
    const unreadEl = document.getElementById('mail-unread-counter');
    if (unreadEl) unreadEl.textContent = 'Непрочитанных: ' + state.notifications.filter(x => !x.read).length;
}

export function updateMailBadgeUI() {
    updatePulsarChameleon();
    updateMailSavedCounter();
    const unread = state.notifications.filter(n => !n.read).length;
    const b = document.getElementById('mail-unread-badge');
    if (b) {
        b.textContent = unread;
        if (unread > 0) b.classList.add('visible');
        else b.classList.remove('visible');
    }
}

function updateMailClearBtnState() {
    const btn = document.getElementById('btn-mail-clear');
    if (!btn) return;
    if (state.currentMailFilter === 'all') {
        btn.disabled = false;
        btn.title = '';
    } else {
        btn.disabled = true;
        btn.title = 'На этом табе нечего очищать. Переключитесь на «Все».';
    }
}

export function renderMailList() {
    const c = document.getElementById('mail-list');
    if (!c) return;
    c.innerHTML = '';
    const filtered = state.notifications.filter(n => {
        if (state.currentMailFilter === 'unread') return !n.read;
        if (state.currentMailFilter === 'saved') return n.saved === true;
        return true;
    });
    filtered.forEach(n => {
        const row = document.createElement('div');
        row.className = `mail-item ${n.read ? 'read' : 'unread'}${n.saved === true ? ' saved' : ''}`;
        const iconChar = getMailTypeIcon(n.type);
        row.innerHTML = `<div class="mail-item-left"><span class="mail-type-icon">${iconChar}</span><div class="mail-unread-dot"></div><div class="mail-content"><div class="mail-date">${new Date(n.createdAt).toLocaleString()}</div><div class="mail-text">${escapeHtml(n.data.text || '')}</div></div></div><div class="mail-actions-right"><button type="button" class="mail-save-btn${n.saved === true ? ' on' : ''}" title="${n.saved === true ? 'Снять сохранение' : 'Сохранить'}">${n.saved === true ? '★' : '☆'}</button><button type="button" class="mail-del-btn" title="Удалить">×</button></div>`;
        const saveBtn = row.querySelector('.mail-save-btn');
        if (saveBtn) saveBtn.onclick = async (ev) => {
            ev.stopPropagation();
            if (n.saved !== true) {
                if (state.notifications.filter(x => x.saved === true).length >= MAIL_SAVED_LIMIT) {
                    alert('Лимит сохранённых уведомлений (15) исчерпан. Снимите сохранение с другого, чтобы освободить место.');
                    return;
                }
                n.saved = true;
            } else {
                n.saved = false;
            }
            await dbPut('notifications', n);
            renderMailList();
        };
        const delBtn = row.querySelector('.mail-del-btn');
        if (delBtn) delBtn.onclick = async (ev) => {
            ev.stopPropagation();
            const confirmMsg = n.saved === true
                ? 'Удалить сохранённое уведомление? Это действие необратимо.'
                : 'Удалить это уведомление?';
            if (!confirm(confirmMsg)) return;
            await dbDelete('notifications', n.id);
            const idx = state.notifications.findIndex(x => x.id === n.id);
            if (idx !== -1) state.notifications.splice(idx, 1);
            renderMailList();
            updateMailBadgeUI();
        };
        row.onclick = async () => {
            if (!n.read) {
                n.read = true;
                await dbPut('notifications', n);
                updateMailBadgeUI();
                renderMailList();
            }
            if (n.type === 'new_comment') {
                const starObj = n.data && state.starIndex.get(n.data.targetId);
                if (starObj) { closeAllPanels(); focusStarAndOpenS02(starObj); }
            } else if (n.type === 'portal' || n.type === 'portal_ready') {
                closeAllPanels();
                if (n.data && n.data.targetId) openPortalLetterModal(n.data.targetId);
                updatePulsarChameleon();
            }
        };
        c.appendChild(row);
    });
    updateMailSavedCounter();
}

// ============================================================================
// ПОРТАЛЫ, КОМЕТА, ПРЕВЬЮ ТУМАННОСТИ, КАРТОЧКА И КОНСТРУКТОР ТУМАННОСТИ
// ============================================================================
export function showPreviewChoiceModal() {
    closeAllPanels();
    document.getElementById('object-choice-modal')?.classList.add('open');
}

export function startPreviewMode(type) {
    if (type === 'portal') return;
    if (type === 'nebula') {
        const titleInp = document.getElementById('nebula-custom-title');
        const tagInp = document.getElementById('nebula-custom-tag');
        const colorInp = document.getElementById('nebula-custom-color');
        const rawTag = (tagInp?.value || '').trim();
        const normalizedTag = rawTag ? (rawTag.startsWith('#') ? rawTag : '#' + rawTag) : '';
        let parsedColor = NEBULA_COLORS[0];
        if (colorInp && colorInp.value && /^#[0-9a-fA-F]{6}$/.test(colorInp.value)) {
            parsedColor = parseInt(colorInp.value.slice(1), 16);
        }
        state.previewMode.customTitle = (titleInp?.value || '').trim();
        state.previewMode.customTag = normalizedTag;
        state.previewMode.customColor = parsedColor;
        state.previewMode.customNebula = {
            title: state.previewMode.customTitle,
            tag: state.previewMode.customTag,
            color: state.previewMode.customColor
        };
    }
    document.getElementById('object-choice-modal')?.classList.remove('open');
    state.previewMode.active = true;
    state.previewMode.type = type;
    state.previewMode.valid = false;
    const banner = document.getElementById('preview-banner');
    if (banner) banner.style.display = 'flex';
    document.getElementById('space-canvas')?.classList.add('picking-mode');
    document.getElementById('three-container')?.classList.add('picking-mode');
    window.dispatchEvent(new Event('start-preview'));
}

export function cancelPreviewPlacement() {
    state.previewMode.active = false;
    state.previewMode.customNebula = null;
    state.previewMode.customTitle = null;
    state.previewMode.customTag = null;
    state.previewMode.customColor = null;
    const banner = document.getElementById('preview-banner');
    if (banner) banner.style.display = 'none';
    document.getElementById('space-canvas')?.classList.remove('picking-mode');
    document.getElementById('three-container')?.classList.remove('picking-mode');
    window.dispatchEvent(new Event('end-preview'));
}

export async function confirmPreviewPlacement() {
    if (!state.previewMode.valid) {
        alert('Слишком близко к другим объектам! Радиус безопасности: 120 ед.');
        return;
    }
    const objType = state.previewMode.type;
    const custom = state.previewMode.customNebula || {};
    const chosenTag = objType === 'nebula'
        ? (custom.tag || NEBULA_TAGS[Math.floor(Math.random() * NEBULA_TAGS.length)])
        : undefined;
    const chosenColor = objType === 'nebula'
        ? (typeof custom.color === 'number' ? custom.color : NEBULA_COLORS[Math.floor(Math.random() * NEBULA_COLORS.length)])
        : undefined;
    const chosenTitle = objType === 'nebula'
        ? (custom.title || `Туманность ${chosenTag}`)
        : 'Новый портал';
    const newObj = {
        id: 'obj-' + Date.now(),
        type: objType,
        x: state.previewMode.pos.x,
        y: -state.previewMode.pos.y,
        z: state.previewMode.pos.z,
        tag: chosenTag,
        color: chosenColor,
        title: chosenTitle,
        date: new Date().toISOString().slice(0, 10),
        text: objType === 'nebula' ? `Пользовательская туманность ${chosenTag}` : 'Пользовательский объект',
        author: state.currentAuthor,
        photo: '',
        createdAt: Date.now(),
        isDim: false
    };
    await dbPut('stars', newObj);
    addStar(newObj);
    soundEngine?.play?.('star');
    updateZoomLimits();
    renderArchive();
    renderLibrary();
    cancelPreviewPlacement();
}

function clearPortalPhotos() {
    for (const item of portalPhotos) {
        if (item && typeof item === 'object' && item.previewUrl && item.previewUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
        }
    }
    portalPhotos = [];
}

function renderPortalPhotos() {
    const grid = document.getElementById('portal-photos-grid');
    if (!grid) return;
    grid.innerHTML = '';
    portalPhotos.forEach((item, idx) => {
        const previewSrc = sanitizeImageSrc((item && typeof item === 'object') ? item.previewUrl : item);
        const wrap = document.createElement('div');
        wrap.className = 'portal-photo-btn';
        if (previewSrc) {
            const img = document.createElement('img');
            img.src = previewSrc;
            img.alt = 'Фото портала';
            wrap.appendChild(img);
        }
        const rm = document.createElement('div');
        rm.className = 'portal-photo-remove';
        rm.dataset.idx = String(idx);
        rm.textContent = '×';
        wrap.appendChild(rm);
        grid.appendChild(wrap);
    });
    if (portalPhotos.length < 6) {
        const addBtn = document.createElement('div');
        addBtn.className = 'portal-photo-btn';
        addBtn.textContent = '+';
        addBtn.onclick = () => document.getElementById('portal-photo-input')?.click();
        grid.appendChild(addBtn);
    }
    grid.querySelectorAll('.portal-photo-remove').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const idx = parseInt(btn.dataset.idx, 10);
            const removed = portalPhotos.splice(idx, 1)[0];
            if (removed && typeof removed === 'object' && removed.previewUrl && removed.previewUrl.startsWith('blob:')) {
                try { URL.revokeObjectURL(removed.previewUrl); } catch (_) {}
            }
            renderPortalPhotos();
        };
    });
}

export function openPortalLetterModal(id) {
    const star = state.starIndex.get(id);
    if (!star) return;
    state.currentPortalId = id;
    document.getElementById('portal-letter-text').textContent = star.text || '';
    const pContainer = document.getElementById('portal-letter-photos');
    pContainer.innerHTML = '';
    const token = ++currentPortalModalToken;
    if (star.photos && star.photos.length > 0) {
        pContainer.style.display = 'flex';
        star.photos.forEach(ref => {
            const img = document.createElement('img');
            img.src = PLACEHOLDER_SVG;
            img.style.height = '120px';
            img.style.borderRadius = '8px';
            img.style.objectFit = 'cover';
            pContainer.appendChild(img);
            resolveMediaUrl(ref).then((url) => {
                if (token !== currentPortalModalToken) return;
                img.src = sanitizeImageSrc(url) || PLACEHOLDER_SVG;
            }).catch(() => {});
        });
    } else {
        pContainer.style.display = 'none';
    }
    document.getElementById('portal-letter-modal')?.classList.add('open');
}

async function markPortalNotificationsRead(portalId) {
    const relatedNotifs = state.notifications.filter(
        n => (n.type === 'portal_ready' || n.type === 'portal') && n.data && n.data.targetId === portalId && !n.read
    );
    for (const n of relatedNotifs) {
        n.read = true;
        await dbPut('notifications', n);
    }
    updateMailBadgeUI();
    renderMailList();
    updatePulsarChameleon();
}

async function handleClosePortalLetter() {
    // Просто закрываем окно без молчаливого скрытия портала с карты
    document.getElementById('portal-letter-modal')?.classList.remove('open');
}

async function handlePortalToStar() {
    const portalId = state.currentPortalId;
    document.getElementById('portal-letter-modal')?.classList.remove('open');
    if (!portalId) return;
    const p = state.starIndex.get(portalId);
    if (!p) return;

    const newZ = randomZCoord();
    const ang = Math.random() * Math.PI * 2;
    const dist = 55 + Math.random() * 70;
    const adjusted = applyExclusionRadius(
        (p.x || 0) + Math.cos(ang) * dist,
        (p.y || 0) + Math.sin(ang) * dist,
        newZ,
        state.stars
    );
    const firstPhoto = (Array.isArray(p.photos) && p.photos.length > 0) ? p.photos[0] : '';
    const newStar = {
        id: 'star-from-portal-' + Date.now(),
        x: adjusted.x,
        y: adjusted.y,
        z: newZ,
        title: p.title ? `Из портала: ${p.title}` : 'Письмо из Портала',
        date: p.date || new Date().toISOString().slice(0, 10),
        text: p.text || '',
        author: p.author || state.currentAuthor,
        photo: firstPhoto,
        importance: 2,
        createdAt: Date.now(),
        isDim: false
    };
    await dbPut('stars', newStar);
    addStar({ ...newStar, radius: BASE_STAR_RADIUS, birthProgress: 0, birthParticles: createBirthParticles(newStar.x, newStar.y) });

    p.portalRead = true;
    p.portalHidden = true;
    await dbPut('stars', p);
    await markPortalNotificationsRead(portalId);

    soundEngine?.play?.('star');
    if (typeof state.hooks.sync3DStarsFn === 'function') state.hooks.sync3DStarsFn();
    updateZoomLimits();
    renderArchive();
    renderLibrary();
    flyToObject3D(newStar);
    window.showCosmicToast?.('⭐ Письмо из Портала превращено в звезду!', 'cyan');
}

async function handlePortalSnooze() {
    const portalId = state.currentPortalId;
    document.getElementById('portal-letter-modal')?.classList.remove('open');
    if (!portalId) return;
    const p = state.starIndex.get(portalId);
    if (!p) return;

    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    p.portalReadyAt = Date.now() + SEVEN_DAYS_MS;
    p.portalNotified = false;
    p.portalRead = false;
    p.portalHidden = false;
    await dbPut('stars', p);
    await markPortalNotificationsRead(portalId);

    soundEngine?.play?.('portal');
    if (typeof state.hooks.sync3DStarsFn === 'function') state.hooks.sync3DStarsFn();
    renderLibrary();
    window.showCosmicToast?.('⏳ Портал отложен на +7 дней', 'cyan');
}

async function handlePortalArchive() {
    const portalId = state.currentPortalId;
    document.getElementById('portal-letter-modal')?.classList.remove('open');
    if (!portalId) return;
    const p = state.starIndex.get(portalId);
    if (!p) return;

    p.portalRead = true;
    p.portalHidden = true;
    await dbPut('stars', p);
    await markPortalNotificationsRead(portalId);

    if (typeof state.hooks.sync3DStarsFn === 'function') state.hooks.sync3DStarsFn();
    renderLibrary();
    window.showCosmicToast?.('📦 Портал перемещён в архив (доступен в Библиотеке)', 'cyan');
}

function renderCometWishesModal() {
    const listEl = document.getElementById('comet-wishes-list');
    const inputEl = document.getElementById('comet-wish-input');
    const submitBtn = document.getElementById('comet-wish-submit');
    const statusEl = document.getElementById('comet-wish-status');
    const countEl = document.getElementById('comet-wish-char-count');
    if (!listEl) return;

    const alreadyWished = hasUserWishedToday();
    if (inputEl && submitBtn && statusEl) {
        if (alreadyWished) {
            inputEl.disabled = true; submitBtn.disabled = true; submitBtn.style.opacity = '0.5';
            statusEl.style.display = 'block';
            statusEl.textContent = 'Вы уже загадали желание в эти сутки. Сброс лимита — в 03:00 МСК.';
        } else {
            inputEl.disabled = false; submitBtn.disabled = false; submitBtn.style.opacity = '1';
            statusEl.style.display = 'none'; statusEl.textContent = '';
        }
    }
    if (countEl && inputEl) countEl.textContent = `${inputEl.value.length} / 140`;

    listEl.innerHTML = '';
    if (state.cometWishes.length === 0) {
        listEl.innerHTML = '<div class="empty-hint">Пока нет желаний на этой комете. Загадайте первым!</div>';
        return;
    }
    state.cometWishes.forEach(w => {
        const card = document.createElement('div');
        card.style.cssText = 'padding: 10px 14px; border-radius: 12px; background: rgba(0, 240, 255, 0.07); border: 1px solid rgba(0, 240, 255, 0.35); box-shadow: inset 0 0 12px rgba(255, 42, 133, 0.12); display: flex; flex-direction: column; gap: 4px;';
        card.innerHTML = `
            <div style="font-size: 0.8rem; font-weight: 700; color: #00f0ff; text-shadow: 0 0 8px rgba(0, 240, 255, 0.5);">${escapeHtml(w.author || 'Путник')}</div>
            <div style="font-size: 0.92rem; color: #e2ebff; word-break: break-word; line-height: 1.4;">${escapeHtml(w.text || '')}</div>
        `;
        listEl.appendChild(card);
    });
}

export async function openCometWishModal() {
    if (!state.cometActive) return;
    await loadCometWishesState();
    renderCometWishesModal();
    document.getElementById('comet-wish-modal')?.classList.add('open');
}

export function openNebulaCardModal(nebulaId) {
    const nebula = state.starIndex.get(nebulaId);
    if (!nebula) return;
    const tagStr = nebula.tag || '';
    document.getElementById('nebula-card-title').textContent = tagStr ? `Туманность ${tagStr}` : (nebula.title || 'Туманность');
    const tagWrap = document.getElementById('nebula-card-tag-wrap');
    const tagBadge = document.getElementById('nebula-card-tag');
    if (tagStr) { tagBadge.textContent = tagStr; tagWrap.style.display = 'block'; }
    else { tagWrap.style.display = 'none'; }
    const listContainer = document.getElementById('nebula-card-stars');
    listContainer.innerHTML = '';
    const childStars = state.stars.filter(s => s.nebulaId === nebulaId && !s.isDim);
    const unbindBtn = document.getElementById('unbind-nebula-stars-btn');
    const constrBtn = document.getElementById('open-nebula-constructor-btn');
    if (childStars.length === 0) {
        listContainer.innerHTML = '<div class="empty-hint">В этой туманности пока нет звёзд</div>';
        if (unbindBtn) unbindBtn.style.display = 'none';
        if (constrBtn) constrBtn.style.display = 'none';
    } else {
        if (constrBtn) { constrBtn.style.display = 'block'; constrBtn.onclick = () => openNebulaConstructor(nebulaId); }
        if (unbindBtn) {
            unbindBtn.style.display = 'block';
            unbindBtn.onclick = async () => {
                if (!confirm('Отвязать все звёзды от этой туманности? Звёзды останутся.')) return;
                for (const star of childStars) {
                    star.nebulaId = undefined;
                    await dbPut('stars', star);
                }
                if (typeof state.hooks.sync3DStarsFn === 'function') state.hooks.sync3DStarsFn();
                renderLibrary();
                openNebulaCardModal(nebulaId);
            };
        }
        childStars.forEach(star => {
            const item = document.createElement('div');
            item.className = 'saved-news-item';
            item.style.cursor = 'pointer';
            item.innerHTML = `<div class="saved-news-info"><div class="saved-news-title" style="color:var(--neon-cyan);">★ ${escapeHtml(star.title || 'Звезда')}</div><div class="saved-news-snippet">${escapeHtml(star.date || '')} · ${escapeHtml(star.author || '')}</div></div>`;
            item.addEventListener('click', () => {
                document.getElementById('nebula-card-modal')?.classList.remove('open');
                openChapterModal(star, false);
            });
            listContainer.appendChild(item);
        });
    }
    document.getElementById('nebula-card-modal')?.classList.add('open');
}

// Конструктор туманности
let constructorNebulaId = null;
let constructorRAF = null;
let constructorStars = [];
let cWidth = 0, cHeight = 0, cZoom = 1, cCamX = 0, cCamY = 0;
let cIsDragging = false, cDragTarget = null;

function resizeConstructor() {
    const cCanvas = document.getElementById('nebula-constructor-canvas');
    if (!cCanvas) return;
    const cCtx = cCanvas.getContext('2d');
    cWidth = window.innerWidth; cHeight = window.innerHeight - 60;
    cCanvas.width = cWidth * window.devicePixelRatio; cCanvas.height = cHeight * window.devicePixelRatio;
    cCtx.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
}

function renderConstructor() {
    if (!constructorNebulaId) return;
    const cCanvas = document.getElementById('nebula-constructor-canvas');
    if (!cCanvas) return;
    const cCtx = cCanvas.getContext('2d');
    const neb = state.starIndex.get(constructorNebulaId);
    if (!neb) return;
    cCtx.fillStyle = '#050511'; cCtx.fillRect(0, 0, cWidth, cHeight);
    cCtx.save();
    cCtx.translate(cWidth / 2, cHeight / 2); cCtx.scale(cZoom, cZoom); cCtx.translate(-cCamX, -cCamY);

    const attachedCount = state.stars.filter(st => st.nebulaId === neb.id && !st.isDim).length;
    const expandFactor = 1 + Math.min(1, Math.max(0, (attachedCount - NEBULA_EXPAND_THRESHOLD)) * NEBULA_EXPAND_STEP / 320);
    const rad = 160 * expandFactor;
    const grad = cCtx.createRadialGradient(neb.x, neb.y, 10, neb.x, neb.y, rad);
    const hexColor = (typeof neb.color === 'number') ? '#' + (neb.color & 0xffffff).toString(16).padStart(6, '0') : '#00f0ff';
    grad.addColorStop(0, hexColor); grad.addColorStop(1, 'rgba(5, 5, 17, 0)');
    cCtx.fillStyle = grad; cCtx.globalAlpha = 0.3;
    cCtx.beginPath(); cCtx.arc(neb.x, neb.y, rad, 0, Math.PI * 2); cCtx.fill();
    cCtx.strokeStyle = hexColor; cCtx.lineWidth = 1; cCtx.globalAlpha = 0.5;
    cCtx.beginPath(); cCtx.arc(neb.x, neb.y, rad, 0, Math.PI * 2); cCtx.stroke();

    cCtx.globalAlpha = 1;
    constructorStars.forEach(s => {
        cCtx.fillStyle = '#ffffff';
        cCtx.beginPath(); cCtx.arc(s.x, s.y, 6, 0, Math.PI * 2); cCtx.fill();
        cCtx.font = '12px sans-serif'; cCtx.textAlign = 'center';
        cCtx.fillStyle = '#e2ebff';
        cCtx.fillText(s.title ? s.title.slice(0, 10) : 'Звезда', s.x, s.y + 16);
    });

    cCtx.restore();
    constructorRAF = requestAnimationFrame(renderConstructor);
}

export function openNebulaConstructor(nebId) {
    const neb = state.starIndex.get(nebId);
    if (!neb) return;
    if (constructorRAF) {
        cancelAnimationFrame(constructorRAF);
        constructorRAF = null;
    }
    document.getElementById('nebula-card-modal')?.classList.remove('open');
    closeAllPanels();
    constructorNebulaId = nebId;
    constructorStars = state.stars.filter(s => s.nebulaId === nebId && !s.isDim);
    document.getElementById('nebula-constructor-title').textContent = `Редактор: ${neb.title || 'Туманность'}`;
    document.getElementById('panel-nebula-constructor')?.classList.add('open');
    cCamX = neb.x; cCamY = neb.y;
    const attachedCount = constructorStars.length;
    const expandFactor = 1 + Math.min(1, Math.max(0, (attachedCount - NEBULA_EXPAND_THRESHOLD)) * NEBULA_EXPAND_STEP / 320);
    const rad = 160 * expandFactor;
    window.addEventListener('resize', resizeConstructor);
    resizeConstructor();
    cZoom = Math.max(0.2, Math.min(2, Math.min(cWidth, cHeight) / (rad * 2.5)));
    renderConstructor();
}

// ============================================================================
// БИБЛИОТЕКА
// ============================================================================
export function renderLibrary() {
    const c = document.getElementById('lib-results-container');
    if (!c) return;

    if (state.currentLibraryView === 'constellations') {
        c.innerHTML = '';
        if (state.constellations.length === 0) { c.innerHTML = '<div class="empty-hint">Созвездий пока нет</div>'; return; }
        const wrap = document.createElement('div'); wrap.className = 'lib-list-view';
        state.constellations.forEach(cItem => {
            const row = document.createElement('div');
            row.className = 'lib-list-item type-star';
            row.innerHTML = `<div class="lib-list-thumb" style="font-size:1.5rem">🌌</div><div class="lib-list-body"><div class="lib-item-header"><span class="lib-type-badge star">Созвездие</span></div><div class="archive-name" style="font-size:0.95rem;">${escapeHtml(cItem.title)}</div><div class="archive-text">Звёзд: ${cItem.starIds.length} · Автор: ${escapeHtml(cItem.author)}</div></div><div style="display:flex; gap:8px; align-items:center; margin-left:10px; flex-shrink:0; flex-wrap:wrap;"><button type="button" class="btn-fly-star" data-melody-const="${cItem.id}">🎵 Мелодия</button><button type="button" class="btn-secondary" data-gift-const="${cItem.id}">🎁 Подарить</button><button type="button" class="btn-secondary" data-extend-const="${cItem.id}">Добавить звёзды</button><button type="button" class="btn-delete" data-delete-const="${cItem.id}" style="margin:0;">Удалить</button></div>`;
            row.addEventListener('click', (e) => {
                const melodyBtn = e.target.closest('[data-melody-const]');
                const giftBtn = e.target.closest('[data-gift-const]');
                const extendBtn = e.target.closest('[data-extend-const]');
                const delBtn = e.target.closest('[data-delete-const]');
                if (melodyBtn) {
                    e.stopPropagation();
                    const starsList = (cItem.starIds || []).map(id => state.starIndex.get(id)).filter(Boolean);
                    if (typeof soundEngine?.playConstellationMelody === 'function') {
                        soundEngine.playConstellationMelody(starsList);
                    } else {
                        soundEngine?.play?.('star');
                    }
                    window.showCosmicToast?.(`🎵 Звучит мелодия созвездия «${cItem.title || 'Созвездие'}»`, 'cyan', 2800);
                }
                else if (giftBtn) { e.stopPropagation(); window.openGiftModal?.(cItem.id); }
                else if (extendBtn) { e.stopPropagation(); startConstellationContinuation(cItem.id); }
                else if (delBtn) { e.stopPropagation(); deleteConstellation(cItem.id); }
                else {
                    let cx = 0, cy = 0, count = 0;
                    (cItem.starIds || []).forEach(id => { const s = state.starIndex.get(id); if (s) { cx += s.x; cy += s.y; count++; } });
                    if (count > 0) { closeAllPanels(); startCameraFly(cx / count, cy / count, Math.max(state.camera.zoom, 1.5), STAR_ZOOM_DURATION, null); }
                }
            });
            wrap.appendChild(row);
        });
        c.appendChild(wrap);
        return;
    }

    const vStars = state.stars.filter(s => !s.isDim && (state.currentLibraryFilter === 'all' || (s.type || 'star') === state.currentLibraryFilter));
    const allActiveStars = state.stars.filter(s => !s.isDim);
    const elStars = document.getElementById('lib-count-stars');
    const elNotes = document.getElementById('lib-count-notes');
    const elTotal = document.getElementById('lib-count-total');
    if (elStars) elStars.textContent = allActiveStars.length;
    if (elNotes) elNotes.textContent = state.quietNotes.length;
    if (elTotal) elTotal.textContent = allActiveStars.length + state.quietNotes.length;

    const q = (document.getElementById('lib-search-input')?.value || '').trim().toLowerCase();
    const notesToShow = (state.currentLibraryFilter === 'all' || state.currentLibraryFilter === 'note')
        ? state.quietNotes.filter(n => !q || (n.text || '').toLowerCase().includes(q)).map(n => ({
            type: 'note',
            data: n,
            t: n.createdAt || 0,
            imp: 0,
            dateKey: n.date || ''
        }))
        : [];

    const combined = [
        ...vStars.filter(s => !q || (s.text || '').toLowerCase().includes(q) || (s.title || '').toLowerCase().includes(q) || (s.tag || '').toLowerCase().includes(q)).map(s => ({
            type: s.type || 'star',
            data: s,
            t: s.createdAt || 0,
            imp: Number(s.importance) || 1,
            dateKey: s.date || ''
        })),
        ...notesToShow
    ];

    if (state.currentLibraryView === 'importance') {
        combined.sort((a, b) => (b.imp - a.imp) || b.dateKey.localeCompare(a.dateKey) || (b.t - a.t));
    } else {
        combined.sort((a, b) => b.t - a.t);
    }

    c.innerHTML = '';
    if (combined.length === 0) { c.innerHTML = '<div class="empty-hint">Ничего не найдено</div>'; return; }

    const isList = state.currentLibraryView === 'list' || state.currentLibraryView === 'importance';
    const wrap = document.createElement('div'); wrap.className = isList ? 'lib-list-view' : 'lib-grid-view';

    combined.forEach(entry => {
        const row = document.createElement('div');
        if (entry.type !== 'note') {
            const typeLabels = { star: 'Звезда', nebula: 'Туманность', portal: 'Портал' };
            let locType = typeLabels[entry.type] || 'Звезда';
            if (entry.type === 'portal' && entry.data.portalRead) locType += ' (Прочитано)';
            const isNebula = entry.type === 'nebula';
            const tagBadge = (isNebula && entry.data.tag) ? `<span class="lib-type-badge note" style="text-transform:none;">${escapeHtml(entry.data.tag)}</span>` : '';
            const impVal = Number(entry.data.importance) || 1;
            const impLabels = { 3: '🌟 Знаковая', 2: '✦ Важная', 1: '· Обычная' };
            const impBadge = (entry.type === 'star' && (state.currentLibraryView === 'importance' || impVal >= 2))
                ? `<span class="importance-badge imp-${impVal}">${impLabels[impVal] || '· Обычная'}</span>`
                : '';
            const expandNebulaBtn = isNebula ? `<button type="button" class="btn-small" data-expand-nebula="${entry.data.id}" style="margin-top:6px;">Развернуть звёзды</button><div class="nebula-stars-sublist" id="nebula-sublist-${entry.data.id}" style="display:none; margin-top:8px; padding:8px; background:rgba(0,240,255,0.06); border:1px solid rgba(0,240,255,0.2); border-radius:8px; font-size:0.8rem;"></div>` : '';
            const flyBtn = `<button type="button" class="btn-fly-star" data-fly-star="${entry.data.id}">🧭 Прилететь</button>`;
            const delBtn = entry.data.constellationId
                ? `<button class="btn-delete" data-delete-const="${entry.data.constellationId}">Удалить созвездие</button>`
                : (isNebula ? '' : `<button class="btn-delete" data-delete-star="${entry.data.id}">Удалить</button>`);
            if (isList) {
                row.className = 'lib-list-item type-star';
                const thumbHtml = buildLazyThumbHtml(entry.data.photo, 'lib-list-thumb', entry.data.title || 'Звезда');
                row.innerHTML = `${thumbHtml}<div class="lib-list-body"><div class="lib-item-header"><span class="lib-type-badge star">${locType}</span>${impBadge}${tagBadge}<span class="archive-date" style="margin:0;">${escapeHtml(entry.data.date || '')}</span></div><div class="archive-name" style="font-size:0.95rem;">${escapeHtml(entry.data.title || '')}</div><div class="archive-text">${escapeHtml(entry.data.text || '')}</div>${expandNebulaBtn}</div><div style="display:flex; flex-direction:column; gap:6px; align-items:flex-end; justify-content:center; margin-left:10px; flex-shrink:0;">${flyBtn}${delBtn}</div>`;
            } else {
                row.className = 'archive-card';
                const thumbHtml = buildLazyThumbHtml(entry.data.photo, 'archive-thumb', entry.data.title || 'Звезда');
                row.innerHTML = `${thumbHtml}<div class="archive-meta"><div class="lib-item-header"><span class="lib-type-badge star">${locType}</span>${impBadge}${tagBadge}<span class="archive-date" style="margin:0;">${escapeHtml(entry.data.date || '')}</span></div><div class="archive-name">${escapeHtml(entry.data.title || '')}</div><div class="archive-text">${escapeHtml(entry.data.text || '')}</div><div class="archive-author">Автор: ${escapeHtml(entry.data.author || '')}</div>${expandNebulaBtn}<div style="display:flex; gap:8px; justify-content:flex-end; align-items:center; margin-top:8px; flex-wrap:wrap;">${flyBtn}${delBtn}</div></div>`;
            }
            row.querySelectorAll('[data-fly-star]').forEach(btn => {
                btn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); flyToObject3D(entry.data); });
            });
            row.querySelectorAll('[data-delete-star]').forEach(btn => {
                btn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); deleteStar(entry.data.id); });
            });
            row.querySelectorAll('[data-delete-const]').forEach(btn => {
                btn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); deleteConstellation(entry.data.constellationId); });
            });
            row.addEventListener('click', (e) => {
                const btnFly = e.target.closest('[data-fly-star]');
                const btnDelStar = e.target.closest('[data-delete-star]');
                const btnDelConst = e.target.closest('[data-delete-const]');
                const btnExpandNeb = e.target.closest('[data-expand-nebula]');
                const clickedSubStar = e.target.closest('[data-substar-id]');
                if (btnFly) { e.stopPropagation(); flyToObject3D(entry.data); }
                else if (btnDelStar) { e.stopPropagation(); deleteStar(entry.data.id); }
                else if (btnDelConst) { e.stopPropagation(); deleteConstellation(entry.data.constellationId); }
                else if (clickedSubStar) {
                    e.stopPropagation();
                    const targetStar = state.starIndex.get(clickedSubStar.dataset.substarId);
                    if (targetStar) openChapterModal(targetStar, false);
                } else if (btnExpandNeb) {
                    e.stopPropagation();
                    const nebId = btnExpandNeb.dataset.expandNebula;
                    const subBox = row.querySelector(`#nebula-sublist-${nebId}`);
                    if (!subBox) return;
                    if (subBox.style.display === 'none') {
                        const childStars = state.stars.filter(st => !st.isDim && st.nebulaId === nebId);
                        subBox.innerHTML = childStars.length === 0
                            ? '<div style="color:var(--text-muted);">В этой туманности пока нет звёзд</div>'
                            : childStars.map(st => `<div data-substar-id="${st.id}" style="padding:4px 6px; border-bottom:1px solid rgba(255,255,255,0.06); cursor:pointer; color:var(--neon-cyan);">★ ${escapeHtml(st.title || 'Звезда')} <span style="color:var(--text-muted); font-size:0.74rem;">(${escapeHtml(st.date || '')})</span></div>`).join('');
                        subBox.style.display = 'block';
                        btnExpandNeb.textContent = 'Свернуть звёзды';
                    } else {
                        subBox.style.display = 'none';
                        btnExpandNeb.textContent = 'Развернуть звёзды';
                    }
                } else {
                    if (entry.type === 'nebula') {
                        openNebulaCardModal(entry.data.id);
                    } else if (entry.type === 'portal') {
                        if (entry.data.portalReadyAt && entry.data.portalReadyAt > Date.now()) {
                            alert('Портал ещё закрыт! Откроется: ' + new Date(entry.data.portalReadyAt).toLocaleString());
                        } else {
                            openPortalLetterModal(entry.data.id);
                        }
                    } else {
                        openChapterModal(entry.data, false);
                    }
                }
            });
        } else {
            if (isList) {
                row.className = 'lib-list-item type-note';
                row.innerHTML = `<div class="lib-list-thumb">Тихий уголок</div><div class="lib-list-body"><div class="lib-item-header"><span class="lib-type-badge note">Заметка</span><span class="archive-date" style="margin:0;">${escapeHtml(entry.data.date)}</span></div><div class="archive-text">${escapeHtml(entry.data.text)}</div></div>`;
            } else {
                row.className = 'archive-card';
                row.innerHTML = `<div class="lib-note-card-Visual">Заметка</div><div class="archive-meta"><div class="lib-item-header"><span class="lib-type-badge note">Тихий уголок</span><span class="archive-date" style="margin:0;">${escapeHtml(entry.data.date)}</span></div><div class="archive-text">${escapeHtml(entry.data.text)}</div><div class="archive-author">Автор: ${escapeHtml(entry.data.author)}</div></div>`;
            }
            row.addEventListener('click', () => {
                document.querySelectorAll('.screen-panel').forEach(p => p.classList.remove('open'));
                document.getElementById('panel-quiet')?.classList.add('open');
            });
        }
        wrap.appendChild(row);
    });
    c.appendChild(wrap);
    observeLazyImages(c);
}

// ============================================================================
// ПРИВЯЗКА ВСЕХ UI-СЛУШАТЕЛЕЙ И ИНИЦИАЛИЗАЦИЯ
// ============================================================================
export function setupIteration74UI() {
    const uiPulsar = document.getElementById('ui-pulsar');
    if (uiPulsar && !uiPulsar.querySelector('.ui-pulsar-sphere')) {
        const sphere = document.createElement('div');
        sphere.className = 'ui-pulsar-sphere pulsar-active';
        sphere.style.cssText = 'width: 100%; height: 100%; border-radius: 50%; background: radial-gradient(circle, #ffffff 0%, #00f0ff 45%, rgba(255, 42, 133, 0.7) 80%, transparent 100%); box-shadow: 0 0 16px #00f0ff, 0 0 32px rgba(255, 42, 133, 0.6);';
        uiPulsar.appendChild(sphere);
        updatePulsarRhythm(false);
        updatePulsarChameleon();
    }

    const labGrid = document.querySelector('.lab-grid');
    if (labGrid && !document.getElementById('tile-create-portal')) {
        const portalTile = document.createElement('div');
        portalTile.className = 'lab-tile';
        portalTile.id = 'tile-create-portal';
        portalTile.onclick = () => {
            soundEngine?.play?.('open');
            closeAllPanels();
            clearPortalPhotos();
            renderPortalPhotos();
            document.getElementById('form-portal')?.reset();
            document.getElementById('panel-create-portal')?.classList.add('open');
        };
        portalTile.innerHTML = `<div class="lab-tile-icon">🌀</div><div class="lab-tile-title">Создать Портал</div><div class="lab-tile-subtitle">Капсула времени</div>`;
        labGrid.insertBefore(portalTile, labGrid.children[1]);
    }

    if (labGrid && !document.getElementById('tile-place-object')) {
        const previewTile = document.createElement('div');
        previewTile.className = 'lab-tile';
        previewTile.id = 'tile-place-object';
        previewTile.onclick = () => showPreviewChoiceModal();
        previewTile.innerHTML = `
            <div class="lab-tile-icon">📦</div>
            <div class="lab-tile-title">Разместить объект</div>
            <div class="lab-tile-subtitle">Туманность</div>
        `;
        labGrid.insertBefore(previewTile, labGrid.children[3] || null);
    }

    const libControls = document.querySelector('.lib-controls-row');
    if (libControls && !libControls.querySelector('[data-filter="nebula"]')) {
        const filterBar = document.createElement('div');
        filterBar.className = 'lib-view-tabs';
        filterBar.style.marginBottom = '10px';
        filterBar.innerHTML = `
            <button type="button" class="lib-tab-btn active" data-filter="all">Все</button>
            <button type="button" class="lib-tab-btn" data-filter="star">Звёзды</button>
            <button type="button" class="lib-tab-btn" data-filter="nebula">Туманности</button>
            <button type="button" class="lib-tab-btn" data-filter="portal">Порталы</button>
        `;
        libControls.insertBefore(filterBar, libControls.firstChild);
        filterBar.querySelectorAll('.lib-tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                soundEngine?.play?.('click');
                filterBar.querySelectorAll('.lib-tab-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                state.currentLibraryFilter = btn.dataset.filter;
                renderLibrary();
            });
        });
    }

    if (!document.getElementById('preview-banner')) {
        const previewBanner = document.createElement('div');
        previewBanner.id = 'preview-banner';
        previewBanner.style.cssText = 'position: fixed; bottom: 85px; left: 50%; transform: translateX(-50%); z-index: 40; background: rgba(20, 11, 46, 0.95); border: 1px solid var(--neon-cyan); padding: 12px 18px; border-radius: 14px; display: none; flex-direction: column; align-items: center; gap: 12px; backdrop-filter: blur(10px); box-shadow: 0 0 30px rgba(0, 240, 255, 0.4); text-align: center;';
        previewBanner.innerHTML = `
            <div style="font-size: 0.88rem; font-weight: 600; color: #fff;">Режим размещения</div>
            <div id="preview-status" style="font-size: 0.8rem; color: var(--neon-cyan);">Выберите место на карте (наведите камеру)</div>
            <div style="display: flex; gap: 10px; margin-top: 4px;">
                <button class="btn-primary" id="btn-preview-confirm">Утвердить</button>
                <button class="btn-secondary" id="btn-preview-cancel">Отмена</button>
            </div>
        `;
        document.body.appendChild(previewBanner);
        document.getElementById('btn-preview-confirm').onclick = confirmPreviewPlacement;
        document.getElementById('btn-preview-cancel').onclick = cancelPreviewPlacement;
    }

    if (!document.getElementById('object-choice-modal')) {
        const choiceModal = document.createElement('div');
        choiceModal.id = 'object-choice-modal';
        choiceModal.className = 'globe-modal-backdrop';
        const presetTagHtml = NEBULA_TAGS.slice(0, 10).map(t => `<button type="button" class="nebula-tag-chip" data-preset-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('');
        const colorSwatchesHtml = NEBULA_COLORS.map((col, idx) => {
            const hex = '#' + (col & 0xffffff).toString(16).padStart(6, '0');
            return `<button type="button" class="nebula-color-swatch${idx === 0 ? ' active' : ''}" data-preset-color="${hex}" style="background:${hex};" title="${hex}"></button>`;
        }).join('');
        choiceModal.innerHTML = `
            <div class="news-card-modal" style="max-width: 440px; width: 94vw; text-align: left; margin: 0 auto;">
                <div class="panel-title" style="margin-bottom: 14px; text-align: center;">Новая туманность</div>
                <div class="form-group">
                    <label for="nebula-custom-title">Название туманности</label>
                    <input type="text" id="nebula-custom-title" class="form-control" placeholder="Например: Тёплое лето 2026" />
                </div>
                <div class="form-group">
                    <label for="nebula-custom-tag">Тег (выберите пресет или введите свой)</label>
                    <input type="text" id="nebula-custom-tag" class="form-control" placeholder="#MyVibe" value="${escapeHtml(NEBULA_TAGS[0])}" />
                    <div class="nebula-tag-presets">${presetTagHtml}</div>
                </div>
                <div class="form-group">
                    <label for="nebula-custom-color">Цвет свечения</label>
                    <div class="nebula-color-row">
                        ${colorSwatchesHtml}
                        <input type="color" id="nebula-custom-color" value="#ff2a85" style="width:32px; height:28px; border:none; background:transparent; cursor:pointer;" title="Свой цвет" />
                    </div>
                </div>
                <div style="display:flex; gap:10px; margin-top:16px;">
                    <button type="button" class="btn-primary" style="flex:1;" onclick="startPreviewMode('nebula')">Разместить на карте</button>
                    <button type="button" class="btn-secondary" onclick="document.getElementById('object-choice-modal').classList.remove('open')">Отмена</button>
                </div>
            </div>
        `;
        document.body.appendChild(choiceModal);

        choiceModal.querySelectorAll('[data-preset-tag]').forEach(chip => {
            chip.addEventListener('click', () => {
                choiceModal.querySelectorAll('[data-preset-tag]').forEach(c => c.classList.remove('active'));
                chip.classList.add('active');
                const tagInp = document.getElementById('nebula-custom-tag');
                if (tagInp) tagInp.value = chip.dataset.presetTag;
            });
        });
        choiceModal.querySelectorAll('[data-preset-color]').forEach(sw => {
            sw.addEventListener('click', () => {
                choiceModal.querySelectorAll('[data-preset-color]').forEach(s => s.classList.remove('active'));
                sw.classList.add('active');
                const colInp = document.getElementById('nebula-custom-color');
                if (colInp) colInp.value = sw.dataset.presetColor;
            });
        });
    }

    document.getElementById('lib-search-input')?.addEventListener('input', () => renderLibrary());
    document.querySelectorAll('#lib-view-tabs .lib-tab-btn[data-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            soundEngine?.play?.('click');
            document.querySelectorAll('#lib-view-tabs .lib-tab-btn[data-view]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.currentLibraryView = btn.dataset.view;
            renderLibrary();
        });
    });
}

export function initUI() {
    // Регистрируем UI-коллбэки в state.ui
    Object.assign(state.ui, {
        renderArchive,
        renderLibrary,
        renderQuietNotes,
        renderMailList,
        updateMailBadgeUI,
        updateSavedNewsCounterUI,
        renderSavedNewsList,
        updatePulsarChameleon,
        updatePulsarRhythm,
        openChapterModal,
        openFillDimStar,
        openGlobeNewsModal,
        openPortalLetterModal,
        openCometWishModal,
        openNebulaCardModal,
        openNebulaConstructor,
        closeAllPanels,
        setPlacementMode,
        updateUserBadge
    });

    const canvas = document.getElementById('space-canvas');
    const threeContainer = document.getElementById('three-container');

    // Редактирование локального профиля (ник и аватар без пароля)
    const authModal = document.getElementById('auth-modal');
    const closeProfileModal = () => {
        authModal?.classList.remove('open');
        pendingAvatarFile = null;
        if (pendingAvatarPreviewUrl) {
            try { URL.revokeObjectURL(pendingAvatarPreviewUrl); } catch (_) {}
            pendingAvatarPreviewUrl = '';
        }
    };
    document.getElementById('auth-cancel-btn')?.addEventListener('click', closeProfileModal);
    authModal?.addEventListener('click', (e) => {
        if (e.target === authModal) closeProfileModal();
    });

    document.querySelectorAll('.avatar-option').forEach(opt => {
        opt.addEventListener('click', () => {
            if (opt.id === 'auth-avatar-upload') {
                document.getElementById('auth-avatar-file')?.click();
            } else {
                document.querySelectorAll('.avatar-option').forEach(o => o.classList.remove('selected'));
                opt.classList.add('selected');
                pendingAvatarFile = null;
                state.selectedAuthAvatar = opt.dataset.val;
            }
        });
    });
    document.getElementById('auth-avatar-file')?.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        pendingAvatarFile = f;
        if (pendingAvatarPreviewUrl) {
            try { URL.revokeObjectURL(pendingAvatarPreviewUrl); } catch (_) {}
        }
        pendingAvatarPreviewUrl = URL.createObjectURL(f);
        document.querySelectorAll('.avatar-option').forEach(o => o.classList.remove('selected'));
        const upOpt = document.getElementById('auth-avatar-upload');
        if (upOpt) {
            upOpt.classList.add('selected');
            renderAvatar(pendingAvatarPreviewUrl, upOpt);
        }
        e.target.value = '';
    });
    document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const nick = (document.getElementById('auth-nick')?.value || '').trim() || 'Пилот';
        const prevAvatar = state.currentUser?.avatar || '';
        let nextAvatar = state.selectedAuthAvatar || prevAvatar || '🧑‍🚀';
        if (pendingAvatarFile) {
            try {
                nextAvatar = await saveMediaBlob(pendingAvatarFile, 200);
                if (prevAvatar && isBlobRef(prevAvatar) && prevAvatar !== nextAvatar) {
                    await deleteMediaBlob(prevAvatar);
                }
            } catch (err) {
                console.error('Avatar save error:', err);
                nextAvatar = await readFileAsDataURL(pendingAvatarFile, 200);
            }
        } else if (prevAvatar && isBlobRef(prevAvatar) && prevAvatar !== nextAvatar) {
            await deleteMediaBlob(prevAvatar);
        }
        state.currentUser = {
            id: state.currentUser?.id || 'local-user',
            nickname: nick,
            avatar: nextAvatar,
            createdAt: state.currentUser?.createdAt || Date.now()
        };
        await dbPut('users', state.currentUser);
        await dbSetMeta('currentUserId', state.currentUser.id);
        updateUserBadge();
        closeProfileModal();
        soundEngine?.play?.('star');
        renderArchive(); renderLibrary(); renderQuietNotes();
    });

    const profileDropdown = document.getElementById('profile-dropdown');
    document.getElementById('user-badge')?.addEventListener('click', (e) => {
        e.stopPropagation();
        soundEngine?.play?.('click');
        profileDropdown?.classList.toggle('open');
    });
    window.addEventListener('click', () => profileDropdown?.classList.remove('open'));
    profileDropdown?.addEventListener('click', (e) => e.stopPropagation());
    document.getElementById('btn-edit-profile')?.addEventListener('click', () => {
        profileDropdown?.classList.remove('open');
        openProfileEditorModal();
    });
    document.getElementById('btn-clean-orphans')?.addEventListener('click', () => {
        profileDropdown?.classList.remove('open');
        cleanOrphansFromLab();
    });

    // Кнопка Домой
    document.getElementById('btn-home')?.addEventListener('click', () => {
        if (state.isPickingCoordsOnMap || state.isCreatingConstellation) return;
        soundEngine?.play?.('whoosh');
        closeAllPanels();
        state.camera.flyAnim = state.camera.savedStateBeforeStar = null;
        if (window.controls3D) window.controls3D.enabled = false;
        if (window.THREE && state.hooks.flyTo3DFn) {
            state.hooks.flyTo3DFn(0, -80, DEFAULT_3D_Z, 750, null);
        } else {
            startCameraFly(0, 0, state.MIN_ZOOM, STAR_ZOOM_DURATION, null);
        }
    });

    // Навигация и закрытие панелей
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            soundEngine?.play?.('click');
            closeAllPanels();
            btn.classList.add('active');
            if (btn.dataset.target !== 'map') document.getElementById(btn.dataset.target)?.classList.add('open');
        });
    });
    document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => {
        soundEngine?.play?.('close');
        closeAllPanels();
    }));

    // Завершение / отмена создания созвездия
    document.getElementById('btn-finish-constellation')?.addEventListener('click', async () => {
        if (state.continuingConstellationId) {
            const existingConst = state.constellations.find(item => item.id === state.continuingConstellationId);
            if (!existingConst) {
                state.continuingConstellationId = null;
                state.isCreatingConstellation = false;
                state.tempConstellationStars = [];
                document.getElementById('constellation-banner')?.classList.remove('active');
                canvas?.classList.remove('picking-mode'); threeContainer?.classList.remove('picking-mode');
                state.hooks.syncTempConstellation3DFn?.();
                return;
            }
            const newPoints = state.tempConstellationStars.filter(pt => !pt.existingId);
            if (newPoints.length === 0) { alert('Добавьте хотя бы одну новую звезду.'); return; }
            if (!Array.isArray(existingConst.starIds)) existingConst.starIds = [];
            if (!Array.isArray(existingConst.links)) existingConst.links = [];
            if (existingConst.links.length === 0 && existingConst.starIds.length >= 2) {
                for (let j = 0; j < existingConst.starIds.length - 1; j++) {
                    existingConst.links.push([existingConst.starIds[j], existingConst.starIds[j + 1]]);
                }
            }
            let prevStarId = existingConst.starIds.length > 0 ? existingConst.starIds[existingConst.starIds.length - 1] : null;
            const baseOrder = existingConst.starIds.length;
            const nowTs = Date.now();
            for (let i = 0; i < newPoints.length; i++) {
                const pt = newPoints[i];
                const sId = 'star-' + nowTs + '-' + i;
                existingConst.starIds.push(sId);
                if (prevStarId) existingConst.links.push([prevStarId, sId]);
                prevStarId = sId;
                const dimStar = { id: sId, x: pt.x, y: pt.y, z: randomZCoord(), isDim: true, constellationId: existingConst.id, order: baseOrder + i, createdAt: nowTs + i };
                await dbPut('stars', dimStar);
                addStar({ ...dimStar, radius: BASE_STAR_RADIUS, birthProgress: 1, birthParticles: [] });
            }
            await dbPut('constellations', existingConst);
            state.continuingConstellationId = null;
            state.isCreatingConstellation = false;
            state.isTemplateConstellationPreview = false;
            state.activeTemplateKey = null;
            state.tempConstellationStars = [];
            document.getElementById('constellation-banner')?.classList.remove('active');
            canvas?.classList.remove('picking-mode'); threeContainer?.classList.remove('picking-mode');
            state.hooks.syncTempConstellation3DFn?.();
            state.hooks.sync3DStarsFn?.();
            state.hooks.syncConstellations3DFn?.(true);
            updateZoomLimits(); renderArchive(); renderLibrary();
            return;
        }

        if (state.isTemplateConstellationPreview && state.activeTemplateKey) {
            const proj = computeTemplateConstellationProjection(state.activeTemplateKey, state.templatePreviewCenter.x, state.templatePreviewCenter.y);
            if (!proj || !proj.fitFound) { alert('Место занято, сдвиньте камеру'); return; }
            const tpl = proj.tpl, coordByIndex = proj.coordByIndex;
            const cId = 'const-' + Date.now();
            const newConstellation = { id: cId, title: state.tempConstellationName, author: state.currentAuthor, createdAt: Date.now(), starIds: [], links: [] };
            const resolvedIds = [], writtenIds = [];
            try {
                for (let i = 0; i < tpl.points.length; i++) {
                    const pt = tpl.points[i];
                    let sId;
                    if (pt.linkToIndex !== undefined) {
                        sId = resolvedIds[pt.linkToIndex];
                    } else {
                        const adjPt = coordByIndex.get(i);
                        sId = 'star-' + Date.now() + '-' + i;
                        newConstellation.starIds.push(sId);
                        const dimStar = { id: sId, x: adjPt.x, y: adjPt.y, z: randomZCoord(), isDim: true, constellationId: cId, order: i, createdAt: Date.now() + i, astroName: pt.name };
                        await dbPut('stars', dimStar);
                        writtenIds.push(sId);
                        addStar({ ...dimStar, radius: BASE_STAR_RADIUS, birthProgress: 1, birthParticles: [] });
                    }
                    resolvedIds.push(sId);
                    if (i > 0) newConstellation.links.push([resolvedIds[i - 1], sId]);
                }
                await dbPut('constellations', newConstellation);
                state.constellations.push(newConstellation);
                state.isCreatingConstellation = false;
                state.isTemplateConstellationPreview = false;
                state.activeTemplateKey = null;
                state.tempConstellationStars = [];
                document.getElementById('constellation-banner')?.classList.remove('active');
                canvas?.classList.remove('picking-mode'); threeContainer?.classList.remove('picking-mode');
                state.hooks.syncTempConstellation3DFn?.();
                state.hooks.sync3DStarsFn?.();
                state.hooks.syncConstellations3DFn?.(true);
                updateZoomLimits(); renderArchive(); renderLibrary();
            } catch (err) {
                for (const id of writtenIds) { try { await dbDelete('stars', id); } catch (_) {} removeStarById(id); }
                alert('Не удалось создать созвездие: ' + err.message);
                console.error(err);
            }
            return;
        }

        if (state.tempConstellationStars.length < 2) { alert('Созвездие должно состоять минимум из 2 звёзд.'); return; }
        const cId = 'const-' + Date.now();
        const newConstellation = { id: cId, title: state.tempConstellationName, author: state.currentAuthor, createdAt: Date.now(), starIds: [], links: [] };
        const resolvedIds = [];
        for (let i = 0; i < state.tempConstellationStars.length; i++) {
            const pt = state.tempConstellationStars[i];
            const sId = 'star-' + Date.now() + '-' + i;
            newConstellation.starIds.push(sId);
            resolvedIds.push(sId);
            if (i > 0) newConstellation.links.push([resolvedIds[i - 1], sId]);
            const dimStar = { id: sId, x: pt.x, y: pt.y, z: randomZCoord(), isDim: true, constellationId: cId, order: i, createdAt: Date.now() + i };
            await dbPut('stars', dimStar);
            addStar({ ...dimStar, radius: BASE_STAR_RADIUS, birthProgress: 1, birthParticles: [] });
        }
        await dbPut('constellations', newConstellation);
        state.constellations.push(newConstellation);
        state.isCreatingConstellation = false;
        state.isTemplateConstellationPreview = false;
        state.activeTemplateKey = null;
        state.tempConstellationStars = [];
        document.getElementById('constellation-banner')?.classList.remove('active');
        canvas?.classList.remove('picking-mode'); threeContainer?.classList.remove('picking-mode');
        state.hooks.syncTempConstellation3DFn?.();
        state.hooks.syncConstellations3DFn?.(true);
        updateZoomLimits(); renderArchive(); renderLibrary();
    });

    document.getElementById('btn-cancel-constellation')?.addEventListener('click', () => {
        state.continuingConstellationId = null;
        state.isCreatingConstellation = false;
        state.isTemplateConstellationPreview = false;
        state.activeTemplateKey = null;
        state.tempConstellationStars = [];
        document.getElementById('constellation-banner')?.classList.remove('active');
        canvas?.classList.remove('picking-mode'); threeContainer?.classList.remove('picking-mode');
        state.hooks.syncTempConstellation3DFn?.();
    });

    // Форма создания звезды
    const clearUploadQueue = () => {
        for (const item of state.uploadQueue) {
            if (item && typeof item === 'object' && item.previewUrl && item.previewUrl.startsWith('blob:')) {
                try { URL.revokeObjectURL(item.previewUrl); } catch (_) {}
            }
        }
        state.uploadQueue = [];
        state.completedDrafts = [];
        state.currentQueueIndex = 0;
    };
    document.getElementById('star-photos-input')?.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;
        clearUploadQueue();
        if (state.fillingDimStarId) {
            state.uploadQueue.push({ file: files[0], previewUrl: URL.createObjectURL(files[0]) });
        } else {
            for (const f of files) {
                state.uploadQueue.push({ file: f, previewUrl: URL.createObjectURL(f) });
            }
        }
        openQueueStep(0);
    });
    document.getElementById('opt-place-auto')?.addEventListener('click', () => setPlacementMode('auto'));
    document.getElementById('opt-place-manual')?.addEventListener('click', () => setPlacementMode('manual'));
    document.getElementById('pick-on-map-btn')?.addEventListener('click', () => {
        state.isPickingCoordsOnMap = true;
        document.getElementById('panel-create')?.classList.remove('open');
        document.getElementById('pick-banner')?.classList.add('active');
        canvas?.classList.add('picking-mode'); threeContainer?.classList.add('picking-mode');
    });
    document.getElementById('cancel-pick-btn')?.addEventListener('click', () => {
        state.isPickingCoordsOnMap = false;
        state.hooks.cancelManualPlacement3D?.();
        document.getElementById('pick-banner')?.classList.remove('active');
        canvas?.classList.remove('picking-mode'); threeContainer?.classList.remove('picking-mode');
        document.getElementById('panel-create')?.classList.add('open');
    });
    document.getElementById('reset-queue-btn')?.addEventListener('click', () => {
        clearUploadQueue();
        const inp = document.getElementById('star-photos-input'); if (inp) inp.value = '';
        document.getElementById('form-star-step').style.display = 'none';
        document.getElementById('step-select-files').style.display = 'block';
    });

    document.getElementById('form-star-step')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const starTitleInput = document.getElementById('star-title');
        const starDateInput = document.getElementById('star-date');
        const starTextInput = document.getElementById('star-text');
        const checkTitle = starTitleInput.value.trim();
        const checkDate = starDateInput.value.trim();
        const checkText = starTextInput.value.trim();
        if (!checkTitle || !checkDate || !checkText) {
            alert('Пожалуйста, заполните название, дату и текст воспоминания.');
            return;
        }
        if (state.fillingDimStarId) {
            const s = state.starIndex.get(state.fillingDimStarId);
            if (s) {
                if (typeof s.z !== 'number') s.z = randomZCoord();
                const dimNebId = window.THREE ? computeNebulaIdForStar(s.x, s.y, s.z) : undefined;
                if (dimNebId) {
                    const attachedCount = state.stars.filter(st => st.nebulaId === dimNebId && !st.isDim && st.id !== s.id).length + 1;
                    if (checkNebulaCollision(dimNebId, attachedCount)) {
                        alert('Невозможно зажечь звезду, расширение туманности вызовет пересечение с другими объектами');
                        return;
                    }
                }
                const firstItem = state.uploadQueue[0];
                let savedPhotoRef = '';
                if (firstItem) {
                    const src = (typeof firstItem === 'object') ? firstItem.file : firstItem;
                    savedPhotoRef = await saveMediaBlob(src, 800);
                }
                s.isDim = false;
                s.title = checkTitle; s.date = checkDate; s.text = checkText;
                s.author = state.currentAuthor; s.photo = savedPhotoRef;
                s.nebulaId = dimNebId; s.birthProgress = 0;
                s.birthParticles = createBirthParticles(s.x, s.y);
                await dbPut('stars', s);
                state.hooks.sync3DStarsFn?.();
                soundEngine?.play?.('star');
            }
            document.getElementById('reset-queue-btn')?.click();
            closeAllPanels(); renderArchive(); renderLibrary();
            return;
        }
        if (state.placementMode === 'manual' && !state.manualCoords) { alert('Укажите точку.'); return; }
        const baseCamY = window.THREE ? -state.camera.y : state.camera.y;
        const coords = state.placementMode === 'manual'
            ? { x: state.manualCoords.x, y: state.manualCoords.y }
            : {
                x: state.camera.x + Math.cos(Math.random() * Math.PI * 2) * (25 + Math.random() * (45 + state.stars.length * 8) + state.completedDrafts.length * 15),
                y: baseCamY + Math.sin(Math.random() * Math.PI * 2) * (25 + Math.random() * (45 + state.stars.length * 8) + state.completedDrafts.length * 15)
            };
        const newStarZ = randomZCoord();
        const adjusted = applyExclusionRadius(coords.x, coords.y, newStarZ, [...state.stars, ...state.completedDrafts]);
        const matchedNebulaId = window.THREE ? computeNebulaIdForStar(adjusted.x, adjusted.y, newStarZ) : undefined;
        if (matchedNebulaId) {
            const attachedCount = state.stars.filter(st => st.nebulaId === matchedNebulaId && !st.isDim).length + state.completedDrafts.filter(d => d.nebulaId === matchedNebulaId).length + 1;
            if (checkNebulaCollision(matchedNebulaId, attachedCount)) {
                alert('Невозможно добавить звезду, расширение туманности вызовет пересечение с другими объектами');
                return;
            }
        }
        state.completedDrafts.push({
            id: 'star-' + Date.now() + '-' + state.completedDrafts.length,
            x: adjusted.x, y: adjusted.y, z: newStarZ,
            nebulaId: matchedNebulaId,
            title: checkTitle, date: checkDate, text: checkText,
            author: state.currentAuthor, _photoQueueItem: state.uploadQueue[state.currentQueueIndex],
            photo: '',
            createdAt: Date.now() + state.completedDrafts.length, isDim: false
        });
        if (state.currentQueueIndex + 1 < state.uploadQueue.length) { openQueueStep(state.currentQueueIndex + 1); return; }
        for (const d of state.completedDrafts) {
            const qItem = d._photoQueueItem;
            delete d._photoQueueItem;
            if (qItem) {
                const src = (typeof qItem === 'object') ? qItem.file : qItem;
                d.photo = await saveMediaBlob(src, 800);
            }
            await dbPut('stars', d);
            addStar({ ...d, radius: BASE_STAR_RADIUS, birthProgress: 0, birthParticles: createBirthParticles(d.x, d.y) });
            await createNotification('star_created', { author: d.author, targetId: d.id, text: `Создана звезда «${(d.title || 'Без названия').slice(0, 40)}»` });
        }
        soundEngine?.play?.('star');
        updateZoomLimits();
        document.getElementById('reset-queue-btn')?.click();
        closeAllPanels(); renderArchive(); renderLibrary();
    });

    // Комментарии, Тихий уголок, Глава
    document.getElementById('comment-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('comment-input');
        const text = input.value.trim();
        if (!text || !state.currentChapterStar) return;
        const newComment = { id: 'comment-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), starId: state.currentChapterStar.id, author: state.currentAuthor, text, createdAt: Date.now() };
        await dbPut('comments', newComment);
        await createNotification('new_comment', { author: state.currentAuthor, targetId: state.currentChapterStar.id, text: `Новый комментарий от ${state.currentAuthor} к звезде «${state.currentChapterStar.title}»` });
        input.value = '';
        renderComments(state.currentChapterStar.id);
    });
    document.getElementById('close-chapter')?.addEventListener('click', () => {
        soundEngine?.play?.('close');
        document.getElementById('chapter-modal')?.classList.remove('open');
        state.currentChapterStar = null;
    });
    document.getElementById('form-quiet')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = document.getElementById('quiet-text').value.trim();
        if (!text) return;
        const n = { id: 'note-' + Date.now(), text, date: new Date().toISOString().slice(0, 10), author: state.currentAuthor, createdAt: Date.now() };
        await dbPut('notes', n);
        state.quietNotes.unshift(n);
        document.getElementById('quiet-text').value = '';
        renderQuietNotes(); renderLibrary();
    });

    // Почта
    document.querySelectorAll('#mail-filter-tabs .lib-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            soundEngine?.play?.('click');
            document.querySelectorAll('#mail-filter-tabs .lib-tab-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.currentMailFilter = btn.dataset.filter;
            updateMailClearBtnState();
            renderMailList();
        });
    });
    updateMailClearBtnState();
    document.getElementById('btn-mail-clear')?.addEventListener('click', async () => {
        if (state.currentMailFilter !== 'all') return;
        const toRemove = state.notifications.filter(n => n.read === true && n.saved !== true);
        if (toRemove.length === 0) { alert('Нет прочитанных уведомлений для очистки. Непрочитанные и сохранённые не удаляются.'); return; }
        if (!confirm(`Очистить ${toRemove.length} прочитанных уведомлений? Сохранённые останутся.`)) return;
        for (const n of toRemove) {
            await dbDelete('notifications', n.id);
            const idx = state.notifications.indexOf(n);
            if (idx !== -1) state.notifications.splice(idx, 1);
        }
        renderMailList(); updateMailBadgeUI();
    });

    // Порталы
    document.getElementById('portal-photo-input')?.addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        portalPhotos.push({ file: f, previewUrl: URL.createObjectURL(f) });
        e.target.value = '';
        renderPortalPhotos();
    });
    document.getElementById('form-portal')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const dateVal = document.getElementById('portal-date').value;
        const timeVal = document.getElementById('portal-time').value;
        const tzVal = document.getElementById('portal-timezone').value;
        const textVal = document.getElementById('portal-text').value.trim();
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(timeVal)) { alert('Неверный формат времени.'); return; }
        if (!dateVal || !timeVal || !textVal) return;

        const localString = `${dateVal}T${timeVal}:00`;
        let readyAt = 0;
        try {
            const d = new Date(localString);
            const formatter = new Intl.DateTimeFormat('en-US', { timeZone: tzVal, timeZoneName: 'shortOffset' });
            const tzPart = formatter.formatToParts(d).find(p => p.type === 'timeZoneName');
            let offsetStr = tzPart ? tzPart.value : 'GMT';
            if (offsetStr === 'GMT') offsetStr = 'GMT+0';
            const offsetMatch = offsetStr.match(/GMT([+-]\d+):?(\d*)/);
            if (!offsetMatch) readyAt = new Date(`${localString}Z`).getTime();
            else {
                const h = parseInt(offsetMatch[1], 10);
                let m = offsetMatch[2] ? parseInt(offsetMatch[2], 10) : 0;
                if (h < 0) m = -m;
                readyAt = new Date(`${localString}Z`).getTime() - (h * 60 + m) * 60000;
            }
        } catch (_) {
            readyAt = new Date(`${localString}Z`).getTime();
        }
        if (Number.isNaN(readyAt)) { alert('Ошибка даты/времени'); return; }

        const savedPhotos = [];
        for (const item of portalPhotos) {
            const src = (item && typeof item === 'object') ? item.file : item;
            if (!src) continue;
            savedPhotos.push(await saveMediaBlob(src, 800));
        }

        const newObj = {
            id: 'obj-portal-' + Date.now(),
            type: 'portal',
            x: 0, y: -115, z: 0,
            title: 'Портал ' + dateVal,
            date: dateVal,
            text: textVal,
            photos: savedPhotos,
            author: state.currentAuthor,
            createdAt: Date.now(),
            portalReadyAt: readyAt,
            portalNotified: false,
            portalRead: false,
            portalHidden: false,
            isDim: false,
            radius: BASE_STAR_RADIUS,
            birthProgress: 1
        };
        addStar(newObj);
        await dbPut('stars', newObj);
        clearPortalPhotos();
        if (document.getElementById('portal-download-ics')?.checked) {
            downloadPortalICS({ title: newObj.title, text: textVal, readyAt, dateVal });
        }
        soundEngine?.play?.('portal');
        updateZoomLimits(); closeAllPanels(); renderArchive(); renderLibrary();
    });
    document.getElementById('close-portal-letter')?.addEventListener('click', handleClosePortalLetter);
    document.getElementById('btn-portal-to-star')?.addEventListener('click', handlePortalToStar);
    document.getElementById('btn-portal-snooze')?.addEventListener('click', handlePortalSnooze);
    document.getElementById('btn-portal-archive')?.addEventListener('click', handlePortalArchive);

    // Комета (желания)
    document.getElementById('close-comet-wish')?.addEventListener('click', () => document.getElementById('comet-wish-modal')?.classList.remove('open'));
    document.getElementById('comet-wish-input')?.addEventListener('input', (e) => {
        const val = e.target.value || '';
        if (val.length > 140) e.target.value = val.slice(0, 140);
        const countEl = document.getElementById('comet-wish-char-count');
        if (countEl) countEl.textContent = `${e.target.value.length} / 140`;
    });
    document.getElementById('comet-wish-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.cometActive) {
            alert('Комета уже улетела!');
            document.getElementById('comet-wish-modal')?.classList.remove('open');
            return;
        }
        await loadCometWishesState();
        if (hasUserWishedToday()) {
            alert('Одно желание на пользователя в сутки (сброс в 03:00 МСК).');
            renderCometWishesModal();
            return;
        }
        const inputEl = document.getElementById('comet-wish-input');
        const rawText = (inputEl ? inputEl.value : '').trim().slice(0, 140);
        if (!rawText) return;
        const cycleKey = getCometMskCycleKey();
        const userKey = getCometUserKey();
        state.cometWishes.push({
            id: 'wish_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            userKey, author: getCometUserNick(), text: rawText, cycleKey, createdAt: Date.now()
        });
        state.cometWishLimits[userKey] = cycleKey;
        await dbSetMeta('cometWishes', state.cometWishes);
        await dbSetMeta('cometWishLimits', state.cometWishLimits);
        if (inputEl) inputEl.value = '';
        soundEngine?.play?.('comet');
        renderCometWishesModal();
    });

    // Карточка и конструктор туманности
    document.getElementById('close-nebula-card-top')?.addEventListener('click', () => document.getElementById('nebula-card-modal')?.classList.remove('open'));
    document.getElementById('close-nebula-card-btn')?.addEventListener('click', () => document.getElementById('nebula-card-modal')?.classList.remove('open'));
    document.getElementById('close-nebula-constructor-btn')?.addEventListener('click', () => {
        document.getElementById('panel-nebula-constructor')?.classList.remove('open');
        window.removeEventListener('resize', resizeConstructor);
        if (constructorRAF) {
            cancelAnimationFrame(constructorRAF);
            constructorRAF = null;
        }
        constructorNebulaId = null;
        state.hooks.sync3DStarsFn?.();
        renderLibrary();
    });

    const cCanvas = document.getElementById('nebula-constructor-canvas');
    if (cCanvas) {
        const finishConstructorDrag = async () => {
            if (cIsDragging && cDragTarget) {
                const newNebId = computeNebulaIdForStar(cDragTarget.x, cDragTarget.y, cDragTarget.z);
                if (newNebId && newNebId !== cDragTarget.nebulaId) {
                    const attachedCount = state.stars.filter(st => st.nebulaId === newNebId && !st.isDim && st.id !== cDragTarget.id).length + 1;
                    if (checkNebulaCollision(newNebId, attachedCount)) {
                        cDragTarget.nebulaId = undefined;
                        alert('Звезда отвязана: расширение туманности вызвало бы пересечение с другими объектами');
                    } else {
                        cDragTarget.nebulaId = newNebId;
                    }
                } else if (!newNebId) {
                    cDragTarget.nebulaId = undefined;
                }
                await dbPut('stars', cDragTarget);
                cDragTarget = null;
            }
            cIsDragging = false;
            cCanvas.style.cursor = 'grab';
        };
        cCanvas.addEventListener('mousedown', e => {
            const rect = cCanvas.getBoundingClientRect();
            const worldX = (e.clientX - rect.left - cWidth / 2) / cZoom + cCamX;
            const worldY = (e.clientY - rect.top - cHeight / 2) / cZoom + cCamY;
            cDragTarget = constructorStars.find(s => Math.hypot(worldX - s.x, worldY - s.y) < 15 / cZoom);
            if (cDragTarget) { cIsDragging = true; cCanvas.style.cursor = 'grabbing'; }
        });
        window.addEventListener('mousemove', e => {
            if (!cIsDragging || !cDragTarget) return;
            const rect = cCanvas.getBoundingClientRect();
            if (e.clientY < rect.top || e.clientY > rect.bottom || e.clientX < rect.left || e.clientX > rect.right) return;
            cDragTarget.x = (e.clientX - rect.left - cWidth / 2) / cZoom + cCamX;
            cDragTarget.y = (e.clientY - rect.top - cHeight / 2) / cZoom + cCamY;
        });
        window.addEventListener('mouseup', finishConstructorDrag);
        cCanvas.addEventListener('touchstart', e => {
            if (e.touches.length !== 1) return;
            const rect = cCanvas.getBoundingClientRect();
            const worldX = (e.touches[0].clientX - rect.left - cWidth / 2) / cZoom + cCamX;
            const worldY = (e.touches[0].clientY - rect.top - cHeight / 2) / cZoom + cCamY;
            cDragTarget = constructorStars.find(s => Math.hypot(worldX - s.x, worldY - s.y) < 25 / cZoom);
            if (cDragTarget) cIsDragging = true;
        }, { passive: false });
        cCanvas.addEventListener('touchmove', e => {
            if (!cIsDragging || !cDragTarget || e.touches.length !== 1) return;
            e.preventDefault();
            const rect = cCanvas.getBoundingClientRect();
            cDragTarget.x = (e.touches[0].clientX - rect.left - cWidth / 2) / cZoom + cCamX;
            cDragTarget.y = (e.touches[0].clientY - rect.top - cHeight / 2) / cZoom + cCamY;
        }, { passive: false });
        cCanvas.addEventListener('touchend', finishConstructorDrag);
    }

    // Глобус-новости
    document.getElementById('close-globe-news')?.addEventListener('click', () => document.getElementById('globe-news-modal')?.classList.remove('open'));
    document.getElementById('close-saved-registry')?.addEventListener('click', () => {
        document.getElementById('globe-saved-modal')?.classList.remove('open');
        document.getElementById('globe-news-modal')?.classList.add('open');
    });
    document.getElementById('open-saved-registry-btn')?.addEventListener('click', () => {
        document.getElementById('globe-news-modal')?.classList.remove('open');
        document.getElementById('globe-saved-modal')?.classList.add('open');
    });
    document.getElementById('news-prev-btn')?.addEventListener('click', () => {
        if (!currentGlobeCards.length) currentGlobeCards = buildUniverseGlobeCards();
        currentNewsIndex = (currentNewsIndex - 1 + currentGlobeCards.length) % currentGlobeCards.length;
        renderCurrentNews();
    });
    document.getElementById('news-next-btn')?.addEventListener('click', () => {
        if (!currentGlobeCards.length) currentGlobeCards = buildUniverseGlobeCards();
        currentNewsIndex = (currentNewsIndex + 1) % currentGlobeCards.length;
        renderCurrentNews();
    });
    document.getElementById('save-news-btn')?.addEventListener('click', async () => {
        if (state.savedNewsRegistry.length >= 15) return alert('Лимит сохранённых новостей (15) исчерпан.');
        if (!currentGlobeCards.length) currentGlobeCards = buildUniverseGlobeCards();
        const news = currentGlobeCards[currentNewsIndex];
        if (!news) return;
        state.savedNewsRegistry.push({
            title: news.title,
            date: news.date,
            text: news.text,
            savedAt: Date.now()
        });
        await dbSetMeta('savedNewsRegistry', state.savedNewsRegistry);
        updateSavedNewsCounterUI();
        renderSavedNewsList();
    });

    // Настройка динамических элементов Лаборатории, Библиотеки, превью и UI-пульсара
    setupIteration74UI();
}
