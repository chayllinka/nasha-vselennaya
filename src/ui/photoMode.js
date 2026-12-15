// ============================================================================
// Photo Mode, Extended Graphics Settings, Cinematic Auto-Tour,
// Cosmic Telemetry + Random Warp Jump, and Cosmic Toast Notifications
// ============================================================================

import { soundEngine } from '../audio/soundEngine.js';

const STORAGE_KEY_GFX_EXT = 'our_universe_gfx_extended_v1';
const STORAGE_KEY_PASSPORT_STAMP = 'our_universe_photo_passport_v1';

function loadPassportStampPref() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_PASSPORT_STAMP);
        return raw === null ? true : raw === '1';
    } catch {
        return true;
    }
}

function savePassportStampPref(enabled) {
    try {
        localStorage.setItem(STORAGE_KEY_PASSPORT_STAMP, enabled ? '1' : '0');
    } catch {
        // ignore storage errors
    }
}

const defaultExtendedGfx = {
    bloom: 1.0,
    cinematicEvents: true,
    cameraDrift: true
};

function loadExtendedGfx() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_GFX_EXT);
        if (!raw) return { ...defaultExtendedGfx };
        const parsed = JSON.parse(raw);
        return {
            bloom: Number.isFinite(parsed.bloom) ? Math.max(0, Math.min(1.5, parsed.bloom)) : 1.0,
            cinematicEvents: parsed.cinematicEvents !== false,
            cameraDrift: parsed.cameraDrift !== false
        };
    } catch {
        return { ...defaultExtendedGfx };
    }
}

function saveExtendedGfx(cfg) {
    try {
        localStorage.setItem(STORAGE_KEY_GFX_EXT, JSON.stringify(cfg));
    } catch {
        // ignore storage errors
    }
}

// ----------------------------------------------------------------------------
// Cosmic Toast Notification System
// ----------------------------------------------------------------------------
let toastContainer = null;

export function showCosmicToast(message, variant = 'cyan', durationMs = 2800) {
    if (typeof document === 'undefined' || !message) return;
    if (!toastContainer) {
        toastContainer = document.getElementById('cosmic-toast-container');
        if (!toastContainer) {
            toastContainer = document.createElement('div');
            toastContainer.id = 'cosmic-toast-container';
            document.body.appendChild(toastContainer);
        }
    }

    const toast = document.createElement('div');
    toast.className = `cosmic-toast${variant === 'pink' ? ' toast-pink' : ''}`;
    toast.textContent = message;
    toastContainer.appendChild(toast);

    while (toastContainer.children.length > 3) {
        toastContainer.firstElementChild.remove();
    }

    setTimeout(() => {
        toast.classList.add('toast-out');
        setTimeout(() => toast.remove(), 260);
    }, durationMs);
}

if (typeof window !== 'undefined') {
    window.showCosmicToast = showCosmicToast;
}

// ----------------------------------------------------------------------------
// Cinematic Intro Enhancement (skip on click / key + subtitle)
// ----------------------------------------------------------------------------
export function enhanceCinematicIntro() {
    if (typeof document === 'undefined') return;
    const intro = document.getElementById('intro-overlay');
    if (!intro || intro.dataset.enhanced === '1') return;
    intro.dataset.enhanced = '1';

    if (!intro.querySelector('.intro-subtitle')) {
        const sub = document.createElement('div');
        sub.className = 'intro-subtitle';
        sub.textContent = 'Карта воспоминаний и космоса';
        intro.appendChild(sub);
    }
    if (!intro.querySelector('.intro-skip-hint')) {
        const hint = document.createElement('div');
        hint.className = 'intro-skip-hint';
        hint.textContent = 'Нажмите, чтобы войти';
        intro.appendChild(hint);
    }

    let dismissed = false;
    const onIntroKeydown = (e) => {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
            dismissIntro();
        }
    };
    const dismissIntro = () => {
        if (
            dismissed ||
            intro.dataset.dismissed === '1' ||
            intro.classList.contains('fade-out') ||
            intro.style.display === 'none' ||
            getComputedStyle(intro).display === 'none'
        ) {
            return;
        }
        dismissed = true;
        intro.dataset.dismissed = '1';
        intro.removeEventListener('click', dismissIntro);
        window.removeEventListener('keydown', onIntroKeydown);
        soundEngine.unlock();
        soundEngine.play('whoosh', { duration: 0.55 });
        intro.classList.add('fade-out');
        setTimeout(() => {
            intro.style.display = 'none';
        }, 720);
    };

    intro.addEventListener('click', dismissIntro);
    window.addEventListener('keydown', onIntroKeydown);
}

// ----------------------------------------------------------------------------
// Main Controller
// ----------------------------------------------------------------------------
let controllerInstance = null;

export function initPhotoMode(ctx = {}) {
    if (typeof document === 'undefined') return null;

    if (controllerInstance) {
        controllerInstance.updateContext(ctx);
        return controllerInstance;
    }

    soundEngine.init();
    enhanceCinematicIntro();

    let sceneCtx = { ...ctx };
    let isPhotoMode = false;
    let labelsHidden = false;
    let passportStampEnabled = loadPassportStampPref();
    let savedFov = null;
    let hiddenLabelObjects = [];

    let isAutoTourActive = false;
    let tourTimer = null;
    let tourIndex = 0;

    const extGfx = loadExtendedGfx();

    // Helper to safely access 3D context properties whether passed directly or via getters
    const getScene = () => (typeof sceneCtx.getScene === 'function' ? sceneCtx.getScene() : sceneCtx.scene) || window.scene || null;
    const getThreeCamera = () => (typeof sceneCtx.getThreeCamera === 'function' ? sceneCtx.getThreeCamera() : sceneCtx.threeCamera) || window.threeCamera || null;
    const getRenderer = () => (typeof sceneCtx.getRenderer === 'function' ? sceneCtx.getRenderer() : sceneCtx.renderer) || window.renderer || null;
    const getCameraState = () => (typeof sceneCtx.getCamera === 'function' ? sceneCtx.getCamera() : sceneCtx.camera) || window.camera || null;
    const getStarsGroup = () => sceneCtx.starsGroup || window.starsGroup || null;
    const getPlanets = () => sceneCtx.planets3D || window.planets3D || [];
    const getVisualEffects = () => sceneCtx.visualEffects || window.visualEffects || window.__visualEffects || null;

    // ------------------------------------------------------------------------
    // 1. Mount Top-Left Utility HUD (Mute, Photo Mode, Auto-Tour, Graphics)
    // ------------------------------------------------------------------------
    let topBar = document.querySelector('.hud-top-actions');
    if (!topBar) {
        topBar = document.createElement('div');
        topBar.className = 'hud-top-actions';
        topBar.innerHTML = `
            <button type="button" id="btn-sound-toggle" class="hud-icon-btn" title="Звук космоса (вкл/выкл)" aria-label="Звук">
                <span class="sound-icon">🔊</span>
            </button>
            <button type="button" id="btn-photo-mode" class="hud-icon-btn" title="Фоторежим (клавиша P)" aria-label="Фоторежим">
                <span>📷</span><span class="hud-btn-label">Фото</span>
            </button>
            <button type="button" id="btn-auto-tour" class="hud-icon-btn" title="Кинематографичный авто-тур (клавиша T)" aria-label="Авто-тур">
                <span>✨</span><span class="hud-btn-label">Тур</span>
            </button>
            <button type="button" id="btn-graphics-popover" class="hud-icon-btn" title="Настройки графики и эффектов" aria-label="Графика">
                <span>⚙️</span>
            </button>
        `;
        document.body.appendChild(topBar);
    }

    const btnSound = document.getElementById('btn-sound-toggle');
    const btnPhoto = document.getElementById('btn-photo-mode');
    const btnTour = document.getElementById('btn-auto-tour');
    const btnGfxPop = document.getElementById('btn-graphics-popover');

    function syncMuteButton() {
        if (!btnSound) return;
        const muted = soundEngine.isMuted();
        btnSound.classList.toggle('muted', muted);
        const iconEl = btnSound.querySelector('.sound-icon');
        if (iconEl) iconEl.textContent = muted ? '🔇' : '🔊';
        btnSound.title = muted ? 'Включить звук космоса' : 'Выключить звук космоса';
    }
    syncMuteButton();
    soundEngine.onChange(syncMuteButton);

    btnSound?.addEventListener('click', (e) => {
        e.stopPropagation();
        const muted = soundEngine.toggleMute();
        showCosmicToast(muted ? '🔇 Звук выключен' : '🔊 Космический звук включён', 'cyan', 1800);
    });

    // ------------------------------------------------------------------------
    // 2. Mount Photo Mode UI (#photo-mode-frame, #photo-mode-flash, #photo-mode-bar)
    // ------------------------------------------------------------------------
    let photoFrame = document.getElementById('photo-mode-frame');
    if (!photoFrame) {
        photoFrame = document.createElement('div');
        photoFrame.id = 'photo-mode-frame';
        document.body.appendChild(photoFrame);
    }

    let photoFlash = document.getElementById('photo-mode-flash');
    if (!photoFlash) {
        photoFlash = document.createElement('div');
        photoFlash.id = 'photo-mode-flash';
        document.body.appendChild(photoFlash);
    }

    let photoBar = document.getElementById('photo-mode-bar');
    if (!photoBar) {
        photoBar = document.createElement('div');
        photoBar.id = 'photo-mode-bar';
        photoBar.innerHTML = `
            <button type="button" id="photo-capture-btn" class="btn-primary photo-capture-btn" data-sfx="photo">
                <span>📸</span><span>Сделать снимок</span>
            </button>
            <label class="photo-control-group" title="Угол обзора камеры (FOV)">
                <span>FOV</span>
                <input type="range" id="photo-fov-slider" class="photo-fov-slider" min="35" max="95" step="1" value="60" />
                <span id="photo-fov-val" class="gfx-value-badge">60°</span>
            </label>
            <button type="button" id="photo-toggle-labels" class="photo-toggle-pill" data-sfx="toggle">
                🏷️ Скрыть подписи
            </button>
            <label class="photo-control-group" title="Накладывать Паспорт Вселенной со статистикой на скачиваемый PNG" style="cursor:pointer; user-select:none; gap:6px;">
                <input type="checkbox" id="photo-passport-toggle" style="accent-color: var(--neon-cyan, #00f0ff); cursor:pointer;" ${passportStampEnabled ? 'checked' : ''} />
                <span>🪪 Штамп Вселенной</span>
            </label>
            <button type="button" id="photo-exit-btn" class="btn-secondary" data-sfx="modalClose">
                Выйти (Esc)
            </button>
        `;
        document.body.appendChild(photoBar);
    }

    const fovSlider = document.getElementById('photo-fov-slider');
    const fovVal = document.getElementById('photo-fov-val');
    const btnToggleLabels = document.getElementById('photo-toggle-labels');
    const passportToggle = document.getElementById('photo-passport-toggle');
    const btnCapture = document.getElementById('photo-capture-btn');
    const btnExitPhoto = document.getElementById('photo-exit-btn');

    if (passportToggle) {
        passportToggle.checked = passportStampEnabled;
        passportToggle.addEventListener('change', () => {
            passportStampEnabled = Boolean(passportToggle.checked);
            savePassportStampPref(passportStampEnabled);
            soundEngine.play('toggle');
        });
    }

    function getUniversePassportStats() {
        const api = typeof window.getScene3DApi === 'function' ? window.getScene3DApi() : null;
        const st = sceneCtx.state || null;
        let starsCount = 0;
        let constellationsCount = 0;
        let nebulaeCount = 0;

        if (api && typeof api.getStats === 'function') {
            const s = api.getStats();
            starsCount = s.stars || 0;
            constellationsCount = s.constellations || 0;
            nebulaeCount = s.nebulae || 0;
        } else if (st) {
            const list = Array.isArray(st.stars) ? st.stars : [];
            starsCount = list.filter((item) => (!item.type || item.type === 'star') && !item.isDim).length;
            constellationsCount = Array.isArray(st.constellations) ? st.constellations.length : 0;
            nebulaeCount = list.filter((item) => item.type === 'nebula').length;
        }

        const rawAuthor = st && typeof st.currentAuthor === 'string' ? st.currentAuthor.trim() : '';
        const author = rawAuthor && rawAuthor !== 'Гость' ? rawAuthor : '';
        return { stars: starsCount, constellations: constellationsCount, nebulae: nebulaeCount, author };
    }

    function drawRoundedRectPath(ctx2d, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx2d.beginPath();
        ctx2d.moveTo(x + radius, y);
        ctx2d.arcTo(x + w, y, x + w, y + h, radius);
        ctx2d.arcTo(x + w, y + h, x, y + h, radius);
        ctx2d.arcTo(x, y + h, x, y, radius);
        ctx2d.arcTo(x, y, x + w, y, radius);
        ctx2d.closePath();
    }

    function composePassportPng(sourceCanvas) {
        const w = sourceCanvas.width || window.innerWidth;
        const h = sourceCanvas.height || window.innerHeight;
        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const c = offscreen.getContext('2d');
        c.drawImage(sourceCanvas, 0, 0, w, h);

        const stats = getUniversePassportStats();
        const scale = Math.max(0.75, Math.min(1.65, Math.min(w, h * 1.6) / 1100));
        const padX = Math.round(22 * scale);
        const padY = Math.round(16 * scale);
        const margin = Math.round(28 * scale);

        const now = new Date();
        const dateStr = now.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const titleLine = stats.author
            ? `✦ ПАСПОРТ ВСЕЛЕННОЙ · ${stats.author.toUpperCase()}`
            : '✦ ПАСПОРТ ВСЕЛЕННОЙ · НАША ВСЕЛЕННАЯ';
        const statsLine = `⭐ Звёзд: ${stats.stars}   ·   ✨ Созвездий: ${stats.constellations}   ·   🌌 Туманностей: ${stats.nebulae}`;

        const titleFontSize = Math.round(15 * scale);
        const statsFontSize = Math.round(17 * scale);
        const dateFontSize = Math.round(13 * scale);

        c.save();
        c.font = `700 ${titleFontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        const titleW = c.measureText(titleLine).width;
        c.font = `500 ${statsFontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        const statsW = c.measureText(statsLine).width;
        c.font = `500 ${dateFontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        const dateW = c.measureText(dateStr).width;

        const boxW = Math.min(w - margin * 2, Math.max(titleW + dateW + 26 * scale, statsW) + padX * 2);
        const boxH = Math.round(padY * 2 + titleFontSize + statsFontSize + 18 * scale);
        const boxX = margin;
        const boxY = h - boxH - margin;

        // Полупрозрачная космическая плашка
        c.shadowColor = 'rgba(0, 0, 0, 0.55)';
        c.shadowBlur = Math.round(20 * scale);
        c.shadowOffsetY = Math.round(6 * scale);
        drawRoundedRectPath(c, boxX, boxY, boxW, boxH, Math.round(14 * scale));
        c.fillStyle = 'rgba(6, 10, 28, 0.68)';
        c.fill();

        // Неоновая рамка
        c.shadowBlur = 0;
        c.shadowOffsetY = 0;
        const borderGrad = c.createLinearGradient(boxX, boxY, boxX + boxW, boxY + boxH);
        borderGrad.addColorStop(0, 'rgba(0, 240, 255, 0.58)');
        borderGrad.addColorStop(0.55, 'rgba(130, 90, 255, 0.42)');
        borderGrad.addColorStop(1, 'rgba(255, 42, 133, 0.52)');
        c.strokeStyle = borderGrad;
        c.lineWidth = Math.max(1.2, 1.5 * scale);
        c.stroke();

        // Заголовок + дата
        c.textBaseline = 'top';
        c.textAlign = 'left';
        c.font = `700 ${titleFontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        c.fillStyle = '#7bf4ff';
        c.fillText(titleLine, boxX + padX, boxY + padY);

        c.textAlign = 'right';
        c.font = `500 ${dateFontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        c.fillStyle = 'rgba(210, 226, 255, 0.72)';
        c.fillText(dateStr, boxX + boxW - padX, boxY + padY + Math.round(1 * scale));

        // Тонкий разделитель
        const divY = boxY + padY + titleFontSize + Math.round(8 * scale);
        c.beginPath();
        c.moveTo(boxX + padX, divY);
        c.lineTo(boxX + boxW - padX, divY);
        c.strokeStyle = 'rgba(0, 240, 255, 0.22)';
        c.lineWidth = Math.max(1, scale);
        c.stroke();

        // Строка статистики
        c.textAlign = 'left';
        c.font = `500 ${statsFontSize}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        c.fillStyle = '#eef5ff';
        c.fillText(statsLine, boxX + padX, divY + Math.round(9 * scale));

        c.restore();
        return offscreen.toDataURL('image/png');
    }

    function setLabelsVisibility(hidden) {
        labelsHidden = Boolean(hidden);
        if (sceneCtx.state) {
            sceneCtx.state.photoHideLabels = labelsHidden;
        }
        const scene = getScene();

        // Restore previously hidden objects first
        if (!labelsHidden && hiddenLabelObjects.length) {
            hiddenLabelObjects.forEach((obj) => {
                if (obj) obj.visible = true;
            });
            hiddenLabelObjects = [];
        }

        if (labelsHidden && scene && typeof scene.traverse === 'function') {
            hiddenLabelObjects = [];
            scene.traverse((obj) => {
                if (!obj.visible) return;
                const isLabel =
                    (obj.userData && (obj.userData.isLabel || obj.userData.type === 'label' || obj.userData.kind === 'label')) ||
                    (typeof obj.name === 'string' && /label|caption|tag|text/i.test(obj.name));
                if (isLabel) {
                    obj.visible = false;
                    hiddenLabelObjects.push(obj);
                }
            });
        }

        if (btnToggleLabels) {
            btnToggleLabels.classList.toggle('active', labelsHidden);
            btnToggleLabels.textContent = labelsHidden ? '🏷️ Показать подписи' : '🏷️ Скрыть подписи';
        }
    }

    function enterPhotoMode() {
        if (isPhotoMode) return;
        isPhotoMode = true;
        if (sceneCtx.state) {
            sceneCtx.state.photoModeActive = true;
        }
        if (isAutoTourActive) stopAutoTour(false);
        closeGraphicsPopover();

        // Close any open screen panels so the canvas is fully visible
        document.querySelectorAll('.screen-panel.open').forEach((p) => p.classList.remove('open'));
        document.getElementById('profile-dropdown')?.classList.remove('open');

        const cam3d = getThreeCamera();
        if (cam3d && typeof cam3d.fov === 'number') {
            savedFov = cam3d.fov;
            if (fovSlider) fovSlider.value = String(Math.round(savedFov));
            if (fovVal) fovVal.textContent = `${Math.round(savedFov)}°`;
        }

        document.body.classList.add('photo-mode-active');
        btnPhoto?.classList.add('active');
        soundEngine.play('modalOpen');
        showCosmicToast('📷 Фоторежим активен · Нажмите Esc для выхода', 'cyan', 2200);
    }

    function exitPhotoMode() {
        if (!isPhotoMode) return;
        isPhotoMode = false;
        if (sceneCtx.state) {
            sceneCtx.state.photoModeActive = false;
        }
        document.body.classList.remove('photo-mode-active');
        btnPhoto?.classList.remove('active');

        const cam3d = getThreeCamera();
        if (cam3d && savedFov !== null) {
            cam3d.fov = savedFov;
            if (typeof cam3d.updateProjectionMatrix === 'function') {
                cam3d.updateProjectionMatrix();
            }
            savedFov = null;
        }
        if (labelsHidden) {
            setLabelsVisibility(false);
        }
    }

    function capturePhoto() {
        const renderer = getRenderer();
        const scene = getScene();
        const cam3d = getThreeCamera();
        const canvas2d = document.getElementById('space-canvas');

        let dataUrl = null;
        let sourceCanvas = null;
        try {
            const ve = getVisualEffects();
            if (renderer && renderer.domElement) {
                // Force an immediate render frame (with bloom if active) right before readback
                if (typeof sceneCtx.renderFrame === 'function') {
                    sceneCtx.renderFrame();
                } else if (ve && typeof ve.renderWithVisualEffects === 'function' && scene && cam3d) {
                    ve.renderWithVisualEffects({ renderer, scene, threeCamera: cam3d });
                } else if (scene && cam3d && typeof renderer.render === 'function') {
                    renderer.render(scene, cam3d);
                }
                sourceCanvas = renderer.domElement;
            } else if (canvas2d && canvas2d.style.display !== 'none') {
                sourceCanvas = canvas2d;
            }
            if (sourceCanvas) {
                dataUrl = passportStampEnabled
                    ? composePassportPng(sourceCanvas)
                    : sourceCanvas.toDataURL('image/png');
            }
        } catch (err) {
            console.warn('[PhotoMode] Capture failed:', err);
        }

        if (!dataUrl) {
            showCosmicToast('Не удалось захватить кадр', 'pink', 2400);
            return;
        }

        // Camera flash effect
        photoFlash.classList.remove('flash-anim');
        void photoFlash.offsetWidth;
        photoFlash.classList.add('flash-anim');

        const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const link = document.createElement('a');
        link.download = passportStampEnabled
            ? `nasha-vselennaya-passport-${ts}.png`
            : `nasha-vselennaya-${ts}.png`;
        link.href = dataUrl;
        document.body.appendChild(link);
        link.click();
        link.remove();

        showCosmicToast(
            passportStampEnabled ? '🪪 Паспорт Вселенной сохранён в PNG' : '✨ Снимок сохранён в PNG',
            'cyan',
            2600
        );
    }

    btnPhoto?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isPhotoMode) exitPhotoMode();
        else enterPhotoMode();
    });

    btnExitPhoto?.addEventListener('click', exitPhotoMode);
    btnCapture?.addEventListener('click', capturePhoto);
    btnToggleLabels?.addEventListener('click', () => setLabelsVisibility(!labelsHidden));

    fovSlider?.addEventListener('input', () => {
        const val = Number(fovSlider.value);
        if (fovVal) fovVal.textContent = `${val}°`;
        const cam3d = getThreeCamera();
        if (cam3d && typeof cam3d.fov === 'number') {
            cam3d.fov = val;
            if (typeof cam3d.updateProjectionMatrix === 'function') {
                cam3d.updateProjectionMatrix();
            }
        }
    });

    // ------------------------------------------------------------------------
    // 3. Extended Graphics Settings Popover
    // ------------------------------------------------------------------------
    let gfxPopover = document.getElementById('graphics-popover');
    if (!gfxPopover) {
        gfxPopover = document.createElement('div');
        gfxPopover.id = 'graphics-popover';
        gfxPopover.innerHTML = `
            <div class="gfx-pop-header">
                <span class="gfx-pop-title">⚙️ Графика и космос</span>
                <button type="button" class="close-btn" id="close-gfx-popover" style="padding:3px 9px;">✕</button>
            </div>
            <div class="gfx-section">
                <div class="gfx-label-row">
                    <span>Качество рендера</span>
                </div>
                <div class="gfx-segmented" id="gfx-quality-segmented">
                    <button type="button" class="gfx-seg-btn" data-quality="high">Высокое</button>
                    <button type="button" class="gfx-seg-btn" data-quality="medium">Среднее</button>
                    <button type="button" class="gfx-seg-btn" data-quality="low">Низкое</button>
                </div>
            </div>
            <div class="gfx-section">
                <div class="gfx-label-row">
                    <span>Свечение (Bloom)</span>
                    <span id="gfx-bloom-val" class="gfx-value-badge">100%</span>
                </div>
                <input type="range" id="gfx-bloom-slider" min="0" max="150" step="5" value="100" style="width:100%; accent-color: var(--neon-cyan); cursor:pointer;" />
            </div>
            <label class="gfx-switch-row">
                <span>Космические события и туманности</span>
                <input type="checkbox" id="gfx-events-toggle" class="gfx-switch-input" checked />
            </label>
            <label class="gfx-switch-row">
                <span>Мягкий дрейф камеры</span>
                <input type="checkbox" id="gfx-drift-toggle" class="gfx-switch-input" checked />
            </label>
        `;
        document.body.appendChild(gfxPopover);
    }

    const segBtns = gfxPopover.querySelectorAll('.gfx-seg-btn');
    const bloomSlider = document.getElementById('gfx-bloom-slider');
    const bloomVal = document.getElementById('gfx-bloom-val');
    const eventsToggle = document.getElementById('gfx-events-toggle');
    const driftToggle = document.getElementById('gfx-drift-toggle');
    const closeGfxBtn = document.getElementById('close-gfx-popover');

    function applyExtendedGraphics() {
        const ve = getVisualEffects();
        if (typeof sceneCtx.setBloomMultiplier === 'function') {
            sceneCtx.setBloomMultiplier(extGfx.bloom);
        }
        if (typeof sceneCtx.setBloomIntensity === 'function') {
            sceneCtx.setBloomIntensity(extGfx.bloom);
        } else if (ve && typeof ve.setBloomIntensity === 'function') {
            ve.setBloomIntensity(extGfx.bloom);
        }

        if (typeof sceneCtx.setCosmicEventsEnabled === 'function') {
            sceneCtx.setCosmicEventsEnabled(extGfx.cinematicEvents);
        } else if (ve && typeof ve.setCosmicEventsEnabled === 'function') {
            ve.setCosmicEventsEnabled(extGfx.cinematicEvents);
        } else if (ve && typeof ve.setCinematicEventsEnabled === 'function') {
            ve.setCinematicEventsEnabled(extGfx.cinematicEvents);
        }

        if (ve && typeof ve.setNebulaeEnabled === 'function') {
            ve.setNebulaeEnabled(extGfx.cinematicEvents);
        }

        if (typeof sceneCtx.setCameraDriftEnabled === 'function') {
            sceneCtx.setCameraDriftEnabled(extGfx.cameraDrift);
        } else if (ve && typeof ve.setCameraDriftEnabled === 'function') {
            ve.setCameraDriftEnabled(extGfx.cameraDrift);
        }

        // Also expose state on window so visualEffects can read it anytime
        window.__cosmicGraphicsPrefs = { ...extGfx };
    }

    function syncQualityUI(level) {
        const current = level || localStorage.getItem('graphicsQuality') || 'high';
        segBtns.forEach((b) => b.classList.toggle('active', b.dataset.quality === current));
        const profileSelect = document.getElementById('graphics-quality-select');
        if (profileSelect && profileSelect.value !== current) {
            profileSelect.value = current;
        }
    }

    if (bloomSlider) bloomSlider.value = String(Math.round(extGfx.bloom * 100));
    if (bloomVal) bloomVal.textContent = `${Math.round(extGfx.bloom * 100)}%`;
    if (eventsToggle) eventsToggle.checked = extGfx.cinematicEvents;
    if (driftToggle) driftToggle.checked = extGfx.cameraDrift;
    syncQualityUI();
    applyExtendedGraphics();

    function closeGraphicsPopover() {
        gfxPopover?.classList.remove('open');
        btnGfxPop?.classList.remove('active');
    }

    btnGfxPop?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !gfxPopover.classList.contains('open');
        document.getElementById('profile-dropdown')?.classList.remove('open');
        gfxPopover.classList.toggle('open', willOpen);
        btnGfxPop.classList.toggle('active', willOpen);
        if (willOpen) {
            syncQualityUI();
            soundEngine.play('modalOpen');
        } else {
            soundEngine.play('modalClose');
        }
    });

    closeGfxBtn?.addEventListener('click', closeGraphicsPopover);

    document.addEventListener('click', (e) => {
        if (gfxPopover.classList.contains('open') && !gfxPopover.contains(e.target) && e.target !== btnGfxPop && !btnGfxPop.contains(e.target)) {
            closeGraphicsPopover();
        }
    });

    segBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const q = btn.dataset.quality;
            syncQualityUI(q);
            try { localStorage.setItem('graphicsQuality', q); } catch {}
            if (typeof sceneCtx.applyGraphicsQuality === 'function') {
                sceneCtx.applyGraphicsQuality(q);
            } else if (typeof window.applyGraphicsQuality === 'function') {
                window.applyGraphicsQuality(q);
            } else {
                const profileSelect = document.getElementById('graphics-quality-select');
                if (profileSelect) {
                    profileSelect.value = q;
                    profileSelect.dispatchEvent(new Event('change'));
                }
            }
            const names = { high: 'Высокое', medium: 'Среднее', low: 'Низкое' };
            showCosmicToast(`⚙️ Качество графики: ${names[q] || q}`, 'cyan', 1800);
        });
    });

    bloomSlider?.addEventListener('input', () => {
        const pct = Number(bloomSlider.value);
        if (bloomVal) bloomVal.textContent = `${pct}%`;
        extGfx.bloom = pct / 100;
        saveExtendedGfx(extGfx);
        applyExtendedGraphics();
    });

    eventsToggle?.addEventListener('change', () => {
        extGfx.cinematicEvents = eventsToggle.checked;
        saveExtendedGfx(extGfx);
        applyExtendedGraphics();
        soundEngine.play('toggle');
    });

    driftToggle?.addEventListener('change', () => {
        extGfx.cameraDrift = driftToggle.checked;
        saveExtendedGfx(extGfx);
        applyExtendedGraphics();
        soundEngine.play('toggle');
    });

    // Keep synced when user changes #graphics-quality-select inside profile dropdown
    document.getElementById('graphics-quality-select')?.addEventListener('change', (e) => {
        syncQualityUI(e.target.value);
    });

    // ------------------------------------------------------------------------
    // 4. Unexpected Feature 1: Cinematic Auto-Tour + Feature 2: Random Warp
    // ------------------------------------------------------------------------
    let tourBanner = document.getElementById('auto-tour-banner');
    if (!tourBanner) {
        tourBanner = document.createElement('div');
        tourBanner.id = 'auto-tour-banner';
        tourBanner.innerHTML = `
            <span class="tour-dot"></span>
            <span id="auto-tour-caption" class="tour-caption">Авто-тур по Вселенной</span>
            <button type="button" id="tour-next-btn" class="btn-secondary" style="padding:4px 10px; font-size:0.74rem;" data-sfx="whoosh">Дальше →</button>
            <button type="button" id="tour-stop-btn" class="close-btn" style="padding:4px 10px; font-size:0.74rem;">Стоп</button>
        `;
        document.body.appendChild(tourBanner);
    }

    const tourCaption = document.getElementById('auto-tour-caption');
    const tourNextBtn = document.getElementById('tour-next-btn');
    const tourStopBtn = document.getElementById('tour-stop-btn');

    function collectCosmicTargets() {
        const targets = [];
        const THREE_REF = window.THREE;

        // 1. Always include the Sun / Solar System center
        targets.push({ name: '☀️ Солнечная система', x: 0, y: 0, z: 320 });

        // 2. User stars, nebulae & portals from starsGroup + state.starIndex
        const starsGroup = getStarsGroup();
        const st = sceneCtx.state;
        const starsArr = Array.isArray(sceneCtx.stars) ? sceneCtx.stars : (Array.isArray(st?.stars) ? st.stars : []);
        if (starsGroup && Array.isArray(starsGroup.children)) {
            starsGroup.children.forEach((obj) => {
                if (!obj.visible || !obj.position) return;
                const ud = obj.userData || {};
                const starId = ud.starId;
                const starData = starId
                    ? ((st && st.starIndex && typeof st.starIndex.get === 'function' ? st.starIndex.get(starId) : null) || starsArr.find((x) => x && x.id === starId))
                    : null;
                if (ud.isDim || (starData && (starData.isDim || starData.portalHidden))) return;

                const objType = ud.objType || (starData && starData.type) || ud.type || 'star';
                let title = null;
                if (objType === 'nebula') {
                    title = (starData && (starData.title || starData.customTitle || starData.tag || starData.customTag))
                        || ud.nebDisplayTag || ud.title || ud.tag || 'Туманность';
                } else if (objType === 'portal') {
                    title = (starData && (starData.title || starData.astroName || starData.author))
                        || ud.title || ud.name || 'Портал во времени';
                } else {
                    title = (starData && (starData.title || starData.astroName || starData.author))
                        || ud.title || ud.name || (starId ? 'Звезда' : null);
                }

                if (title) {
                    const icon = objType === 'nebula' ? '🌌' : objType === 'portal' ? '🌀' : '⭐';
                    const zOff = objType === 'nebula' ? 240 : objType === 'portal' ? 140 : 190;
                    targets.push({
                        name: `${icon} ${title}`,
                        x: obj.position.x,
                        y: obj.position.y,
                        z: (obj.position.z || 0) + zOff
                    });
                }
            });
        }

        // 2b. User constellations (with melody playback on arrival!)
        if (st && Array.isArray(st.constellations)) {
            st.constellations.forEach((c) => {
                if (!c || !Array.isArray(c.starIds) || !c.starIds.length) return;
                const litStars = c.starIds
                    .map((sid) => st.starIndex ? st.starIndex.get(sid) : (st.stars || []).find((x) => x && x.id === sid))
                    .filter((s) => s && !s.isDim && Number.isFinite(s.x) && Number.isFinite(s.y));
                if (!litStars.length) return;
                let sx = 0, sy = 0, sz = 0;
                litStars.forEach((s) => { sx += s.x; sy += -s.y; sz += (s.z || 0); });
                targets.push({
                    name: `✨ Созвездие «${c.title || 'Без названия'}»`,
                    x: sx / litStars.length,
                    y: sy / litStars.length,
                    z: (sz / litStars.length) + 230,
                    constellationStars: litStars
                });
            });
        }

        // 3. Planets
        const planets = getPlanets();
        if (Array.isArray(planets) && planets.length > 0 && THREE_REF) {
            const worldPos = new THREE_REF.Vector3();
            planets.slice(0, 4).forEach((p, idx) => {
                const mesh = p && (p.mesh || p.group || p);
                if (mesh && typeof mesh.getWorldPosition === 'function') {
                    mesh.getWorldPosition(worldPos);
                    const pName = (p.name || (mesh.userData && mesh.userData.name)) || `Планета ${idx + 1}`;
                    targets.push({
                        name: `🪐 ${pName}`,
                        x: worldPos.x,
                        y: worldPos.y,
                        z: worldPos.z + 150
                    });
                }
            });
        }

        // 4. Visual landmarks (Pulsar, Black Hole) exposed by @visuals
        const ve = getVisualEffects();
        const getLandmarksFn = ve && (ve.getCosmicLandmarks || ve.getLandmarks);
        if (typeof getLandmarksFn === 'function') {
            try {
                const rawLandmarks = getLandmarksFn.call(ve);
                const list = Array.isArray(rawLandmarks)
                    ? rawLandmarks
                    : (rawLandmarks && typeof rawLandmarks === 'object' ? Object.values(rawLandmarks) : []);
                list.forEach((lm) => {
                    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return;
                    if (lm.x === 0 && lm.y === 0 && (lm.z || 0) === 0) return; // Sun already added
                    const label = lm.label || lm.name || 'Космическое чудо';
                    const icon = /пульсар|pulsar/i.test(label) ? '💫' : /чёрн|black/i.test(label) ? '🕳️' : '✨';
                    targets.push({
                        name: `${icon} ${label}`,
                        x: lm.x,
                        y: lm.y,
                        z: Math.max(140, (lm.z || 0) + (lm.viewDist || 260))
                    });
                });
            } catch {}
        } else {
            // Fallback scan scene for named Pulsar / Black Hole groups
            const scene = getScene();
            if (scene && Array.isArray(scene.children)) {
                scene.children.forEach((child) => {
                    if (!child.name || !child.position) return;
                    if (/pulsar/i.test(child.name)) {
                        targets.push({ name: '💫 Пульсар', x: child.position.x, y: child.position.y, z: Math.max(140, child.position.z + 280) });
                    } else if (/blackhole|black_hole/i.test(child.name)) {
                        targets.push({ name: '🕳️ Чёрная дыра', x: child.position.x, y: child.position.y, z: Math.max(140, child.position.z + 320) });
                    }
                });
            }
        }

        return targets;
    }

    function flyCameraTo(target) {
        if (!target) return;
        soundEngine.play('whoosh', { duration: 0.78 });

        const targetZ = Math.max(120, Math.min(2400, target.z || 260));

        if (typeof sceneCtx.flyTo3D === 'function') {
            sceneCtx.flyTo3D(target.x, target.y, targetZ, 1500);
            return;
        }
        if (typeof sceneCtx.flyTo === 'function') {
            sceneCtx.flyTo(target.x, target.y, targetZ);
            return;
        }
        const cam = getCameraState();
        if (cam) {
            if ('targetX' in cam) cam.targetX = target.x;
            else cam.x = target.x;
            if ('targetY' in cam) cam.targetY = target.y;
            else cam.y = target.y;
            if ('targetZ' in cam) cam.targetZ = targetZ;
            else if ('z' in cam) cam.z = targetZ;
        }
    }

    function advanceTour() {
        const list = collectCosmicTargets();
        if (!list.length) return;
        const target = list[tourIndex % list.length];
        tourIndex = (tourIndex + 1) % list.length;
        if (tourCaption) tourCaption.textContent = `Летим к: ${target.name}`;
        flyCameraTo(target);
        if (Array.isArray(target.constellationStars) && target.constellationStars.length > 0) {
            setTimeout(() => {
                if (isAutoTourActive && typeof soundEngine.playConstellationMelody === 'function') {
                    soundEngine.playConstellationMelody(target.constellationStars);
                }
            }, 650);
        }
    }

    function startAutoTour() {
        if (isAutoTourActive) return;
        if (isPhotoMode) exitPhotoMode();
        closeGraphicsPopover();
        isAutoTourActive = true;
        btnTour?.classList.add('active');
        tourBanner?.classList.add('active');
        advanceTour();
        tourTimer = setInterval(advanceTour, 7200);
        showCosmicToast('✨ Кинематографичный авто-тур запущен', 'pink', 2200);
    }

    function stopAutoTour(silent = false) {
        if (!isAutoTourActive) return;
        isAutoTourActive = false;
        if (tourTimer) {
            clearInterval(tourTimer);
            tourTimer = null;
        }
        btnTour?.classList.remove('active');
        tourBanner?.classList.remove('active');
        if (!silent) {
            showCosmicToast('Авто-тур завершён', 'cyan', 1600);
        }
    }

    btnTour?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isAutoTourActive) stopAutoTour();
        else startAutoTour();
    });

    tourNextBtn?.addEventListener('click', () => {
        if (tourTimer) {
            clearInterval(tourTimer);
            tourTimer = setInterval(advanceTour, 7200);
        }
        advanceTour();
    });
    tourStopBtn?.addEventListener('click', () => stopAutoTour());

    // Stop auto-tour smoothly if user manually grabs the 3D scene
    const threeContainer = document.getElementById('three-container');
    threeContainer?.addEventListener('pointerdown', () => {
        if (isAutoTourActive) stopAutoTour(true);
    }, { passive: true });

    // ------------------------------------------------------------------------
    // 5. Unexpected Feature 2: Cosmic Telemetry HUD + Random Warp Jump
    // ------------------------------------------------------------------------
    let telemetryHud = document.getElementById('cosmic-telemetry-hud');
    if (!telemetryHud) {
        telemetryHud = document.createElement('div');
        telemetryHud.id = 'cosmic-telemetry-hud';
        telemetryHud.innerHTML = `
            <span class="telemetry-coords" id="telemetry-coords-text">X: 0 · Y: 0 · D: 0</span>
            <span class="telemetry-sep">|</span>
            <button type="button" id="btn-random-warp" title="Случайный прыжок к звезде или космическому чуду" data-sfx="whoosh">
                <span>🎲</span><span>Прыжок</span>
            </button>
        `;
        document.body.appendChild(telemetryHud);
    }

    const coordsText = document.getElementById('telemetry-coords-text');
    const btnRandomWarp = document.getElementById('btn-random-warp');

    let lastWarpName = null;
    btnRandomWarp?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isAutoTourActive) stopAutoTour(true);
        const list = collectCosmicTargets();
        if (!list.length) return;
        let pool = list.filter((item) => item.name !== lastWarpName);
        if (!pool.length) pool = list;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        lastWarpName = pick.name;
        flyCameraTo(pick);
        showCosmicToast(`🚀 Прыжок → ${pick.name}`, 'cyan', 2400);
    });

    // Lightweight 4Hz telemetry update loop (zero impact on 60fps render loop)
    setInterval(() => {
        if (!coordsText || document.body.classList.contains('photo-mode-active')) return;
        const cam3d = getThreeCamera();
        const cam = getCameraState();
        let x = 0, y = 0, z = 0;
        if (cam3d && cam3d.position) {
            x = Math.round(cam3d.position.x);
            y = Math.round(cam3d.position.y);
            z = Math.round(cam3d.position.z);
        } else if (cam) {
            x = Math.round(cam.x || 0);
            y = Math.round(cam.y || 0);
            z = Math.round(cam.z || 0);
        }
        const dist = Math.round(Math.hypot(x, y, z));
        coordsText.textContent = `X:${x} Y:${y} · ${dist} а.е.`;
    }, 250);

    // ------------------------------------------------------------------------
    // 6. Keyboard Shortcuts (P = Photo Mode, T = Auto-Tour, Esc = Exit/Close)
    // ------------------------------------------------------------------------
    window.addEventListener('keydown', (e) => {
        const tag = document.activeElement && document.activeElement.tagName;
        const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable);
        if (isTyping) return;

        if (e.key === 'Escape') {
            if (isPhotoMode) {
                exitPhotoMode();
            } else if (gfxPopover.classList.contains('open')) {
                closeGraphicsPopover();
            } else if (isAutoTourActive) {
                stopAutoTour();
            }
        } else if ((e.key === 'p' || e.key === 'P' || e.key === 'з' || e.key === 'З') && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (isPhotoMode) exitPhotoMode();
            else enterPhotoMode();
        } else if ((e.key === 't' || e.key === 'T' || e.key === 'е' || e.key === 'Е') && !e.ctrlKey && !e.metaKey && !e.altKey) {
            if (isAutoTourActive) stopAutoTour();
            else startAutoTour();
        }
    });

    controllerInstance = {
        updateContext(nextCtx = {}) {
            sceneCtx = { ...sceneCtx, ...nextCtx };
            applyExtendedGraphics();
        },
        enterPhotoMode,
        exitPhotoMode,
        capturePhoto,
        setPassportStampEnabled(enabled) {
            passportStampEnabled = Boolean(enabled);
            savePassportStampPref(passportStampEnabled);
            if (passportToggle) passportToggle.checked = passportStampEnabled;
        },
        startAutoTour,
        stopAutoTour,
        showToast: showCosmicToast,
        getExtendedGraphics: () => ({ ...extGfx })
    };

    return controllerInstance;
}

export default initPhotoMode;
