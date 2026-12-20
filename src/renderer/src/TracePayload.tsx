import {ipcRenderer} from '../../preload/mobile'
import {useState} from 'react'

const previewChars = 20000

export async function downloadJson(value: unknown, filename: string) {
    const result = await ipcRenderer.invoke('mobile:export', {filename, value})
    if (!result.ok) throw new Error('导出失败。')
}

export function JsonDownloadButton({value, filename, disabled, label}: {
    value: unknown, filename: string, disabled?: boolean, label: string
}) {
    const [status, setStatus] = useState<'idle' | 'busy' | 'failed'>('idle')
    return <button type="button" className="secondary-button" disabled={disabled || status === 'busy'}
                   onClick={() => {
                       setStatus('busy')
                       void downloadJson(value, filename).then(() => setStatus('idle'), () => setStatus('failed'))
                   }}>{status === 'failed' ? '重试导出' : label}</button>
}

export function TracePayload({value, filename}: { value: unknown; filename: string }) {
    const [expanded, setExpanded] = useState(false)
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    const truncated = text.length > previewChars
    const shown = truncated && !expanded ? `${text.slice(0, previewChars)}\n…（已截断，共 ${text.length} 字符）` : text
    return <>
        <pre tabIndex={0}>{shown}</pre>
        <div className="trace-payload-actions">
            {truncated && <button type="button" className="secondary-button" aria-expanded={expanded}
                                  onClick={() => {
                                      setExpanded(value => !value);
                                  }}>{expanded ? '收起' : '展开'}</button>}
            <JsonDownloadButton value={value} filename={filename} label="下载 JSON"/>
        </div>
    </>
}
