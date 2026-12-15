import { NextResponse } from 'next/server'
import { signToken, verifyPassword } from '@/lib/server-auth'

const MAX_ATTEMPTS = 10
const WINDOW_MS = 5 * 60 * 1000
const MAX_TRACKED_IPS = 1000

interface RateLimitEntry {
    count: number
    resetAt: number
}

const loginAttempts = new Map<string, RateLimitEntry>()

function getClientIp(req: Request): string {
    const forwardedFor = req.headers.get('x-forwarded-for')
    if (forwardedFor) {
        const firstIp = forwardedFor.split(',')[0]?.trim()
        if (firstIp) {
            return firstIp
        }
    }

    const realIp = req.headers.get('x-real-ip')?.trim()
    if (realIp) {
        return realIp
    }

    return 'unknown'
}

function pruneExpiredAttempts(now: number): void {
    for (const [ip, entry] of loginAttempts.entries()) {
        if (entry.resetAt <= now) {
            loginAttempts.delete(ip)
        }
    }
}

function recordFailedAttempt(ip: string, now: number): void {
    pruneExpiredAttempts(now)

    const existing = loginAttempts.get(ip)
    if (existing && existing.resetAt > now) {
        existing.count += 1
        return
    }

    if (loginAttempts.size >= MAX_TRACKED_IPS) {
        const oldestKey = loginAttempts.keys().next().value
        if (oldestKey !== undefined) {
            loginAttempts.delete(oldestKey)
        }
    }

    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS })
}

export async function POST(req: Request) {
    try {
        const clientIp = getClientIp(req)
        const now = Date.now()
        const attempt = loginAttempts.get(clientIp)

        if (attempt && attempt.resetAt > now && attempt.count >= MAX_ATTEMPTS) {
            const retryAfterSeconds = Math.max(1, Math.ceil((attempt.resetAt - now) / 1000))
            return NextResponse.json(
                { error: 'Too many login attempts' },
                {
                    status: 429,
                    headers: { 'Retry-After': String(retryAfterSeconds) },
                }
            )
        }

        let body: unknown
        try {
            body = await req.json()
        } catch {
            return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
        }

        if (
            typeof body !== 'object' ||
            body === null ||
            Array.isArray(body) ||
            typeof (body as Record<string, unknown>).password !== 'string' ||
            ((body as Record<string, unknown>).password as string).length === 0
        ) {
            return NextResponse.json({ error: 'Password is required' }, { status: 400 })
        }

        const password = (body as Record<string, unknown>).password as string
        const validPassword = process.env.WEB_ACCESS_PASSWORD

        if (!validPassword) {
            return NextResponse.json(
                { error: 'Server authentication not configured' },
                { status: 500 }
            )
        }

        if (await verifyPassword(password, validPassword)) {
            loginAttempts.delete(clientIp)
            const dynamicToken = await signToken(validPassword)
            return NextResponse.json({ token: dynamicToken })
        }

        recordFailedAttempt(clientIp, Date.now())
        await new Promise((resolve) => setTimeout(resolve, 2000))
        return NextResponse.json({ error: 'Invalid password' }, { status: 401 })
    } catch {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
