import {randomUUID} from 'node:crypto'
import {BrowserWindow, Session} from '../mobile/windows'
import {send} from '../mobile/bridge'
import type {BrowserOptions, CaptureOptions, ExternalRequest} from '../shared/plugin-access'
import type {AccountService} from './accounts'
import {browserPolicy, browserReadTarget} from './network/browser-policy'
import {resolveTarget} from './network/service'
import {cookieOriginAllowed} from './plugin-hosts'
import {network} from './plugin-network'
import {ResponseCollector} from './plugin-capture'

export async function openBrowser(options: BrowserOptions, hosts: string[], parent: BrowserWindow, accounts: AccountService,
                                  signal: AbortSignal, check: () => void, onClose: () => void) {
    const {initial, origins, captureOrigins, targets} = browserPolicy(options, hosts)
    const isolated = new Session(randomUUID(), [...origins])
    let visible: BrowserWindow | undefined
    let waiting: { target: string; resolve: () => void; reject: (error: Error) => void } | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    let navigating = false
    let closed = false
    const collector = new ResponseCollector(captureOrigins, check, capture => {
        isolated.capture = capture
        if (visible) send('capture', {id: visible.id, capture})
    })

    function releaseWindow() {
        const win = visible
        visible = undefined
        win?.removeListener('closed', close)
        win?.destroy()
    }

    function close() {
        if (closed) return
        closed = true
        clearTimeout(idle)
        waiting?.reject(new Error('窗口已关闭'))
        parent.removeListener('closed', close)
        signal.removeEventListener('abort', close)
        collector.close()
        releaseWindow()
        void isolated.clearStorageData()
        onClose()
    }

    function show(target: URL) {
        check()
        releaseWindow()
        const win = new BrowserWindow({
            title: String(options.title ?? '插件交互网页').slice(0, 80),
            webPreferences: {session: isolated}
        })
        visible = win
        win.once('closed', close)
        win.webContents.on('capture', (page, response) => collector.receive(page, response))
        win.webContents.on('did-fail-load', close)
        win.webContents.on('did-stop-loading', () => {
            if (waiting && win.webContents.getURL().split(/[?#]/, 1)[0] === waiting.target) waiting.resolve()
        })
        return win.loadURL(target.href).catch(() => {
            if (visible === win) {
                close()
                throw new Error('无法在交互窗口打开网页')
            }
        })
    }

    parent.once('closed', close)
    signal.addEventListener('abort', close, {once: true})
    try {
        check()
        await Promise.all([...targets].map(([origin, policy]) => resolveTarget(new URL(origin), signal, policy)))
        if (options.capture) collector.configure(options.capture)
        for (const cookie of options.auth ? accounts.pluginBrowserCookies() : []) {
            check()
            if (cookieOriginAllowed(cookie.url, cookie.domain, origins)) await isolated.cookies.set(cookie)
        }
        void show(initial).catch(close)
        return {
            close,
            async waitForReturn(url: string) {
                check()
                const target = browserReadTarget({url}, options.auth, origins)
                if (target.href !== target.origin + target.pathname) throw new Error('返回地址不能含查询参数或片段')
                if (waiting || navigating || !visible) throw new Error('窗口正在等待返回或已收起')
                const contents = visible.webContents
                const timer = setTimeout(() => {
                    waiting?.reject(new Error('等待网页返回超时'))
                    close()
                }, 240_000)
                try {
                    if (contents.isLoading() || contents.getURL().split(/[?#]/, 1)[0] !== target.href) {
                        await new Promise<void>((resolve, reject) => {
                            waiting = {target: target.href, resolve, reject}
                        })
                    }
                    check()
                    releaseWindow()
                    idle = setTimeout(close, 2 * 60 * 60_000)
                } finally {
                    clearTimeout(timer)
                    waiting = undefined
                }
            },
            async navigate(url: string) {
                check()
                const target = browserReadTarget({url}, options.auth, origins)
                if (waiting || navigating) throw new Error('窗口正在等待返回或打开网页')
                navigating = true
                clearTimeout(idle)
                idle = undefined
                try {
                    await show(target)
                    check()
                } finally {
                    navigating = false
                }
            },
            async read(request: ExternalRequest, requestSignal: AbortSignal) {
                check()
                const target = browserReadTarget(request, options.auth, origins)
                idle?.refresh()
                const jar = await isolated.cookieJar()
                const result = await network({url: target.href}, [...origins], AbortSignal.any([signal, requestSignal]), jar)
                check()
                return result
            },
            capture(input: CaptureOptions) {
                check()
                return collector.capture(input)
            }
        }
    } catch (error) {
        close()
        throw error
    }
}
