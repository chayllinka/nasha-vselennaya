// Спринт 2: «Открытка-созвездие» (#gift=..., автономный HTML, слияние) и «Умный EXIF-импорт поездки → Автосозвездие»
import {
    state,
    BASE_STAR_RADIUS,
    NEBULA_COLORS,
    randomZCoord,
    escapeHtml,
    sanitizeImageSrc
} from '../config.js';
import { dbPut } from '../db.js';
import {
    addStar,
    applyExclusionRadius,
    updateZoomLimits,
    saveMediaBlob,
    resolveMediaUrl,
    blobToDataUrl,
    createNotification
} from '../systems/storage.js';
import { renderArchive, renderLibrary, closeAllPanels } from './interface.js';
import { soundEngine } from '../audio/soundEngine.js';

const COLOR_PRESETS = [
    { hex: '#00f0ff', num: 0x00f0ff, label: 'Циан' },
    { hex: '#ff2a85', num: 0xff2a85, label: 'Неон-розовый' },
    { hex: '#9b5cff', num: 0x7000ff, label: 'Фиолетовый' },
    { hex: '#ffdd00', num: 0xffdd00, label: 'Золотой' },
    { hex: '#00ff70', num: 0x00ff70, label: 'Изумруд' },
    { hex: '#ff6b2b', num: 0xff5500, label: 'Янтарь' }
];

// ============================================================================
// 1. КОДИРОВАНИЕ / ДЕКОДИРОВАНИЕ #gift=... (CompressionStream gzip + base64url)
// ============================================================================
function bytesToBase64Url(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
    const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean.length % 4 ? '='.repeat(4 - (clean.length % 4)) : '';
    const bin = atob(clean + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

async function encodeGiftPayload(payloadObj) {
    const json = JSON.stringify(payloadObj);
    const rawBytes = new TextEncoder().encode(json);
    if (typeof CompressionStream === 'function') {
        try {
            const cs = new CompressionStream('gzip');
            const writer = cs.writable.getWriter();
            writer.write(rawBytes);
            writer.close();
            const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
            return 'gz:' + bytesToBase64Url(compressed);
        } catch (_) {}
    }
    return 'b64:' + bytesToBase64Url(rawBytes);
}

async function decodeGiftPayload(token) {
    if (!token || typeof token !== 'string') return null;
    const trimmed = token.trim();
    let bytes = null;
    if (trimmed.startsWith('gz:') && typeof DecompressionStream === 'function') {
        const compressed = base64UrlToBytes(trimmed.slice(3));
        const ds = new DecompressionStream('gzip');
        const writer = ds.writable.getWriter();
        writer.write(compressed);
        writer.close();
        bytes = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    } else if (trimmed.startsWith('b64:')) {
        bytes = base64UrlToBytes(trimmed.slice(4));
    } else {
        bytes = base64UrlToBytes(trimmed);
    }
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    return sanitizeGiftPayload(parsed);
}

function sanitizeGiftPayload(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.stars) || raw.stars.length === 0) {
        return null;
    }
    const cleanColor = (typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color)) ? raw.color : '#00f0ff';
    const stars = raw.stars.slice(0, 20).map((s, idx) => ({
        title: String(s.t ?? s.title ?? `Звезда ${idx + 1}`).trim().slice(0, 80) || `Звезда ${idx + 1}`,
        text: String(s.txt ?? s.text ?? '').trim().slice(0, 1200),
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(s.d ?? s.date ?? '')) ? String(s.d ?? s.date) : new Date().toISOString().slice(0, 10),
        importance: Math.max(1, Math.min(3, parseInt(s.i ?? s.importance ?? 2, 10) || 2)),
        x: Number.isFinite(Number(s.x)) ? Math.max(-1200, Math.min(1200, Number(s.x))) : idx * 75,
        y: Number.isFinite(Number(s.y)) ? Math.max(-1200, Math.min(1200, Number(s.y))) : Math.sin(idx) * 50,
        color: (typeof s.c === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.c)) ? s.c : cleanColor
    }));
    return {
        v: 1,
        title: String(raw.title || 'Подаренное созвездие').trim().slice(0, 80) || 'Подаренное созвездие',
        wish: String(raw.wish || '').trim().slice(0, 500),
        author: String(raw.author || 'Друг').trim().slice(0, 40) || 'Друг',
        color: cleanColor,
        stars
    };
}

// ============================================================================
// 2. ВСТРОЕННЫЙ JPEG EXIF-ПАРСЕР (DateTimeOriginal, без сторонних библиотек)
// ============================================================================
function parseExifDateString(str) {
    if (!str || typeof str !== 'string') return null;
    const m = str.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5], s = +m[6];
    if (y < 1970 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const ts = new Date(y, mo - 1, d, h, mi, s).getTime();
    if (!Number.isFinite(ts)) return null;
    const isoDate = `${m[1]}-${m[2]}-${m[3]}`;
    return { ts, date: isoDate, source: 'EXIF' };
}

function readAscii(view, offset, length) {
    if (offset < 0 || offset + length > view.byteLength) return '';
    let out = '';
    for (let i = 0; i < length; i++) {
        const code = view.getUint8(offset + i);
        if (code === 0) break;
        out += String.fromCharCode(code);
    }
    return out;
}

function readTagStringFromIfd(view, tiffStart, ifdOffset, littleEndian, targetTag) {
    const start = tiffStart + ifdOffset;
    if (start < 0 || start + 2 > view.byteLength) return null;
    const entries = view.getUint16(start, littleEndian);
    for (let i = 0; i < entries; i++) {
        const entryOff = start + 2 + i * 12;
        if (entryOff + 12 > view.byteLength) break;
        const tag = view.getUint16(entryOff, littleEndian);
        if (tag !== targetTag) continue;
        const type = view.getUint16(entryOff + 2, littleEndian);
        const count = view.getUint32(entryOff + 4, littleEndian);
        if (type === 2 && count > 0 && count < 64) {
            const valOffset = count <= 4 ? entryOff + 8 : tiffStart + view.getUint32(entryOff + 8, littleEndian);
            return readAscii(view, valOffset, count);
        }
    }
    return null;
}

function readTagLongFromIfd(view, tiffStart, ifdOffset, littleEndian, targetTag) {
    const start = tiffStart + ifdOffset;
    if (start < 0 || start + 2 > view.byteLength) return null;
    const entries = view.getUint16(start, littleEndian);
    for (let i = 0; i < entries; i++) {
        const entryOff = start + 2 + i * 12;
        if (entryOff + 12 > view.byteLength) break;
        if (view.getUint16(entryOff, littleEndian) === targetTag) {
            return view.getUint32(entryOff + 8, littleEndian);
        }
    }
    return null;
}

export async function extractPhotoDate(file) {
    try {
        const slice = file.slice(0, 131072);
        const buf = await slice.arrayBuffer();
        const view = new DataView(buf);
        if (view.byteLength >= 12 && view.getUint16(0, false) === 0xFFD8) {
            let offset = 2;
            while (offset + 4 < view.byteLength) {
                if (view.getUint8(offset) !== 0xFF) break;
                const marker = view.getUint8(offset + 1);
                if (marker === 0xDA || marker === 0xD9) break;
                const segLen = view.getUint16(offset + 2, false);
                if (segLen < 2) break;
                if (marker === 0xE1 && readAscii(view, offset + 4, 6) === 'Exif') {
                    const tiffStart = offset + 10;
                    if (tiffStart + 8 <= view.byteLength) {
                        const bo = view.getUint16(tiffStart, false);
                        const little = bo === 0x4949;
                        if (little || bo === 0x4D4D) {
                            const ifd0 = view.getUint32(tiffStart + 4, little);
                            const exifPtr = readTagLongFromIfd(view, tiffStart, ifd0, little, 0x8769);
                            const rawDate =
                                (exifPtr ? readTagStringFromIfd(view, tiffStart, exifPtr, little, 0x9003) : null) ||
                                (exifPtr ? readTagStringFromIfd(view, tiffStart, exifPtr, little, 0x9004) : null) ||
                                readTagStringFromIfd(view, tiffStart, ifd0, little, 0x0132);
                            const parsed = parseExifDateString(rawDate);
                            if (parsed) return parsed;
                        }
                    }
                    break;
                }
                offset += 2 + segLen;
            }
        }
    } catch (_) {}
    const fallbackTs = Number.isFinite(file.lastModified) && file.lastModified > 0 ? file.lastModified : Date.now();
    const dt = new Date(fallbackTs);
    const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    return { ts: fallbackTs, date: iso, source: 'файл' };
}

// ============================================================================
// 3. СЖАТИЕ ФОТО В DATA URL ДЛЯ АВТОНОМНОЙ HTML-ОТКРЫТКИ
// ============================================================================
async function resolveCompressedPhotoDataUrl(photoRef, maxSize = 600) {
    if (!photoRef) return '';
    try {
        const url = await resolveMediaUrl(photoRef);
        if (!url) return '';
        if (url.startsWith('data:image/svg')) return '';
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = url;
        });
        let w = img.width, h = img.height;
        if (w > maxSize || h > maxSize) {
            if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
            else { w = Math.round(w * maxSize / h); h = maxSize; }
        }
        const cvs = document.createElement('canvas');
        cvs.width = Math.max(1, w);
        cvs.height = Math.max(1, h);
        cvs.getContext('2d').drawImage(img, 0, 0, cvs.width, cvs.height);
        return cvs.toDataURL('image/jpeg', 0.72);
    } catch (_) {
        return '';
    }
}

function buildStandalonePostcardHtml(payload, photosByIdx, importUrl) {
    const safeTitle = escapeHtml(payload.title);
    const safeWish = escapeHtml(payload.wish || 'Частичка неба, сохранённая специально для тебя.');
    const safeAuthor = escapeHtml(payload.author);
    const safeColor = payload.color;
    const dataJson = JSON.stringify({
        title: payload.title,
        wish: payload.wish,
        author: payload.author,
        color: payload.color,
        importUrl,
        stars: payload.stars.map((s, idx) => ({ ...s, photo: photosByIdx[idx] || '' }))
    }).replace(/<\/script/gi, '<\\/script');

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>Открытка-созвездие: ${safeTitle}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#050511;color:#f0f4ff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;min-height:100vh;overflow-x:hidden}
#bg{position:fixed;inset:0;width:100%;height:100%;z-index:0}
.wrap{position:relative;z-index:2;max-width:780px;margin:0 auto;padding:28px 18px 60px}
.card{background:rgba(12,14,34,.82);border:1px solid ${safeColor}66;border-radius:20px;padding:24px;backdrop-filter:blur(14px);box-shadow:0 0 40px ${safeColor}22}
.badge{display:inline-block;font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:${safeColor};border:1px solid ${safeColor}55;padding:4px 12px;border-radius:999px;margin-bottom:12px}
h1{font-size:1.7rem;margin-bottom:8px;text-shadow:0 0 18px ${safeColor}55}
.wish{color:#c9d6f5;line-height:1.6;margin-bottom:16px;white-space:pre-wrap}
.meta{font-size:.82rem;color:#8a99bd;margin-bottom:18px}
#const-cvs{width:100%;height:260px;border-radius:14px;background:radial-gradient(circle at center,#11163a 0%,#050511 85%);border:1px solid rgba(255,255,255,.1);display:block;margin-bottom:18px;cursor:pointer}
.stars-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;margin-bottom:22px}
.st{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:12px;overflow:hidden;padding:10px}
.st img{width:100%;height:130px;object-fit:cover;border-radius:8px;margin-bottom:8px;display:block}
.st-t{font-weight:600;color:${safeColor};font-size:.95rem;margin-bottom:4px}
.st-d{font-size:.74rem;color:#8a99bd;margin-bottom:6px}
.st-x{font-size:.85rem;color:#dbe4ff;line-height:1.45;white-space:pre-wrap}
.actions{display:flex;flex-wrap:wrap;gap:10px}
.btn{padding:11px 18px;border-radius:10px;font-size:.9rem;font-weight:600;cursor:pointer;text-decoration:none;border:none;display:inline-flex;align-items:center;gap:8px}
.btn-p{background:linear-gradient(135deg,#ff2a85,#7000ff);color:#fff;box-shadow:0 0 18px rgba(255,42,133,.35)}
.btn-s{background:rgba(0,240,255,.12);border:1px solid ${safeColor};color:#f0f4ff}
</style>
</head>
<body>
<canvas id="bg"></canvas>
<div class="wrap">
  <div class="card">
    <div class="badge">✨ Открытка-созвездие · Наша Вселенная</div>
    <h1>${safeTitle}</h1>
    <div class="wish">${safeWish}</div>
    <div class="meta">От: ${safeAuthor} · Звёзд в созвездии: ${payload.stars.length}</div>
    <canvas id="const-cvs" width="720" height="260"></canvas>
    <div class="stars-grid" id="grid"></div>
    <div class="actions">
      <a class="btn btn-p" id="btn-import" href="${escapeHtml(importUrl)}">✨ Принять в свою Вселенную</a>
      <button class="btn btn-s" id="btn-copy" type="button">📋 Скопировать ссылку-подарок</button>
    </div>
  </div>
</div>
<script>
const GIFT=${dataJson};
const bg=document.getElementById('bg'),bctx=bg.getContext('2d');
const pts=Array.from({length:120},()=>({x:Math.random(),y:Math.random(),r:Math.random()*1.5+.4,p:Math.random()*6.28}));
function rBg(){bg.width=innerWidth;bg.height=innerHeight}
rBg();addEventListener('resize',rBg);
(function loop(t){bctx.fillStyle='#050511';bctx.fillRect(0,0,bg.width,bg.height);pts.forEach(p=>{bctx.globalAlpha=.35+.55*Math.sin(t*.0015+p.p);bctx.fillStyle='#bfefff';bctx.beginPath();bctx.arc(p.x*bg.width,p.y*bg.height,p.r,0,6.28);bctx.fill()});bctx.globalAlpha=1;requestAnimationFrame(loop)})(0);
const cc=document.getElementById('const-cvs'),cx=cc.getContext('2d');
const xs=GIFT.stars.map(s=>s.x),ys=GIFT.stars.map(s=>s.y);
const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
const spanX=Math.max(40,maxX-minX),spanY=Math.max(40,maxY-minY);
const mapped=GIFT.stars.map(s=>({x:70+((s.x-minX)/spanX)*(cc.width-140),y:45+((s.y-minY)/spanY)*(cc.height-90),s}));
cx.strokeStyle=GIFT.color;cx.lineWidth=2;cx.globalAlpha=.65;cx.beginPath();
mapped.forEach((m,i)=>{if(i===0)cx.moveTo(m.x,m.y);else cx.lineTo(m.x,m.y)});cx.stroke();cx.globalAlpha=1;
mapped.forEach(m=>{const g=cx.createRadialGradient(m.x,m.y,1,m.x,m.y,16);g.addColorStop(0,'#fff');g.addColorStop(.4,GIFT.color);g.addColorStop(1,'transparent');cx.fillStyle=g;cx.beginPath();cx.arc(m.x,m.y,16,0,6.28);cx.fill();cx.fillStyle='#fff';cx.beginPath();cx.arc(m.x,m.y,4,0,6.28);cx.fill();cx.fillStyle='#dbe4ff';cx.font='12px sans-serif';cx.textAlign='center';cx.fillText((m.s.title||'').slice(0,18),m.x,m.y+22)});
const grid=document.getElementById('grid');
GIFT.stars.forEach(s=>{const d=document.createElement('div');d.className='st';if(s.photo&&s.photo.startsWith('data:image/')){const im=document.createElement('img');im.src=s.photo;d.appendChild(im)}const t=document.createElement('div');t.className='st-t';t.textContent=s.title;const dt=document.createElement('div');dt.className='st-d';dt.textContent=s.date;const tx=document.createElement('div');tx.className='st-x';tx.textContent=s.text;d.append(t,dt,tx);grid.appendChild(d)});
document.getElementById('btn-copy').onclick=()=>{navigator.clipboard?.writeText(GIFT.importUrl).then(()=>alert('Ссылка-подарок скопирована!'))};
</script>
</body>
</html>`;
}

// ============================================================================
// 4. ВНЕДРЕНИЕ СТИЛЕЙ, КНОПОК И МОДАЛОК СПРИНТА 2
// ============================================================================
let tripSelectedFiles = []; // [{ file, date, ts, source, previewUrl }]
let tripSelectedColor = COLOR_PRESETS[0].num;
let giftSelectedColor = COLOR_PRESETS[0].hex;
let pendingIncomingGift = null;

function injectSprint2Styles() {
    if (document.getElementById('sprint2-styles')) return;
    const style = document.createElement('style');
    style.id = 'sprint2-styles';
    style.textContent = `
        .s2-modal-box { max-width: 540px; width: 100%; max-height: 86vh; overflow-y: auto; }
        .s2-dropzone { border: 1.5px dashed rgba(0, 240, 255, 0.45); border-radius: 14px; padding: 20px 14px; text-align: center; background: rgba(0, 240, 255, 0.05); cursor: pointer; transition: all 0.2s ease; margin-bottom: 12px; }
        .s2-dropzone.dragover { border-color: var(--neon-pink); background: rgba(255, 42, 133, 0.12); transform: scale(1.01); }
        .s2-photo-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; max-height: 220px; overflow-y: auto; margin-bottom: 12px; }
        .s2-photo-card { background: rgba(255,255,255,0.04); border: 1px solid rgba(0,240,255,0.2); border-radius: 10px; padding: 6px; font-size: 0.72rem; text-align: center; }
        .s2-photo-card img { width: 100%; height: 68px; object-fit: cover; border-radius: 6px; margin-bottom: 4px; display: block; }
        .s2-color-row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
        .s2-color-dot { width: 26px; height: 26px; border-radius: 50%; cursor: pointer; border: 2px solid transparent; transition: transform 0.15s; }
        .s2-color-dot.active { border-color: #fff; transform: scale(1.16); box-shadow: 0 0 12px currentColor; }
        .s2-stars-pick { max-height: 170px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px; background: rgba(255,255,255,0.03); border: 1px solid rgba(0,240,255,0.18); }
        .s2-star-opt { display: flex; align-items: center; gap: 8px; font-size: 0.84rem; cursor: pointer; padding: 4px 6px; border-radius: 6px; }
        .s2-star-opt:hover { background: rgba(0,240,255,0.08); }
        .s2-gift-preview-cvs { width: 100%; height: 180px; border-radius: 12px; background: radial-gradient(circle at center, #11163a 0%, #050511 88%); border: 1px solid rgba(0,240,255,0.25); display: block; margin: 10px 0 12px; }
        .s2-link-box { display: flex; gap: 8px; margin-top: 10px; }
        .s2-link-box input { flex: 1; font-size: 0.78rem; }
    `;
    document.head.appendChild(style);
}

function injectSprint2Modals() {
    if (!document.getElementById('gift-export-modal')) {
        const m = document.createElement('div');
        m.id = 'gift-export-modal';
        m.className = 'globe-modal-backdrop';
        m.innerHTML = `
            <div class="news-card-modal s2-modal-box">
                <div class="news-card-top">
                    <span class="news-card-badge">🎁 Открытка-созвездие</span>
                    <button type="button" class="close-btn" id="close-gift-export">Закрыть</button>
                </div>
                <div class="form-group">
                    <label>Что подарить</label>
                    <select id="gift-source-select" class="form-control"></select>
                </div>
                <div class="form-group" id="gift-manual-stars-wrap" style="display:none;">
                    <label>Выберите от 1 до 7 звёзд (<span id="gift-picked-count">0</span>/7)</label>
                    <div id="gift-manual-stars-list" class="s2-stars-pick"></div>
                </div>
                <div class="form-group">
                    <label>Название открытки</label>
                    <input type="text" id="gift-title-input" class="form-control" maxlength="80" placeholder="Наше лето у моря" />
                </div>
                <div class="form-group">
                    <label>Пожелание получателю</label>
                    <textarea id="gift-wish-input" class="form-control" maxlength="500" style="min-height:68px;" placeholder="Несколько тёплых слов..."></textarea>
                </div>
                <div class="form-group">
                    <label>Цвет созвездия</label>
                    <div id="gift-color-row" class="s2-color-row"></div>
                </div>
                <div style="display:flex; gap:10px; flex-wrap:wrap;">
                    <button type="button" class="btn-primary" id="btn-gift-make-link" style="flex:1;">🔗 Создать ссылку (#gift)</button>
                    <button type="button" class="btn-secondary" id="btn-gift-make-html" style="flex:1;">💌 Скачать открытку с фото (.html)</button>
                </div>
                <div id="gift-link-result" class="s2-link-box" style="display:none;">
                    <input type="text" id="gift-link-output" class="form-control" readonly />
                    <button type="button" class="btn-secondary" id="btn-gift-copy-link">Копировать</button>
                </div>
            </div>
        `;
        document.body.appendChild(m);
    }

    if (!document.getElementById('gift-receive-modal')) {
        const m = document.createElement('div');
        m.id = 'gift-receive-modal';
        m.className = 'globe-modal-backdrop';
        m.innerHTML = `
            <div class="news-card-modal s2-modal-box">
                <div class="news-card-top">
                    <span class="news-card-badge">✨ Вам подарили созвездие</span>
                    <button type="button" class="close-btn" id="close-gift-receive">Закрыть</button>
                </div>
                <div id="gift-recv-title" class="panel-title" style="font-size:1.2rem;"></div>
                <div id="gift-recv-author" style="font-size:0.8rem; color:var(--neon-cyan);"></div>
                <div id="gift-recv-wish" class="news-card-text" style="white-space:pre-wrap;"></div>
                <canvas id="gift-recv-canvas" class="s2-gift-preview-cvs" width="480" height="180"></canvas>
                <div id="gift-recv-stars" class="saved-list-container" style="max-height:24vh;"></div>
                <div style="display:flex; gap:10px; margin-top:6px;">
                    <button type="button" class="btn-primary" id="btn-gift-accept" style="flex:1;">✨ Принять в свою Вселенную</button>
                    <button type="button" class="btn-secondary" id="btn-gift-decline">Позже</button>
                </div>
            </div>
        `;
        document.body.appendChild(m);
    }

    if (!document.getElementById('trip-import-modal')) {
        const m = document.createElement('div');
        m.id = 'trip-import-modal';
        m.className = 'globe-modal-backdrop';
        m.innerHTML = `
            <div class="news-card-modal s2-modal-box">
                <div class="news-card-top">
                    <span class="news-card-badge">📷 Импорт поездки → Автосозвездие</span>
                    <button type="button" class="close-btn" id="close-trip-import">Закрыть</button>
                </div>
                <div class="form-group">
                    <label>Название поездки / события</label>
                    <input type="text" id="trip-name-input" class="form-control" maxlength="60" placeholder="Например: Путешествие в Карелию" />
                </div>
                <div class="form-group">
                    <label>Цвет туманности поездки</label>
                    <div id="trip-color-row" class="s2-color-row"></div>
                </div>
                <div id="trip-dropzone" class="s2-dropzone">
                    <div style="font-size:1.4rem; margin-bottom:4px;">🖼️</div>
                    <div style="font-size:0.88rem; color:var(--text-main);">Перетащите сюда 2–20 фото или нажмите для выбора</div>
                    <div style="font-size:0.75rem; color:var(--text-muted); margin-top:4px;">EXIF-даты читаются локально на устройстве и сортируются по времени</div>
                    <input type="file" id="trip-files-input" accept="image/*" multiple style="display:none;" />
                </div>
                <div id="trip-status" style="font-size:0.8rem; color:var(--neon-cyan); margin-bottom:8px;"></div>
                <div id="trip-photo-list" class="s2-photo-list"></div>
                <div style="display:flex; gap:10px;">
                    <button type="button" class="btn-primary" id="btn-trip-build" style="flex:1;" disabled>✨ Собрать созвездие поездки</button>
                    <button type="button" class="btn-secondary" id="btn-trip-clear">Очистить</button>
                </div>
            </div>
        `;
        document.body.appendChild(m);
    }
}

function injectSprint2Buttons() {
    // 1. В меню профиля (#profile-dropdown) — «🎁 Подарить созвездие» и «📷 Импорт поездки»
    const dropdown = document.getElementById('profile-dropdown');
    if (dropdown && !document.getElementById('btn-menu-gift')) {
        const giftItem = document.createElement('div');
        giftItem.className = 'profile-item';
        giftItem.id = 'btn-menu-gift';
        giftItem.textContent = '🎁 Подарить созвездие';
        giftItem.addEventListener('click', () => {
            dropdown.classList.remove('open');
            openGiftModal();
        });
        const tripItem = document.createElement('div');
        tripItem.className = 'profile-item';
        tripItem.id = 'btn-menu-trip-import';
        tripItem.textContent = '📷 Импорт поездки';
        tripItem.addEventListener('click', () => {
            dropdown.classList.remove('open');
            openTripImportModal();
        });
        const exportBtn = document.getElementById('btn-export-backup');
        dropdown.insertBefore(giftItem, exportBtn || null);
        dropdown.insertBefore(tripItem, exportBtn || null);
    }

    // 2. В шапку Библиотеки — быстрые кнопки «📷 Импорт поездки» и «🎁 Подарить»
    const libCounters = document.querySelector('#panel-library .lib-counters-bar');
    if (libCounters && !document.getElementById('btn-lib-trip-import')) {
        const tripBtn = document.createElement('button');
        tripBtn.type = 'button';
        tripBtn.id = 'btn-lib-trip-import';
        tripBtn.className = 'btn-secondary';
        tripBtn.textContent = '📷 Импорт поездки';
        tripBtn.addEventListener('click', openTripImportModal);

        const giftBtn = document.createElement('button');
        giftBtn.type = 'button';
        giftBtn.id = 'btn-lib-gift-const';
        giftBtn.className = 'btn-secondary';
        giftBtn.textContent = '🎁 Подарить созвездие';
        giftBtn.addEventListener('click', () => openGiftModal());

        libCounters.appendChild(tripBtn);
        libCounters.appendChild(giftBtn);
    }
}

// ============================================================================
// 5. ЛОГИКА «ОТКРЫТКА-СОЗВЕЗДИЕ» (ЭКСПОРТ + ПРИЁМ СЛИЯНИЕМ)
// ============================================================================
function renderColorDots(containerId, presets, activeVal, onPick, useHex = false) {
    const box = document.getElementById(containerId);
    if (!box) return;
    box.innerHTML = '';
    presets.forEach(p => {
        const val = useHex ? p.hex : p.num;
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 's2-color-dot' + (val === activeVal ? ' active' : '');
        dot.style.background = p.hex;
        dot.style.color = p.hex;
        dot.title = p.label;
        dot.addEventListener('click', () => {
            onPick(val);
            renderColorDots(containerId, presets, val, onPick, useHex);
        });
        box.appendChild(dot);
    });
}

function populateGiftSourceOptions(presetConstId = null) {
    const sel = document.getElementById('gift-source-select');
    const manualWrap = document.getElementById('gift-manual-stars-wrap');
    const manualList = document.getElementById('gift-manual-stars-list');
    const titleInp = document.getElementById('gift-title-input');
    if (!sel || !manualWrap || !manualList) return;

    sel.innerHTML = '';
    state.constellations.forEach(c => {
        const opt = document.createElement('option');
        opt.value = 'const:' + c.id;
        opt.textContent = `🌌 Созвездие: ${c.title || 'Без названия'} (${(c.starIds || []).length} зв.)`;
        sel.appendChild(opt);
    });
    const manualOpt = document.createElement('option');
    manualOpt.value = 'manual';
    manualOpt.textContent = '⭐ Выбрать отдельные звёзды (1–7 шт.)';
    sel.appendChild(manualOpt);

    if (presetConstId && state.constellations.some(c => c.id === presetConstId)) {
        sel.value = 'const:' + presetConstId;
    } else if (state.constellations.length > 0) {
        sel.value = 'const:' + state.constellations[0].id;
    } else {
        sel.value = 'manual';
    }

    const userStars = state.stars.filter(s => !s.isDim && (!s.type || s.type === 'star'));
    manualList.innerHTML = '';
    if (userStars.length === 0) {
        manualList.innerHTML = '<div class="empty-hint" style="padding:8px;">Нет зажжённых звёзд</div>';
    } else {
        userStars.forEach(s => {
            const lbl = document.createElement('label');
            lbl.className = 's2-star-opt';
            lbl.innerHTML = `<input type="checkbox" value="${escapeHtml(s.id)}" /><span>⭐ ${escapeHtml(s.title || 'Без названия')} <span style="color:var(--text-muted);font-size:0.74rem;">(${escapeHtml(s.date || '')})</span></span>`;
            const cb = lbl.querySelector('input');
            cb.addEventListener('change', () => {
                const checked = manualList.querySelectorAll('input:checked');
                if (checked.length > 7) {
                    cb.checked = false;
                    window.showCosmicToast?.('Можно выбрать максимум 7 звёзд', 'pink', 2200);
                }
                const cntEl = document.getElementById('gift-picked-count');
                if (cntEl) cntEl.textContent = String(manualList.querySelectorAll('input:checked').length);
            });
            manualList.appendChild(lbl);
        });
    }

    const syncMode = () => {
        const isManual = sel.value === 'manual';
        manualWrap.style.display = isManual ? 'block' : 'none';
        if (!isManual && titleInp) {
            const cid = sel.value.slice(6);
            const c = state.constellations.find(x => x.id === cid);
            if (c) titleInp.value = c.title || 'Моё созвездие';
        }
    };
    sel.onchange = syncMode;
    syncMode();
}

function collectSelectedGiftStars() {
    const sel = document.getElementById('gift-source-select');
    if (!sel) return [];
    if (sel.value.startsWith('const:')) {
        const cid = sel.value.slice(6);
        const c = state.constellations.find(x => x.id === cid);
        if (!c) return [];
        return (c.starIds || []).map(id => state.starIndex.get(id)).filter(Boolean);
    }
    const ids = Array.from(document.querySelectorAll('#gift-manual-stars-list input:checked')).map(el => el.value);
    return ids.map(id => state.starIndex.get(id)).filter(Boolean).slice(0, 7);
}

function buildGiftPayload(starsList) {
    const titleVal = (document.getElementById('gift-title-input')?.value || '').trim() || 'Подаренное созвездие';
    const wishVal = (document.getElementById('gift-wish-input')?.value || '').trim();
    const minX = Math.min(...starsList.map(s => Number(s.x) || 0));
    const minY = Math.min(...starsList.map(s => Number(s.y) || 0));
    return {
        v: 1,
        title: titleVal.slice(0, 80),
        wish: wishVal.slice(0, 500),
        author: (state.currentAuthor || 'Пилот').slice(0, 40),
        color: giftSelectedColor,
        stars: starsList.slice(0, 20).map((s, idx) => ({
            t: (s.title || s.astroName || `Звезда ${idx + 1}`).slice(0, 80),
            txt: (s.text || '').slice(0, 1000),
            d: s.date || new Date().toISOString().slice(0, 10),
            i: s.importance || 2,
            x: Math.round(((Number(s.x) || 0) - minX) * 10) / 10,
            y: Math.round(((Number(s.y) || 0) - minY) * 10) / 10,
            c: giftSelectedColor
        }))
    };
}

export function openGiftModal(presetConstId = null) {
    injectSprint2Styles();
    injectSprint2Modals();
    closeAllPanels();
    populateGiftSourceOptions(presetConstId);
    renderColorDots('gift-color-row', COLOR_PRESETS, giftSelectedColor, (v) => { giftSelectedColor = v; }, true);
    const resBox = document.getElementById('gift-link-result');
    if (resBox) resBox.style.display = 'none';
    document.getElementById('gift-export-modal')?.classList.add('open');
    soundEngine?.play?.('open');
}

function drawGiftPreviewCanvas(canvasEl, payload) {
    if (!canvasEl || !payload) return;
    const ctx = canvasEl.getContext('2d');
    const W = canvasEl.width, H = canvasEl.height;
    ctx.clearRect(0, 0, W, H);
    const xs = payload.stars.map(s => s.x);
    const ys = payload.stars.map(s => s.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = Math.max(40, maxX - minX);
    const spanY = Math.max(40, maxY - minY);
    const pts = payload.stars.map(s => ({
        x: 48 + ((s.x - minX) / spanX) * (W - 96),
        y: 34 + ((s.y - minY) / spanY) * (H - 68),
        s
    }));
    ctx.strokeStyle = payload.color;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    pts.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
    ctx.stroke();
    ctx.globalAlpha = 1;
    pts.forEach(p => {
        const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 13);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.45, payload.color);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
    });
}

async function acceptIncomingGift() {
    if (!pendingIncomingGift) return;
    const gift = pendingIncomingGift;
    const nowTs = Date.now();
    const cId = 'const-gift-' + nowTs + '-' + Math.random().toString(36).slice(2, 6);

    // Подбираем свободную базовую точку для слияния (не затираем существующее!)
    const baseAngle = Math.random() * Math.PI * 2;
    const baseDist = 260 + Math.random() * 180;
    const originX = Math.cos(baseAngle) * baseDist;
    const originY = Math.sin(baseAngle) * baseDist;

    const newConstellation = {
        id: cId,
        title: gift.title,
        author: gift.author,
        createdAt: nowTs,
        starIds: [],
        links: []
    };

    const placedPoints = [...state.stars];
    let prevId = null;
    for (let i = 0; i < gift.stars.length; i++) {
        const gs = gift.stars[i];
        const sId = 'star-gift-' + nowTs + '-' + i + '-' + Math.random().toString(36).slice(2, 5);
        const z = randomZCoord();
        const adj = applyExclusionRadius(originX + gs.x, originY + gs.y, z, placedPoints);
        const newStar = {
            id: sId,
            x: adj.x,
            y: adj.y,
            z,
            title: gs.title,
            date: gs.date,
            text: gs.text || (gift.wish ? `Подарок от ${gift.author}: ${gift.wish}` : `Подарок от ${gift.author}`),
            author: gift.author,
            photo: '',
            importance: gs.importance,
            constellationId: cId,
            order: i,
            createdAt: nowTs + i,
            isDim: false
        };
        await dbPut('stars', newStar);
        addStar({ ...newStar, radius: BASE_STAR_RADIUS, birthProgress: 0, birthParticles: [] });
        placedPoints.push(newStar);
        newConstellation.starIds.push(sId);
        if (prevId) newConstellation.links.push([prevId, sId]);
        prevId = sId;
    }

    await dbPut('constellations', newConstellation);
    state.constellations.push(newConstellation);
    await createNotification('star_created', {
        author: gift.author,
        targetId: newConstellation.starIds[0] || cId,
        text: `🎁 Принято подаренное созвездие «${gift.title}» от ${gift.author}`
    });

    if (state.hooks?.sync3DStarsFn) state.hooks.sync3DStarsFn();
    if (state.hooks?.syncConstellations3DFn) state.hooks.syncConstellations3DFn(true);
    updateZoomLimits();
    renderArchive();
    renderLibrary();
    soundEngine?.play?.('star');

    document.getElementById('gift-receive-modal')?.classList.remove('open');
    pendingIncomingGift = null;
    clearGiftHash();
    window.showCosmicToast?.(`✨ Созвездие «${gift.title}» добавлено в вашу Вселенную!`, 'cyan', 3600);

    if (newConstellation.starIds[0] && typeof window.flyToStarById === 'function') {
        window.flyToStarById(newConstellation.starIds[0]);
    }
}

function clearGiftHash() {
    if (location.hash && location.hash.startsWith('#gift=')) {
        try {
            history.replaceState(null, '', location.pathname + location.search);
        } catch (_) {
            location.hash = '';
        }
    }
}

export async function checkIncomingGiftHash() {
    if (!location.hash || !location.hash.startsWith('#gift=')) return;
    try {
        const token = decodeURIComponent(location.hash.slice(6));
        const gift = await decodeGiftPayload(token);
        if (!gift) return;
        pendingIncomingGift = gift;
        injectSprint2Styles();
        injectSprint2Modals();

        document.getElementById('gift-recv-title').textContent = gift.title;
        document.getElementById('gift-recv-author').textContent = `От: ${gift.author} · Звёзд: ${gift.stars.length}`;
        document.getElementById('gift-recv-wish').textContent = gift.wish || 'Частичка Вселенной специально для вас.';
        drawGiftPreviewCanvas(document.getElementById('gift-recv-canvas'), gift);

        const listEl = document.getElementById('gift-recv-stars');
        listEl.innerHTML = '';
        gift.stars.forEach(st => {
            const item = document.createElement('div');
            item.className = 'saved-news-item';
            const info = document.createElement('div');
            info.className = 'saved-news-info';
            const t = document.createElement('div');
            t.className = 'saved-news-title';
            t.textContent = `⭐ ${st.title}`;
            const sn = document.createElement('div');
            sn.className = 'saved-news-snippet';
            sn.textContent = `${st.date}${st.text ? ' · ' + st.text : ''}`;
            info.append(t, sn);
            item.appendChild(info);
            listEl.appendChild(item);
        });

        document.getElementById('gift-receive-modal')?.classList.add('open');
        soundEngine?.play?.('portal');
    } catch (err) {
        console.warn('Ошибка чтения #gift:', err);
        clearGiftHash();
        window.showCosmicToast?.('Не удалось прочитать подарочную ссылку', 'pink', 3000);
    }
}

// ============================================================================
// 6. ЛОГИКА «УМНЫЙ EXIF-ИМПОРТ ПОЕЗДКИ → АВТОСОЗВЕЗДИЕ»
// ============================================================================
function clearTripSelection() {
    tripSelectedFiles.forEach(item => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    });
    tripSelectedFiles = [];
    const list = document.getElementById('trip-photo-list');
    const status = document.getElementById('trip-status');
    const btn = document.getElementById('btn-trip-build');
    const inp = document.getElementById('trip-files-input');
    if (list) list.innerHTML = '';
    if (status) status.textContent = '';
    if (btn) btn.disabled = true;
    if (inp) inp.value = '';
}

async function handleTripFiles(fileList) {
    const incoming = Array.from(fileList || []).filter(f => f && f.type && f.type.startsWith('image/'));
    if (incoming.length === 0) return;

    const status = document.getElementById('trip-status');
    if (status) status.textContent = 'Чтение EXIF-дат...';

    const room = Math.max(0, 20 - tripSelectedFiles.length);
    const toProcess = incoming.slice(0, room);
    if (incoming.length > room) {
        window.showCosmicToast?.('Максимум 20 фото за один импорт поездки', 'pink', 2600);
    }

    for (const file of toProcess) {
        const meta = await extractPhotoDate(file);
        tripSelectedFiles.push({
            file,
            ts: meta.ts,
            date: meta.date,
            source: meta.source,
            previewUrl: URL.createObjectURL(file)
        });
    }

    tripSelectedFiles.sort((a, b) => a.ts - b.ts);
    renderTripPreviewList();
}

function renderTripPreviewList() {
    const list = document.getElementById('trip-photo-list');
    const status = document.getElementById('trip-status');
    const btn = document.getElementById('btn-trip-build');
    if (!list || !status || !btn) return;

    list.innerHTML = '';
    tripSelectedFiles.forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 's2-photo-card';
        const img = document.createElement('img');
        img.src = sanitizeImageSrc(item.previewUrl);
        img.loading = 'lazy';
        const label = document.createElement('div');
        label.style.color = 'var(--neon-cyan)';
        label.textContent = `#${idx + 1} · ${item.date}`;
        const src = document.createElement('div');
        src.style.color = 'var(--text-muted)';
        src.textContent = `${item.source}`;
        card.append(img, label, src);
        list.appendChild(card);
    });

    const n = tripSelectedFiles.length;
    if (n < 2) {
        status.textContent = `Выбрано фото: ${n}. Нужно минимум 2 фото для автосозвездия.`;
        btn.disabled = true;
    } else {
        const firstDate = tripSelectedFiles[0].date;
        const lastDate = tripSelectedFiles[n - 1].date;
        status.textContent = `Готово: ${n} фото (${firstDate} — ${lastDate}), отсортированы хронологически.`;
        btn.disabled = false;
    }
}

async function buildTripAutoConstellation() {
    if (tripSelectedFiles.length < 2) return;
    const btn = document.getElementById('btn-trip-build');
    const status = document.getElementById('trip-status');
    const rawName = (document.getElementById('trip-name-input')?.value || '').trim();
    const tripName = (rawName || `Поездка ${tripSelectedFiles[0].date}`).slice(0, 60);
    const tagBody = tripName.replace(/[^\p{L}\p{N}_]+/gu, '').slice(0, 24);
    const cleanTag = tagBody ? ('#' + tagBody) : '#Trip';

    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Сжимаем фото в Blob и строим созвездие...';

    try {
        const nowTs = Date.now();
        // Выбираем свободный центр для туманности поездки без наложения на существующие туманности
        const existingNebulae = state.stars.filter(s => s.type === 'nebula');
        let nebX = 420;
        let nebY = 0;
        for (let attempt = 0; attempt < 18; attempt++) {
            const angle = Math.random() * Math.PI * 2;
            const dist = 340 + attempt * 22 + Math.random() * 180;
            const cx = Math.round(Math.cos(angle) * dist);
            const cy = Math.round(Math.sin(angle) * dist);
            const overlaps = existingNebulae.some(n => Math.hypot(cx - n.x, cy - n.y) < 360);
            nebX = cx;
            nebY = cy;
            if (!overlaps) break;
        }
        const nebZ = randomZCoord();
        const nebId = 'nebula-trip-' + nowTs;

        const tripNebula = {
            id: nebId,
            type: 'nebula',
            x: nebX,
            y: nebY,
            z: nebZ,
            tag: cleanTag,
            color: tripSelectedColor,
            title: tripName,
            date: tripSelectedFiles[0].date,
            text: `Туманность поездки «${tripName}» (${tripSelectedFiles.length} кадров)`,
            author: state.currentAuthor,
            photo: '',
            createdAt: nowTs,
            isDim: false
        };
        await dbPut('stars', tripNebula);
        addStar({ ...tripNebula, radius: BASE_STAR_RADIUS, birthProgress: 1, birthParticles: [] });

        const cId = 'const-trip-' + nowTs;
        const tripConst = {
            id: cId,
            title: tripName,
            author: state.currentAuthor,
            createdAt: nowTs,
            starIds: [],
            links: []
        };

        const count = tripSelectedFiles.length;
        let prevStarId = null;
        for (let i = 0; i < count; i++) {
            const item = tripSelectedFiles[i];
            if (status) status.textContent = `Сохраняем звезду ${i + 1} из ${count}...`;
            const blobId = await saveMediaBlob(item.file, 800);
            const sId = 'star-trip-' + nowTs + '-' + i;

            // Изящная дуга/спираль внутри туманности (радиус до 145 < NEBULA_BIND_RADIUS 160)
            const frac = count > 1 ? i / (count - 1) : 0.5;
            const theta = -Math.PI * 0.75 + frac * Math.PI * 1.5;
            const r = 45 + frac * 95;
            const sx = Math.round((nebX + Math.cos(theta) * r) * 10) / 10;
            const sy = Math.round((nebY + Math.sin(theta) * r) * 10) / 10;
            const sz = nebZ + Math.round((frac - 0.5) * 40);

            const starObj = {
                id: sId,
                x: sx,
                y: sy,
                z: sz,
                nebulaId: nebId,
                constellationId: cId,
                order: i,
                title: `${tripName} · #${i + 1}`,
                date: item.date,
                text: `Кадр ${i + 1} из поездки «${tripName}» (${item.date})`,
                author: state.currentAuthor,
                photo: blobId,
                importance: (i === 0 || i === count - 1) ? 3 : 2,
                createdAt: nowTs + i + 1,
                isDim: false
            };
            await dbPut('stars', starObj);
            addStar({ ...starObj, radius: BASE_STAR_RADIUS, birthProgress: 0, birthParticles: [] });
            tripConst.starIds.push(sId);
            if (prevStarId) tripConst.links.push([prevStarId, sId]);
            prevStarId = sId;
        }

        await dbPut('constellations', tripConst);
        state.constellations.push(tripConst);
        await createNotification('star_created', {
            author: state.currentAuthor,
            targetId: tripConst.starIds[0],
            text: `📷 Импортирована поездка «${tripName}» (${count} звёзд)`
        });

        if (state.sync3DStarsFn) state.sync3DStarsFn();
        if (state.syncConstellations3DFn) state.syncConstellations3DFn(true);
        updateZoomLimits();
        renderArchive();
        renderLibrary();
        soundEngine?.play?.('star');

        clearTripSelection();
        document.getElementById('trip-import-modal')?.classList.remove('open');
        window.showCosmicToast?.(`✨ Автосозвездие «${tripName}» (${count} звёзд) создано!`, 'cyan', 3600);
        if (typeof window.flyToStarById === 'function') {
            window.flyToStarById(nebId);
        }
    } catch (err) {
        console.error('Trip import error:', err);
        if (status) status.textContent = 'Ошибка импорта: ' + (err?.message || 'неизвестная ошибка');
        if (btn) btn.disabled = false;
    }
}

export function openTripImportModal() {
    injectSprint2Styles();
    injectSprint2Modals();
    closeAllPanels();
    renderColorDots('trip-color-row', COLOR_PRESETS, tripSelectedColor, (v) => { tripSelectedColor = v; }, false);
    document.getElementById('trip-import-modal')?.classList.add('open');
    soundEngine?.play?.('open');
}

// ============================================================================
// 7. ИНИЦИАЛИЗАЦИЯ СЛУШАТЕЛЕЙ СПРИНТА 2
// ============================================================================
let s2Initialized = false;

export function initSprint2Features() {
    if (s2Initialized) return;
    s2Initialized = true;

    injectSprint2Styles();
    injectSprint2Modals();
    injectSprint2Buttons();

    // Модалка экспорта открытки
    document.getElementById('close-gift-export')?.addEventListener('click', () => {
        document.getElementById('gift-export-modal')?.classList.remove('open');
    });

    document.getElementById('btn-gift-make-link')?.addEventListener('click', async () => {
        const starsList = collectSelectedGiftStars();
        if (starsList.length === 0) {
            window.showCosmicToast?.('Выберите хотя бы 1 звезду или созвездие', 'pink', 2400);
            return;
        }
        const payload = buildGiftPayload(starsList);
        const token = await encodeGiftPayload(payload);
        const baseUrl = `${location.origin}${location.pathname}`;
        const fullUrl = `${baseUrl}#gift=${encodeURIComponent(token)}`;
        const outInp = document.getElementById('gift-link-output');
        const resBox = document.getElementById('gift-link-result');
        if (outInp) outInp.value = fullUrl;
        if (resBox) resBox.style.display = 'flex';
        try {
            await navigator.clipboard?.writeText(fullUrl);
            window.showCosmicToast?.('🔗 Ссылка-подарок скопирована в буфер!', 'cyan', 3000);
        } catch (_) {
            window.showCosmicToast?.('🔗 Ссылка-подарок готова — скопируйте её ниже', 'cyan', 3000);
        }
        soundEngine?.play?.('portal');
    });

    document.getElementById('btn-gift-copy-link')?.addEventListener('click', async () => {
        const val = document.getElementById('gift-link-output')?.value;
        if (!val) return;
        try {
            await navigator.clipboard?.writeText(val);
            window.showCosmicToast?.('📋 Скопировано!', 'cyan', 2000);
        } catch (_) {}
    });

    document.getElementById('btn-gift-make-html')?.addEventListener('click', async () => {
        const starsList = collectSelectedGiftStars();
        if (starsList.length === 0) {
            window.showCosmicToast?.('Выберите хотя бы 1 звезду или созвездие', 'pink', 2400);
            return;
        }
        const btn = document.getElementById('btn-gift-make-html');
        if (btn) btn.disabled = true;
        try {
            const payload = buildGiftPayload(starsList);
            const token = await encodeGiftPayload(payload);
            const importUrl = `${location.origin}${location.pathname}#gift=${encodeURIComponent(token)}`;
            const photosByIdx = [];
            for (const s of starsList.slice(0, 20)) {
                photosByIdx.push(await resolveCompressedPhotoDataUrl(s.photo, 600));
            }
            const html = buildStandalonePostcardHtml(payload, photosByIdx, importUrl);
            const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const slug = payload.title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 32) || 'constellation';
            a.href = url;
            a.download = `gift-${slug}.html`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            window.showCosmicToast?.('💌 Автономная HTML-открытка с фото скачана!', 'cyan', 3200);
            soundEngine?.play?.('portal');
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    // Модалка приёма подарка
    const closeRecv = () => {
        document.getElementById('gift-receive-modal')?.classList.remove('open');
        clearGiftHash();
    };
    document.getElementById('close-gift-receive')?.addEventListener('click', closeRecv);
    document.getElementById('btn-gift-decline')?.addEventListener('click', closeRecv);
    document.getElementById('btn-gift-accept')?.addEventListener('click', acceptIncomingGift);

    // Модалка EXIF-импорта поездки
    document.getElementById('close-trip-import')?.addEventListener('click', () => {
        document.getElementById('trip-import-modal')?.classList.remove('open');
    });
    document.getElementById('btn-trip-clear')?.addEventListener('click', clearTripSelection);
    document.getElementById('btn-trip-build')?.addEventListener('click', buildTripAutoConstellation);

    const dropzone = document.getElementById('trip-dropzone');
    const filesInp = document.getElementById('trip-files-input');
    if (dropzone && filesInp) {
        dropzone.addEventListener('click', () => filesInp.click());
        filesInp.addEventListener('change', (e) => handleTripFiles(e.target.files));
        dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            handleTripFiles(e.dataTransfer?.files);
        });
    }

    window.addEventListener('hashchange', () => { checkIncomingGiftHash(); });
}
