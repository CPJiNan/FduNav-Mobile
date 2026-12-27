import {createServer, type IncomingMessage, type ServerResponse} from 'node:http'
import {readFile, rename, writeFile} from 'node:fs/promises'
import {extname, join} from 'node:path'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {config, dispatch, nativeQueue, token} from './bridge'
import {type BrowserWindow, handlers, windows} from './platform'
import {isPluginId} from '../main/plugin-manifest'

const host = '127.0.0.1'
const secret = token()
const origins = new Map<string, Promise<string>>()
let resource: (request: Request) => Promise<Response>
export const protocol = {
    origin: '',
    handle(_scheme: string, handler: typeof resource) {
        resource = handler
    }
}

function listen(handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
    return new Promise<string>((resolve, reject) => {
        const server = createServer((req, res) => {
            res.setHeader('X-Content-Type-Options', 'nosniff')
            res.setHeader('Cache-Control', 'no-store')
            res.setHeader('Referrer-Policy', 'no-referrer')
            if (req.headers.host !== host + ':' + req.socket.localPort) {
                res.writeHead(403).end()
                return
            }
            void handler(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(500)
                res.end()
            })
        })
        server.once('error', reject)
        server.listen(0, host, () => {
            const address = server.address()
            if (address && typeof address === 'object') resolve('http://' + host + ':' + address.port)
        })
    })
}

export function pluginBase(id: string) {
    if (!isPluginId(id)) throw new Error('插件标识无效。')
    const existing = origins.get(id)
    if (existing) return existing
    const prefix = '/' + token()
    const pending = listen(async (req, res) => {
        const path = req.url ?? ''
        if (!path.startsWith(prefix + '/') || !['HEAD', 'GET'].includes(req.method ?? '')) {
            res.writeHead(404).end()
            return
        }
        const headers = new Headers()
        if (req.headers.range) headers.set('range', req.headers.range)
        const controller = new AbortController()
        res.once('close', () => controller.abort())
        const result = await resource(new Request('fdunav-plugin://' + id + path.slice(prefix.length),
            {method: req.method, headers, signal: controller.signal}))
        const type = result.headers.get('Content-Type')
        if (result.ok && result.body && type?.includes('javascript')) {
            const origin = 'http://' + req.headers.host
            const code = (await result.text())
                .replace(/window\.location\.protocol\s*!==?\s*([`'"])fdunav-plugin:\1/g,
                    'window.location.origin!==' + JSON.stringify(origin))
                .replace(/window\.location\.hostname(?=\s*!==?\s*[\w$]+\.pluginId)/g, JSON.stringify(id))
            result.headers.delete('content-length')
            res.writeHead(result.status, Object.fromEntries(result.headers)).end(code)
            return
        }
        res.writeHead(result.status, Object.fromEntries(result.headers))
        if (result.body) await pipeline(Readable.fromWeb(result.body), res)
        else res.end()
    }).then(origin => origin + prefix)
    origins.set(id, pending)
    return pending
}

async function requestBody(req: IncomingMessage) {
    const save = req.headers['x-fdunav-save']
    const limit = save ? 32 * 1024 * 1024 : 64 * 1024 * 1024
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of req) {
        size += chunk.length
        if (size > limit) throw new Error()
        chunks.push(chunk)
    }
    if (typeof save === 'string' && save && req.url === '/invoke') {
        const {pluginId, requestId, suggestedName, type} = JSON.parse(decodeURIComponent(save))
        const bytes = Buffer.concat(chunks, size)
        return {
            channel: 'plugins:access', input: {
                pluginId, action: 'transfer.save', input: {requestId, suggestedName, content: {type, bytes}}
            }
        }
    }
    return JSON.parse(Buffer.concat(chunks, size).toString())
}

const mime: Record<string, string> = {
    '.js': 'text/javascript',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.mjs': 'text/javascript'
}
type Command = (name: string, input: unknown) => Promise<unknown>
let command: Command

export async function startServer(call: Command) {
    command = call
    protocol.origin = await listen(async (req, res) => {
        const path = req.url === '/' ? '/index.html' : req.url ?? ''
        if (req.method === 'GET' && /^\/(?:assets\/)?[\w.-]+$/.test(path) && mime[extname(path)]) {
            res.setHeader('X-Frame-Options', 'DENY')
            res.setHeader('Content-Type', mime[extname(path)])
            res.end(await readFile(join(__dirname, 'renderer', path)))
            return
        }
        const key = req.headers.authorization?.replace(/^Bearer /, '') ?? ''
        const window = windows.get(key)
        if (req.method !== 'POST' || (req.headers.origin && req.headers.origin !== protocol.origin) ||
            (key !== secret && (!window || window.reader))) {
            res.writeHead(403).end()
            return
        }
        res.setHeader('Content-Type', 'application/json')
        const json = (data: unknown) => res.end(JSON.stringify(data))
        const input = await requestBody(req)
        if (path === '/poll') {
            if (res.destroyed) return
            const controller = new AbortController()
            res.once('close', () => controller.abort())
            if (key === secret) json(await nativeQueue.poll(15000, controller.signal))
            else if (window) {
                const timeout = window.args.length && windows.size > 3 ? 350 : 12000
                json(await window.webContents.queue.poll(timeout, controller.signal, input.reader))
            }
            return
        }
        if (key === secret) {
            if (path === '/command') json(await command(input.channel, input.input))
            else if (path === '/native') {
                dispatch(input.type, input.data)
                json(true)
            } else res.writeHead(404).end()
            return
        }
        if (!window) throw new Error()
        const sender = window.webContents
        if (path === '/init') {
            const reader = sender.queue.nextReader()
            if (reader > 1) sender.emit('did-start-navigation', {isMainFrame: true, isSameDocument: false})
            json({args: window.args, reader})
        } else if (path === '/invoke') {
            const handler = handlers.get(input.channel)
            const result = await handler?.({sender, senderFrame: sender.mainFrame}, input.input)
            const bases: Record<string, string> = Object.create(null)
            if (result && typeof result === 'object' && 'data' in result && result.data) {
                const data = result.data as { installed?: { manifest: { id: string } }[], manifest?: { id: string } }
                if (input.channel === 'plugins:access' && 'bytes' in data && data.bytes instanceof Uint8Array &&
                    'type' in data && typeof data.type === 'string') {
                    res.setHeader('Content-Type', 'application/octet-stream')
                    res.setHeader('X-FduNav-File-Type', data.type)
                    res.end(data.bytes)
                    return
                }
                const ids = input.channel === 'plugins:get' ? data.installed?.map(p => p.manifest.id) :
                    input.channel === 'plugins:widget-context' && data.manifest ? [data.manifest.id] : []
                for (const id of ids ?? []) bases[id] = await pluginBase(id)
            }
            json({result, bases})
        } else res.writeHead(404).end()
    })
}

export async function ready(main: BrowserWindow) {
    const data = JSON.stringify({origin: protocol.origin, secret, renderer: main.id})
    await writeFile(config.ready + '.tmp', data, {mode: 0o600})
    await rename(config.ready + '.tmp', config.ready)
}
