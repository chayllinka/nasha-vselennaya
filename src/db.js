// IndexedDB CRUD (DB_VERSION = 7, совместимость с v6 + store 'blobs')
import { DB_NAME, DB_VERSION, NEBULA_TAGS, NEBULA_COLORS } from './config.js';

let dbInstance = null;
const dbChangeListeners = new Set();

export function registerDbChangeListener(fn) {
    if (typeof fn === 'function') dbChangeListeners.add(fn);
    return () => dbChangeListeners.delete(fn);
}

function emitDbChange(evt) {
    dbChangeListeners.forEach((fn) => {
        try { fn(evt); } catch (err) { console.warn('dbChangeListener error:', err); }
    });
}

export function openDatabase() {
    return new Promise((resolve, reject) => {
        if (dbInstance) return resolve(dbInstance);
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('stars')) db.createObjectStore('stars', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
            if (!db.objectStoreNames.contains('notifications')) db.createObjectStore('notifications', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('constellations')) db.createObjectStore('constellations', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('users')) db.createObjectStore('users', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('comments')) db.createObjectStore('comments', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'id' });

            const tx = e.target.transaction;
            if (tx && db.objectStoreNames.contains('stars')) {
                const store = tx.objectStore('stars');
                const getAllReq = store.getAll();
                getAllReq.onsuccess = () => {
                    const allRecords = getAllReq.result || [];
                    allRecords.forEach(item => {
                        if (item.type === 'cluster') {
                            item.type = 'nebula';
                            item.tag = NEBULA_TAGS[Math.floor(Math.random() * NEBULA_TAGS.length)];
                            item.color = NEBULA_COLORS[Math.floor(Math.random() * NEBULA_COLORS.length)];
                            store.put(item);
                        }
                    });
                };
            }
        };
        req.onsuccess = (e) => { dbInstance = e.target.result; resolve(dbInstance); };
        req.onerror = (e) => reject(e.target.error);
    });
}

export async function dbGet(storeName, id) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
    });
}

export async function dbGetAll(storeName) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
}

export async function dbPut(storeName, item, opts = {}) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        try {
            const tx = db.transaction(storeName, 'readwrite');
            tx.objectStore(storeName).put(item);
            tx.oncomplete = () => {
                if (!opts.fromCloud) emitDbChange({ op: 'put', storeName, item, id: item?.id });
                resolve();
            };
            tx.onerror = () => {
                if (tx.error && tx.error.name === 'QuotaExceededError') {
                    alert('База данных заполнена. Удалите старые звёзды или экспортируйте данные.');
                }
                reject(tx.error);
            };
        } catch (e) {
            if (e.name === 'QuotaExceededError') {
                alert('База данных заполнена. Удалите старые звёзды или экспортируйте данные.');
            }
            reject(e);
        }
    });
}

export async function dbDelete(storeName, id, opts = {}) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(id);
        tx.oncomplete = () => {
            if (!opts.fromCloud) emitDbChange({ op: 'delete', storeName, id });
            resolve();
        };
        tx.onerror = () => reject(tx.error);
    });
}

export async function dbGetMeta(key) {
    const db = await openDatabase();
    return new Promise((resolve) => {
        const tx = db.transaction('meta', 'readonly');
        const req = tx.objectStore('meta').get(key);
        req.onsuccess = () => resolve(req.result ? req.result.value : null);
        req.onerror = () => resolve(null);
    });
}

export async function dbSetMeta(key, value) {
    return dbPut('meta', { key, value });
}

export async function dbClear(storeName) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

export async function dbBulkPut(storeName, items) {
    if (!Array.isArray(items) || items.length === 0) return;
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        for (const item of items) {
            if (item && typeof item === 'object') {
                store.put(item);
            }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
