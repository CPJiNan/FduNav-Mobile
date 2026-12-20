import {validFileSaveRequest} from '../shared/plugin-access'

export type IpcRendererEvent = object
type Listener = (event: IpcRendererEvent, value: never) => void
const listeners = new Map<string, Set<Listener>>()
const key = location.hash.slice(1)
const bases = new Map<string, string>()

function requestData(body: unknown): { headers: Record<string, string>, body: BodyInit } {
    if (body && typeof body === 'object' && 'channel' in body && body.channel === 'plugins:access' && 'input' in body) {
        const value = body.input as { pluginId: string, action: string, input: unknown }
        if (value?.action === 'transfer.save' && validFileSaveRequest(value.input)) {
            const {requestId, suggestedName, content: {type, bytes}} = value.input
            const metadata = JSON.stringify({pluginId: value.pluginId, requestId, suggestedName, type})
            return {
                headers: {'Content-Type': 'application/octet-stream', 'X-FduNav-Save': encodeURIComponent(metadata)},
                body: bytes as Uint8Array<ArrayBuffer>
            }
        }
    }
    return {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}
}

async function post(path: string, body: unknown = {}) {
    const data = requestData(body)
    const response = await fetch('/' + path, {
        method: 'POST', headers: {Authorization: 'Bearer ' + key, ...data.headers},
        body: data.body, cache: 'no-store'
    })
    if (!response.ok) throw new Error('请求来源无效或组件已锁定。')
    const type = response.headers.get('X-FduNav-File-Type')
    if (type) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        return {result: {ok: true, data: {type, bytes}}, bases: {}}
    }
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
        const {result, bases: urls} = await post('invoke', {channel, input})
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
