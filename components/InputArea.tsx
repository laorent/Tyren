'use client'

import { useState, useRef, useEffect } from 'react'
import styles from './InputArea.module.css'

const MAX_IMAGES_PER_MESSAGE = 5
const MAX_IMAGE_FILE_SIZE_MB = 10

interface InputAreaProps {
    onSend: (content: string, images: string[]) => void
    content: string
    onContentChange: (content: string) => void
    canSend: boolean
    disabled: boolean
    onStop: () => void
}

export default function InputArea({ onSend, content, onContentChange, canSend, disabled, onStop }: InputAreaProps) {
    const [images, setImages] = useState<string[]>([])
    const [error, setError] = useState<string | null>(null)
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        const textarea = textareaRef.current
        if (!textarea) return
        textarea.style.height = 'auto'
        textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`
    }, [content])

    const handleSend = () => {
        if (!canSend || (!content.trim() && images.length === 0) || disabled) return

        if (images.length > MAX_IMAGES_PER_MESSAGE) {
            setError(`单条消息最多支持 ${MAX_IMAGES_PER_MESSAGE} 张图片，请移除多余图片后再发送。`)
            return
        }

        if (content.length > 50000) {
            setError(`发送已中止：输入内容达到 ${content.length.toLocaleString()} 个字符，超过单次 50,000 字符限制。请精简后重试。`)
            return
        }

        setError(null)
        onSend(content, images)
        onContentChange('')
        setImages([])

        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto'
        }
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey && !disabled) {
            e.preventDefault()
            handleSend()
        }
    }

    const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        if (error) setError(null)
        onContentChange(e.target.value)

        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto'
            textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`
        }
    }

    const compressImage = (file: File): Promise<string> => {
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error('图片处理超时'))
            }, 10000)

            const reader = new FileReader()
            reader.readAsDataURL(file)

            reader.onload = (event) => {
                const img = new Image()
                img.src = event.target?.result as string

                img.onerror = () => {
                    clearTimeout(timeout)
                    reject(new Error('图片加载失败'))
                }

                img.onload = () => {
                    const canvas = document.createElement('canvas')
                    const MAX_WIDTH = 1200
                    const MAX_HEIGHT = 1200
                    let width = img.width
                    let height = img.height

                    if (width > height) {
                        if (width > MAX_WIDTH) {
                            height *= MAX_WIDTH / width
                            width = MAX_WIDTH
                        }
                    } else if (height > MAX_HEIGHT) {
                        width *= MAX_HEIGHT / height
                        height = MAX_HEIGHT
                    }

                    canvas.width = width
                    canvas.height = height

                    const ctx = canvas.getContext('2d')
                    if (ctx) {
                        ctx.drawImage(img, 0, 0, width, height)
                    }

                    const isTransparent = file.type === 'image/png' || file.type === 'image/webp'
                    const outputFormat = isTransparent ? 'image/webp' : 'image/jpeg'
                    const quality = isTransparent ? 0.85 : 0.7
                    const dataUrl = canvas.toDataURL(outputFormat, quality)

                    clearTimeout(timeout)
                    resolve(dataUrl)
                }
            }

            reader.onerror = () => {
                clearTimeout(timeout)
                reject(new Error('文件读取失败'))
            }
        })
    }

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files
        if (!files) return

        setError(null)
        const errors: string[] = []

        const remainingSlots = MAX_IMAGES_PER_MESSAGE - images.length
        if (remainingSlots <= 0) {
            setError(`单条消息最多支持 ${MAX_IMAGES_PER_MESSAGE} 张图片，请先移除已有图片后再上传。`)
            if (fileInputRef.current) fileInputRef.current.value = ''
            return
        }

        const selectedFiles = Array.from(files).slice(0, remainingSlots)
        if (files.length > remainingSlots) {
            errors.push(`单条消息最多支持 ${MAX_IMAGES_PER_MESSAGE} 张图片，已自动忽略多余的 ${files.length - remainingSlots} 张。`)
        }

        const validFiles: File[] = []

        for (const file of selectedFiles) {
            if (!file.type.startsWith('image/')) {
                errors.push(`文件 "${file.name}" 不是有效的图片格式，已自动忽略。`)
                continue
            }
            if (file.size > MAX_IMAGE_FILE_SIZE_MB * 1024 * 1024) {
                errors.push(`图片 "${file.name}" 超过 ${MAX_IMAGE_FILE_SIZE_MB}MB，已自动忽略。`)
                continue
            }
            validFiles.push(file)
        }

        if (validFiles.length === 0) {
            if (errors.length > 0) {
                setError(errors.join(' '))
            }
            if (fileInputRef.current) fileInputRef.current.value = ''
            return
        }

        try {
            const compressedImages = await Promise.all(validFiles.map((file) => compressImage(file)))
            setImages((prev) => [...prev, ...compressedImages].slice(0, MAX_IMAGES_PER_MESSAGE))
            if (errors.length > 0) {
                setError(errors.join(' '))
            }
        } catch (err: unknown) {
            console.error('Image upload failed:', err)
            const errMsg = err instanceof Error ? err.message : '未知错误'
            errors.push(`部分图片处理失败：${errMsg}`)
            setError(errors.join(' '))
        }

        if (fileInputRef.current) {
            fileInputRef.current.value = ''
        }
    }

    const removeImage = (index: number) => {
        if (error) setError(null)
        setImages((prev) => prev.filter((_, i) => i !== index))
    }

    const uploadLabel = images.length >= MAX_IMAGES_PER_MESSAGE ? `最多上传 ${MAX_IMAGES_PER_MESSAGE} 张图片` : '上传图片'

    return (
        <div className={styles.inputContainer}>
            {error && (
                <div className={styles.errorNotice} role="alert">
                    <span className={styles.errorText}>{error}</span>
                    <button
                        type="button"
                        className={styles.errorDismissButton}
                        onClick={() => setError(null)}
                        aria-label="关闭错误提示"
                        title="关闭错误提示"
                    >
                        <span aria-hidden="true">×</span>
                    </button>
                </div>
            )}

            {images.length > 0 && (
                <div className={styles.imagePreview}>
                    {images.map((img, index) => (
                        <div key={index} className={styles.previewItem}>
                            <img src={img} alt={`已上传图片预览 ${index + 1}`} />
                            <button
                                type="button"
                                className={styles.removeButton}
                                onClick={() => removeImage(index)}
                                aria-label={`移除第 ${index + 1} 张图片`}
                                title="移除图片"
                            >
                                <span aria-hidden="true">×</span>
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <div className={styles.inputWrapper}>
                <button
                    type="button"
                    className={styles.uploadButton}
                    onClick={() => fileInputRef.current?.click()}
                    aria-label={uploadLabel}
                    title={uploadLabel}
                    disabled={disabled || images.length >= MAX_IMAGES_PER_MESSAGE}
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                    </svg>
                </button>

                <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleImageUpload}
                    accept="image/*"
                    multiple
                    disabled={disabled || images.length >= MAX_IMAGES_PER_MESSAGE}
                    hidden
                />

                <textarea
                    ref={textareaRef}
                    className={styles.textarea}
                    placeholder="输入消息，Shift+Enter 换行"
                    aria-label="消息输入框"
                    value={content}
                    onChange={handleTextChange}
                    onKeyDown={handleKeyDown}
                    disabled={disabled}
                    rows={1}
                />

                {disabled ? (
                    <button
                        type="button"
                        className={styles.stopButton}
                        onClick={onStop}
                        aria-label="停止生成"
                        title="停止生成"
                    >
                        <div className={styles.stopSquare} aria-hidden="true"></div>
                    </button>
                ) : (
                    <button
                        type="button"
                        className={styles.sendButton}
                        onClick={handleSend}
                        disabled={!canSend || (!content.trim() && images.length === 0)}
                        aria-label="发送消息"
                        title="发送消息"
                    >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <line x1="22" y1="2" x2="11" y2="13" />
                            <polygon points="22 2 15 22 11 13 2 9 22 2" />
                        </svg>
                    </button>
                )}
            </div>
        </div>
    )
}
