import {randomUUID} from 'node:crypto'
import {request as httpsRequest} from 'node:https'
import {Readable} from 'node:stream'
import type {IncomingMessage} from 'node:http'
import type {BrowserWindow} from '../mobile/platform'
import {resolveTarget} from './network/service'
import {originPolicy} from './network/trusted-origins'
import {redirectTarget} from './plugin-network'
import type {AccountService} from './accounts'

const grantTtl = 30 * 60_000
const rangeLimit = 16 * 1024 * 1024
const mediaTypes = new Set([
    'application/octet-stream', 'application/ogg', 'application/mp4', 'application/vnd.apple.mpegurl',
    'application/x-mpegurl', 'application/dash+xml', 'text/vtt'
])
const forwarded = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']

interface MediaGrant {
    pluginId: string
    target: URL
    auth: 'fudan-uis' | undefined
    parent: BrowserWindow | null
    check: () => void
    controller: AbortController
    expires: number
}

const grants = new Map<string, MediaGrant>()

export function createMediaGrant(options: Omit<MediaGrant, 'expires'>) {
    const token = randomUUID()
    const expires = Date.now() + grantTtl
    grants.set(token, {...options, expires})
    const timer = setTimeout(() => options.controller.abort(), grantTtl)
    timer.unref()
    options.controller.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        grants.delete(token)
    }, {once: true})
    return {token, expires}
}

export function revokeMediaGrants(pluginId: string) {
    for (const grant of grants.values()) if (grant.pluginId === pluginId) grant.controller.abort()
}

export function invalidateMediaGrants(parent?: BrowserWindow) {
    for (const grant of grants.values()) {
        try {
            if (grant.parent === parent) grant.controller.abort()
            else grant.check()
        } catch {
            grant.controller.abort()
        }
    }
}

function clampRange(value: string | null) {
    if (!value) return undefined
    const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
    if (!match) return null
    const startText = match[1]
    const endText = match[2]
    if (!startText && !endText) return null
    if (!startText) {
        const suffix = Number(endText)
        if (!Number.isFinite(suffix) || suffix <= 0) return null
        return 'bytes=-' + Math.min(suffix, rangeLimit)
    }
    const start = Number(startText)
    if (!Number.isFinite(start)) return null
    if (!endText) return 'bytes=' + start + '-'
    const end = Number(endText)
    if (!Number.isFinite(end) || end < start) return null
    return 'bytes=' + start + '-' + Math.min(end, start + rangeLimit - 1)
}

export async function serveMedia(request: Request, url: URL, accounts: AccountService): Promise<Response> {
    const grant = grants.get(url.pathname.slice('/__media/'.length))
    if (!grant || grant.pluginId !== url.hostname || grant.expires <= Date.now()) return new Response(null, {status: 404})
    const range = clampRange(request.headers.get('range'))
    if (range === null) return new Response(null, {status: 416})
    const signal = AbortSignal.any([grant.controller.signal, request.signal])
    const method = request.method
    let target = grant.target
    for (let hop = 0; hop <= 3; hop++) {
        grant.check()
        const address = await resolveTarget(target, signal, originPolicy(target.origin))
        signal.throwIfAborted()
        grant.check()
        const headers: Record<string, string> = {}
        if (range) headers.range = range
        if (grant.auth && target.origin === grant.target.origin) {
            const cookie = accounts.pluginCookie(target.href)
            if (cookie) headers.cookie = cookie
        }
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
            const upstream = httpsRequest(target, {
                method, headers, signal, agent: false, family: 4,
                lookup: (_host, _options, callback) => callback(null, address, 4)
            }, resolve)
            upstream.on('error', reject)
            upstream.setTimeout(30000, () => upstream.destroy(new Error('媒体请求超时')))
            upstream.end()
        })
        const status = response.statusCode ?? 502
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
            response.destroy()
            try {
                target = redirectTarget(target, response.headers.location, [target.origin], method, Boolean(grant.auth))
            } catch {
                return new Response(null, {status: 502})
            }
            continue
        }
        if (status !== 200 && status !== 206) {
            response.destroy()
            return new Response(null, {status: status >= 400 && status <= 599 ? status : 502})
        }
        const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase() || 'application/octet-stream'
        if (!/^(audio|video)\//.test(type) && !mediaTypes.has(type)) {
            response.destroy()
            return new Response(null, {status: 415})
        }
        const out = new Headers({'content-security-policy': "default-src 'none'; sandbox", 'content-type': type})
        for (const name of forwarded) {
            const value = response.headers[name]
            if (typeof value === 'string') out.set(name, value)
        }
        out.set('accept-ranges', 'bytes')
        if (method === 'HEAD') {
            response.destroy()
            return new Response(null, {status, headers: out})
        }
        return new Response(Readable.toWeb(response) as unknown as ReadableStream, {status, headers: out})
    }
    return new Response(null, {status: 502})
}
