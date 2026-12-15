// ============================================================
// Tyren — Server-side Token Signing & Verification (Hardened)
// ============================================================

const DEFAULT_AUTH_TOKEN_TTL_HOURS = 24;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const HMAC_SHA256_HEX_LENGTH = 64;

/**
 * Sign a session token for the given secret password using HMAC-SHA256.
 * Returns `${timestamp}.${hexSignature}`.
 */
export async function signToken(
    secretPassword: string,
    nowMs: number = Date.now()
): Promise<string> {
    const timestamp = Math.trunc(nowMs).toString();
    const key = await importHmacKey(secretPassword, ['sign']);
    const data = new TextEncoder().encode(timestamp);
    const signatureBuffer = await crypto.subtle.sign('HMAC', key, data);
    const signatureHex = bytesToHex(new Uint8Array(signatureBuffer));

    return `${timestamp}.${signatureHex}`;
}

/**
 * Verify a session token's format, timestamp bounds, and HMAC-SHA256 signature.
 */
export async function verifyToken(token: string): Promise<boolean> {
    if (!token || typeof token !== 'string') return false;

    const parts = token.split('.');
    if (parts.length !== 2) return false;

    const [timestamp, signatureHex] = parts;
    if (!/^\d+$/.test(timestamp)) return false;
    if (signatureHex.length !== HMAC_SHA256_HEX_LENGTH || !/^[0-9a-f]+$/i.test(signatureHex)) {
        return false;
    }

    const tokenTime = Number(timestamp);
    if (!Number.isSafeInteger(tokenTime)) return false;

    const now = Date.now();
    if (tokenTime > now + CLOCK_SKEW_MS) {
        return false;
    }

    if (now - tokenTime > getAuthTokenTtlMs()) {
        return false;
    }

    const password = process.env.WEB_ACCESS_PASSWORD;
    if (!password) return false;

    const signatureBuffer = hexToBuffer(signatureHex);
    if (!signatureBuffer) return false;

    const key = await importHmacKey(password, ['verify']);
    const data = new TextEncoder().encode(timestamp);

    return crypto.subtle.verify('HMAC', key, signatureBuffer, data);
}

/**
 * Constant-time password verification.
 * Hashes both inputs with SHA-256 first so comparison always operates on
 * fixed-length 32-byte digests, preventing password length leaks.
 */
export async function verifyPassword(input: string, expected: string): Promise<boolean> {
    if (typeof input !== 'string' || typeof expected !== 'string') {
        return false;
    }

    const encoder = new TextEncoder();
    const [inputDigest, expectedDigest] = await Promise.all([
        crypto.subtle.digest('SHA-256', encoder.encode(input)),
        crypto.subtle.digest('SHA-256', encoder.encode(expected)),
    ]);

    return constantTimeEqual(new Uint8Array(inputDigest), new Uint8Array(expectedDigest));
}

/**
 * Extract a Bearer token from the request's Authorization header.
 */
export function extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.get('authorization');
    if (!authHeader) return null;

    const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
    return match ? match[1] : null;
}

async function importHmacKey(
    secretPassword: string,
    usages: ('sign' | 'verify')[]
): Promise<CryptoKey> {
    const keyMaterial = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(`tyren_secret:${secretPassword}`)
    );

    return crypto.subtle.importKey(
        'raw',
        keyMaterial,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        usages
    );
}

function getAuthTokenTtlMs(): number {
    const configuredHours = Number(process.env.AUTH_TOKEN_TTL_HOURS);
    const ttlHours = Number.isFinite(configuredHours) && configuredHours > 0
        ? configuredHours
        : DEFAULT_AUTH_TOKEN_TTL_HOURS;

    return ttlHours * 60 * 60 * 1000;
}

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBuffer(hex: string): ArrayBuffer | null {
    if (hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
        return null;
    }

    const buffer = new ArrayBuffer(hex.length / 2);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return buffer;
}

/**
 * Constant-time byte array comparison.
 * Prevents timing side-channel attacks by always comparing every byte
 * regardless of where a mismatch occurs.
 */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;

    let result = 0;
    for (let i = 0; i < a.length; i++) {
        result |= a[i] ^ b[i];
    }
    return result === 0;
}
