'use client';

// ============================================================
// useChatHistory — Hook for async chat history persistence
// Uses IndexedDB via lib/storage.ts. Debounces saves to avoid
// thrashing during streaming. Handles load, save, and clear.
// ============================================================

import { useState, useEffect, useRef, useCallback } from 'react';
import { Message, GroundingMetadata } from '@/lib/types';
import { saveChatHistory, loadChatHistory, clearChatHistory } from '@/lib/storage';

const IDLE_SAVE_DEBOUNCE_MS = 800;
const STREAMING_SAVE_DEBOUNCE_MS = 2500;
const MAX_STREAMING_WAIT_MS = 5000;
const RAPID_UPDATE_WINDOW_MS = 1000;
const FAILED_SAVE_RETRY_MS = 1000;

export interface UseChatHistoryOptions {
    isStreaming?: boolean;
}

function areGroundingEqual(a?: GroundingMetadata, b?: GroundingMetadata): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return JSON.stringify(a) === JSON.stringify(b);
}

function areImagesEqual(a?: string[], b?: string[]): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function areMessagesEqual(a: Message[], b: Message[]): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;

    for (let i = 0; i < a.length; i++) {
        const ma = a[i];
        const mb = b[i];
        if (ma === mb) continue;

        if (
            ma.id !== mb.id ||
            ma.role !== mb.role ||
            ma.content !== mb.content ||
            ma.thought !== mb.thought ||
            ma.timestamp !== mb.timestamp ||
            !areImagesEqual(ma.images, mb.images) ||
            !areGroundingEqual(ma.grounding, mb.grounding)
        ) {
            return false;
        }
    }

    return true;
}

export function useChatHistory(options: UseChatHistoryOptions = {}) {
    const { isStreaming } = options;

    const [messages, setMessages] = useState<Message[]>([]);
    const [isHistoryLoaded, setIsHistoryLoaded] = useState(false);

    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flushSaveRef = useRef<() => void>(() => {});
    const loadGenerationRef = useRef(0);
    const isHistoryLoadedRef = useRef(false);
    const latestMessagesRef = useRef<Message[]>([]);
    const lastPersistedMessagesRef = useRef<Message[] | null>(null);
    const pendingSaveRef = useRef(false);
    const saveInFlightRef = useRef(false);
    const dirtySinceRef = useRef<number | null>(null);
    const lastUpdateTimestampRef = useRef(0);
    const wasStreamingRef = useRef(false);

    const clearSaveTimer = useCallback(() => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
    }, []);

    const flushSave = useCallback(() => {
        clearSaveTimer();
        if (!isHistoryLoadedRef.current) return;

        const snapshot = latestMessagesRef.current;

        if (lastPersistedMessagesRef.current && areMessagesEqual(snapshot, lastPersistedMessagesRef.current)) {
            pendingSaveRef.current = false;
            dirtySinceRef.current = null;
            return;
        }

        if (snapshot.length === 0) {
            pendingSaveRef.current = false;
            dirtySinceRef.current = null;
            lastPersistedMessagesRef.current = snapshot;
            clearChatHistory().catch((e) => {
                console.warn('[useChatHistory] Failed to clear:', e);
            });
            return;
        }

        pendingSaveRef.current = true;
        if (saveInFlightRef.current) return;
        saveInFlightRef.current = true;

        saveChatHistory(snapshot)
            .then(() => {
                lastPersistedMessagesRef.current = snapshot;
                if (areMessagesEqual(latestMessagesRef.current, snapshot)) {
                    pendingSaveRef.current = false;
                    dirtySinceRef.current = null;
                } else {
                    clearSaveTimer();
                    saveTimerRef.current = setTimeout(() => flushSaveRef.current(), 0);
                }
            })
            .catch((e) => {
                console.warn('[useChatHistory] Failed to save:', e);
                pendingSaveRef.current = true;
                clearSaveTimer();
                saveTimerRef.current = setTimeout(() => flushSaveRef.current(), FAILED_SAVE_RETRY_MS);
            })
            .finally(() => {
                saveInFlightRef.current = false;
            });
    }, [clearSaveTimer]);

    useEffect(() => {
        flushSaveRef.current = flushSave;
    }, [flushSave]);

    // ---- Flush pending changes on page hide / unload / unmount ----
    useEffect(() => {
        const handleFlush = () => {
            if (pendingSaveRef.current && isHistoryLoadedRef.current) {
                flushSave();
            }
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                handleFlush();
            }
        };

        window.addEventListener('pagehide', handleFlush);
        window.addEventListener('beforeunload', handleFlush);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.removeEventListener('pagehide', handleFlush);
            window.removeEventListener('beforeunload', handleFlush);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            handleFlush();
        };
    }, [flushSave]);

    // ---- Load from IndexedDB on mount ----
    useEffect(() => {
        let cancelled = false;
        const generation = loadGenerationRef.current;

        loadChatHistory()
            .then((loaded) => {
                if (cancelled || loadGenerationRef.current !== generation) return;

                if (loaded.length > 0) {
                    lastPersistedMessagesRef.current = loaded;
                    setMessages((prev) => (prev.length > 0 ? prev : loaded));
                } else {
                    lastPersistedMessagesRef.current = [];
                }
            })
            .catch((e) => {
                console.error('[useChatHistory] Failed to load history:', e);
            })
            .finally(() => {
                if (!cancelled) {
                    isHistoryLoadedRef.current = true;
                    setIsHistoryLoaded(true);
                }
            });

        return () => { cancelled = true; };
    }, []);

    // ---- Adaptive debounced save to IndexedDB whenever messages change ----
    useEffect(() => {
        latestMessagesRef.current = messages;
        const justFinishedStreaming = wasStreamingRef.current && !isStreaming;
        wasStreamingRef.current = Boolean(isStreaming);

        // Don't save until the initial load is complete to avoid overwriting
        if (!isHistoryLoaded) return;

        if (lastPersistedMessagesRef.current && areMessagesEqual(messages, lastPersistedMessagesRef.current)) {
            clearSaveTimer();
            pendingSaveRef.current = false;
            dirtySinceRef.current = null;
            return;
        }

        pendingSaveRef.current = true;

        if (justFinishedStreaming) {
            flushSave();
            return;
        }

        const now = Date.now();
        if (dirtySinceRef.current === null) {
            dirtySinceRef.current = now;
        }

        const timeSinceLastUpdate = now - lastUpdateTimestampRef.current;
        lastUpdateTimestampRef.current = now;

        const isRapidUpdate = Boolean(isStreaming) || timeSinceLastUpdate < RAPID_UPDATE_WINDOW_MS;
        const targetDebounce = isRapidUpdate ? STREAMING_SAVE_DEBOUNCE_MS : IDLE_SAVE_DEBOUNCE_MS;
        const remainingMaxWait = Math.max(0, MAX_STREAMING_WAIT_MS - (now - dirtySinceRef.current));
        const delay = Math.min(targetDebounce, remainingMaxWait);

        clearSaveTimer();
        saveTimerRef.current = setTimeout(() => {
            flushSave();
        }, delay);

        return () => {
            clearSaveTimer();
        };
    }, [messages, isHistoryLoaded, isStreaming, clearSaveTimer, flushSave]);

    // ---- Public API ----
    const clearMessages = useCallback(() => {
        loadGenerationRef.current += 1;
        clearSaveTimer();
        pendingSaveRef.current = false;
        dirtySinceRef.current = null;

        const empty: Message[] = [];
        latestMessagesRef.current = empty;
        lastPersistedMessagesRef.current = empty;
        setMessages(empty);

        clearChatHistory().catch((e) => {
            console.warn('[useChatHistory] Failed to clear on user action:', e);
        });
    }, [clearSaveTimer]);

    return {
        messages,
        setMessages,
        clearMessages,
        isHistoryLoaded,
    };
}
