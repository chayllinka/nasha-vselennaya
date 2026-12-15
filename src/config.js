// Конфигурация, константы и общее состояние приложения «Наша Вселенная»

export const DB_NAME = 'OurUniverseStage1DB';
export const DB_VERSION = 7;

export const NEBULA_TAGS = [
    '#MadeMeSmile', '#MadeMeSad', '#LeftMeSpeechless', '#IWasCryingBecauseOfThat',
    '#MadeMeOnCloudNine', '#MadeMeFeelI\'mNotAlone', '#IWasSoAngryBecauseOfThat',
    '#MadeMeFeelLoved', '#OnceVibedThis', '#ThisPlaceWasEverything', '#HitDifferent',
    '#StirredSomethingInMe', '#FoundMyConstellation', '#FeltLikeGravityVanished',
    '#MapOfMyHeart', '#MomentThatShiftedMe'
];

export const NEBULA_COLORS = [0xff2a85, 0x00f0ff, 0x7000ff, 0xffdd00, 0x00ff70, 0xff5500];

export const COMET_FLIGHT_MS = 300000; // 5 минут (O-22)

export const BASE_STAR_RADIUS = 14;
export const NEBULA_BIND_RADIUS = 160;
export const NEBULA_EXPAND_THRESHOLD = 12;
export const NEBULA_EXPAND_STEP = 40;

export const BASE_MIN_ZOOM = 0.35;
export const MAX_ZOOM = 2.8;
export const STAR_FOCUS_ZOOM = 2.2;
export const STAR_ZOOM_DURATION = 650;
export const DEFAULT_3D_Z = 480;
export const MIN_3D_MAX_Z = 900;
export const STAR_FOCUS_DIST_3D = 42;
export const MAIL_SAVED_LIMIT = 15;

export const PLANET_PRESETS = [
    { a: 0x8a7a6a, b: 0x5a4a3a, c: 0x2a1a10, atmo: null },       // 1 Каменистая
    { a: 0xd4a574, b: 0x8b5a2b, c: 0xffd4a0, atmo: 0xffc880 },   // 2 Газовый гигант
    { a: 0xa8e4f0, b: 0x4a8aa8, c: 0xe0f8ff, atmo: 0x7ce8ff },   // 3 Ледяная
    { a: 0xff4400, b: 0x8b0000, c: 0xffcc00, atmo: 0xff6622 },   // 4 Вулканическая
    { a: 0xe8c890, b: 0xa08050, c: 0xfff0d0, atmo: 0xffe4aa },   // 5 Газовый гигант с кольцами
    { a: 0xe8c87a, b: 0xc8a050, c: 0xfff0c0, atmo: 0xffdd99 },   // 6 Пустынная
    { a: 0x1a5a8a, b: 0x0a3a5a, c: 0x40c0ff, atmo: 0x40c0ff },   // 7 Океаническая
    { a: 0xa0d040, b: 0x608020, c: 0xe0ff80, atmo: 0xb0ff50 }    // 8 Токсичная
];

export const PLANET_SIZES = [1.5, 2.5, 3, 2.2, 8, 7, 5, 4.5];
export const PLANET_DISTANCES = [65, 80, 100, 120, 160, 200, 240, 270];
export const PLANET_SPEEDS = [0.002, 0.0015, 0.001, 0.0008, 0.001, 0.0004, 0.0003, 0.0002];

export const constellationTemplates = {
    ursa_major: {
        name: 'Большая Медведица',
        points: [
            { x: -120, y: -40, name: 'Бенетнаш' },
            { x: -70, y: -10, name: 'Мицар' },
            { x: -20, y: 0, name: 'Алиот' },
            { x: 30, y: 10, name: 'Мегрец' },
            { x: 100, y: -30, name: 'Дубхе' },
            { x: 80, y: 60, name: 'Мерак' },
            { x: 10, y: 70, name: 'Фекда' },
            { linkToIndex: 3 }
        ]
    },
    ursa_minor: {
        name: 'Малая Медведица',
        points: [
            { x: 100, y: -80, name: 'Полярная' },
            { x: 60, y: -40, name: 'Ильдун' },
            { x: 20, y: -10, name: 'Эпсилон М.М.' },
            { x: -20, y: 10, name: 'Зета М.М.' },
            { x: -80, y: -20, name: 'Кохаб' },
            { x: -100, y: 30, name: 'Феркад' },
            { x: -40, y: 50, name: 'Эта М.М.' },
            { linkToIndex: 3 }
        ]
    },
    cassiopeia: {
        name: 'Кассиопея',
        points: [
            { x: -80, y: -40, name: 'Сегин' },
            { x: -40, y: 20, name: 'Рукбах' },
            { x: 0, y: -20, name: 'Цих' },
            { x: 40, y: 30, name: 'Шедар' },
            { x: 80, y: -50, name: 'Каф' }
        ]
    },
    orion: {
        name: 'Орион',
        points: [
            { x: -40, y: -80, name: 'Бетельгейзе' },
            { x: 40, y: -80, name: 'Беллатрикс' },
            { x: 20, y: 0, name: 'Минтака' },
            { x: 40, y: 80, name: 'Ригель' },
            { x: -40, y: 80, name: 'Саиф' },
            { x: -20, y: 0, name: 'Альнитак' },
            { x: 0, y: 0, name: 'Альнилам' },
            { linkToIndex: 2 }
        ]
    },
    cygnus: {
        name: 'Лебедь',
        points: [
            { x: 0, y: 100, name: 'Альбирео' },
            { x: 0, y: 0, name: 'Садр' },
            { x: 60, y: -20, name: 'Дженах' },
            { linkToIndex: 1 },
            { x: 0, y: -60, name: 'Денеб' },
            { linkToIndex: 1 },
            { x: -60, y: -20, name: 'Рух' }
        ]
    }
};

export function randomZCoord() {
    return Math.round((Math.random() * 200 - 100) * 10) / 10; // [-100, 100]
}

export function createNeutralPlaceholderSVG() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#00f0ff" stop-opacity="0.7"/><stop offset="55%" stop-color="#ff2a85" stop-opacity="0.3"/><stop offset="100%" stop-color="#050511" stop-opacity="1"/></radialGradient></defs><rect width="600" height="400" fill="#050511"/><circle cx="300" cy="200" r="170" fill="url(#g)"/><circle cx="300" cy="200" r="8" fill="#ffffff"/></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

export function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function sanitizeImageSrc(src) {
    if (typeof src !== 'string') return '';
    const trimmed = src.trim();
    if (!trimmed) return '';
    // Блокируем опасные символы (кавычки, теги, переносы строк) и небезопасные схемы
    if (/["'<>`\r\n]/.test(trimmed)) return '';
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) return '';

    if (lower.startsWith('data:image/')) {
        if (!/^data:image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml)(;charset=[^;,\s]+)?(;base64)?,/i.test(trimmed)) {
            return '';
        }
        if (lower.startsWith('data:image/svg+xml')) {
            let decoded = lower;
            try { decoded = decodeURIComponent(lower); } catch (_) {}
            if (/<script\b|javascript:|on[a-z]+\s*=|<foreignobject\b/i.test(decoded)) {
                return '';
            }
        }
        return trimmed;
    }
    if (lower.startsWith('blob:')) {
        return trimmed;
    }
    if (trimmed.startsWith('./') && !trimmed.includes('..')) {
        return trimmed;
    }
    return '';
}

export function safeConfirm(msg) {
    return window.confirm(msg);
}

export function safePrompt(msg, defaultVal = '') {
    return window.prompt(msg, defaultVal);
}

export function readFileAsDataURL(file, maxSize = 800) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = ev => {
            const img = new Image();
            img.onload = () => {
                let w = img.width, h = img.height;
                if (w > maxSize || h > maxSize) {
                    if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
                    else { w = Math.round(w * maxSize / h); h = maxSize; }
                }
                const cvs = document.createElement('canvas');
                cvs.width = w; cvs.height = h;
                const ctx = cvs.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(cvs.toDataURL('image/jpeg', 0.8));
            };
            img.onerror = err => reject(err);
            img.src = ev.target.result;
        };
        r.onerror = err => reject(err);
        r.readAsDataURL(file);
    });
}

// Общее разделяемое состояние между модулями
export const state = {
    stars: [],
    starIndex: new Map(),
    quietNotes: [],
    notifications: [],
    constellations: [],
    savedNewsRegistry: [],
    cometWishes: [],
    cometWishLimits: {},

    // Авторизация / профиль
    currentUser: null,
    currentAuthor: 'Пилот',
    selectedAuthAvatar: '🧑‍🚀',
    pulsarChameleonInterval: null,
    voyagerDiscovered: false,

    // UI фильтры и режимы
    currentOpenStarId: null,
    currentChapterStar: null,
    currentPortalId: null,
    currentLibraryView: 'list',
    currentLibraryFilter: 'all',
    currentMailFilter: 'all',

    // Загрузка звёзд / ручное размещение
    uploadQueue: [],
    completedDrafts: [],
    currentQueueIndex: 0,
    placementMode: 'auto',
    manualCoords: null,
    isPickingCoordsOnMap: false,
    isManualPlacement: false,
    fillingDimStarId: null,

    // Созвездия
    isCreatingConstellation: false,
    tempConstellationName: '',
    tempConstellationStars: [],
    continuingConstellationId: null,
    isTemplateConstellationPreview: false,
    activeTemplateKey: null,
    templatePreviewCenter: { x: 0, y: 0 },

    // Превью размещения (Туманность)
    previewMode: {
        active: false,
        type: null,
        mesh: null,
        valid: false,
        pos: null
    },

    // Камера и вьюпорт
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
    MIN_ZOOM: BASE_MIN_ZOOM,
    camera: {
        x: 0, y: 0, z: 150, zoom: 0.9,
        vx: 0, vy: 0,
        targetX: null, targetY: null, targetZoom: null,
        savedStateBeforeStar: null,
        flyAnim: null
    },

    // 1-е лицо и комета
    firstPersonMode: false,
    cometActive: false,
    photoModeActive: false,

    // 3D-хуки (заполняются в scene3d.js)
    hooks: {
        sync3DStarsFn: null,
        syncConstellations3DFn: null,
        syncTempConstellation3DFn: null,
        cleanupStar3DFn: null,
        flyTo3DFn: null,
        playBlackHoleAnimationFn: null,
        cancelManualPlacement3D: null,
        applyGraphicsQuality: null,
        startCameraFly: null,
        focusStarAndOpenS02: null
    },

    // UI-коллбэки (заполняются в interface.js)
    ui: {
        renderArchive: () => {},
        renderLibrary: () => {},
        renderQuietNotes: () => {},
        renderMailList: () => {},
        updateMailBadgeUI: () => {},
        updateSavedNewsCounterUI: () => {},
        renderSavedNewsList: () => {},
        updatePulsarChameleon: () => {},
        updatePulsarRhythm: () => {},
        openChapterModal: () => {},
        openFillDimStar: () => {},
        openGlobeNewsModal: () => {},
        openPortalLetterModal: () => {},
        openCometWishModal: () => {},
        openNebulaCardModal: () => {},
        openNebulaConstructor: () => {},
        closeAllPanels: () => {},
        setPlacementMode: () => {},
        updateUserBadge: () => {}
    },

    // Контекст 3D-сцены для плагинов/модулей (@visuals, @ux_audio)
    sceneCtx: null
};
