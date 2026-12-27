import {EventEmitter} from 'node:events'
import type {CapturedResponse, CaptureMethod, CaptureOptions, CaptureResult} from '../shared/plugin-access'
import {parseResponseBody} from './plugin-resources'
import {pickResponseHeaders, responseHeaderNames} from './plugin-headers'
import {timeout} from './plugin-network'

const maxResponseBytes = 8 * 1024 * 1024
const maxTotalBytes = 16 * 1024 * 1024
const settleMs = 250

interface Rule {
    name: string
    method: CaptureMethod
    pattern: string
    match: (url: string) => boolean
}

export function captureRules(options: {
    rules: (CaptureOptions['rules'][number] | null)[]
} | null, origins: Set<string>) {
    if (!Array.isArray(options?.rules) || !options.rules.length || options.rules.length > 8) throw new Error('需要声明 1–8 条采集规则')
    const names = new Set<string>()
    return options.rules.map(rule => {
        if (!rule || typeof rule.name !== 'string' || !/^[a-z][a-z0-9_-]{0,47}$/i.test(rule.name) || names.has(rule.name)) {
            throw new Error('采集规则无效')
        }
        const method = String(rule.method ?? 'GET').toUpperCase()
        if (method !== 'GET' && method !== 'POST') throw new Error('采集方法仅支持 GET 或 POST')
        if (typeof rule.urlPattern !== 'string' || !rule.urlPattern || rule.urlPattern.length > 2048) {
            throw new Error('采集地址无效')
        }
        const star = rule.urlPattern.indexOf('*')
        if (star !== -1 && (star !== rule.urlPattern.length - 1 || rule.urlPattern.indexOf('*', star + 1) !== -1)) {
            throw new Error('采集地址仅支持末尾通配符')
        }
        const prefix = star === -1 ? rule.urlPattern : rule.urlPattern.slice(0, -1)
        let url: URL
        try {
            url = new URL(prefix)
        } catch {
            throw new Error('采集地址无效')
        }
        if (url.username || url.password || url.hash || !origins.has(url.origin)) throw new Error('采集资源未获准')
        names.add(rule.name)
        return {
            name: rule.name,
            method: method as CaptureMethod,
            pattern: rule.urlPattern,
            match: (value: string) => {
                try {
                    if (new URL(value).origin !== url.origin) return false
                } catch {
                    return false
                }
                return star === -1 ? value === rule.urlPattern : value.startsWith(prefix)
            }
        }
    })
}

export class ResponseCollector {
    private rules: Rule[] = []
    private results = new Map<string, CapturedResponse[]>()
    private events = new EventEmitter()
    private waiting = false
    private closed = false
    private multiple = false
    private responseHeaders = responseHeaderNames(undefined)
    private totalBytes = 0
    private configuration = ''

    constructor(private origins: Set<string>, private check: () => void,
                private update: (options?: CaptureOptions) => void) {
    }

    async capture(options: CaptureOptions): Promise<CaptureResult> {
        if (this.closed || this.waiting) throw new Error('窗口已关闭或已有采集等待中')
        const duration = timeout(options.timeoutMs, 30000, 300000)
        const rules = this.configure(options)
        const multiple = this.multiple
        const ready = () => rules.every(rule => (this.results.get(rule.name)?.length ?? 0) > 0)
        this.waiting = true
        try {
            if (!ready() || multiple) await new Promise<void>((resolve, reject) => {
                let timer: ReturnType<typeof setTimeout>
                let settle: ReturnType<typeof setTimeout> | undefined
                let done = false
                const finish = (error?: Error) => {
                    if (done) return
                    done = true
                    clearTimeout(timer)
                    if (settle) clearTimeout(settle)
                    this.events.off('data', received).off('closed', closed)
                    if (error) reject(error)
                    else resolve()
                }
                const received = () => {
                    if (!ready()) return
                    if (!multiple) {
                        finish()
                        return
                    }
                    if (settle) clearTimeout(settle)
                    settle = setTimeout(() => {
                        finish();
                    }, settleMs)
                }
                const closed = () => {
                    finish(new Error('窗口已关闭'));
                }
                timer = setTimeout(() => {
                    finish(new Error('采集超时'));
                }, duration)
                this.events.on('data', received).once('closed', closed)
                received()
            })
            this.check()
            return Object.fromEntries(rules.map(rule => {
                const hits = this.results.get(rule.name) ?? []
                return [rule.name, multiple ? hits : hits.at(-1) ?? null]
            }))
        } finally {
            this.waiting = false
            this.reset()
        }
    }

    close() {
        this.closed = true
        this.reset()
        this.events.emit('closed')
    }

    configure(options: CaptureOptions) {
        const rules = captureRules(options, this.origins)
        const headers = responseHeaderNames(options.responseHeaders)
        const multiple = options.multiple === true
        const signature = JSON.stringify([rules.map(r => [r.name, r.method, r.pattern]).sort(), [...headers].sort(), multiple])
        if (signature !== this.configuration) this.reset()
        this.configuration = signature
        this.rules = rules
        this.multiple = multiple
        this.responseHeaders = headers
        this.update({
            rules: rules.map(({name, method, pattern}) => ({name, method, urlPattern: pattern})),
            responseHeaders: headers
        })
        return rules
    }

    receive(page: string, response: {
        url: string;
        method: string;
        status: number;
        headers: Record<string, string>;
        body: string
    }) {
        if (this.closed || !this.rules.length || !this.origins.has(new URL(page).origin) ||
            !response || typeof response.url !== 'string' || typeof response.body !== 'string' ||
            !Number.isInteger(response.status) || response.status < 200 || response.status >= 300) return
        const matches = this.rules.filter(rule => rule.method === response.method && rule.match(response.url))
        if (!matches.length) return
        const size = Buffer.byteLength(response.body)
        if (size > maxResponseBytes || this.totalBytes + size > maxTotalBytes) return
        this.check()
        this.totalBytes += size
        const hit = {
            url: response.url,
            status: response.status,
            headers: pickResponseHeaders(response.headers ?? {}, this.responseHeaders),
            body: parseResponseBody(response.body)
        }
        for (const rule of matches) this.add(rule.name, hit)
    }

    private add(name: string, hit: CapturedResponse) {
        const hits = this.results.get(name) ?? []
        this.results.set(name, this.multiple ? [...hits, hit] : [hit])
        this.events.emit('data')
    }

    private reset() {
        if (this.rules.length) this.update()
        this.configuration = ''
        this.rules = []
        this.results.clear()
        this.multiple = false
        this.responseHeaders = responseHeaderNames(undefined)
        this.totalBytes = 0
    }
}
