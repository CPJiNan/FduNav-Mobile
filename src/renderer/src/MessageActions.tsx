import {ipcRenderer} from '../../preload/mobile'
import {useEffect, useRef, useState} from 'react'
import {Icon} from './Icon'

export async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text)
        return true
    } catch {
        return ipcRenderer.invoke('mobile:clipboard', text).then(result => result.ok).catch(() => false)
    }
}

export function CopyButton({text, label = '复制'}: { text: string; label?: string }) {
    const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

    const latest = useRef(0)
    const reset = useRef<number | undefined>(undefined)
    useEffect(() => () => {
        latest.current++
        window.clearTimeout(reset.current)
    }, [])

    async function copy(event: React.MouseEvent) {
        event.stopPropagation()
        const request = ++latest.current
        const ok = await copyText(text)
        if (request !== latest.current) return
        window.clearTimeout(reset.current)
        setStatus(ok ? 'copied' : 'failed')
        reset.current = window.setTimeout(() => {
            setStatus('idle');
        }, 1500)
    }

    const title = status === 'copied' ? '已复制' : status === 'failed' ? '复制失败' : label
    return <button type="button" className="chat-message-action chat-message-icon" data-status={status}
                   aria-label={title} title={title} onClick={event => void copy(event)}>
        <Icon name={status === 'copied' ? 'check' : status === 'failed' ? 'close' : 'copy'}/>
    </button>
}
