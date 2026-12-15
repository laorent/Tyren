'use client'

import { useDeferredValue, useEffect, useId, useRef, useState, memo, useMemo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import type { PluggableList } from 'unified'
import 'katex/dist/katex.min.css'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { prism } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { Message, GroundingChunk, CodeComponentProps } from '@/lib/types'
import ErrorBoundary from './ErrorBoundary'
import styles from './MessageList.module.css'

interface MessageListProps {
    messages: Message[]
    isLoading: boolean
    onSelectSuggestion: (text: string) => void
    onRegenerate: () => void
}

const ALL_QUESTIONS = [
    '用一个生活中的例子解释什么是机器学习。',
    '帮我制定一份容易坚持的一周学习计划。',
    '比较一下 Python 和 JavaScript 分别适合做什么。',
    '怎样把复杂的概念讲得简单易懂？',
    '帮我写一封礼貌、简洁的工作邮件。',
    '给我几个适合周末尝试的创意活动。',
    '如何判断一个网上信息是否可信？',
    '请用步骤说明如何把一个大目标拆解成小任务。',
    '有哪些实用的方法可以提高专注力？',
    '介绍几本适合入门人工智能的书。',
    '解释一下广义相对论的核心概念。',
    '什么是量子纠缠？它和量子叠加有什么区别？',
    '黑洞是如何形成的？最终会消失吗？',
    'DNA 如何存储遗传信息？',
    '工业革命是怎样改变社会结构的？',
    '文艺复兴对现代西方文明有哪些深远影响？',
    '什么是存在主义？可以用萨特举例说明吗？',
    '博弈论中的囚徒困境说明了什么？',
    '解释一下确认偏误如何影响人的判断。',
    '什么是奥卡姆剃刀？它在科学研究中如何使用？',
    '哥德尔不完备定理为什么重要？',
    '欧拉公式 e^(iπ) + 1 = 0 为什么被称为优美？',
    '香农信息论对现代通信有哪些影响？',
    '大模型是如何处理语言的？',
    '什么是数字孪生技术？',
    '区块链去中心化的核心机制是什么？',
    '请解释一下控制论的基本思想。',
    '什么是热力学第二定律？为什么和时间方向有关？',
    '请介绍一下日本明治维新的社会影响。',
    '什么是文化相对主义？'
]

function pickQuestions(): string[] {
    const shuffled = [...ALL_QUESTIONS]
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    return shuffled.slice(0, 6)
}

const FENCED_CODE_BLOCK_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g
const FENCE_RE = /^(```|~~~)([^\n]*)\n([\s\S]*?)\n?\1\s*$/
const TEXT_FENCE_LANGUAGES = new Set(['', 'text', 'txt', 'plain', 'plaintext'])
const MARKDOWN_PADDING = String.raw`[\s\u00a0\u1680\u180e\u2000-\u200b\u202f\u205f\u3000\ufeff]`
const LOOSE_STRONG_RE = new RegExp(`(^|[^*])\\*\\*${MARKDOWN_PADDING}*([^*\\n]*?\\S)${MARKDOWN_PADDING}*\\*\\*(?!\\*)`, 'g')
const FULLWIDTH_STRONG_RE = new RegExp(`(^|[^\\uff0a])\\uff0a\\uff0a${MARKDOWN_PADDING}*([^\\uff0a\\n]*?\\S)${MARKDOWN_PADDING}*\\uff0a\\uff0a(?!\\uff0a)`, 'g')

const PROTECTED_OR_LATEX_RE = /(?<!`)(`+)(?!`)[^\n]+?(?<!`)\1(?!`)|\$\$(?:\\[\s\S]|\$(?!\$)|[^\\$])*?\$\$|(?<!\$)\$(?!\$)(?:\\[^\n]|[^\\$\n])+?\$(?!\$)|\\\[(?:\\[\s\S]|[^\\])*?\\\]|\\\((?:\\[\s\S]|[^\\])*?\\\)|\\\\|\\[$`]/g

const SYNTAX_LANGUAGE_ALIASES: Record<string, string> = {
    'c++': 'cpp',
    'c#': 'csharp',
    'f#': 'fsharp',
    'objective-c': 'objectivec',
    'obj-c': 'objectivec',
    'vb.net': 'vbnet',
    vb: 'visual-basic',
    zsh: 'bash',
    dockerfile: 'docker',
    plaintext: 'text',
    plain: 'text',
    txt: 'text',
}

const CODE_FILE_EXTENSIONS: Record<string, string> = {
    'c++': 'cpp',
    cpp: 'cpp',
    'c#': 'cs',
    csharp: 'cs',
    'f#': 'fs',
    fsharp: 'fs',
    'objective-c': 'm',
    'obj-c': 'm',
    objectivec: 'm',
    objc: 'm',
    'vb.net': 'vb',
    vbnet: 'vb',
    vb: 'vb',
    'visual-basic': 'vb',
    javascript: 'js',
    typescript: 'ts',
    python: 'py',
    rust: 'rs',
    ruby: 'rb',
    kotlin: 'kt',
    bash: 'sh',
    shell: 'sh',
    zsh: 'sh',
    powershell: 'ps1',
    markdown: 'md',
    yaml: 'yml',
    dockerfile: 'dockerfile',
    docker: 'dockerfile',
    plaintext: 'txt',
    plain: 'txt',
    text: 'txt',
}

function resolveSyntaxLanguage(language: string): string {
    const normalized = language.trim().toLowerCase()
    if (!normalized) return 'text'
    return SYNTAX_LANGUAGE_ALIASES[normalized] || normalized
}

function resolveFileExtension(language: string): string {
    const normalized = language.trim().toLowerCase()
    if (!normalized) return 'txt'
    if (CODE_FILE_EXTENSIONS[normalized]) return CODE_FILE_EXTENSIONS[normalized]
    const sanitized = normalized.replace(/[^a-z0-9._-]/g, '')
    return sanitized || 'txt'
}

function getSafeHttpUri(uri?: string): string | null {
    if (!uri) return null
    const trimmed = uri.trim()
    if (!trimmed) return null

    try {
        const parsed = new URL(trimmed)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null
    } catch {
        return null
    }
}

function normalizeMarkdownSegment(content: string): string {
    let tokenPrefix = '\uE000TYREN_SEG_'
    while (content.includes(tokenPrefix)) {
        tokenPrefix += '_'
    }

    const tokens: string[] = []
    const pushToken = (value: string) => {
        const id = tokens.length
        tokens.push(value)
        return `${tokenPrefix}${id}\uE001`
    }

    // Protect inline code, existing math spans, and escaped characters before prose normalization
    const masked = content.replace(PROTECTED_OR_LATEX_RE, (match: string) => {
        if (match.startsWith('\\[') && match.endsWith('\\]')) {
            const trimmed = match.slice(2, -2).trim()
            return trimmed ? `\n${pushToken(`$$\n${trimmed}\n$$`)}\n` : match
        }
        if (match.startsWith('\\(') && match.endsWith('\\)')) {
            const trimmed = match.slice(2, -2).trim()
            return trimmed ? pushToken(`$${trimmed}$`) : match
        }
        return pushToken(match)
    })

    const normalized = masked
        .replace(/\\([`*_{}\[\]#+\-.!|>])/g, '$1')
        .replace(FULLWIDTH_STRONG_RE, '$1**$2**')
        .replace(LOOSE_STRONG_RE, '$1**$2**')
        .replace(/\*\*(["'“‘「『]+)/g, '$1**')
        .replace(/(["'”’」』]+)\*\*/g, '**$1')

    if (tokens.length === 0) return normalized

    const restoreRe = new RegExp(`${tokenPrefix}(\\d+)\\uE001`, 'g')
    return normalized.replace(restoreRe, (_, index: string) => tokens[Number(index)])
}

function shouldUnwrapTextFence(language: string, value: string): boolean {
    const normalizedLanguage = language.trim().toLowerCase()
    if (!TEXT_FENCE_LANGUAGES.has(normalizedLanguage)) return false

    const hasCjkText = /[\u3400-\u9fff]/.test(value)
    const hasInlineMath = /\$[^$\n]+\$/.test(value) || /\\[([]/.test(value)
    const hasCodeShape = /[{};]|=>|<\/?[a-z][\s\S]*>/i.test(value)

    return (hasCjkText || hasInlineMath) && !hasCodeShape
}

function normalizeMarkdownContent(content: string): string {
    return content
        .split(FENCED_CODE_BLOCK_RE)
        .map((part) => {
            const fence = part.match(FENCE_RE)
            if (!fence) return normalizeMarkdownSegment(part)

            const language = fence[2].trim()
            const value = fence[3]

            if (shouldUnwrapTextFence(language, value)) {
                return normalizeMarkdownSegment(value)
            }

            return part
        })
        .join('')
}

const SYNTAX_HIGHLIGHTER_STYLE = {
    margin: 0,
    background: '#ffffff',
    padding: '16px 0',
    fontSize: '14px',
    borderRadius: '0 0 8px 8px',
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
    overflowWrap: 'anywhere' as const,
}

const THOUGHT_REMARK_PLUGINS: PluggableList = [remarkGfm]

const CodeBlock = memo(function CodeBlock({ language, value, isStreaming }: { language: string, value: string, isStreaming: boolean }) {
    const [copied, setCopied] = useState(false)
    const displayLanguage = language.trim() || 'text'
    const syntaxLanguage = resolveSyntaxLanguage(displayLanguage)

    const copyToClipboard = () => {
        navigator.clipboard.writeText(value)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
    }

    const downloadCode = () => {
        const blob = new Blob([value], { type: 'text/plain' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `snippet-${Date.now()}.${resolveFileExtension(displayLanguage)}`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
    }

    return (
        <div className={styles.codeBlockContainer}>
            <div className={styles.codeBlockHeader}>
                <span className={styles.codeLanguage}>{displayLanguage}</span>
                <div className={styles.codeActions}>
                    <button
                        type="button"
                        onClick={downloadCode}
                        className={styles.actionIconButton}
                        title="下载代码"
                        aria-label="下载代码"
                    >
                        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                            <polyline points="7 10 12 15 17 10" />
                            <line x1="12" y1="15" x2="12" y2="3" />
                        </svg>
                    </button>
                    <button
                        type="button"
                        onClick={copyToClipboard}
                        className={`${styles.actionIconButton} ${copied ? styles.copied : ''}`}
                        title={copied ? '已复制' : '复制代码'}
                        aria-label={copied ? '已复制' : '复制代码'}
                    >
                        {copied ? (
                            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="20 6 9 17 4 12" />
                            </svg>
                        ) : (
                            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                        )}
                    </button>
                </div>
            </div>
            <div className={styles.pre}>
                {isStreaming ? (
                    <pre className={styles.streamingCode}>
                        <code>{value}</code>
                    </pre>
                ) : (
                    <SyntaxHighlighter
                        language={syntaxLanguage}
                        style={prism}
                        showLineNumbers
                        wrapLongLines
                        customStyle={SYNTAX_HIGHLIGHTER_STYLE}
                    >
                        {value}
                    </SyntaxHighlighter>
                )}
            </div>
        </div>
    )
})

CodeBlock.displayName = 'CodeBlock'

const ThoughtBlock = ({ thought, isStreaming }: { thought: string, isStreaming: boolean }) => {
    const [isExpanded, setIsExpanded] = useState(false)
    const contentId = useId()

    if (!thought) return null

    return (
        <div className={styles.thoughtSection}>
            <button
                type="button"
                className={styles.thoughtHeader}
                onClick={() => setIsExpanded(!isExpanded)}
                aria-expanded={isExpanded}
                aria-controls={contentId}
            >
                <div className={styles.thoughtTitle}>
                    <svg aria-hidden="true" className={isStreaming ? styles.spin : ''} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
                    </svg>
                    <span>{isStreaming ? '正在思考中...' : '查看思考过程'}</span>
                </div>
                <svg aria-hidden="true" className={`${styles.chevron} ${isExpanded ? styles.expanded : ''}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9" />
                </svg>
            </button>
            {isExpanded && (
                <div id={contentId} className={styles.thoughtContent}>
                    <ReactMarkdown remarkPlugins={THOUGHT_REMARK_PLUGINS}>{normalizeMarkdownContent(thought)}</ReactMarkdown>
                </div>
            )}
        </div>
    )
}

const MessageItem = memo(({
    message,
    isLoading,
    canRegenerate,
    onRegenerate,
}: {
    message: Message,
    isLoading: boolean,
    canRegenerate: boolean,
    onRegenerate: () => void,
}) => {
    const [copiedMessage, setCopiedMessage] = useState(false)
    const messageTextRef = useRef<HTMLDivElement>(null)
    const processedContent = useMemo(() => {
        if (message.role !== 'assistant' || !message.content) return message.content || ''
        return normalizeMarkdownContent(message.content)
    }, [message.content, message.role])
    const isStreaming = isLoading && message.role === 'assistant'
    const deferredContent = useDeferredValue(processedContent)
    const stableRenderContent = isStreaming ? deferredContent : processedContent
    const remarkPlugins = useMemo<PluggableList>(() => [remarkGfm, remarkMath], [])
    const rehypePlugins = useMemo<PluggableList>(() => [[rehypeKatex, { strict: false, throwOnError: false }]], [])
    const markdownComponents = useMemo(() => ({
        code({ inline, className, children, ...props }: CodeComponentProps) {
            const match = /(?:^|\s)language-([^\s]+)/.exec(className || '')
            const value = String(children).replace(/\n$/, '')
            const isBlock = Boolean(match) || inline === false || value.includes('\n')

            return isBlock ? (
                <CodeBlock
                    language={match ? match[1] : ''}
                    value={value}
                    isStreaming={isStreaming}
                />
            ) : (
                <code className={className} {...props}>
                    {children}
                </code>
            )
        }
    }), [isStreaming])

    const searchQueries = message.grounding?.webSearchQueries?.filter(Boolean) ?? []
    const groundingSources = (message.grounding?.groundingChunks ?? [])
        .map((chunk: GroundingChunk) => {
            const safeUri = getSafeHttpUri(chunk.web?.uri)
            const label = chunk.web?.title?.trim() || safeUri
            return label ? { label, safeUri } : null
        })
        .filter((item): item is { label: string; safeUri: string | null } => item !== null)
    const canCopyMessage = message.content.trim().length > 0

    const copyMessage = async () => {
        if (!canCopyMessage) return

        try {
            const visibleText = messageTextRef.current?.innerText.trim()
            await navigator.clipboard.writeText(visibleText || message.content)
            setCopiedMessage(true)
            setTimeout(() => setCopiedMessage(false), 2000)
        } catch (error) {
            console.warn('[MessageList] Failed to copy message:', error)
        }
    }

    return (
        <div className={`${styles.messageWrapper} ${message.role === 'user' ? styles.userMessage : styles.assistantMessage}`}>
            <div className={styles.messageContent}>
                <div className={styles.messageAvatar}>
                    {message.role === 'user' ? (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                        </svg>
                    ) : (
                        <svg viewBox="0 0 512 512" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <defs>
                                <linearGradient id={`grad-top-${message.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stopColor="#00f2fe" />
                                    <stop offset="100%" stopColor="#4facfe" />
                                </linearGradient>
                                <linearGradient id={`grad-left-${message.id}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" stopColor="#764ba2" />
                                    <stop offset="100%" stopColor="#667eea" />
                                </linearGradient>
                                <linearGradient id={`grad-right-${message.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stopColor="#66a6ff" />
                                    <stop offset="100%" stopColor="#89f7fe" />
                                </linearGradient>
                                <linearGradient id={`grad-node-${message.id}`} x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stopColor="#ffffff" />
                                    <stop offset="100%" stopColor="#e0eaff" />
                                </linearGradient>
                            </defs>
                            <g transform="translate(0, -8)">
                                <path d="M256 120 L384 194 L256 268 L128 194 Z" fill={`url(#grad-top-${message.id})`} />
                                <path d="M128 194 L128 342 L256 416 L256 268 Z" fill={`url(#grad-left-${message.id})`} />
                                <path d="M384 194 L384 342 L256 416 L256 268 Z" fill={`url(#grad-right-${message.id})`} />
                                <g stroke="#ffffff" strokeWidth="8" strokeLinejoin="round" strokeLinecap="round" fill="none">
                                    <path d="M256 120 L384 194 L384 342 L256 416 L128 342 L128 194 Z" />
                                    <path d="M128 194 L256 268 L384 194" />
                                    <path d="M256 268 L256 416" />
                                </g>
                                <g fill={`url(#grad-node-${message.id})`} stroke="#ffffff" strokeWidth="4">
                                    <circle cx="256" cy="120" r="14" />
                                    <circle cx="128" cy="194" r="14" />
                                    <circle cx="384" cy="194" r="14" />
                                    <circle cx="128" cy="342" r="14" />
                                    <circle cx="384" cy="342" r="14" />
                                    <circle cx="256" cy="416" r="14" />
                                </g>
                                <circle cx="256" cy="268" r="42" fill="#FFFFFF" opacity="0.3" />
                                <circle cx="256" cy="268" r="26" fill="#FFFFFF" />
                            </g>
                        </svg>
                    )}
                </div>

                <div className={styles.messageBubble}>
                    {message.images && message.images.length > 0 && (
                        <div className={styles.imagesGrid}>
                            {message.images.map((image, index) => (
                                <div key={index} className={styles.imageWrapper}>
                                    <img src={image} alt={`Upload ${index + 1}`} />
                                </div>
                            ))}
                        </div>
                    )}

                    {message.thought && <ThoughtBlock thought={message.thought} isStreaming={isLoading && !message.content} />}

                    {message.content && (
                        <div className={styles.messageText} ref={messageTextRef}>
                            {message.role === 'assistant' ? (
                                <ErrorBoundary
                                    fallback={
                                        <div className={styles.errorState}>
                                            <p>内容渲染出错</p>
                                            <pre className={styles.rawContent}>{message.content}</pre>
                                        </div>
                                    }
                                >
                                    <div className={styles.renderedContent}>
                                        <ReactMarkdown
                                            remarkPlugins={remarkPlugins}
                                            rehypePlugins={rehypePlugins}
                                            components={markdownComponents}
                                        >
                                            {stableRenderContent}
                                        </ReactMarkdown>
                                    </div>
                                </ErrorBoundary>
                            ) : (
                                <p>{message.content}</p>
                            )}
                        </div>
                    )}

                    {message.grounding && (
                        <div className={styles.groundingContainer}>
                            {groundingSources.length > 0 && (
                                <div className={styles.groundingSources}>
                                    <div className={styles.groundingTitle}>
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <circle cx="12" cy="12" r="10" />
                                            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                                        </svg>
                                        搜索来源
                                    </div>
                                    <ul className={styles.groundingList}>
                                        {groundingSources.map((source, i) => (
                                            <li key={i}>
                                                {source.safeUri ? (
                                                    <a href={source.safeUri} target="_blank" rel="noopener noreferrer nofollow">
                                                        {source.label}
                                                    </a>
                                                ) : (
                                                    <span>{source.label}</span>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            {searchQueries.length > 0 && (
                                <div className={styles.searchSuggestions}>
                                    <div className={styles.groundingTitle}>相关搜索词</div>
                                    <ul className={styles.groundingList}>
                                        {searchQueries.map((query, index) => (
                                            <li key={`${query}-${index}`}>{query}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}

                    {message.role === 'assistant' && !message.content && isLoading && (
                        <div className={styles.loadingDots}>
                            <span></span>
                            <span></span>
                            <span></span>
                        </div>
                    )}

                    {(canCopyMessage || canRegenerate) && (
                        <div className={styles.messageActions}>
                            {canCopyMessage && (
                                <button
                                    type="button"
                                    className={`${styles.messageActionButton} ${copiedMessage ? styles.copied : ''}`}
                                    onClick={copyMessage}
                                    title={copiedMessage ? '已复制' : '复制纯文字'}
                                    aria-label={copiedMessage ? '已复制' : '复制纯文字'}
                                >
                                    {copiedMessage ? (
                                        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="20 6 9 17 4 12" />
                                        </svg>
                                    ) : (
                                        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                        </svg>
                                    )}
                                </button>
                            )}

                            {canRegenerate && (
                                <button
                                    type="button"
                                    className={`${styles.messageActionButton} ${styles.regenerateActionButton}`}
                                    onClick={onRegenerate}
                                    title="重新生成回答"
                                    aria-label="重新生成回答"
                                >
                                    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M21 2v6h-6" />
                                        <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
                                        <path d="M3 22v-6h6" />
                                        <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
                                    </svg>
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}, (prev, next) => {
    return prev.message.content === next.message.content &&
        prev.message.thought === next.message.thought &&
        prev.message.images === next.message.images &&
        prev.message.grounding === next.message.grounding &&
        prev.isLoading === next.isLoading &&
        prev.canRegenerate === next.canRegenerate &&
        prev.onRegenerate === next.onRegenerate
})

MessageItem.displayName = 'MessageItem'

export default function MessageList({ messages, isLoading, onSelectSuggestion, onRegenerate }: MessageListProps) {
    const messagesEndRef = useRef<HTMLDivElement>(null)
    const listContainerRef = useRef<HTMLDivElement>(null)
    const [isScrolledUp, setIsScrolledUp] = useState(false)
    const [randomQuestions, setRandomQuestions] = useState<string[]>(pickQuestions)
    const prevMessagesLength = useRef(messages.length)

    const refreshQuestions = () => setRandomQuestions(pickQuestions())

    const handleScroll = () => {
        if (!listContainerRef.current) return
        const { scrollTop, scrollHeight, clientHeight } = listContainerRef.current
        const isBottom = scrollHeight - scrollTop - clientHeight < 150
        setIsScrolledUp(!isBottom)
    }

    const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
        if (!listContainerRef.current) return;
        
        if (behavior === 'smooth') {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        } else {
            const container = listContainerRef.current;
            container.scrollTop = container.scrollHeight;
        }
    }

    useEffect(() => {
        const isNewMessage = messages.length > prevMessagesLength.current
        const isStreamingUpdate = messages.length === prevMessagesLength.current && isLoading

        if (isNewMessage) {
            setIsScrolledUp(false)
            scrollToBottom('auto')
        } else if (isStreamingUpdate && !isScrolledUp) {
            scrollToBottom('auto')
        }

        prevMessagesLength.current = messages.length
    }, [messages, isLoading, isScrolledUp])

    if (messages.length === 0) {
        return (
            <div className={styles.emptyState}>
                <div className={styles.emptyIcon}>
                    <svg viewBox="0 0 512 512" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <defs>
                            <linearGradient id="grad-top-empty" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor="#00f2fe" />
                                <stop offset="100%" stopColor="#4facfe" />
                            </linearGradient>
                            <linearGradient id="grad-left-empty" x1="0%" y1="0%" x2="0%" y2="100%">
                                <stop offset="0%" stopColor="#764ba2" />
                                <stop offset="100%" stopColor="#667eea" />
                            </linearGradient>
                            <linearGradient id="grad-right-empty" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor="#66a6ff" />
                                <stop offset="100%" stopColor="#89f7fe" />
                            </linearGradient>
                            <linearGradient id="grad-node-empty" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" stopColor="#ffffff" />
                                <stop offset="100%" stopColor="#e0eaff" />
                            </linearGradient>
                            <filter id="cube-shadow-empty" x="-20%" y="-20%" width="140%" height="140%">
                                <feDropShadow dx="0" dy="16" stdDeviation="24" floodColor="#764ba2" floodOpacity="0.25" />
                            </filter>
                        </defs>
                        <g transform="translate(0, -8)" filter="url(#cube-shadow-empty)">
                            <path d="M256 120 L384 194 L256 268 L128 194 Z" fill="url(#grad-top-empty)" />
                            <path d="M128 194 L128 342 L256 416 L256 268 Z" fill="url(#grad-left-empty)" />
                            <path d="M384 194 L384 342 L256 416 L256 268 Z" fill="url(#grad-right-empty)" />
                            <g stroke="#ffffff" strokeWidth="8" strokeLinejoin="round" strokeLinecap="round" fill="none">
                                <path d="M256 120 L384 194 L384 342 L256 416 L128 342 L128 194 Z" />
                                <path d="M128 194 L256 268 L384 194" />
                                <path d="M256 268 L256 416" />
                            </g>
                            <g fill="url(#grad-node-empty)" stroke="#ffffff" strokeWidth="4">
                                <circle cx="256" cy="120" r="14" />
                                <circle cx="128" cy="194" r="14" />
                                <circle cx="384" cy="194" r="14" />
                                <circle cx="128" cy="342" r="14" />
                                <circle cx="384" cy="342" r="14" />
                                <circle cx="256" cy="416" r="14" />
                            </g>
                            <circle cx="256" cy="268" r="42" fill="#FFFFFF" opacity="0.3" />
                            <circle cx="256" cy="268" r="26" fill="#FFFFFF" />
                        </g>
                    </svg>
                </div>
                <h2 className={styles.emptyTitle}>开始新对话</h2>
                <p className={styles.emptySubtitle}>我可以帮你处理文本、分析图片，以及结合联网搜索回答问题。</p>

                <div className={styles.suggestions}>
                    <button type="button" className={styles.suggestionCard} onClick={() => onSelectSuggestion('支持长上下文对话是什么意思？')}>
                        <span className={styles.suggestionIcon} aria-hidden="true">💬</span>
                        <span className={styles.suggestionLabel}>长上下文对话</span>
                    </button>
                    <button type="button" className={styles.suggestionCard} onClick={() => onSelectSuggestion('你能帮我分析这张图片吗？')}>
                        <span className={styles.suggestionIcon} aria-hidden="true">🖼️</span>
                        <span className={styles.suggestionLabel}>图像理解与分析</span>
                    </button>
                    <button type="button" className={styles.suggestionCard} onClick={() => onSelectSuggestion('请帮我联网搜索一下最近的重要新闻。')}>
                        <span className={styles.suggestionIcon} aria-hidden="true">🌐</span>
                        <span className={styles.suggestionLabel}>实时联网搜索</span>
                    </button>
                </div>

                <div className={styles.questionSection}>
                    <div className={styles.questionHeader}>
                        <p className={styles.questionHint}>猜你想问</p>
                        <button
                            type="button"
                            className={styles.refreshButton}
                            onClick={refreshQuestions}
                            title="换一批问题"
                            aria-label="换一批问题"
                        >
                            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 2v6h-6M3 12a9 9 0 0 1 15-6.7L21 8M3 22v-6h6M21 12a9 9 0 0 1-15 6.7L3 16" />
                            </svg>
                            <span>换一批</span>
                        </button>
                    </div>
                    <div className={styles.questionGrid}>
                        {randomQuestions.map((q, i) => (
                            <button type="button" key={i} className={styles.questionItem} onClick={() => onSelectSuggestion(q)}>
                                {q}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
        )
    }

    return (
        <div className={styles.messageList} ref={listContainerRef} onScroll={handleScroll}>
            <div className={styles.messageContainer}>
                {messages.map((message, index) => {
                    const isLastMessage = index === messages.length - 1
                    const isLastAssistantMessage = isLastMessage && message.role === 'assistant'
                    const canRegenerate = !isLoading && isLastAssistantMessage

                    return (
                        <MessageItem
                            key={message.id}
                            message={message}
                            isLoading={isLoading && isLastAssistantMessage}
                            canRegenerate={canRegenerate}
                            onRegenerate={onRegenerate}
                        />
                    )
                })}
                <div ref={messagesEndRef} />
            </div>
        </div>
    )
}
