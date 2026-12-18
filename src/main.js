// Точка входа ES-модулей «Наша Вселенная»
import { state } from './config.js';
import { initStorageData, cleanOrphansFromLab, setVoyagerDiscovered } from './systems/storage.js';
import { init3D, init2D } from './systems/scene3d.js';
import {
    initUI,
    closeAllPanels,
    openLabTarget,
    showConstellationChoice,
    startConstellationCreation,
    startPreviewMode,
    cancelPreviewPlacement,
    confirmPreviewPlacement,
    openPortalLetterModal,
    openCometWishModal,
    openNebulaCardModal,
    openNebulaConstructor
} from './ui/interface.js';
import { soundEngine } from './audio/soundEngine.js';
import {
    initStage1Features,
    openQuickCaptureModal,
    openSpotlightModal,
    openLandmarkCard,
    openVoyagerModal,
    openVoyagerRadarOrRecord,
    toggleTimeMachineBar
} from './ui/stage1Features.js';
import {
    initSprint2Features,
    openGiftModal,
    openTripImportModal,
    checkIncomingGiftHash
} from './ui/sprint2Features.js';
import { initSprint3Features } from './ui/sprint3Features.js';
import { initCloudSync, startCloudSyncAfterInit, openCloudSyncModal } from './systems/cloudSync.js';

// Экспорт глобальных обработчиков на window для совместимости с inline onclick в HTML
window.startConstellationCreation = startConstellationCreation;
window.openLabTarget = openLabTarget;
window.showConstellationChoice = showConstellationChoice;
window.cleanOrphansFromLab = cleanOrphansFromLab;
window.closeAllPanels = closeAllPanels;
window.startPreviewMode = startPreviewMode;
window.cancelPreviewPlacement = cancelPreviewPlacement;
window.confirmPreviewPlacement = confirmPreviewPlacement;
window.openPortalLetterModal = openPortalLetterModal;
window.openCometWishModal = openCometWishModal;
window.openNebulaCardModal = openNebulaCardModal;
window.openNebulaConstructor = openNebulaConstructor;
window.openQuickCaptureModal = openQuickCaptureModal;
window.openSpotlightModal = openSpotlightModal;
window.openLandmarkCard = openLandmarkCard;
window.openVoyagerModal = openVoyagerModal;
window.openVoyagerRadarOrRecord = openVoyagerRadarOrRecord;
window.toggleTimeMachineBar = toggleTimeMachineBar;
window.openGiftModal = openGiftModal;
window.openTripImportModal = openTripImportModal;
window.openCloudSyncModal = openCloudSyncModal;
window.isVoyagerDiscovered = () => !!state.voyagerDiscovered;
window.setVoyagerDiscovered = setVoyagerDiscovered;
window.__universeState = state;

function bootstrap() {
    // Плавное скрытие интро (с поддержкой клика для пропуска)
    const intro = document.getElementById('intro-overlay');
    if (intro) {
        let dismissed = false;
        const dismissIntro = () => {
            if (dismissed) return;
            dismissed = true;
            intro.classList.add('fade-out');
            setTimeout(() => { intro.style.display = 'none'; }, 500);
        };
        intro.addEventListener('click', dismissIntro);
        setTimeout(dismissIntro, 2500);
    }

    // Регистрация Service Worker и запрос persistent storage (PWA / офлайн)
    try {
        if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
            navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW register:', err));
        }
    } catch (err) {
        console.warn('SW init:', err);
    }
    try {
        navigator.storage?.persist?.().catch?.(() => {});
    } catch (_) {}

    // Инициализация аудио-движка (активируется при первом жесте пользователя)
    try { soundEngine?.init?.(); } catch (e) { console.warn('soundEngine.init:', e); }

    // Инициализация UI-слушателей и динамических плиток/фильтров
    initUI();
    initStage1Features();
    initSprint2Features();
    initSprint3Features();
    initCloudSync();

    // Загрузка данных из IndexedDB и запуск 3D-сцены (или 2D-fallback)
    initStorageData().then(() => {
        if (window.THREE) {
            init3D();
        } else {
            init2D();
        }
        checkIncomingGiftHash();
        startCloudSyncAfterInit();
    });
}

if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', bootstrap);
} else {
    bootstrap();
}
