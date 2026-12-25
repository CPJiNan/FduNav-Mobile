export type IpcRendererEvent = object
type Listener = (event: IpcRendererEvent, value: never) => void
const listeners = new Map<string, Set<Listener>>()
const key = location.hash.slice(1)
const bases = new Map<string, string>()

async function post(path: string, body: unknown = {}, bytes?: Uint8Array<ArrayBuffer>) {
    const data = JSON.stringify(body)
    const response = await fetch('/' + path, {
        method: 'POST', headers: {
            Authorization: 'Bearer ' + key, 'Content-Type': bytes ? 'application/octet-stream' : 'application/json'
        },
        body: bytes ? new Blob([data, '\n', bytes]) : data, cache: 'no-store'
    })
    if (!response.ok) throw new Error('请求来源无效或组件已锁定。')
    return response.json()
}

export function pluginBase(id: string) {
    const base = bases.get(id)
    if (!base) throw new Error('插件未安装。')
    return base
}

export const contextBridge = {
    exposeInMainWorld(key: string, value: object) {
        Object.defineProperty(window, key, {value})
    }
}
export const ipcRenderer = {
    async invoke(channel: string, input?: unknown) {
        if (channel === 'window:is-maximized') return true
        let bytes: Uint8Array<ArrayBuffer> | undefined
        if (channel === 'plugins:request') {
            const message = input as { method: string, args: unknown[] }
            const [action, request, content] = message.args
            if (message.method === 'session' && action === 'net.fetch' && request && typeof request === 'object' &&
                'body' in request && request.body instanceof Uint8Array) {
                bytes = new Uint8Array(request.body)
                input = {...message, args: [action, {...request, body: undefined}]}
            } else if (message.method === 'dialog' && action === 'save') {
                if (content !== undefined) {
                    if (!(content instanceof Uint8Array) || !content.byteLength || !(content.buffer instanceof ArrayBuffer) ||
                        content.buffer.byteLength > 32 * 1024 * 1024) return {ok: false, error: '文件内容无效或过大。'}
                    bytes = new Uint8Array(content)
                }
                input = {...message, args: [action, request]}
            }
        }
        const {result, bases: urls} = await post('invoke', {channel, input}, bytes)
        for (const [id, url] of Object.entries(urls as Record<string, string>)) bases.set(id, url)
        return result
    },
    send(channel: string) {
        if (channel === 'window:close' || channel === 'window:minimize') history.back()
    },
    on(channel: string, listener: Listener) {
        if (!listeners.size) void poll()
        if (!listeners.has(channel)) listeners.set(channel, new Set())
        listeners.get(channel)!.add(listener)
    },
    removeListener(channel: string, listener: Listener) {
        listeners.get(channel)?.delete(listener)
    }
}

async function poll() {
    while (true) {
        try {
            const messages = await post('poll', {reader})
            if (!messages) return
            for (const {channel, value} of messages) {
                if (channel === 'mobile:reload') return location.reload()
                for (const listener of listeners.get(channel) ?? []) listener({}, value as never)
            }
        } catch {
            await new Promise(resolve => setTimeout(resolve, 1000))
        }
    }
}

const {args, reader} = await post('init')
export const argv: string[] = args
