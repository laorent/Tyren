import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '@/lib/types'

const storageMocks = vi.hoisted(() => ({
    loadChatHistory: vi.fn(),
    saveChatHistory: vi.fn(),
    clearChatHistory: vi.fn(),
}))

vi.mock('@/lib/storage', () => storageMocks)
vi.mock('@/lib/auth', () => ({
    getAuthToken: () => 'isolated-test-token',
    resetAuthSession: vi.fn(),
}))
vi.mock('@/components/ThemeToggle', () => ({ default: () => null }))
vi.mock('@/components/MessageList', () => ({
    default: ({ messages }: { messages: Message[] }) => (
        <div data-testid="messages">
            {messages.map((message) => (
                <div key={message.id} data-testid="message">
                    {message.role}: {message.content}
                </div>
            ))}
        </div>
    ),
}))

import ChatInterface from '@/components/ChatInterface'

function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((resolvePromise) => {
        resolve = resolvePromise
    })
    return { promise, resolve }
}

function sseResponse(content: string): Response {
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ content })}\n\n`)
    let read = false

    return {
        ok: true,
        status: 200,
        body: {
            getReader: () => ({
                read: async () => {
                    if (read) return { done: true, value: undefined }
                    read = true
                    return { done: false, value: bytes }
                },
            }),
        },
    } as unknown as Response
}

function pendingSseResponse(signal: AbortSignal): Response {
    const bytes = new TextEncoder().encode('data: {"content":"Partial isolated response"}\n\n')
    let firstRead = true

    return {
        ok: true,
        status: 200,
        body: {
            getReader: () => ({
                read: () => {
                    if (firstRead) {
                        firstRead = false
                        return Promise.resolve({ done: false, value: bytes })
                    }

                    return new Promise((_, reject) => {
                        const abortError = new Error('The operation was aborted.')
                        abortError.name = 'AbortError'
                        const rejectOnAbort = () => reject(abortError)
                        if (signal.aborted) {
                            rejectOnAbort()
                            return
                        }
                        signal.addEventListener('abort', rejectOnAbort, { once: true })
                    })
                },
            }),
        },
    } as unknown as Response
}

const oldHistory: Message[] = [
    { id: 'old-user', role: 'user', content: 'Existing question', timestamp: 1000 },
    { id: 'old-assistant', role: 'assistant', content: 'Existing answer', timestamp: 2000 },
]

beforeEach(() => {
    localStorage.clear()
    storageMocks.loadChatHistory.mockReset()
    storageMocks.saveChatHistory.mockReset().mockResolvedValue(undefined)
    storageMocks.clearChatHistory.mockReset().mockResolvedValue(undefined)

    vi.stubGlobal('fetch', vi.fn())
    vi.stubGlobal('Image', class MockImage {
        width = 1
        height = 1
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(_value: string) {
            queueMicrotask(() => this.onload?.())
        }
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,aXNvbGF0ZWQ=')
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
})

describe('history loading interaction', () => {
    it('blocks sending while delayed history loads, preserves text and image drafts, then sends without replacing old history', async () => {
        const historyLoad = deferred<Message[]>()
        storageMocks.loadChatHistory.mockReturnValue(historyLoad.promise)
        const fetchMock = vi.mocked(fetch)
        fetchMock.mockResolvedValue(sseResponse('This is a mocked response from the isolated test.'))

        render(<ChatInterface />)

        const sendButton = screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement
        const textarea = screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement
        expect(sendButton.disabled).toBe(true)

        fireEvent.change(textarea, { target: { value: 'Draft written during history load' } })

        const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
        const image = new File(['isolated image bytes'], 'isolated.png', { type: 'image/png' })
        fireEvent.change(fileInput, { target: { files: [image] } })
        await waitFor(() => expect(screen.getByAltText('已上传图片预览 1')).toBeTruthy())

        fireEvent.click(sendButton)
        expect(fetchMock).not.toHaveBeenCalled()
        expect(textarea.value).toBe('Draft written during history load')
        expect(screen.getByAltText('已上传图片预览 1')).toBeTruthy()

        await act(async () => {
            historyLoad.resolve(oldHistory)
            await historyLoad.promise
        })
        await waitFor(() => expect((screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement).disabled).toBe(false))

        fireEvent.click(screen.getByRole('button', { name: '发送消息' }))
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

        const requestInit = fetchMock.mock.calls[0][1] as RequestInit
        const requestBody = JSON.parse(String(requestInit.body)) as {
            messages: Array<{ role: string; content: string; images?: string[] }>
        }
        expect(requestBody.messages.slice(0, 2)).toEqual([
            { role: 'user', content: 'Existing question', images: undefined },
            { role: 'assistant', content: 'Existing answer', images: undefined },
        ])
        expect(requestBody.messages[2]).toMatchObject({
            role: 'user',
            content: 'Draft written during history load',
            images: ['data:image/webp;base64,aXNvbGF0ZWQ='],
        })

        await waitFor(() => expect(storageMocks.saveChatHistory).toHaveBeenCalled(), { timeout: 3000 })
        const savedMessages = storageMocks.saveChatHistory.mock.calls.at(-1)?.[0] as Message[]
        expect(savedMessages.slice(0, 2)).toEqual(oldHistory)
        expect(savedMessages.some((message) => message.role === 'user' && message.content === 'Draft written during history load')).toBe(true)
    })

    it('keeps the stop control available during generation and restores the send control after abort', async () => {
        storageMocks.loadChatHistory.mockResolvedValue(oldHistory)
        const fetchMock = vi.mocked(fetch)
        fetchMock.mockImplementation(async (_input, init) => pendingSseResponse(init?.signal as AbortSignal))

        render(<ChatInterface />)
        await screen.findByText('user: Existing question')
        fireEvent.change(screen.getByRole('textbox', { name: '消息输入框' }), { target: { value: 'Start a stoppable generation' } })
        await waitFor(() => expect((screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(screen.getByRole('button', { name: '发送消息' }))

        const stopButton = await screen.findByRole('button', { name: '停止生成' })
        await screen.findByText('assistant: Partial isolated response')
        fireEvent.click(stopButton)

        await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeTruthy())
        expect(screen.queryByRole('button', { name: '停止生成' })).toBeNull()
        expect(screen.getByText('assistant: Partial isolated response')).toBeTruthy()
    })
})
