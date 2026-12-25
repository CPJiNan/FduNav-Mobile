import {EventEmitter} from 'node:events'
import {createCipheriv, createDecipheriv, randomBytes, randomUUID} from 'node:crypto'
import {basename, extname, join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createReadStream} from 'node:fs'
import {mkdtemp, rm, stat, writeFile} from 'node:fs/promises'
import {Readable} from 'node:stream'
import {reminderId} from './agenda'
import {config, events, native, send} from './bridge'
import {BrowserWindow, type WebContents} from './windows'

export * from './windows'
export type IpcMainInvokeEvent = { sender: WebContents, senderFrame: object }
export type MenuItemConstructorOptions = {
    label: string,
    enabled?: boolean,
    click?: () => void,
    submenu?: MenuItemConstructorOptions[]
}
export const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
export const ipcMain = {
    handle(channel: string, handler: (event: IpcMainInvokeEvent, input: unknown) => unknown) {
        if (handlers.has(channel)) throw new Error(channel)
        handlers.set(channel, handler)
    }
}
export const app = Object.assign(new EventEmitter(), {
    getVersion: () => config.version,
    getPath: (_name: string) => config.home,
    isPackaged: true
})
export const powerMonitor = events
export const shell = {
    async openExternal(url: string) {
        if (!['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)) throw new Error('链接无效。')
        await native('open', url)
    }
}
const key = Buffer.from(config.key, 'hex')
config.key = ''
export const safeStorage = {
    isAsyncEncryptionAvailable: async () => key.length === 32,
    async encryptStringAsync(value: string) {
        const iv = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', key, iv)
        const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
        return Buffer.concat([iv, cipher.getAuthTag(), data])
    },
    async decryptStringAsync(value: Buffer) {
        const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
        cipher.setAuthTag(value.subarray(12, 28))
        return {result: Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString('utf8')}
    }
}
const formats: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.avif': 'image/avif',
    '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.ttf': 'font/ttf', '.otf': 'font/otf'
}
export const net = {
    async fetch(url: string, init: RequestInit = {}) {
        if (!url.startsWith('file:')) return fetch(url, init)
        const path = fileURLToPath(url)
        const {size} = await stat(path)
        const range = new Headers(init.headers).get('range')
        const parts = range?.match(/^bytes=(\d*)-(\d*)$/)
        const start = parts ? (parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))) : 0
        const end = parts?.[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1
        if (parts && (start > end || start >= size)) return new Response(null, {status: 416})
        const headers = new Headers({
            'Content-Type': formats[extname(path).toLowerCase()] ?? 'application/octet-stream',
            'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1)
        })
        if (parts) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
        const stream = init.method === 'HEAD' || !size ? null : Readable.toWeb(createReadStream(path, {start, end}))
        return new Response(stream as ConstructorParameters<typeof Response>[0], {headers, status: parts ? 206 : 200})
    }
}
export const dialog = {
    async showOpenDialog(_window: BrowserWindow, options: {
        properties: string[], title?: string, filters?: unknown, buttonLabel?: string
    }) {
        const files = await native<string | { path: string, name: string }[] | null>('pick', {
            directory: options.properties.includes('openDirectory'),
            multiple: options.properties.includes('multiSelections')
        })
        const entries = typeof files === 'string' ? [{path: files, name: basename(files)}] : files ?? []
        return {canceled: !entries.length, filePaths: entries.map(file => file.path), entries}
    },
    async showSaveDialog(_window: BrowserWindow, {defaultPath}: { defaultPath: string }) {
        const filePath = await native<string | null>('pluginSavePath', basename(defaultPath))
        return {canceled: filePath === null, filePath}
    },
    async showMessageBox(...args: unknown[]) {
        return {response: await native<number>('confirm', args.at(-1))}
    }
}

export async function shareFile(filename: string, content: string | Uint8Array) {
    const name = basename(filename)
    if (!name || name === '.' || name === '..') throw new Error('请提供附件保存位置的绝对路径。')
    const directory = await mkdtemp(join(tmpdir(), 'fdunav-export-'))
    try {
        const path = join(directory, name)
        await writeFile(path, content, {mode: 0o600, flag: 'wx'})
        await native('share', path)
    } finally {
        await rm(directory, {recursive: true, force: true})
    }
}

const notifications = new Map<string, Notification>()
events.on('notification', ({id}) => notifications.get(id)?.emit('click'))

export class Notification extends EventEmitter {
    private id: string

    constructor(private content: { title: string, body: string, time?: number }, owner?: {
        username: string,
        key: string
    }) {
        super()
        this.id = owner && content.time
            ? reminderId(owner.username, owner.key, content.time, content.title, content.body) : randomUUID()
    }

    static isSupported() {
        return true
    }

    show() {
        notifications.set(this.id, this)
        void native('notify', {id: this.id, ...this.content}).catch(error => {
            notifications.delete(this.id)
            this.emit('failed', null, error)
        })
    }

    close() {
        notifications.delete(this.id)
        send('dismiss', this.id)
        this.emit('close')
    }
}
