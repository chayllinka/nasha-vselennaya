// ============================================================================
// СПРИНТ 3: «Голосовые звёзды» (MediaRecorder + IDB Blob + C418 Ducking)
//           и экспорт видеоролика «Мой год за 30 сек» (canvas.captureStream)
// ============================================================================
import { state } from '../config.js';
import { dbPut } from '../db.js';
import { saveAudioBlob, resolveMediaUrl, deleteMediaBlob } from '../systems/storage.js';
import { soundEngine } from '../audio/soundEngine.js';

const MAX_VOICE_SECONDS = 60;

// --- Состояние рекордера и плеера ---
let activeRecorder = null;
let activeMicStream = null;
let activeRecTimer = null;
let activeRecChunks = [];
let activeRecStartMs = 0;

let pendingQcVoiceBlob = null;
let pendingQcVoiceDuration = 0;
let pendingQcPreviewUrl = '';

let chapterAudioEl = null;
let qcPreviewAudioEl = null;

// --- Состояние видео-экспорта «Мой год за 30 сек» ---
let videoRecorder = null;
let videoChunks = [];
let videoRecTimer = null;
let videoRecStartMs = 0;
let isExportingVideo = false;

function toast(msg, tone = 'cyan', duration = 3200) {
    if (typeof window.showCosmicToast === 'function') {
        window.showCosmicToast(msg, tone, duration);
    } else {
        console.info('[Sprint3]', msg);
    }
}

function formatSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
}

function pickBestAudioMime() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
        return '';
    }
    // Приоритет audio/mp4 (AAC) — воспроизводится нативно и на iPhone, и на Android/ПК
    const candidates = [
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus'
    ];
    for (const mime of candidates) {
        try {
            if (MediaRecorder.isTypeSupported(mime)) return mime;
        } catch (_) {}
    }
    return '';
}

function pickBestVideoMime(hasAudio) {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
        return '';
    }
    const candidates = hasAudio
        ? [
            'video/webm;codecs=vp9,opus',
            'video/webm;codecs=vp8,opus',
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
            'video/mp4'
        ]
        : [
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
            'video/mp4'
        ];
    for (const mime of candidates) {
        try {
            if (MediaRecorder.isTypeSupported(mime)) return mime;
        } catch (_) {}
    }
    return '';
}

// ============================================================================
// СТИЛИ СПРИНТА 3
// ============================================================================
function injectSprint3Styles() {
    if (document.getElementById('sprint3-styles')) return;
    const style = document.createElement('style');
    style.id = 'sprint3-styles';
    style.textContent = `
        .s3-voice-box {
            margin: 14px 0 6px;
            padding: 12px 14px;
            border-radius: 14px;
            background: linear-gradient(135deg, rgba(0, 240, 255, 0.08), rgba(138, 43, 226, 0.12));
            border: 1px solid rgba(0, 240, 255, 0.28);
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .s3-voice-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            font-size: 0.82rem;
            color: #b8eaff;
            letter-spacing: 0.02em;
        }
        .s3-voice-row {
            display: flex;
            align-items: center;
            gap: 10px;
            flex-wrap: wrap;
        }
        .s3-voice-btn {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 7px 13px;
            border-radius: 999px;
            border: 1px solid rgba(0, 240, 255, 0.45);
            background: rgba(0, 240, 255, 0.14);
            color: #eafcff;
            font-size: 0.8rem;
            font-weight: 600;
            cursor: pointer;
            transition: transform 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
        }
        .s3-voice-btn:hover {
            background: rgba(0, 240, 255, 0.26);
            box-shadow: 0 0 14px rgba(0, 240, 255, 0.3);
        }
        .s3-voice-btn.recording {
            border-color: rgba(255, 42, 133, 0.85);
            background: rgba(255, 42, 133, 0.25);
            color: #fff;
            animation: s3PulseRec 1.1s infinite ease-in-out;
        }
        .s3-voice-btn.danger {
            border-color: rgba(255, 92, 138, 0.45);
            background: rgba(255, 42, 133, 0.12);
            color: #ffb8d0;
        }
        .s3-voice-progress {
            flex: 1;
            min-width: 120px;
            accent-color: #00f0ff;
            cursor: pointer;
        }
        .s3-voice-time {
            font-variant-numeric: tabular-nums;
            font-size: 0.78rem;
            color: #8ee8ff;
            min-width: 74px;
            text-align: right;
        }
        .s3-wave-bars {
            display: inline-flex;
            align-items: flex-end;
            gap: 2px;
            height: 14px;
            opacity: 0.4;
        }
        .s3-wave-bars.active {
            opacity: 1;
        }
        .s3-wave-bars span {
            width: 3px;
            height: 4px;
            border-radius: 2px;
            background: #00f0ff;
            transition: height 0.15s ease;
        }
        .s3-wave-bars.active span {
            animation: s3Wave 0.75s infinite ease-in-out;
        }
        .s3-wave-bars.active span:nth-child(2) { animation-delay: 0.12s; }
        .s3-wave-bars.active span:nth-child(3) { animation-delay: 0.24s; }
        .s3-wave-bars.active span:nth-child(4) { animation-delay: 0.36s; }
        .s3-wave-bars.active span:nth-child(5) { animation-delay: 0.48s; }
        @keyframes s3Wave {
            0%, 100% { height: 4px; }
            50% { height: 14px; }
        }
        @keyframes s3PulseRec {
            0%, 100% { box-shadow: 0 0 8px rgba(255, 42, 133, 0.35); }
            50% { box-shadow: 0 0 18px rgba(255, 42, 133, 0.8); }
        }
        .tm-export-btn {
            padding: 6px 12px;
            border-radius: 999px;
            border: 1px solid rgba(0, 240, 255, 0.45);
            background: rgba(10, 22, 42, 0.82);
            color: #d9f9ff;
            font-size: 0.78rem;
            font-weight: 600;
            cursor: pointer;
            white-space: nowrap;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            transition: background 0.18s ease, border-color 0.18s ease;
        }
        .tm-export-btn:hover {
            background: rgba(0, 240, 255, 0.18);
        }
        .tm-export-btn.recording {
            border-color: #ff2a85;
            background: rgba(255, 42, 133, 0.26);
            color: #fff;
            animation: s3PulseRec 1.1s infinite ease-in-out;
        }
        .tm-rec-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: #ff2a85;
            display: inline-block;
        }
        .s3-webview-banner {
            position: fixed;
            top: 10px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 9500;
            max-width: min(94vw, 520px);
            padding: 10px 14px;
            border-radius: 14px;
            background: rgba(18, 12, 36, 0.94);
            border: 1px solid rgba(255, 196, 61, 0.65);
            box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
            color: #fff6dc;
            font-size: 0.8rem;
            line-height: 1.4;
            display: flex;
            align-items: center;
            gap: 10px;
            backdrop-filter: blur(12px);
        }
        .s3-webview-banner button {
            flex-shrink: 0;
            background: rgba(255, 196, 61, 0.18);
            border: 1px solid rgba(255, 196, 61, 0.5);
            color: #ffe299;
            border-radius: 8px;
            padding: 4px 9px;
            font-size: 0.76rem;
            cursor: pointer;
        }
        .s3-safety-list {
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin: 12px 0 16px;
        }
        .s3-safety-step {
            padding: 10px 12px;
            border-radius: 12px;
            background: rgba(0, 240, 255, 0.06);
            border: 1px solid rgba(0, 240, 255, 0.2);
            font-size: 0.84rem;
            line-height: 1.45;
            color: #dcebff;
        }
        .s3-safety-step strong {
            color: #8ceeff;
            display: block;
            margin-bottom: 3px;
        }
    `;
    document.head.appendChild(style);
}

// ============================================================================
// УНИВЕРСАЛЬНЫЙ РЕКОРДЕР ГОЛОСА (ДО 60 СЕК)
// ============================================================================
export function stopVoiceRecording() {
    if (activeRecTimer) {
        clearInterval(activeRecTimer);
        activeRecTimer = null;
    }
    if (activeRecorder && activeRecorder.state !== 'inactive') {
        try { activeRecorder.stop(); } catch (_) {}
    }
}

function cleanupMicStream() {
    if (activeMicStream) {
        activeMicStream.getTracks().forEach((t) => {
            try { t.stop(); } catch (_) {}
        });
        activeMicStream = null;
    }
    if (activeRecTimer) {
        clearInterval(activeRecTimer);
        activeRecTimer = null;
    }
    activeRecorder = null;
    soundEngine?.setDucking?.(false);
}

async function startVoiceRecording({ onTick, onDone, onError }) {
    if (activeRecorder && activeRecorder.state === 'recording') {
        stopVoiceRecording();
        return false;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        const msg = 'Запись голоса не поддерживается в этом браузере.';
        toast('🎙 ' + msg, 'pink');
        onError?.(new Error(msg));
        return false;
    }

    try {
        stopChapterVoicePlayback();
        stopQcPreviewPlayback();
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        activeMicStream = stream;
        activeRecChunks = [];
        const mimeType = pickBestAudioMime();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        activeRecorder = recorder;
        activeRecStartMs = Date.now();

        // Приглушаем C418-эмбиент во время записи, чтобы микрофон не ловил фон
        soundEngine?.setDucking?.(true);

        recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) activeRecChunks.push(ev.data);
        };

        recorder.onerror = (ev) => {
            cleanupMicStream();
            toast('🎙 Ошибка записи микрофона', 'pink');
            onError?.(ev.error || new Error('MediaRecorder error'));
        };

        recorder.onstop = () => {
            const elapsedSec = Math.max(1, Math.min(MAX_VOICE_SECONDS, Math.round((Date.now() - activeRecStartMs) / 1000)));
            const finalMime = recorder.mimeType || mimeType || 'audio/webm';
            const blob = new Blob(activeRecChunks, { type: finalMime });
            activeRecChunks = [];
            cleanupMicStream();
            if (blob.size > 0) {
                onDone?.({ blob, durationSec: elapsedSec });
            } else {
                onError?.(new Error('Пустая аудиозапись'));
            }
        };

        recorder.start(250);
        onTick?.(0);
        activeRecTimer = setInterval(() => {
            const sec = Math.floor((Date.now() - activeRecStartMs) / 1000);
            onTick?.(sec);
            if (sec >= MAX_VOICE_SECONDS) {
                stopVoiceRecording();
            }
        }, 250);
        return true;
    } catch (err) {
        cleanupMicStream();
        toast('🎙 Нет доступа к микрофону (разрешите в браузере)', 'pink', 3800);
        onError?.(err);
        return false;
    }
}

// ============================================================================
// QUICK CAPTURE: ГОЛОСОВАЯ ЗАМЕТКА ПРИ СОЗДАНИИ ЗВЕЗДЫ
// ============================================================================
function stopQcPreviewPlayback() {
    if (qcPreviewAudioEl) {
        try { qcPreviewAudioEl.pause(); } catch (_) {}
        qcPreviewAudioEl = null;
        soundEngine?.setDucking?.(false);
    }
}

export function resetQuickCaptureVoice() {
    stopVoiceRecording();
    stopQcPreviewPlayback();
    pendingQcVoiceBlob = null;
    pendingQcVoiceDuration = 0;
    if (pendingQcPreviewUrl) {
        try { URL.revokeObjectURL(pendingQcPreviewUrl); } catch (_) {}
        pendingQcPreviewUrl = '';
    }
    updateQcVoiceUI();
}

export async function consumePendingQuickCaptureVoice() {
    if (!pendingQcVoiceBlob) return null;
    const blob = pendingQcVoiceBlob;
    const duration = pendingQcVoiceDuration;
    resetQuickCaptureVoice();
    const voiceBlobId = await saveAudioBlob(blob);
    return { voiceBlobId, voiceDuration: duration };
}

function updateQcVoiceUI(recordingSec = null) {
    const recBtn = document.getElementById('s3-qc-rec-btn');
    const playBtn = document.getElementById('s3-qc-play-btn');
    const clearBtn = document.getElementById('s3-qc-clear-btn');
    const statusEl = document.getElementById('s3-qc-voice-status');
    const barsEl = document.getElementById('s3-qc-wave-bars');
    if (!recBtn) return;

    if (recordingSec !== null) {
        recBtn.classList.add('recording');
        recBtn.textContent = `⏹ Стоп (${formatSec(recordingSec)} / 01:00)`;
        if (playBtn) playBtn.style.display = 'none';
        if (clearBtn) clearBtn.style.display = 'none';
        if (statusEl) statusEl.textContent = 'Идёт запись…';
        barsEl?.classList.add('active');
        return;
    }

    recBtn.classList.remove('recording');
    barsEl?.classList.remove('active');
    if (pendingQcVoiceBlob) {
        recBtn.textContent = '🔄 Перезаписать';
        if (playBtn) {
            playBtn.style.display = 'inline-flex';
            playBtn.textContent = (qcPreviewAudioEl && !qcPreviewAudioEl.paused) ? '⏸ Пауза' : '▶ Прослушать';
        }
        if (clearBtn) clearBtn.style.display = 'inline-flex';
        if (statusEl) statusEl.textContent = `Готово · ${formatSec(pendingQcVoiceDuration)}`;
    } else {
        recBtn.textContent = '🎙 Записать голос';
        if (playBtn) playBtn.style.display = 'none';
        if (clearBtn) clearBtn.style.display = 'none';
        if (statusEl) statusEl.textContent = 'до 60 сек (опционально)';
    }
}

function mountQuickCaptureVoiceWidget() {
    const form = document.getElementById('quick-capture-form');
    if (!form || document.getElementById('s3-qc-voice-box')) return;
    const actions = form.querySelector('.qc-actions');
    const box = document.createElement('div');
    box.id = 's3-qc-voice-box';
    box.className = 's3-voice-box';
    box.innerHTML = `
        <div class="s3-voice-head">
            <span>🎙 Голосовая звезда</span>
            <span id="s3-qc-voice-status">до 60 сек (опционально)</span>
        </div>
        <div class="s3-voice-row">
            <button type="button" class="s3-voice-btn" id="s3-qc-rec-btn">🎙 Записать голос</button>
            <button type="button" class="s3-voice-btn" id="s3-qc-play-btn" style="display:none;">▶ Прослушать</button>
            <button type="button" class="s3-voice-btn danger" id="s3-qc-clear-btn" style="display:none;">✕</button>
            <div class="s3-wave-bars" id="s3-qc-wave-bars"><span></span><span></span><span></span><span></span><span></span></div>
        </div>
    `;
    if (actions) form.insertBefore(box, actions);
    else form.appendChild(box);

    document.getElementById('s3-qc-rec-btn')?.addEventListener('click', () => {
        if (activeRecorder && activeRecorder.state === 'recording') {
            stopVoiceRecording();
            return;
        }
        startVoiceRecording({
            onTick: (sec) => updateQcVoiceUI(sec),
            onDone: ({ blob, durationSec }) => {
                if (pendingQcPreviewUrl) {
                    try { URL.revokeObjectURL(pendingQcPreviewUrl); } catch (_) {}
                }
                pendingQcVoiceBlob = blob;
                pendingQcVoiceDuration = durationSec;
                pendingQcPreviewUrl = URL.createObjectURL(blob);
                updateQcVoiceUI();
                toast(`🎙 Голосовая заметка записана (${formatSec(durationSec)})`, 'cyan', 2400);
            },
            onError: () => updateQcVoiceUI()
        });
    });

    document.getElementById('s3-qc-play-btn')?.addEventListener('click', () => {
        if (!pendingQcPreviewUrl) return;
        if (qcPreviewAudioEl && !qcPreviewAudioEl.paused) {
            stopQcPreviewPlayback();
            updateQcVoiceUI();
            return;
        }
        stopQcPreviewPlayback();
        const audio = new Audio(pendingQcPreviewUrl);
        qcPreviewAudioEl = audio;
        soundEngine?.setDucking?.(true);
        document.getElementById('s3-qc-wave-bars')?.classList.add('active');
        audio.onended = () => {
            qcPreviewAudioEl = null;
            soundEngine?.setDucking?.(false);
            updateQcVoiceUI();
        };
        audio.onerror = () => {
            qcPreviewAudioEl = null;
            soundEngine?.setDucking?.(false);
            updateQcVoiceUI();
        };
        audio.play().catch(() => {
            qcPreviewAudioEl = null;
            soundEngine?.setDucking?.(false);
            updateQcVoiceUI();
        });
        updateQcVoiceUI();
    });

    document.getElementById('s3-qc-clear-btn')?.addEventListener('click', () => {
        resetQuickCaptureVoice();
    });
}

// ============================================================================
// CHAPTER MODAL: ПЛЕЕР + ЗАПИСЬ ГОЛОСА ДЛЯ ЛЮБОЙ ЗВЕЗДЫ (С C418 DUCKING)
// ============================================================================
export function stopChapterVoicePlayback() {
    if (chapterAudioEl) {
        try { chapterAudioEl.pause(); } catch (_) {}
        chapterAudioEl = null;
    }
    soundEngine?.setDucking?.(false);
    const bars = document.getElementById('s3-ch-wave-bars');
    bars?.classList.remove('active');
    const playBtn = document.getElementById('s3-ch-play-btn');
    if (playBtn) playBtn.textContent = '▶ Слушать';
}

function ensureChapterVoiceContainer() {
    let box = document.getElementById('s3-chapter-voice-box');
    if (box) return box;
    const textEl = document.getElementById('chapter-text');
    const parent = textEl?.parentElement || document.querySelector('#chapter-modal .chapter-box');
    if (!parent) return null;
    box = document.createElement('div');
    box.id = 's3-chapter-voice-box';
    box.className = 's3-voice-box';
    if (textEl && textEl.nextSibling) {
        parent.insertBefore(box, textEl.nextSibling);
    } else {
        parent.appendChild(box);
    }
    return box;
}

export async function renderChapterVoiceSection(star) {
    stopChapterVoicePlayback();
    stopVoiceRecording();
    const box = ensureChapterVoiceContainer();
    if (!box || !star) return;

    const starId = star.id;
    const hasVoice = Boolean(star.voiceBlobId);

    if (!hasVoice) {
        box.innerHTML = `
            <div class="s3-voice-head">
                <span>🎙 Голосовое воспоминание</span>
                <span id="s3-ch-rec-status">до 60 сек</span>
            </div>
            <div class="s3-voice-row">
                <button type="button" class="s3-voice-btn" id="s3-ch-rec-btn">🎙 Записать голос к этой звезде</button>
                <div class="s3-wave-bars" id="s3-ch-wave-bars"><span></span><span></span><span></span><span></span><span></span></div>
            </div>
        `;
        bindChapterRecordButton(star);
        return;
    }

    const totalSec = Number(star.voiceDuration) || 0;
    box.innerHTML = `
        <div class="s3-voice-head">
            <span>🎙 Голосовая звезда · эмбиент мягко приглушается</span>
            <div class="s3-wave-bars" id="s3-ch-wave-bars"><span></span><span></span><span></span><span></span><span></span></div>
        </div>
        <div class="s3-voice-row">
            <button type="button" class="s3-voice-btn" id="s3-ch-play-btn">▶ Слушать</button>
            <input type="range" class="s3-voice-progress" id="s3-ch-progress" min="0" max="1000" value="0" />
            <span class="s3-voice-time" id="s3-ch-time">00:00 / ${formatSec(totalSec)}</span>
        </div>
        <div class="s3-voice-row" style="justify-content: flex-end;">
            <button type="button" class="s3-voice-btn" id="s3-ch-rec-btn" style="font-size:0.74rem; padding:5px 10px;">🔄 Перезаписать</button>
            <button type="button" class="s3-voice-btn danger" id="s3-ch-del-btn" style="font-size:0.74rem; padding:5px 10px;">🗑 Удалить</button>
        </div>
    `;

    const audioUrl = await resolveMediaUrl(star.voiceBlobId);
    if (state.currentChapterStar?.id !== starId) return;

    const playBtn = document.getElementById('s3-ch-play-btn');
    const progEl = document.getElementById('s3-ch-progress');
    const timeEl = document.getElementById('s3-ch-time');
    const barsEl = document.getElementById('s3-ch-wave-bars');

    if (!audioUrl) {
        if (playBtn) {
            playBtn.disabled = true;
            playBtn.textContent = '⚠ Аудио не найдено';
        }
    } else {
        const audio = new Audio(audioUrl);
        audio.preload = 'metadata';

        const updateTimeLabel = () => {
            const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalSec;
            const cur = audio.currentTime || 0;
            if (timeEl) timeEl.textContent = `${formatSec(cur)} / ${formatSec(dur)}`;
            if (progEl && dur > 0) progEl.value = String(Math.round((cur / dur) * 1000));
        };

        audio.addEventListener('loadedmetadata', updateTimeLabel);
        audio.addEventListener('timeupdate', updateTimeLabel);
        audio.addEventListener('ended', () => {
            chapterAudioEl = null;
            soundEngine?.setDucking?.(false);
            barsEl?.classList.remove('active');
            if (playBtn) playBtn.textContent = '▶ Слушать';
            if (progEl) progEl.value = '0';
            if (timeEl) timeEl.textContent = `00:00 / ${formatSec(Number.isFinite(audio.duration) ? audio.duration : totalSec)}`;
        });
        audio.addEventListener('pause', () => {
            soundEngine?.setDucking?.(false);
            barsEl?.classList.remove('active');
            if (playBtn) playBtn.textContent = '▶ Слушать';
        });

        playBtn?.addEventListener('click', () => {
            if (!audio.paused) {
                audio.pause();
                chapterAudioEl = null;
                return;
            }
            stopChapterVoicePlayback();
            chapterAudioEl = audio;
            soundEngine?.setDucking?.(true);
            barsEl?.classList.add('active');
            if (playBtn) playBtn.textContent = '⏸ Пауза';
            audio.play().catch(() => {
                stopChapterVoicePlayback();
                toast('Не удалось воспроизвести аудиозапись', 'pink');
            });
        });

        progEl?.addEventListener('input', () => {
            const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalSec;
            if (dur > 0) {
                audio.currentTime = (Number(progEl.value) / 1000) * dur;
                updateTimeLabel();
            }
        });
    }

    bindChapterRecordButton(star);

    document.getElementById('s3-ch-del-btn')?.addEventListener('click', async () => {
        stopChapterVoicePlayback();
        const oldBlobId = star.voiceBlobId;
        delete star.voiceBlobId;
        delete star.voiceDuration;
        await dbPut('stars', star);
        if (oldBlobId) await deleteMediaBlob(oldBlobId);
        state.hooks.sync3DStarsFn?.();
        toast('🎙 Голосовая запись удалена', 'cyan', 2200);
        renderChapterVoiceSection(star);
    });
}

function bindChapterRecordButton(star) {
    const recBtn = document.getElementById('s3-ch-rec-btn');
    const statusEl = document.getElementById('s3-ch-rec-status');
    const barsEl = document.getElementById('s3-ch-wave-bars');
    if (!recBtn) return;

    recBtn.addEventListener('click', () => {
        if (activeRecorder && activeRecorder.state === 'recording') {
            stopVoiceRecording();
            return;
        }
        startVoiceRecording({
            onTick: (sec) => {
                recBtn.classList.add('recording');
                recBtn.textContent = `⏹ Стоп (${formatSec(sec)} / 01:00)`;
                if (statusEl) statusEl.textContent = 'Идёт запись…';
                barsEl?.classList.add('active');
            },
            onDone: async ({ blob, durationSec }) => {
                recBtn.classList.remove('recording');
                barsEl?.classList.remove('active');
                const prevBlobId = star.voiceBlobId;
                const newBlobId = await saveAudioBlob(blob);
                star.voiceBlobId = newBlobId;
                star.voiceDuration = durationSec;
                await dbPut('stars', star);
                if (prevBlobId) await deleteMediaBlob(prevBlobId);
                state.hooks.sync3DStarsFn?.();
                toast(`🎙 Голос сохранён (${formatSec(durationSec)}) — звезда зазвучала!`, 'cyan', 3000);
                renderChapterVoiceSection(star);
            },
            onError: () => {
                recBtn.classList.remove('recording');
                barsEl?.classList.remove('active');
                renderChapterVoiceSection(star);
            }
        });
    });
}

// ============================================================================
// ЭКСПОРТ ВИДЕОРОЛИКА «МОЙ ГОД ЗА 30 СЕК» (WebGL Canvas -> WebM)
// ============================================================================
function getActiveRenderCanvas() {
    const threeCanvas = document.querySelector('#three-container canvas');
    if (threeCanvas && threeCanvas.width > 0 && threeCanvas.height > 0) return threeCanvas;
    const fallback2d = document.getElementById('space-canvas');
    if (fallback2d && fallback2d.width > 0 && fallback2d.height > 0) return fallback2d;
    return null;
}

function stopVideoExport(saveFile = true) {
    if (videoRecTimer) {
        clearInterval(videoRecTimer);
        videoRecTimer = null;
    }
    const btn = document.getElementById('tm-export-video-btn');
    if (btn) {
        btn.classList.remove('recording');
        btn.innerHTML = '🎬 Видео (WebM)';
    }
    if (!saveFile) {
        videoChunks = [];
    }
    if (videoRecorder && videoRecorder.state !== 'inactive') {
        try { videoRecorder.stop(); } catch (_) {}
    }
    isExportingVideo = false;
}

function startVideoExport() {
    if (isExportingVideo) {
        stopVideoExport(true);
        window.stopTimeMachineFromExternal?.();
        return;
    }

    const canvas = getActiveRenderCanvas();
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
        toast('🎬 Запись WebM-видео не поддерживается в этом браузере (попробуйте Chrome / Edge / Firefox)', 'pink', 4200);
        return;
    }

    try {
        const videoStream = canvas.captureStream(30);
        const tracks = [...videoStream.getVideoTracks()];

        // Пробуем добавить живой саундтрек C418, если звук включён
        let hasAudio = false;
        if (soundEngine && !soundEngine.isMuted()) {
            soundEngine.unlock?.();
            const audioStream = soundEngine.getAudioStream?.();
            if (audioStream && audioStream.getAudioTracks().length > 0) {
                tracks.push(...audioStream.getAudioTracks());
                hasAudio = true;
            }
        }

        const combinedStream = new MediaStream(tracks);
        const mimeType = pickBestVideoMime(hasAudio);
        const options = mimeType
            ? { mimeType, videoBitsPerSecond: 4500000 }
            : { videoBitsPerSecond: 4500000 };

        videoChunks = [];
        let recorder;
        try {
            recorder = new MediaRecorder(combinedStream, options);
        } catch (_) {
            // Фолбэк на видео без аудио-дорожки, если браузер не поддерживает muxing WebAudio + WebGL
            const fallbackMime = pickBestVideoMime(false);
            recorder = fallbackMime
                ? new MediaRecorder(videoStream, { mimeType: fallbackMime })
                : new MediaRecorder(videoStream);
        }
        videoRecorder = recorder;
        isExportingVideo = true;
        videoRecStartMs = Date.now();

        recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) videoChunks.push(ev.data);
        };

        recorder.onerror = () => {
            stopVideoExport(false);
            toast('🎬 Ошибка записи видео', 'pink');
        };

        recorder.onstop = () => {
            const chunks = videoChunks;
            videoChunks = [];
            videoStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
            isExportingVideo = false;
            if (!chunks.length) return;
            const outMime = recorder.mimeType || mimeType || 'video/webm';
            const ext = outMime.includes('mp4') ? 'mp4' : 'webm';
            const blob = new Blob(chunks, { type: outMime });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `nasha-vselennaya-year-${new Date().toISOString().slice(0, 10)}.${ext}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            toast(`🎬 Видео «Мой год за 30 сек» сохранено (.${ext})!`, 'cyan', 3800);
        };

        recorder.start(500);

        const btn = document.getElementById('tm-export-video-btn');
        const updateBtnTimer = () => {
            const sec = Math.min(30, Math.floor((Date.now() - videoRecStartMs) / 1000));
            if (btn) {
                btn.classList.add('recording');
                btn.innerHTML = `<span class="tm-rec-dot"></span> Стоп (${formatSec(sec)} / 00:30)`;
            }
        };
        updateBtnTimer();
        videoRecTimer = setInterval(updateBtnTimer, 300);

        toast('🎬 Запись «Мой год за 30 сек» началась…', 'cyan', 2600);

        if (typeof window.startTimeMachineForExport === 'function') {
            window.startTimeMachineForExport(() => {
                if (isExportingVideo) {
                    setTimeout(() => stopVideoExport(true), 450);
                }
            });
        } else {
            // Fallback если хук не найден: записываем 30 сек и останавливаем
            setTimeout(() => {
                if (isExportingVideo) stopVideoExport(true);
            }, 30000);
        }
    } catch (err) {
        console.error('startVideoExport error:', err);
        stopVideoExport(false);
        toast('🎬 Не удалось запустить запись видео', 'pink');
    }
}

function mountTimeMachineVideoButton() {
    const controls = document.querySelector('#time-machine-bar .tm-controls');
    if (!controls || document.getElementById('tm-export-video-btn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'tm-export-video-btn';
    btn.className = 'tm-export-btn';
    btn.title = 'Записать видеоролик «Мой год за 30 сек» с WebGL-холста';
    btn.innerHTML = '🎬 Видео (WebM)';
    btn.addEventListener('click', startVideoExport);
    controls.appendChild(btn);

    // Останавливаем запись при закрытии панели Машины времени
    document.getElementById('tm-close-btn')?.addEventListener('click', () => {
        if (isExportingVideo) stopVideoExport(false);
    });
}

// ============================================================================
// ЗАЩИТА ПРОГРЕССА: ПОДСКАЗКА ПРО СОХРАНЕНИЕ, PWA И ВСТРОЕННЫЙ БРАУЗЕР
// ============================================================================
const KEY_LAST_BACKUP_TS = 'our_universe_last_backup_ts';
const KEY_BACKUP_HINT_TS = 'our_universe_backup_hint_ts';

function isInAppBrowser() {
    const ua = navigator.userAgent || '';
    return /Telegram|TGWebView|Instagram|FBAN|FBAV|VKClient|Line\/|WhatsApp|Snapchat/i.test(ua);
}

function isStandalonePWA() {
    return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true;
}

function showInAppBrowserBannerIfNeeded() {
    if (!isInAppBrowser()) return;
    if (sessionStorage.getItem('s3_webview_banner_closed') === '1') return;
    if (document.getElementById('s3-webview-banner')) return;

    const banner = document.createElement('div');
    banner.id = 's3-webview-banner';
    banner.className = 's3-webview-banner';
    banner.innerHTML = `
        <span>⚠️ Сайт открыт внутри мессенджера — он может сбросить память. Нажмите <strong>⋮</strong> или <strong>🧭</strong> и откройте в <strong>Safari / Chrome</strong>, чтобы Вселенная сохранилась.</span>
        <button type="button" id="s3-webview-close">Понятно</button>
    `;
    document.body.appendChild(banner);
    document.getElementById('s3-webview-close')?.addEventListener('click', () => {
        sessionStorage.setItem('s3_webview_banner_closed', '1');
        banner.remove();
    });
}

function openSaveSafetyModal() {
    let modal = document.getElementById('s3-safety-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 's3-safety-modal';
        modal.className = 'globe-modal-backdrop';
        const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent || '');
        const pwaHint = isStandalonePWA()
            ? 'Отлично! Вы уже открыли Вселенную как приложение — браузер не будет очищать память.'
            : (isIOS
                ? 'В Safari нажмите «Поделиться» (↑) → «На экран „Домой“». Тогда iPhone не очистит звёзды, даже если вы не заходили больше недели.'
                : 'Добавьте сайт на главный экран («Установить приложение» в меню браузера) — Вселенная будет открываться на весь экран и работать офлайн.');

        modal.innerHTML = `
            <div class="news-card-modal" style="max-width: 480px;">
                <div class="news-card-top">
                    <span class="news-card-badge">🛡️ Как не потерять Вселенную</span>
                    <button type="button" class="close-btn" id="s3-safety-close">Закрыть</button>
                </div>
                <div class="s3-safety-list">
                    <div class="s3-safety-step">
                        <strong>1. Данные хранятся только у вас</strong>
                        Все звёзды, фото и голосовые лежат в памяти вашего устройства — без серверов и чужих глаз. Обновления сайта их не стирают.
                    </div>
                    <div class="s3-safety-step">
                        <strong>2. Добавьте на экран «Домой»</strong>
                        ${pwaHint}
                    </div>
                    <div class="s3-safety-step">
                        <strong>3. Резервная копия в 1 клик</strong>
                        Скачайте файл копии (.json) и отправьте себе в «Избранное» в Telegram — по нему можно восстановить всю Вселенную на любом телефоне или ПК.
                    </div>
                </div>
                <div id="s3-last-backup-label" style="font-size:0.78rem; color:var(--text-muted); margin-bottom:12px;"></div>
                <div style="display:flex; gap:10px; flex-wrap:wrap;">
                    <button type="button" class="btn-primary" id="s3-safety-export" style="flex:1;">💾 Скачать копию (.json)</button>
                    <button type="button" class="btn-secondary" id="s3-safety-import" style="flex:1;">📥 Восстановить</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        const close = () => modal.classList.remove('open');
        modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
        document.getElementById('s3-safety-close')?.addEventListener('click', close);
        document.getElementById('s3-safety-export')?.addEventListener('click', () => {
            close();
            document.getElementById('btn-export-backup')?.click();
        });
        document.getElementById('s3-safety-import')?.addEventListener('click', () => {
            close();
            document.getElementById('btn-import-backup')?.click();
        });
    }

    const lastTs = Number(localStorage.getItem(KEY_LAST_BACKUP_TS) || 0);
    const lbl = document.getElementById('s3-last-backup-label');
    if (lbl) {
        lbl.textContent = lastTs > 0
            ? `Последняя резервная копия: ${new Date(lastTs).toLocaleString('ru-RU')}`
            : 'Резервная копия ещё не сохранялась.';
    }
    modal.classList.add('open');
    soundEngine?.play?.('open');
}

function mountSaveSafetyHelpers() {
    // Пункт в меню профиля
    const dropdown = document.getElementById('profile-dropdown');
    if (dropdown && !document.getElementById('btn-save-safety')) {
        const item = document.createElement('div');
        item.className = 'profile-item';
        item.id = 'btn-save-safety';
        item.textContent = '🛡️ Как сохранить Вселенную';
        item.addEventListener('click', () => {
            dropdown.classList.remove('open');
            openSaveSafetyModal();
        });
        const exportBtn = document.getElementById('btn-export-backup');
        dropdown.insertBefore(item, exportBtn || null);
    }

    // Запоминаем дату последнего экспорта
    document.getElementById('btn-export-backup')?.addEventListener('click', () => {
        try { localStorage.setItem(KEY_LAST_BACKUP_TS, String(Date.now())); } catch (_) {}
    });

    // Ненавязчивое напоминание о бэкапе (раз в 14 дней, если уже >= 3 звёзд)
    setTimeout(() => {
        try {
            const memoryStars = (state.stars || []).filter(s => !s.isDim && (!s.type || s.type === 'star')).length;
            if (memoryStars < 3) return;
            const now = Date.now();
            const fourteenDays = 14 * 86400000;
            const lastBackup = Number(localStorage.getItem(KEY_LAST_BACKUP_TS) || 0);
            const lastHint = Number(localStorage.getItem(KEY_BACKUP_HINT_TS) || 0);
            if (now - lastBackup < fourteenDays || now - lastHint < fourteenDays) return;
            localStorage.setItem(KEY_BACKUP_HINT_TS, String(now));
            toast(`🛡️ У вас уже ${memoryStars} звёзд — сохраните копию в меню профиля («Экспорт бэкапа»)`, 'cyan', 5200);
        } catch (_) {}
    }, 6000);
}

// ============================================================================
// ИНИЦИАЛИЗАЦИЯ СПРИНТА 3
// ============================================================================
let sprint3Initialized = false;

export function initSprint3Features() {
    if (sprint3Initialized) return;
    sprint3Initialized = true;
    injectSprint3Styles();
    mountQuickCaptureVoiceWidget();
    mountTimeMachineVideoButton();
    showInAppBrowserBannerIfNeeded();
    mountSaveSafetyHelpers();

    // Гарантируем остановку аудио и микрофона при закрытии главы или уходе со страницы
    document.getElementById('close-chapter')?.addEventListener('click', () => {
        stopChapterVoicePlayback();
        stopVoiceRecording();
    });
    window.addEventListener('pagehide', () => {
        stopChapterVoicePlayback();
        stopVoiceRecording();
        if (isExportingVideo) stopVideoExport(false);
    });
}
