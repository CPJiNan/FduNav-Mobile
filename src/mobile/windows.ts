import {EventEmitter} from 'node:events'
import {config, events, native, Queue, send, token} from './bridge'
import type {PluginDragRegion} from '../shared/plugins'
import type {WidgetBounds} from '../shared/plugin-widgets'
import {validateUrl} from '../main/fudan-auth'
import {browserCookieJar, browserCookies} from '../main/auth-cookies'
import {checkedTarget} from '../main/plugin-hosts'
import type {CaptureOptions} from '../shared/plugin-access'

export interface Cookie {
    name: string
    value: string
    domain?: string
    hostOnly?: boolean
    path?: string
    secure?: boolean
    httpOnly?: boolean
    expirationDate?: number
    sameSite?: string
}

export type CookiesSetDetails = Cookie & { url: string }
const partitions = new Map<string, Session>()

export class Session {
    capture?: CaptureOptions
    private values = new Map<string, CookiesSetDetails>()
    private jar?: ReturnType<typeof browserCookieJar>

    constructor(private id: string, readonly origins?: string[]) {
    }

    validate(url: string) {
        return this.origins ? checkedTarget(url, this.origins).href : validateUrl(url)
    }

    cookieJar() {
        return this.jar ??= browserCookieJar([...this.values.values()], this.origins ? this.allowedDomain : undefined)
    }

    async browserSeed() {
        if (!this.jar) return this.cookies.get({})
        return browserCookies(await this.jar, this.origins ? this.allowedDomain : undefined)
    }

    async fetch(url: string, init: RequestInit) {
        const jar = await browserCookieJar(await this.cookies.get({}))
        const headers = new Headers(init.headers)
        headers.set('Cookie', await jar.getCookieString(validateUrl(url)))
        const response = await fetch(url, {...init, headers, redirect: init.redirect ?? 'manual'})
        for (const cookie of response.headers.getSetCookie()) await jar.setCookie(cookie, url, {ignoreError: true})
        for (const value of browserCookies(jar)) await this.cookies.set(value)
        return response
    }

    async clearStorageData(_options?: unknown) {
        this.jar = undefined
        this.values.clear()
        partitions.delete(this.id)
    }

    private allowedDomain = (domain: string) => !!this.origins?.some(origin => {
        const host = new URL(origin).hostname
        return host === domain || host.endsWith('.' + domain)
    })

    cookies = {
        set: async (value: CookiesSetDetails) => {
            const url = new URL(this.origins ? value.url : validateUrl(value.url))
            const domain = value.domain ?? url.hostname
            const host = domain.replace(/^\./, '')
            if (this.origins && (url.protocol !== 'https:' || !this.allowedDomain(host))) return
            if (url.hostname !== host && !url.hostname.endsWith('.' + host)) return
            this.jar = undefined
            this.values.set(JSON.stringify([domain, value.path ?? '/', value.name]), {
                ...value, domain, hostOnly: value.hostOnly ?? !value.domain
            })
        },
        get: async ({name, url}: { name?: string, url?: string }) => {
            return [...this.values.values()].filter(c => (!name || c.name === name) &&
                (!url || new URL(c.url).hostname === new URL(url).hostname))
        }
    }
}

export const session = {
    fromPartition(id: string, _options?: unknown) {
        if (!partitions.has(id)) partitions.set(id, new Session(id))
        return partitions.get(id)!
    }
}
const workArea = {x: 0, y: 0, width: config.width, height: config.height}
export const screen = {
    getPrimaryDisplay: () => ({workArea}),
    getDisplayMatching: (_bounds: WidgetBounds) => ({workArea})
}
export const windows = new Map<string, BrowserWindow>()

export class WebContents extends EventEmitter {
    readonly mainFrame = {}
    readonly queue = new Queue()
    url = ''
    loading = false

    constructor(readonly owner: BrowserWindow) {
        super()
    }

    send(channel: string, value?: unknown) {
        this.queue.send({channel, value})
    }

    reload() {
        this.emit('did-start-navigation', {isMainFrame: true, isSameDocument: false})
        this.send('mobile:reload')
    }

    isDestroyed() {
        return this.owner.isDestroyed()
    }

    getURL() {
        return this.url
    }

    isLoading() {
        return this.loading
    }

    executeJavaScript(code: string) {
        validateUrl(this.url)
        return native<unknown>('evaluate', {id: this.owner.id, code, url: this.url})
    }
}

type Options = Partial<WidgetBounds> & {
    show?: boolean,
    title?: string,
    webPreferences?: { session?: Session, additionalArguments?: string[], [key: string]: unknown },
    [key: string]: unknown
}

export class BrowserWindow extends EventEmitter {
    readonly id = token()
    readonly webContents = new WebContents(this)
    readonly args: string[]
    readonly reader?: Session
    readonly title?: string
    regions: PluginDragRegion[] = []
    private visible: boolean
    private bounds: WidgetBounds
    private ignore = false
    private top = false
    private ready = false

    constructor(options: Options = {}) {
        super()
        this.visible = options.show !== false
        this.reader = options.webPreferences?.session
        this.args = options.webPreferences?.additionalArguments ?? []
        this.title = options.title
        const {x = 0, y = 0, width = workArea.width, height = workArea.height} = options
        this.bounds = {x, y, width, height}
        windows.set(this.id, this)
    }

    static fromWebContents(sender: WebContents) {
        return sender.owner
    }

    isDestroyed() {
        return !windows.has(this.id)
    }

    isVisible() {
        return this.visible
    }

    destroy() {
        if (!windows.delete(this.id)) return
        send('remove', this.id)
        this.webContents.emit('destroyed')
        this.emit('closed')
        this.removeAllListeners()
    }

    async loadURL(value: string) {
        if (!this.reader || this.isDestroyed()) throw new Error('窗口已关闭')
        const url = this.reader.validate(value)
        this.webContents.loading = true
        this.ready = true
        const cookies = await this.reader.browserSeed()
        if (this.isDestroyed()) throw new Error('窗口已关闭')
        try {
            await native('browser', {
                id: this.id, url, cookies, title: this.title, visible: this.visible,
                origins: this.reader.origins, capture: this.reader.capture
            })
        } catch (error) {
            this.webContents.emit('did-fail-load', {}, -2, '', url, true)
            throw error
        }
    }

    async loadWidget() {
        this.ready = true
        this.sync()
    }

    sync(front = false) {
        if (this.ready && !this.isDestroyed()) send('window', {
            id: this.id, widget: !this.reader, visible: this.visible, front,
            bounds: this.bounds, ignore: this.ignore, top: this.top, regions: this.regions
        })
    }

    move(x: number, y: number) {
        if (!this.args.length || !this.visible || this.ignore || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return
        this.setBounds({...this.bounds, x, y}, true)
        this.emit('move')
    }

    setBounds(bounds: WidgetBounds, front = false) {
        const width = Math.min(workArea.width, bounds.width), height = Math.min(workArea.height, bounds.height)
        this.bounds = {
            x: Math.max(0, Math.min(workArea.width - width, bounds.x)),
            y: Math.max(0, Math.min(workArea.height - height, bounds.y)), width, height
        }
        this.sync(front)
    }

    getBounds() {
        return {...this.bounds}
    }

    setIgnoreMouseEvents(ignore: boolean, _options?: unknown) {
        this.ignore = ignore;
        this.sync()
    }

    setAlwaysOnTop(top: boolean) {
        this.top = top;
        this.sync()
    }

    show() {
        this.visible = true;
        this.sync(true)
    }

    showInactive() {
        this.visible = true;
        this.sync()
    }

    hide() {
        if (!this.visible) return
        this.visible = false;
        this.emit('hide')
        this.sync()
    }

    focus() {
        if (this.args.length) this.sync(true)
        else send('focus', this.id)
    }
}

events.on('attach', () => {
    for (const win of windows.values()) if (win.args.length) win.sync()
})
events.on('layout', ({width, height}) => {
    if (!(width > 0 && height > 0) || (width === workArea.width && height === workArea.height)) return
    Object.assign(workArea, {width, height})
    for (const win of windows.values()) if (win.args.length) win.emit('resize')
})
events.on('move', ({id, x, y}) => {
    windows.get(id)?.move(x, y)
})
events.on('browser', async ({id, action, url, cookies, response}) => {
    const win = windows.get(id)
    if (!win?.reader) return
    if (action === 'close') return win.destroy()
    const contents = win.webContents
    if (action === 'failed') return contents.emit('did-fail-load', {}, -2, '', url, true)
    try {
        if (action === 'capture') return contents.emit('capture', win.reader.validate(url), response)
        const event = {url: win.reader.validate(url), isMainFrame: true, preventDefault: () => win.destroy()}
        contents.emit('will-frame-navigate', event)
        contents.emit('will-navigate', event, url)
        if (win.isDestroyed()) return
        contents.url = url
        contents.loading = action === 'loading'
        if (contents.loading) return
        if (win.reader.origins) await win.reader.clearStorageData()
        for (const cookie of cookies ?? []) {
            if (cookie.domain) await win.reader.cookies.set(cookie)
            else {
                const seeded = await win.reader.cookies.get({name: cookie.name, url: cookie.url})
                const match = seeded.find(c => c.value === cookie.value)
                if (!match) await win.reader.cookies.set({...seeded[0], ...cookie})
            }
        }
        if (win.isDestroyed()) return
        contents.emit('dom-ready')
        contents.emit('did-stop-loading')
        win.emit('ready-to-show')
    } catch {
        win.destroy()
    }
})
