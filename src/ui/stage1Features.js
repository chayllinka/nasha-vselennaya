// Модуль фич Этапа 1: Quick Capture (+ / N), Spotlight (Ctrl+K), JSON Бэкап/Импорт,
// .ics для Порталов, Живой Глобус, Ленивая подгрузка изображений и мост «Тихий уголок -> Звезда»
import {
    state,
    BASE_STAR_RADIUS,
    NEBULA_BIND_RADIUS,
    STAR_FOCUS_DIST_3D,
    STAR_ZOOM_DURATION,
    randomZCoord,
    createNeutralPlaceholderSVG,
    escapeHtml,
    sanitizeImageSrc,
    safeConfirm
} from '../config.js';
import { dbPut, dbGetMeta, dbSetMeta } from '../db.js';
import {
    addStar,
    applyExclusionRadius,
    checkNebulaCollision,
    computeNebulaIdForStar,
    createNotification,
    updateZoomLimits,
    exportUniverseBackupData,
    importUniverseBackupData,
    saveMediaBlob,
    resolveMediaUrl,
    isBlobRef,
    setVoyagerDiscovered
} from '../systems/storage.js';
import { startCameraFly } from '../systems/scene3d.js';
import { soundEngine } from '../audio/soundEngine.js';
import { consumePendingQuickCaptureVoice, resetQuickCaptureVoice } from './sprint3Features.js';

export const PLACEHOLDER_SVG = createNeutralPlaceholderSVG();

function toast(msg, variant = 'cyan', duration = 3000) {
    if (typeof window !== 'undefined' && typeof window.showCosmicToast === 'function') {
        window.showCosmicToast(msg, variant, duration);
    }
}

function isEditableElement(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

// ============================================================================
// ПЕРЕЛЁТ К ОБЪЕКТУ В 3D / 2D
// ============================================================================
export function flyToObject3D(obj) {
    if (!obj) return;
    if (typeof state.ui.closeAllPanels === 'function') state.ui.closeAllPanels();

    // Если передано созвездие
    if (Array.isArray(obj.starIds)) {
        let cx = 0, cy = 0, cz = 0, count = 0;
        for (const sid of obj.starIds) {
            const st = state.starIndex.get(sid);
            if (st) {
                cx += st.x;
                cy += st.y;
                cz += (st.z || 0);
                count++;
            }
        }
        if (count === 0) return;
        cx /= count; cy /= count; cz /= count;
        if (window.THREE && typeof state.hooks.flyTo3DFn === 'function') {
            state.hooks.flyTo3DFn(cx, -cy, cz + 220, STAR_ZOOM_DURATION, null);
        } else {
            soundEngine?.play?.('whoosh');
            startCameraFly(cx, cy, Math.max(state.camera.zoom, 1.35), STAR_ZOOM_DURATION, null);
        }
        return;
    }

    if (obj.id && typeof window.flyToStarById === 'function') {
        if (window.flyToStarById(obj.id)) return;
    }

    const zDist = obj.type === 'nebula' ? 240 : (obj.type === 'portal' ? 140 : STAR_FOCUS_DIST_3D + 55);
    if (window.THREE && typeof state.hooks.flyTo3DFn === 'function') {
        state.hooks.flyTo3DFn(obj.x || 0, -(obj.y || 0), (obj.z || 0) + zDist, STAR_ZOOM_DURATION, null);
    } else {
        soundEngine?.play?.('whoosh');
        startCameraFly(obj.x || 0, obj.y || 0, Math.max(state.camera.zoom, 1.8), STAR_ZOOM_DURATION, null);
    }
}

// ============================================================================
// ЛЕНИВАЯ ПОДГРУЗКА ТЯЖЁЛЫХ BASE64-ФОТО В СПИСКАХ (Архив / Библиотека)
// ============================================================================
let lazyObserver = null;

function loadLazyImage(img) {
    const realSrc = img.dataset.lazySrc;
    if (!realSrc) return;
    delete img.dataset.lazySrc;
    resolveMediaUrl(realSrc).then((url) => {
        const safe = sanitizeImageSrc(url);
        if (safe) img.src = safe;
    }).catch(() => {});
}

function ensureLazyObserver() {
    if (lazyObserver || typeof IntersectionObserver === 'undefined') return lazyObserver;
    lazyObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const img = entry.target;
            loadLazyImage(img);
            lazyObserver.unobserve(img);
        }
    }, { rootMargin: '180px 0px' });
    return lazyObserver;
}

export function buildLazyThumbHtml(photo, className, alt = '') {
    let validRef = '';
    if (typeof photo === 'string' && photo.trim().length > 0) {
        const trimmed = photo.trim();
        if (isBlobRef(trimmed)) {
            validRef = trimmed;
        } else if (!trimmed.startsWith('data:image/svg+xml')) {
            validRef = sanitizeImageSrc(trimmed);
        }
    }
    if (!validRef) {
        return `<img class="${className}" src="${PLACEHOLDER_SVG}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" />`;
    }
    return `<img class="${className}" src="${PLACEHOLDER_SVG}" data-lazy-src="${escapeHtml(validRef)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" />`;
}

export function observeLazyImages(container) {
    if (!container) return;
    const imgs = container.querySelectorAll('img[data-lazy-src]');
    if (!imgs.length) return;
    const obs = ensureLazyObserver();
    if (!obs) {
        imgs.forEach(loadLazyImage);
        return;
    }
    imgs.forEach(img => obs.observe(img));
}

// ============================================================================
// 1-КЛИК ЭКСПОРТ / ИМПОРТ БЭКАПА ВСЕЛЕННОЙ (JSON)
// ============================================================================
export async function triggerExportBackup() {
    try {
        const data = await exportUniverseBackupData();
        const json = JSON.stringify(data, null, 2);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const dateStr = new Date().toISOString().slice(0, 10);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nasha-vselennaya-backup-${dateStr}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        soundEngine?.play?.('star');
        toast(`💾 Бэкап сохранён (${data.stores.stars.length} звёзд, ${data.stores.notes.length} заметок)`, 'cyan');
    } catch (err) {
        console.error('Export backup error:', err);
        alert('Не удалось экспортировать бэкап: ' + (err?.message || err));
    }
}

export async function handleImportBackupFile(file) {
    if (!file) return;
    try {
        const text = await file.text();
        const payload = JSON.parse(text);
        if (!payload || !payload.stores) {
            alert('Файл не похож на бэкап «Нашей Вселенной».');
            return;
        }
        const ok = safeConfirm('Импорт бэкапа заменит текущие звёзды, заметки, созвездия и уведомления. Продолжить?');
        if (!ok) return;
        const stats = await importUniverseBackupData(payload);
        soundEngine?.play?.('star');
        toast(`📥 Импорт завершён: звёзд ${stats.stars}, созвездий ${stats.constellations}, заметок ${stats.notes}`, 'cyan', 3800);
    } catch (err) {
        console.error('Import backup error:', err);
        alert('Ошибка импорта бэкапа: ' + (err?.message || 'некорректный JSON'));
    }
}

// ============================================================================
// ГЕНЕРАЦИЯ .ICS НАПОМИНАНИЯ ДЛЯ ПОРТАЛА (RFC 5545)
// ============================================================================
function formatIcsUtc(ms) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, '0');
    return (
        d.getUTCFullYear() +
        pad(d.getUTCMonth() + 1) +
        pad(d.getUTCDate()) + 'T' +
        pad(d.getUTCHours()) +
        pad(d.getUTCMinutes()) +
        pad(d.getUTCSeconds()) + 'Z'
    );
}

function escapeIcsText(str) {
    return String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r?\n/g, '\\n');
}

export function downloadPortalICS({ title, text, readyAt, dateVal }) {
    const startMs = Number.isFinite(readyAt) ? readyAt : Date.now() + 3600000;
    const endMs = startMs + 30 * 60 * 1000;
    const uid = `portal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@nasha-vselennaya`;
    const summary = escapeIcsText(title || `Открытие Портала (${dateVal || ''})`);
    const snippet = (text || '').trim().slice(0, 200);
    const description = escapeIcsText(
        `Капсула времени в «Нашей Вселенной» готова к открытию!${snippet ? '\n\nПодсказка: ' + snippet : ''}`
    );

    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Nasha Vselennaya//Time Portal 2.0//RU',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${formatIcsUtc(Date.now())}`,
        `DTSTART:${formatIcsUtc(startMs)}`,
        `DTEND:${formatIcsUtc(endMs)}`,
        `SUMMARY:${summary}`,
        `DESCRIPTION:${description}`,
        'BEGIN:VALARM',
        'TRIGGER:-PT15M',
        'ACTION:DISPLAY',
        `DESCRIPTION:${summary}`,
        'END:VALARM',
        'END:VEVENT',
        'END:VCALENDAR'
    ];

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portal-${dateVal || new Date(startMs).toISOString().slice(0, 10)}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('📅 Напоминание .ics скачано для календаря', 'cyan');
}

// ============================================================================
// МОСТ «ТИХИЙ УГОЛОК -> ЗВЕЗДА» В 1 КЛИК
// ============================================================================
export async function igniteQuietNoteAsStar(note) {
    if (!note || !note.text) return;
    const firstLine = note.text.split(/\r?\n/)[0].trim();
    const title = (firstLine.slice(0, 42) + (firstLine.length > 42 ? '…' : '')) || 'Мысль из Тихого уголка';
    const baseCamY = window.THREE ? -state.camera.y : state.camera.y;
    const angle = Math.random() * Math.PI * 2;
    const dist = 35 + Math.random() * (60 + state.stars.length * 6);
    const newZ = randomZCoord();
    const adjusted = applyExclusionRadius(
        state.camera.x + Math.cos(angle) * dist,
        baseCamY + Math.sin(angle) * dist,
        newZ,
        state.stars
    );
    let matchedNebulaId = window.THREE ? computeNebulaIdForStar(adjusted.x, adjusted.y, newZ) : undefined;
    if (matchedNebulaId) {
        const attachedCount = state.stars.filter(st => st.nebulaId === matchedNebulaId && !st.isDim).length + 1;
        if (checkNebulaCollision(matchedNebulaId, attachedCount)) {
            matchedNebulaId = undefined;
        }
    }

    const newStar = {
        id: 'star-note-' + Date.now(),
        x: adjusted.x,
        y: adjusted.y,
        z: newZ,
        nebulaId: matchedNebulaId,
        title,
        date: note.date || new Date().toISOString().slice(0, 10),
        text: note.text,
        author: note.author || state.currentAuthor,
        photo: '',
        importance: 1,
        createdAt: Date.now(),
        isDim: false
    };

    await dbPut('stars', newStar);
    addStar({ ...newStar, radius: BASE_STAR_RADIUS, birthProgress: 0, birthParticles: [] });
    await createNotification('star_created', {
        author: newStar.author,
        targetId: newStar.id,
        text: `Из Тихого уголка зажжена звезда «${title}»`
    });
    soundEngine?.play?.('star');
    updateZoomLimits();
    state.ui.renderArchive();
    state.ui.renderLibrary();
    toast(`✨ Заметка зажжена как звезда «${title}»`, 'cyan', 3200);
    return newStar;
}

// ============================================================================
// ЖИВОЙ ГЛОБУС НА СОЛНЦЕ («Сводка моей Вселенной»)
// ============================================================================
function describeLightTravel(daysElapsed) {
    const absDays = Math.max(0, daysElapsed);
    const lightYears = absDays / 365.25;
    if (absDays < 1) {
        return {
            lyText: `${(absDays * 24).toFixed(1)} св. ч`,
            landmark: 'свет уже миновал орбиту Земли и летит к внешним планетам'
        };
    }
    if (lightYears < 0.0025) {
        const au = Math.round(absDays * 173.14);
        return {
            lyText: `${lightYears.toFixed(4)} св. лет (${au.toLocaleString('ru-RU')} а.е.)`,
            landmark: 'свет уже вышел за пределы пояса Койпера и догнал зонд «Вояджер-1»'
        };
    }
    if (lightYears < 1.0) {
        return {
            lyText: `${lightYears.toFixed(2)} св. лет`,
            landmark: 'свет пересекает внутреннее Облако Оорта на границе Солнечной системы'
        };
    }
    if (lightYears < 4.24) {
        const pct = Math.min(99, Math.round((lightYears / 4.24) * 100));
        return {
            lyText: `${lightYears.toFixed(2)} св. лет`,
            landmark: `свет прошёл ${pct}% пути до ближайшей звезды — Проксимы Центавра (4.24 св. г.)`
        };
    }
    if (lightYears < 8.6) {
        return {
            lyText: `${lightYears.toFixed(2)} св. лет`,
            landmark: 'свет уже долетел до Проксимы Центавра и движется к Сириусу (8.6 св. г.)'
        };
    }
    if (lightYears < 25.0) {
        return {
            lyText: `${lightYears.toFixed(1)} св. лет`,
            landmark: 'свет уже прошёл Сириус и направляется к Веге (25 св. лет)'
        };
    }
    return {
        lyText: `${lightYears.toFixed(1)} св. лет`,
        landmark: 'свет уже миновал Вегу и летит вглубь рукава Ориона'
    };
}

export function buildUniverseGlobeCards() {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const todayMD = todayStr.slice(5); // MM-DD

    const memoryStars = state.stars.filter(s => !s.isDim && (!s.type || s.type === 'star'));
    const nebulae = state.stars.filter(s => s.type === 'nebula');
    const portals = state.stars.filter(s => s.type === 'portal');
    const activePortals = portals.filter(p => !p.portalHidden);

    // Карточка 1: «В этот день раньше / Свет сквозь время»
    let card1;
    if (memoryStars.length > 0) {
        const sameDay = memoryStars.filter(s => s.date && s.date.slice(5) === todayMD && s.date !== todayStr);
        let picked = sameDay[0] || null;
        let isExactAnniversary = Boolean(picked);

        if (!picked) {
            // Ищем ближайшее по календарному дню или самое старое воспоминание
            const sortedByAge = [...memoryStars].sort((a, b) => {
                const ta = a.date ? new Date(a.date).getTime() : (a.createdAt || 0);
                const tb = b.date ? new Date(b.date).getTime() : (b.createdAt || 0);
                return ta - tb;
            });
            picked = sortedByAge[0];
        }

        const pickedDateMs = picked.date ? new Date(picked.date + 'T00:00:00').getTime() : (picked.createdAt || Date.now());
        const diffDays = Math.max(0, Math.floor((Date.now() - pickedDateMs) / 86400000));
        const travel = describeLightTravel(diffDays);
        const headerPrefix = isExactAnniversary ? 'В этот день раньше' : 'Свет сквозь время';

        card1 = {
            badge: 'Свет сквозь время',
            title: `${headerPrefix}: «${picked.title || 'Воспоминание'}»`,
            date: picked.date || todayStr,
            text: `С момента этого воспоминания прошло ${diffDays} дн. → его свет улетел на ${travel.lyText}: ${travel.landmark}.\n\n«${(picked.text || '').slice(0, 180)}»`,
            img: picked.photo || PLACEHOLDER_SVG,
            targetStar: picked
        };
    } else {
        card1 = {
            badge: 'Свет сквозь время',
            title: 'Первый луч вашей Вселенной',
            date: todayStr,
            text: 'Зажгите первую звезду кнопкой «＋ Звезда» или клавишей N — и её свет начнёт своё путешествие сквозь космос к Проксиме Центавра и далёким туманностям.',
            img: PLACEHOLDER_SVG,
            targetStar: null
        };
    }

    // Карточка 2: «Забытая звезда»
    let card2;
    if (memoryStars.length > 0) {
        const sortedOldest = [...memoryStars].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        const poolSize = Math.max(1, Math.ceil(sortedOldest.length / 2));
        const candidates = sortedOldest.slice(0, poolSize);
        let forgotten = candidates.find(s => !card1.targetStar || s.id !== card1.targetStar.id) || candidates[0];
        if (candidates.length > 1) {
            const altPool = candidates.filter(s => !card1.targetStar || s.id !== card1.targetStar.id);
            if (altPool.length > 0) {
                forgotten = altPool[Math.floor(Math.random() * altPool.length)];
            }
        }
        card2 = {
            badge: 'Забытая звезда',
            title: `Забытая звезда: «${forgotten.title || 'Без названия'}»`,
            date: forgotten.date || '',
            text: `Иногда стоит вернуться к старым координатам и перечитать то, что когда-то было важно.\n\n«${(forgotten.text || '').slice(0, 220)}»`,
            img: forgotten.photo || PLACEHOLDER_SVG,
            targetStar: forgotten
        };
    } else {
        card2 = {
            badge: 'Забытая звезда',
            title: 'Здесь появятся забытые звёзды',
            date: todayStr,
            text: 'Когда в вашей Вселенной накопится несколько воспоминаний, Солнце будет бережно напоминать о тех, к которым вы давно не возвращались.',
            img: PLACEHOLDER_SVG,
            targetStar: null
        };
    }

    // Карточка 3: «Статус Вселенной»
    const oldestCreated = state.stars.reduce((min, s) => {
        const t = s.date ? new Date(s.date + 'T00:00:00').getTime() : (s.createdAt || Infinity);
        return (Number.isFinite(t) && t > 0 && t < min) ? t : min;
    }, Infinity);
    const universeDays = Number.isFinite(oldestCreated) ? Math.max(1, Math.floor((Date.now() - oldestCreated) / 86400000)) : 1;
    const importantCount = memoryStars.filter(s => (s.importance || 1) >= 2).length;

    const card3 = {
        badge: 'Статус Вселенной',
        title: `Вселенная · ${state.currentAuthor || 'Путник'}`,
        date: todayStr,
        text: [
            `⭐ Звёзд-воспоминаний: ${memoryStars.length} (важных и знаковых: ${importantCount})`,
            `🌌 Созвездий: ${state.constellations.length}`,
            `🌫️ Эмоциональных туманностей: ${nebulae.length}`,
            `🌀 Активных порталов: ${activePortals.length} (всего: ${portals.length})`,
            `🤍 Заметок в Тихом уголке: ${state.quietNotes.length}`,
            `⏳ Глубина памяти: ${universeDays} дн.`
        ].join('\n'),
        img: PLACEHOLDER_SVG,
        targetStar: null
    };

    return [card1, card2, card3];
}

// ============================================================================
// QUICK CAPTURE (+ Звезда / хоткей N)
// ============================================================================
let qcPhotoFile = null;
let qcPhotoPreviewUrl = '';

function clearQcPhotoSelection() {
    qcPhotoFile = null;
    if (qcPhotoPreviewUrl) {
        try { URL.revokeObjectURL(qcPhotoPreviewUrl); } catch (_) {}
        qcPhotoPreviewUrl = '';
    }
}

function populateQuickCaptureNebulae() {
    const sel = document.getElementById('qc-nebula');
    if (!sel) return;
    sel.innerHTML = '<option value="">Автоматически (рядом с камерой)</option>';
    const nebulae = state.stars.filter(s => s.type === 'nebula');
    nebulae.forEach(n => {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = n.tag ? `${n.title || 'Туманность'} (${n.tag})` : (n.title || 'Туманность');
        sel.appendChild(opt);
    });
}

export function openQuickCaptureModal() {
    const modal = document.getElementById('quick-capture-modal');
    if (!modal) return;
    soundEngine?.play?.('open');
    const form = document.getElementById('quick-capture-form');
    form?.reset();
    clearQcPhotoSelection();
    resetQuickCaptureVoice();
    const dateInp = document.getElementById('qc-date');
    if (dateInp) dateInp.value = new Date().toISOString().slice(0, 10);
    const previewWrap = document.getElementById('qc-photo-preview-wrap');
    if (previewWrap) previewWrap.style.display = 'none';
    const impSel = document.getElementById('qc-importance');
    if (impSel) impSel.value = '1';
    populateQuickCaptureNebulae();
    modal.classList.add('open');
    setTimeout(() => document.getElementById('qc-title')?.focus(), 60);
}

export function closeQuickCaptureModal() {
    clearQcPhotoSelection();
    resetQuickCaptureVoice();
    document.getElementById('quick-capture-modal')?.classList.remove('open');
}

function mountQuickCaptureModal() {
    if (document.getElementById('quick-capture-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'quick-capture-modal';
    modal.className = 'globe-modal-backdrop';
    modal.innerHTML = `
        <div class="news-card-modal quick-capture-box">
            <div class="news-card-top">
                <span class="news-card-badge">✨ Быстрая звезда (N)</span>
                <button type="button" class="close-btn" id="qc-close-btn">Закрыть</button>
            </div>
            <form id="quick-capture-form" class="qc-form">
                <div class="form-group">
                    <label for="qc-title">Название воспоминания</label>
                    <input type="text" id="qc-title" class="form-control" placeholder="Например: Закат на крыше" required />
                </div>
                <div class="form-group">
                    <label for="qc-text">Текст</label>
                    <textarea id="qc-text" class="form-control" rows="3" placeholder="Что хочется сохранить в космосе?" required></textarea>
                </div>
                <div class="qc-row-2">
                    <div class="form-group">
                        <label for="qc-date">Дата</label>
                        <input type="date" id="qc-date" class="form-control" required />
                    </div>
                    <div class="form-group">
                        <label for="qc-importance">Важность</label>
                        <select id="qc-importance" class="form-control">
                            <option value="1">1 — Обычная</option>
                            <option value="2">2 — Важная</option>
                            <option value="3">3 — Знаковая</option>
                        </select>
                    </div>
                </div>
                <div class="form-group">
                    <label for="qc-nebula">Туманность (опционально)</label>
                    <select id="qc-nebula" class="form-control">
                        <option value="">Автоматически (рядом с камерой)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label for="qc-photo">Фото (опционально — без фото весит ~300 байт)</label>
                    <input type="file" id="qc-photo" class="form-control" accept="image/*" />
                    <div id="qc-photo-preview-wrap" class="qc-photo-preview-wrap" style="display:none;">
                        <img id="qc-photo-preview" src="" alt="Предпросмотр" />
                        <button type="button" class="btn-secondary" id="qc-photo-clear">Убрать фото</button>
                    </div>
                </div>
                <div class="qc-actions">
                    <button type="submit" class="btn-primary" style="flex:1;">✨ Зажечь звезду</button>
                    <button type="button" class="btn-secondary" id="qc-cancel-btn">Отмена</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeQuickCaptureModal();
    });
    document.getElementById('qc-close-btn')?.addEventListener('click', closeQuickCaptureModal);
    document.getElementById('qc-cancel-btn')?.addEventListener('click', closeQuickCaptureModal);

    document.getElementById('qc-photo')?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        clearQcPhotoSelection();
        qcPhotoFile = f;
        qcPhotoPreviewUrl = URL.createObjectURL(f);
        const img = document.getElementById('qc-photo-preview');
        const wrap = document.getElementById('qc-photo-preview-wrap');
        if (img) img.src = sanitizeImageSrc(qcPhotoPreviewUrl) || PLACEHOLDER_SVG;
        if (wrap) wrap.style.display = 'flex';
    });

    document.getElementById('qc-photo-clear')?.addEventListener('click', () => {
        clearQcPhotoSelection();
        const inp = document.getElementById('qc-photo');
        if (inp) inp.value = '';
        const wrap = document.getElementById('qc-photo-preview-wrap');
        if (wrap) wrap.style.display = 'none';
    });

    document.getElementById('quick-capture-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = document.getElementById('qc-title')?.value.trim();
        const text = document.getElementById('qc-text')?.value.trim();
        const dateVal = document.getElementById('qc-date')?.value || new Date().toISOString().slice(0, 10);
        const importance = Math.max(1, Math.min(3, parseInt(document.getElementById('qc-importance')?.value || '1', 10) || 1));
        const selectedNebulaId = document.getElementById('qc-nebula')?.value || '';

        if (!title || !text) {
            alert('Заполните название и текст воспоминания.');
            return;
        }

        let rawX, rawY, newZ, matchedNebulaId;
        if (selectedNebulaId && state.starIndex.has(selectedNebulaId)) {
            const neb = state.starIndex.get(selectedNebulaId);
            const attachedCount = state.stars.filter(st => st.nebulaId === selectedNebulaId && !st.isDim).length + 1;
            if (checkNebulaCollision(selectedNebulaId, attachedCount)) {
                alert('Туманность не может расшириться дальше из-за близких объектов. Выберите другую или «Автоматически».');
                return;
            }
            const ang = Math.random() * Math.PI * 2;
            const r = 35 + Math.random() * Math.max(30, NEBULA_BIND_RADIUS * 0.55);
            rawX = neb.x + Math.cos(ang) * r;
            rawY = neb.y + Math.sin(ang) * r;
            newZ = (neb.z || 0) + (Math.random() - 0.5) * 40;
            matchedNebulaId = selectedNebulaId;
        } else {
            const baseCamY = window.THREE ? -state.camera.y : state.camera.y;
            const ang = Math.random() * Math.PI * 2;
            const r = 30 + Math.random() * (55 + state.stars.length * 6);
            rawX = state.camera.x + Math.cos(ang) * r;
            rawY = baseCamY + Math.sin(ang) * r;
            newZ = randomZCoord();
        }

        const adjusted = applyExclusionRadius(rawX, rawY, newZ, state.stars);
        if (!matchedNebulaId && window.THREE) {
            const autoNeb = computeNebulaIdForStar(adjusted.x, adjusted.y, newZ);
            if (autoNeb) {
                const cnt = state.stars.filter(st => st.nebulaId === autoNeb && !st.isDim).length + 1;
                if (!checkNebulaCollision(autoNeb, cnt)) matchedNebulaId = autoNeb;
            }
        }

        let savedPhotoRef = '';
        if (qcPhotoFile) {
            savedPhotoRef = await saveMediaBlob(qcPhotoFile, 800);
        }
        const savedVoice = await consumePendingQuickCaptureVoice();

        const newStar = {
            id: 'star-' + Date.now(),
            x: adjusted.x,
            y: adjusted.y,
            z: newZ,
            nebulaId: matchedNebulaId,
            title,
            date: dateVal,
            text,
            author: state.currentAuthor,
            photo: savedPhotoRef,
            ...(savedVoice ? { voiceBlobId: savedVoice.voiceBlobId, voiceDuration: savedVoice.voiceDuration } : {}),
            importance,
            createdAt: Date.now(),
            isDim: false
        };

        await dbPut('stars', newStar);
        addStar({ ...newStar, radius: BASE_STAR_RADIUS, birthProgress: 0, birthParticles: [] });
        await createNotification('star_created', {
            author: newStar.author,
            targetId: newStar.id,
            text: `Создана звезда «${title.slice(0, 40)}»`
        });

        soundEngine?.play?.('star');
        updateZoomLimits();
        state.ui.renderArchive();
        state.ui.renderLibrary();
        closeQuickCaptureModal();
        flyToObject3D(newStar);
        toast(`✨ Звезда «${title}» зажжена`, 'cyan');
    });
}

// ============================================================================
// SPOTLIGHT-ПОИСК (Ctrl+K) ПОВЕРХ 3D-СЦЕНЫ
// ============================================================================
let spotlightItems = [];
let spotlightActiveIdx = 0;

function collectSpotlightResults(query) {
    const q = (query || '').trim().toLowerCase();
    const results = [];

    for (const c of state.constellations) {
        const hay = `${c.title || ''} ${c.author || ''}`.toLowerCase();
        if (!q || hay.includes(q)) {
            results.push({
                kind: 'constellation',
                icon: '🌌',
                label: 'Созвездие',
                title: c.title || 'Созвездие',
                sub: `Звёзд: ${(c.starIds || []).length}`,
                target: c,
                importance: 2
            });
        }
    }

    for (const s of state.stars) {
        if (s.isDim) continue;
        const type = s.type || 'star';
        const hay = `${s.title || ''} ${s.text || ''} ${s.tag || ''} ${s.date || ''}`.toLowerCase();
        if (!q || hay.includes(q)) {
            const icon = type === 'nebula' ? '🌫️' : (type === 'portal' ? '🌀' : ((s.importance || 1) >= 3 ? '🌟' : '⭐'));
            const label = type === 'nebula' ? (s.tag || 'Туманность') : (type === 'portal' ? 'Портал' : 'Звезда');
            results.push({
                kind: type,
                icon,
                label,
                title: s.title || 'Без названия',
                sub: [s.date, (s.text || '').slice(0, 60)].filter(Boolean).join(' · '),
                target: s,
                importance: s.importance || 1
            });
        }
    }

    results.sort((a, b) => (b.importance - a.importance) || ((b.target.createdAt || 0) - (a.target.createdAt || 0)));
    return results.slice(0, 30);
}

function renderSpotlightList() {
    const listEl = document.getElementById('spotlight-results');
    const inputEl = document.getElementById('spotlight-input');
    if (!listEl) return;
    spotlightItems = collectSpotlightResults(inputEl?.value || '');
    if (spotlightActiveIdx >= spotlightItems.length) spotlightActiveIdx = 0;

    listEl.innerHTML = '';
    if (spotlightItems.length === 0) {
        listEl.innerHTML = '<div class="empty-hint" style="padding:18px 0;">Ничего не найдено во Вселенной</div>';
        return;
    }

    spotlightItems.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = `spotlight-item${idx === spotlightActiveIdx ? ' active' : ''}`;
        row.innerHTML = `
            <span class="spotlight-item-icon">${item.icon}</span>
            <div class="spotlight-item-body">
                <div class="spotlight-item-title">${escapeHtml(item.title)}</div>
                <div class="spotlight-item-sub">${escapeHtml(item.sub)}</div>
            </div>
            <span class="spotlight-item-badge">${escapeHtml(item.label)}</span>
        `;
        row.addEventListener('click', () => selectSpotlightItem(idx));
        row.addEventListener('mouseenter', () => {
            spotlightActiveIdx = idx;
            listEl.querySelectorAll('.spotlight-item').forEach((el, i) => el.classList.toggle('active', i === idx));
        });
        listEl.appendChild(row);
    });
}

function selectSpotlightItem(idx) {
    const item = spotlightItems[idx];
    if (!item) return;
    closeSpotlightModal();
    flyToObject3D(item.target);
    toast(`🧭 Перелёт: ${item.title}`, 'cyan', 2200);
}

export function openSpotlightModal() {
    const modal = document.getElementById('spotlight-modal');
    if (!modal) return;
    soundEngine?.play?.('open');
    spotlightActiveIdx = 0;
    const input = document.getElementById('spotlight-input');
    if (input) input.value = '';
    renderSpotlightList();
    modal.classList.add('open');
    setTimeout(() => input?.focus(), 40);
}

export function closeSpotlightModal() {
    document.getElementById('spotlight-modal')?.classList.remove('open');
}

function mountSpotlightModal() {
    if (document.getElementById('spotlight-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'spotlight-modal';
    modal.className = 'globe-modal-backdrop';
    modal.innerHTML = `
        <div class="spotlight-box">
            <div class="spotlight-search-bar">
                <span class="spotlight-search-icon">🔍</span>
                <input type="search" id="spotlight-input" placeholder="Найти звезду, созвездие или туманность..." autocomplete="off" />
                <kbd class="spotlight-kbd">Esc</kbd>
            </div>
            <div id="spotlight-results" class="spotlight-results"></div>
        </div>
    `;
    document.body.appendChild(modal);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeSpotlightModal();
    });

    const input = document.getElementById('spotlight-input');
    input?.addEventListener('input', () => {
        spotlightActiveIdx = 0;
        renderSpotlightList();
    });
    input?.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (spotlightItems.length > 0) {
                spotlightActiveIdx = (spotlightActiveIdx + 1) % spotlightItems.length;
                renderSpotlightList();
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (spotlightItems.length > 0) {
                spotlightActiveIdx = (spotlightActiveIdx - 1 + spotlightItems.length) % spotlightItems.length;
                renderSpotlightList();
            }
        } else if (e.key === 'Enter') {
            e.preventDefault();
            selectSpotlightItem(spotlightActiveIdx);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            closeSpotlightModal();
        }
    });
}

// ============================================================================
// МОНТИРОВАНИЕ КНОПОК В ВЕРХНИЙ HUD И ГЛОБАЛЬНЫХ ХОТКЕЕВ
// ============================================================================
function attachHudButtons() {
    if (document.getElementById('btn-quick-capture')) return true;
    const topBar = document.querySelector('.hud-top-actions');
    if (!topBar) return false;

    const btnQuick = document.createElement('button');
    btnQuick.type = 'button';
    btnQuick.id = 'btn-quick-capture';
    btnQuick.className = 'hud-icon-btn hud-quick-capture-btn';
    btnQuick.title = 'Быстро зажечь звезду (клавиша N)';
    btnQuick.innerHTML = '<span>＋</span><span class="hud-btn-label">Звезда</span>';
    btnQuick.addEventListener('click', (e) => {
        e.stopPropagation();
        openQuickCaptureModal();
    });

    const btnSearch = document.createElement('button');
    btnSearch.type = 'button';
    btnSearch.id = 'btn-spotlight-search';
    btnSearch.className = 'hud-icon-btn';
    btnSearch.title = 'Быстрый поиск по Вселенной (Ctrl+K)';
    btnSearch.innerHTML = '<span>🔍</span><span class="hud-btn-label">Поиск</span>';
    btnSearch.addEventListener('click', (e) => {
        e.stopPropagation();
        openSpotlightModal();
    });

    const btnTime = document.createElement('button');
    btnTime.type = 'button';
    btnTime.id = 'btn-time-machine';
    btnTime.className = 'hud-icon-btn';
    btnTime.title = 'Машина времени — хронология Вселенной';
    btnTime.innerHTML = '<span>⏳</span><span class="hud-btn-label">Время</span>';
    btnTime.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleTimeMachineBar();
    });

    topBar.insertBefore(btnTime, topBar.firstChild);
    topBar.insertBefore(btnSearch, topBar.firstChild);
    topBar.insertBefore(btnQuick, topBar.firstChild);
    return true;
}

function scheduleHudMount() {
    if (attachHudButtons()) return;
    let attempts = 0;
    const timer = setInterval(() => {
        attempts++;
        if (attachHudButtons()) {
            clearInterval(timer);
        } else if (attempts >= 25) {
            // Fallback если 2D-режим и photoMode не создал .hud-top-actions
            clearInterval(timer);
            let fallbackBar = document.querySelector('.hud-top-actions');
            if (!fallbackBar) {
                fallbackBar = document.createElement('div');
                fallbackBar.className = 'hud-top-actions';
                document.body.appendChild(fallbackBar);
            }
            attachHudButtons();
        }
    }, 200);
}

let stage1Initialized = false;

// ============================================================================
// ЭТАП 2.1: «МАШИНА ВРЕМЕНИ» (3D-ТАЙМЛАЙН-СЛАЙДЕР + «МОЙ ГОД ЗА 30 СЕК»)
// ============================================================================
let tmMinTs = Date.now() - 365 * 86400000;
let tmMaxTs = Date.now();
let tmPlaying = false;
let tmRafId = null;
let tmPlayStartReal = 0;
let tmPlayStartRatio = 0;
const TM_PLAY_DURATION_MS = 30000;

function getStarTimestamp(s) {
    if (s.date && /^\d{4}-\d{2}-\d{2}/.test(s.date)) {
        const [y, m, d] = s.date.slice(0, 10).split('-').map(Number);
        const parsed = new Date(y, m - 1, d, 12, 0, 0).getTime();
        if (Number.isFinite(parsed)) return parsed;
    }
    if (Number.isFinite(s.createdAt) && s.createdAt > 1000000000) return s.createdAt;
    return Date.now();
}

function recomputeTimeMachineRange() {
    const now = Date.now();
    const active = state.stars.filter(s => !s.isDim && (!s.type || s.type === 'star'));
    let minTs = now - 365 * 86400000;
    if (active.length > 0) {
        const earliest = Math.min(...active.map(getStarTimestamp));
        minTs = Math.min(earliest - 86400000, now - 7 * 86400000);
    }
    tmMinTs = minTs;
    tmMaxTs = now;
}

function applyTimeMachineRatio(ratio) {
    const clamped = Math.max(0, Math.min(1, ratio));
    const cutoffTs = Math.round(tmMinTs + (tmMaxTs - tmMinTs) * clamped);
    const slider = document.getElementById('tm-slider');
    if (slider) slider.value = String(Math.round(clamped * 1000));

    const dateEl = document.getElementById('tm-date-label');
    if (dateEl) {
        const d = new Date(cutoffTs);
        dateEl.textContent = d.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short', year: 'numeric' });
    }

    const active = state.stars.filter(s => !s.isDim && (!s.type || s.type === 'star'));
    const visibleCount = active.filter(s => getStarTimestamp(s) <= cutoffTs).length;
    const countEl = document.getElementById('tm-stars-count');
    if (countEl) countEl.textContent = `⭐ ${visibleCount} / ${active.length}`;

    if (typeof window.setTimelineCutoff === 'function') {
        window.setTimelineCutoff(clamped >= 0.999 ? null : cutoffTs);
    }
}

function stopTimeMachinePlayback() {
    tmPlaying = false;
    if (tmRafId) {
        cancelAnimationFrame(tmRafId);
        tmRafId = null;
    }
    const playBtn = document.getElementById('tm-play-btn');
    if (playBtn) playBtn.textContent = '▶ Мой год за 30 сек';
}

function startTimeMachinePlayback(onFinishCallback = null, forceFromStart = false) {
    const slider = document.getElementById('tm-slider');
    const curRatio = slider ? (Number(slider.value) / 1000) : 0;
    tmPlayStartRatio = (forceFromStart || curRatio >= 0.98) ? 0 : curRatio;
    if (forceFromStart) applyTimeMachineRatio(0);
    tmPlayStartReal = performance.now();
    tmPlaying = true;
    const playBtn = document.getElementById('tm-play-btn');
    if (playBtn) playBtn.textContent = '⏸ Пауза';

    const step = (nowPerf) => {
        if (!tmPlaying) return;
        const elapsed = nowPerf - tmPlayStartReal;
        const remainingRatio = Math.max(0.01, 1 - tmPlayStartRatio);
        const durationForSpan = TM_PLAY_DURATION_MS * remainingRatio;
        const nextRatio = Math.min(1, tmPlayStartRatio + (elapsed / Math.max(500, durationForSpan)) * remainingRatio);
        applyTimeMachineRatio(nextRatio);
        if (nextRatio >= 1) {
            stopTimeMachinePlayback();
            if (typeof onFinishCallback === 'function') {
                onFinishCallback();
            } else {
                toast('⏳ Хронология Вселенной дошла до сегодняшнего дня', 'cyan', 2600);
            }
            return;
        }
        tmRafId = requestAnimationFrame(step);
    };
    tmRafId = requestAnimationFrame(step);
}

export function openTimeMachineBar() {
    const bar = document.getElementById('time-machine-bar');
    if (!bar) return;
    soundEngine?.play?.('open');
    recomputeTimeMachineRange();
    bar.classList.add('open');
    document.getElementById('btn-time-machine')?.classList.add('active');
    applyTimeMachineRatio(1);
}

export function closeTimeMachineBar() {
    stopTimeMachinePlayback();
    document.getElementById('time-machine-bar')?.classList.remove('open');
    document.getElementById('btn-time-machine')?.classList.remove('active');
    if (typeof window.setTimelineCutoff === 'function') {
        window.setTimelineCutoff(null);
    }
}

export function toggleTimeMachineBar() {
    const bar = document.getElementById('time-machine-bar');
    if (bar?.classList.contains('open')) closeTimeMachineBar();
    else openTimeMachineBar();
}

function mountTimeMachineBar() {
    if (document.getElementById('time-machine-bar')) return;
    const bar = document.createElement('div');
    bar.id = 'time-machine-bar';
    bar.innerHTML = `
        <div class="tm-header">
            <span class="tm-title">⏳ Машина времени</span>
            <span id="tm-date-label" class="tm-date-badge">Сегодня</span>
            <span id="tm-stars-count" class="tm-count-badge">⭐ 0 / 0</span>
            <button type="button" class="close-btn" id="tm-close-btn" style="padding:4px 10px; font-size:0.74rem;">Закрыть</button>
        </div>
        <div class="tm-controls">
            <button type="button" class="btn-primary tm-play-btn" id="tm-play-btn">▶ Мой год за 30 сек</button>
            <input type="range" id="tm-slider" class="tm-slider" min="0" max="1000" step="1" value="1000" />
        </div>
    `;
    document.body.appendChild(bar);

    document.getElementById('tm-close-btn')?.addEventListener('click', closeTimeMachineBar);
    document.getElementById('tm-slider')?.addEventListener('input', (e) => {
        if (tmPlaying) stopTimeMachinePlayback();
        applyTimeMachineRatio(Number(e.target.value) / 1000);
    });
    document.getElementById('tm-play-btn')?.addEventListener('click', () => {
        if (tmPlaying) stopTimeMachinePlayback();
        else startTimeMachinePlayback();
    });
    window.startTimeMachineForExport = (onDone) => {
        recomputeTimeMachineRange();
        startTimeMachinePlayback(onDone, true);
    };
    window.stopTimeMachineFromExternal = () => stopTimeMachinePlayback();
}

// ============================================================================
// ЭТАП 2.2: «ИЗЛУЧЕНИЕ ХОКИНГА» (ГОРИЗОНТ СОБЫТИЙ ГАРГАНТЮА В ТИХОМ УГОЛКЕ)
// ============================================================================
let hawkingEchoesCache = [];

export async function renderHawkingEchoes() {
    const strip = document.getElementById('hawking-echoes-strip');
    if (!strip) return;
    try {
        const stored = await dbGetMeta('hawkingEchoes');
        hawkingEchoesCache = Array.isArray(stored) ? stored : [];
    } catch {
        hawkingEchoesCache = [];
    }
    if (hawkingEchoesCache.length === 0) {
        strip.style.display = 'none';
        strip.innerHTML = '';
        return;
    }
    const recentDates = hawkingEchoesCache.slice(0, 6).map(e => escapeHtml(e.date || '')).join(' · ');
    strip.style.display = 'flex';
    strip.innerHTML = `
        <span class="hawking-dot"></span>
        <span><strong>Излучение Хокинга</strong> (отпущено: ${hawkingEchoesCache.length}): ${recentDates}</span>
    `;
}

export async function recordHawkingEcho() {
    try {
        const stored = await dbGetMeta('hawkingEchoes');
        const list = Array.isArray(stored) ? stored : [];
        list.unshift({
            date: new Date().toLocaleDateString('ru-RU'),
            releasedAt: Date.now()
        });
        hawkingEchoesCache = list.slice(0, 60);
        await dbSetMeta('hawkingEchoes', hawkingEchoesCache);
        await renderHawkingEchoes();
    } catch (err) {
        console.error('recordHawkingEcho error:', err);
    }
}

// ============================================================================
// ЭТАП 2.3: 3-СТРОЧНЫЕ НАУЧПОП-КАРТОЧКИ ЛЕНДМАРКОВ (window.openLandmarkCard)
// ============================================================================
const LANDMARK_CARDS = {
    planet_0: {
        icon: '🪨',
        title: 'Каменистый страж',
        meta: 'Орбита I · 65 а.е.',
        lines: [
            'Ближайший к Солнцу мир из базальта и древних кратеров, где день обжигает, а тень мгновенно леденит.',
            'Один оборот вокруг звезды здесь проходит быстрее, чем успевают смениться сезоны вашей памяти.',
            'Напоминание о том, как близко к свету рождаются самые стойкие воспоминания.'
        ]
    },
    planet_1: {
        icon: '🟠',
        title: 'Янтарный гигант',
        meta: 'Орбита II · 80 а.е.',
        lines: [
            'Тёплые вихри аммиачных и янтарных облаков кружатся в атмосфере, не знающей твёрдой почвы.',
            'Его штормы длятся веками, но издалека выглядят как спокойные акварельные мазки.',
            'Символ перемен, которые вблизи кажутся бурей, а со временем становятся узором.'
        ]
    },
    planet_2: {
        icon: '🧊',
        title: 'Ледяной кристалл',
        meta: 'Орбита III · 100 а.е.',
        lines: [
            'Гладкая кора из водяного и метанового льда отражает звёздный свет, как тихое зеркало.',
            'Под километрами тишины и холода здесь может скрываться тёплый подлёдный океан.',
            'Хранилище моментов, которые вы бережно заморозили, чтобы однажды к ним вернуться.'
        ]
    },
    planet_3: {
        icon: '🌋',
        title: 'Вулканическое сердце',
        meta: 'Орбита IV · 120 а.е.',
        lines: [
            'Раскалённые разломы светятся в темноте космоса, словно угли костра на далёком берегу.',
            'Приливные силы постоянно перекраивают её поверхность, не давая миру остыть.',
            'Место для самых ярких вспышек чувств — тех, что меняют орбиту всей жизни.'
        ]
    },
    planet_4: {
        icon: '🪐',
        title: 'Властелин колец',
        meta: 'Орбита V · 160 а.е.',
        lines: [
            'Миллиарды ледяных осколков выстроились в тончайший диск шириной в сотни тысяч километров.',
            'Каждая пылинка в кольце движется по своей орбите, но вместе они создают идеальную гармонию.',
            'Как и созвездия: отдельные дни складываются в единый светящийся круг.'
        ]
    },
    planet_5: {
        icon: '🏜️',
        title: 'Дюны тишины',
        meta: 'Орбита VI · 200 а.е.',
        lines: [
            'Бескрайние золотые пустыни под разрежённым небом, где ветер рисует медленные волны на песке.',
            'Закаты здесь окрашены в холодный голубой оттенок из-за тонкой космической пыли.',
            'Пространство для паузы, когда хочется просто послушать тишину между звёздами.'
        ]
    },
    planet_6: {
        icon: '🌊',
        title: 'Океан отражений',
        meta: 'Орбита VII · 240 а.е.',
        lines: [
            'Планета, целиком укрытая глубоким сапфировым океаном без единого материка.',
            'В её волнах отражаются все туманности и звёзды, которые вы зажгли в этой Вселенной.',
            'Напоминание о глубине чувств, для которых не нужны берега и границы.'
        ]
    },
    planet_7: {
        icon: '🧪',
        title: 'Изумрудный рубеж',
        meta: 'Орбита VIII · 270 а.е.',
        lines: [
            'Далёкий мир с плотной светящейся дымкой, где солнечный свет уже почти равен звёздному.',
            'За её орбитой начинается холодный пояс Койпера и неизведанная окраина системы.',
            'Точка, откуда особенно красиво оборачиваться назад и видеть всю свою галактику целиком.'
        ]
    },
    pulsar: {
        icon: '⚡',
        title: 'Пульсар PSR-Vela',
        meta: 'Нейтронная звезда · Маяк времени',
        lines: [
            'Сверхплотный остаток звезды, вращающийся с точностью атомных часов и посылающий два луча-джета.',
            'Его мягкий радиопульс отмеряет ритм вашей Вселенной, слышимый при подлёте ближе.',
            'Космический метроном: даже в самой глубокой темноте всегда есть ровный свет маяка.'
        ]
    },
    blackhole: {
        icon: '🕳️',
        title: 'Гаргантюа',
        meta: 'Сверхмассивная чёрная дыра · Горизонт событий',
        lines: [
            'Гравитация здесь настолько сильна, что искривляет сам свет в сияющее кольцо аккреционного диска.',
            'У горизонта событий время замедляется, а звук уходит в глубокое гравитационное красное смещение.',
            'Сюда можно отпустить тяжёлые мысли из Тихого уголка — оставив лишь тихое излучение Хокинга.'
        ]
    }
};

export function openLandmarkCard(key) {
    const info = LANDMARK_CARDS[key];
    if (!info) return;
    const modal = document.getElementById('landmark-card-modal');
    if (!modal) return;
    soundEngine?.play?.('open');
    document.getElementById('landmark-card-icon').textContent = info.icon;
    document.getElementById('landmark-card-title').textContent = info.title;
    document.getElementById('landmark-card-meta').textContent = info.meta;
    const body = document.getElementById('landmark-card-lines');
    if (body) {
        body.innerHTML = info.lines.map(l => `<p class="landmark-line">${escapeHtml(l)}</p>`).join('');
    }
    modal.classList.add('open');
}

function mountLandmarkCardModal() {
    if (document.getElementById('landmark-card-modal')) return;
    const modal = document.createElement('div');
    modal.id = 'landmark-card-modal';
    modal.className = 'globe-modal-backdrop';
    modal.innerHTML = `
        <div class="news-card-modal landmark-card-box">
            <div class="news-card-top">
                <span class="news-card-badge" id="landmark-card-meta">Лендмарк</span>
                <button type="button" class="close-btn" id="landmark-close-btn">Закрыть</button>
            </div>
            <div class="landmark-header-row">
                <span id="landmark-card-icon" class="landmark-big-icon">🪐</span>
                <h3 id="landmark-card-title" class="landmark-title">Объект</h3>
            </div>
            <div id="landmark-card-lines" class="landmark-lines"></div>
        </div>
    `;
    document.body.appendChild(modal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.remove('open');
    });
    document.getElementById('landmark-close-btn')?.addEventListener('click', () => {
        modal.classList.remove('open');
    });
}

// ============================================================================
// ЭТАП 2.4: ЗОНД «ВОЯДЖЕР / ЗОЛОТАЯ ПЛАСТИНКА» + РАДАР В ЛАБОРАТОРИИ
// ============================================================================
export async function openVoyagerModal() {
    const modal = document.getElementById('voyager-record-modal');
    if (!modal) return;
    soundEngine?.play?.('star');
    await setVoyagerDiscovered(true);

    const saved = await dbGetMeta('voyagerGoldenRecord');
    const textarea = document.getElementById('voyager-message-input');
    const metaEl = document.getElementById('voyager-saved-meta');
    if (textarea) textarea.value = (saved && saved.text) ? saved.text : '';
    if (metaEl) {
        metaEl.textContent = (saved && saved.updatedAt)
            ? `Последняя запись: ${new Date(saved.updatedAt).toLocaleString('ru-RU')}`
            : 'Пластинка ждёт вашего главного послания во Вселенную.';
    }
    document.getElementById('voyager-radar-modal')?.classList.remove('open');
    modal.classList.add('open');
}

export async function openVoyagerRadarOrRecord() {
    if (typeof state.ui.closeAllPanels === 'function') state.ui.closeAllPanels();
    const bearing = (typeof window.getVoyagerBearing === 'function') ? window.getVoyagerBearing() : null;
    let persistedFound = Boolean(state.voyagerDiscovered);
    if (!persistedFound) {
        try {
            persistedFound = Boolean(await dbGetMeta('voyagerDiscovered'));
            if (persistedFound) state.voyagerDiscovered = true;
        } catch (_) {}
    }

    if (persistedFound || (bearing && bearing.discovered)) {
        await openVoyagerModal();
        return;
    }

    const modal = document.getElementById('voyager-radar-modal');
    if (!modal) return;
    soundEngine?.play?.('open');
    const infoEl = document.getElementById('voyager-radar-reading');
    if (infoEl) {
        if (bearing && Number.isFinite(bearing.distance)) {
            const dist = Math.round(bearing.distance);
            const ang = Math.round(bearing.angleDeg || 0);
            infoEl.textContent = `📡 Слабый радиопеленг: дистанция ~${dist} ед. · азимут ${ang}°. Включите режим 1-го лица и летите на сигнал в дальнем поясе Койпера!`;
        } else {
            infoEl.textContent = '📡 Где-то на окраине пояса Койпера (радиус ~520 ед.) дрейфует одинокий зонд с Золотой пластинкой. Перейдите в режим 1-го лица, чтобы поймать его радиомаяк.';
        }
    }
    modal.classList.add('open');
}

function mountVoyagerModals() {
    if (!document.getElementById('voyager-radar-modal')) {
        const radar = document.createElement('div');
        radar.id = 'voyager-radar-modal';
        radar.className = 'globe-modal-backdrop';
        radar.innerHTML = `
            <div class="news-card-modal voyager-box">
                <div class="news-card-top">
                    <span class="news-card-badge">📡 Глубокий космос · Сигнал</span>
                    <button type="button" class="close-btn" id="voyager-radar-close">Закрыть</button>
                </div>
                <div class="voyager-emblem">🛰️</div>
                <h3 class="voyager-title">Неизвестный зонд у пояса Койпера</h3>
                <p id="voyager-radar-reading" class="voyager-desc"></p>
                <div class="voyager-actions">
                    <button type="button" class="btn-primary" id="voyager-start-fp-btn">👁 Включить 1-е лицо для поиска</button>
                    <button type="button" class="btn-secondary" id="voyager-peek-record-btn">🛰️ Открыть сигнал</button>
                </div>
            </div>
        `;
        document.body.appendChild(radar);
        radar.addEventListener('click', (e) => { if (e.target === radar) radar.classList.remove('open'); });
        document.getElementById('voyager-radar-close')?.addEventListener('click', () => radar.classList.remove('open'));
        document.getElementById('voyager-start-fp-btn')?.addEventListener('click', () => {
            radar.classList.remove('open');
            const fpBtn = document.getElementById('btn-first-person');
            if (fpBtn && !state.firstPersonMode) {
                fpBtn.style.display = 'block';
                fpBtn.click();
            }
            toast('📡 Слушайте мягкий радиопеленг Вояджера на окраине системы', 'cyan', 3600);
        });
        document.getElementById('voyager-peek-record-btn')?.addEventListener('click', () => {
            if (typeof window.flyToVoyager === 'function') {
                radar.classList.remove('open');
                window.flyToVoyager();
                setTimeout(() => openVoyagerModal(), 900);
            } else {
                openVoyagerModal();
            }
        });
    }

    if (!document.getElementById('voyager-record-modal')) {
        const rec = document.createElement('div');
        rec.id = 'voyager-record-modal';
        rec.className = 'globe-modal-backdrop';
        rec.innerHTML = `
            <div class="news-card-modal voyager-box voyager-gold-box">
                <div class="news-card-top">
                    <span class="news-card-badge" style="color:#ffd166; border-color:rgba(255,209,102,0.5);">💿 Золотая пластинка «Вояджера»</span>
                    <button type="button" class="close-btn" id="voyager-record-close">Закрыть</button>
                </div>
                <div class="voyager-emblem voyager-gold-disc">💿</div>
                <h3 class="voyager-title">Главное послание вашей Вселенной</h3>
                <p class="voyager-desc">Этот зонд унесёт одну вашу главную мысль за пределы звёздной системы — как послание сквозь вечность.</p>
                <form id="voyager-record-form" style="display:flex; flex-direction:column; gap:10px;">
                    <textarea id="voyager-message-input" class="form-control" rows="4" placeholder="Напишите своё главное послание во Вселенную..."></textarea>
                    <div id="voyager-saved-meta" style="font-size:0.76rem; color:var(--text-muted);"></div>
                    <div class="voyager-actions">
                        <button type="submit" class="btn-primary" style="flex:1;">💿 Записать на пластинку</button>
                        <button type="button" class="btn-secondary" id="voyager-fly-btn">🛰️ Прилететь к Вояджеру</button>
                    </div>
                </form>
            </div>
        `;
        document.body.appendChild(rec);
        rec.addEventListener('click', (e) => { if (e.target === rec) rec.classList.remove('open'); });
        document.getElementById('voyager-record-close')?.addEventListener('click', () => rec.classList.remove('open'));
        document.getElementById('voyager-fly-btn')?.addEventListener('click', () => {
            rec.classList.remove('open');
            if (typeof window.flyToVoyager === 'function') {
                window.flyToVoyager();
                toast('🛰️ Перелёт к зонду «Вояджер»', 'cyan');
            }
        });
        document.getElementById('voyager-record-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const text = (document.getElementById('voyager-message-input')?.value || '').trim();
            const payload = { text, author: state.currentAuthor, updatedAt: Date.now() };
            await dbSetMeta('voyagerGoldenRecord', payload);
            await setVoyagerDiscovered(true);
            const metaEl = document.getElementById('voyager-saved-meta');
            if (metaEl) metaEl.textContent = `Последняя запись: ${new Date(payload.updatedAt).toLocaleString('ru-RU')}`;
            soundEngine?.play?.('star');
            toast('💿 Послание выгравировано на Золотой пластинке!', 'cyan', 3200);
        });
    }
}

export function initStage1Features() {
    if (stage1Initialized) return;
    stage1Initialized = true;

    mountQuickCaptureModal();
    mountSpotlightModal();
    mountTimeMachineBar();
    mountLandmarkCardModal();
    mountVoyagerModals();
    scheduleHudMount();
    renderHawkingEchoes();

    // Глобальные хуки Этапа 2 для @scene_audio и HTML
    window.openLandmarkCard = openLandmarkCard;
    window.openVoyagerModal = openVoyagerModal;
    window.openVoyagerRadarOrRecord = openVoyagerRadarOrRecord;
    window.toggleTimeMachineBar = toggleTimeMachineBar;

    // Кнопки бэкапа в меню профиля
    document.getElementById('btn-export-backup')?.addEventListener('click', () => {
        document.getElementById('profile-dropdown')?.classList.remove('open');
        triggerExportBackup();
    });
    document.getElementById('btn-import-backup')?.addEventListener('click', () => {
        document.getElementById('profile-dropdown')?.classList.remove('open');
        document.getElementById('hidden-backup-import')?.click();
    });
    document.getElementById('hidden-backup-import')?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) await handleImportBackupFile(f);
    });

    // Глобальные хоткеи: N (Quick Capture), Ctrl+K / Cmd+K (Spotlight), Escape
    window.addEventListener('keydown', (e) => {
        const key = (e.key || '').toLowerCase();

        // Ctrl+K / Cmd+K работает всегда (даже поверх панелей)
        if ((e.ctrlKey || e.metaKey) && (key === 'k' || e.code === 'KeyK')) {
            e.preventDefault();
            const spot = document.getElementById('spotlight-modal');
            if (spot?.classList.contains('open')) closeSpotlightModal();
            else openSpotlightModal();
            return;
        }

        if (key === 'escape') {
            if (document.getElementById('spotlight-modal')?.classList.contains('open')) {
                closeSpotlightModal();
                return;
            }
            if (document.getElementById('quick-capture-modal')?.classList.contains('open')) {
                closeQuickCaptureModal();
                return;
            }
        }

        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (isEditableElement(document.activeElement)) return;
        if (document.getElementById('auth-modal')?.classList.contains('open')) return;
        if (document.getElementById('spotlight-modal')?.classList.contains('open')) return;
        if (document.getElementById('quick-capture-modal')?.classList.contains('open')) return;

        if (key === 'n' || e.code === 'KeyN') {
            e.preventDefault();
            openQuickCaptureModal();
        }
    });
}
