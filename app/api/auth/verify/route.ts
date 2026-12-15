import { NextResponse } from 'next/server'
import { extractBearerToken, verifyToken } from '@/lib/server-auth'

export async function POST(req: Request) {
    try {
        const token = extractBearerToken(req)

        if (!token) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const isValid = await verifyToken(token)

        if (isValid) {
            return NextResponse.json({ valid: true })
        }

        // Add a small delay for failed checks to deter timing attacks
        await new Promise((resolve) => setTimeout(resolve, 500))
        return NextResponse.json({ error: 'Invalid token' }, { status: 401 })
    } catch {
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
