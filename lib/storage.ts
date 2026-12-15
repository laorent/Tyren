// ============================================================
// Tyren — IndexedDB Storage Layer
// Zero-dependency IndexedDB wrapper for chat history persistence.
// Replaces localStorage to avoid 5MB quota limits and main-thread blocking.
// ============================================================

import { Message } from './types';

const DB_NAME = 'tyren_db';
const DB_VERSION = 1;
const STORE_NAME = 'chat_history';
const HISTORY_KEY = 'current_session';

// Legacy localStorage key for migration
const LEGACY_STORAGE_KEY = 'tyren_chat_history';

// Cached database connection and in-flight open promise
let cachedDb: IDBDatabase | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;

/**
 * Validates that an unknown value has the basic shape of a Message.
 */
function isValidMessage(item: unknown): item is Message {
    if (typeof item !== 'object' || item === null) return false;
    const record = item as Record<string, unknown>;

    return (
        typeof record.id === 'string' &&
        (record.role === 'user' || record.role === 'assistant') &&
        typeof record.content === 'string' &&
        typeof record.timestamp === 'number' &&
        Number.isFinite(record.timestamp) &&
        (record.thought === undefined || typeof record.thought === 'string') &&
        (record.images === undefined ||
            (Array.isArray(record.images) && record.images.every((img) => typeof img === 'string'))) &&
        (record.grounding === undefined || (typeof record.grounding === 'object' && record.grounding !== null))
    );
}

function removeLegacyStorage(): void {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(LEGACY_STORAGE_KEY);
        }
    } catch {
        /* noop */
    }
}

/**
 * Opens (or returns the cached) IndexedDB database instance.
 * Automatically clears cached references on versionchange or close.
 */
function openDB(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
        return Promise.reject(new Error('IndexedDB is not available'));
    }
    if (cachedDb) {
        return Promise.resolve(cachedDb);
    }
    if (dbPromise) {
        return dbPromise;
    }

    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME);
            }
        };

        request.onsuccess = () => {
            const db = request.result;
            cachedDb = db;
            db.onversionchange = () => {
                db.close();
                if (cachedDb === db) cachedDb = null;
                dbPromise = null;
            };
            db.onclose = () => {
                if (cachedDb === db) cachedDb = null;
                dbPromise = null;
            };
            resolve(db);
        };

        request.onerror = () => {
            dbPromise = null;
            reject(request.error ?? new Error('Failed to open IndexedDB'));
        };

        request.onblocked = () => {
            dbPromise = null;
            reject(new Error('IndexedDB open request blocked'));
        };
    });

    return dbPromise;
}

/**
 * Runs an IndexedDB transaction using the cached connection when healthy,
 * reopening once if the connection was closed externally (InvalidStateError).
 */
async function withStore<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T>
): Promise<T> {
    const db = cachedDb;
    if (db) {
        try {
            const tx = db.transaction(STORE_NAME, mode);
            const store = tx.objectStore(STORE_NAME);
            return await operation(store, tx);
        } catch (err) {
            if (err instanceof DOMException && err.name === 'InvalidStateError') {
                if (cachedDb === db) cachedDb = null;
                dbPromise = null;
            } else {
                throw err;
            }
        }
    }

    const freshDb = await openDB();
    const tx = freshDb.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    return operation(store, tx);
}

/**
 * Save chat messages to IndexedDB.
 * Keeps image data so uploaded images are restored with the conversation.
 */
export async function saveChatHistory(messages: Message[]): Promise<void> {
    if (!Array.isArray(messages)) return;

    try {
        await withStore('readwrite', (store, tx) => {
            store.put(messages, HISTORY_KEY);

            return new Promise<void>((resolve, reject) => {
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error ?? new Error('Failed to save chat history'));
                tx.onabort = () => reject(tx.error ?? new Error('IndexedDB save transaction aborted'));
            });
        });
    } catch (e) {
        console.warn('[Storage] Failed to save to IndexedDB:', e);
        throw e;
    }
}

/**
 * Load chat messages from IndexedDB.
 * On first load, automatically migrates any existing localStorage data.
 */
export async function loadChatHistory(): Promise<Message[]> {
    try {
        return await withStore('readonly', (store) => {
            const request = store.get(HISTORY_KEY);

            return new Promise<Message[]>((resolve, reject) => {
                request.onsuccess = () => {
                    const rawData: unknown = request.result;
                    const validData = Array.isArray(rawData)
                        ? rawData.filter(isValidMessage)
                        : [];

                    if (validData.length > 0) {
                        resolve(validData);
                        return;
                    }

                    // No IndexedDB data — attempt migration from localStorage
                    const migrated = migrateFromLocalStorage();
                    if (migrated.length > 0) {
                        // Save migrated data to IndexedDB asynchronously, then resolve
                        saveChatHistory(migrated).catch(() => { /* best effort */ });
                    }
                    resolve(migrated);
                };
                request.onerror = () => {
                    reject(request.error ?? new Error('Failed to read chat history'));
                };
            });
        });
    } catch (e) {
        console.warn('[Storage] IndexedDB load failed, falling back to localStorage:', e);
        return migrateFromLocalStorage();
    }
}

/**
 * Clear chat history from IndexedDB (and clean up any legacy localStorage data).
 */
export async function clearChatHistory(): Promise<void> {
    try {
        await withStore('readwrite', (store, tx) => {
            store.delete(HISTORY_KEY);

            return new Promise<void>((resolve, reject) => {
                tx.oncomplete = () => {
                    removeLegacyStorage();
                    resolve();
                };
                tx.onerror = () => {
                    reject(tx.error ?? new Error('Failed to clear chat history'));
                };
                tx.onabort = () => {
                    reject(tx.error ?? new Error('IndexedDB clear transaction aborted'));
                };
            });
        });
    } catch (e) {
        console.warn('[Storage] Failed to clear IndexedDB:', e);
        removeLegacyStorage();
    }
}

/**
 * Migrate data from legacy localStorage to the new system.
 * Returns the parsed messages (or empty array if none found or invalid).
 * Cleans up localStorage after reading.
 */
function migrateFromLocalStorage(): Message[] {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (!raw) return [];

        const parsed: unknown = JSON.parse(raw);
        // Clean up legacy storage after reading
        removeLegacyStorage();

        if (!Array.isArray(parsed)) {
            console.warn('[Storage] Legacy localStorage data is not an array; skipping migration.');
            return [];
        }

        const validMessages = parsed.filter(isValidMessage);
        if (validMessages.length > 0) {
            console.log(`[Storage] Migrated ${validMessages.length} messages from localStorage to IndexedDB`);
        }
        return validMessages;
    } catch (e) {
        console.warn('[Storage] localStorage migration failed:', e);
        return [];
    }
}
