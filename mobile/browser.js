import {schoolUrl} from './runtime'

export function pageAllowed(url, origins) {
    if (!origins) return schoolUrl(url)
    const match = /^https:\/\/([a-z0-9.-]+)(?::(\d+))?(?:[/?#]|$)/i.exec(url)
    if (!match || url.includes('\\')) return false
    const port = match[2] && match[2] !== '443' ? ':' + match[2] : ''
    return origins.includes('https://' + match[1].toLowerCase() + port)
}

export function captureScript(options) {
    return `(() => {
        const config = ${JSON.stringify(options ?? null)}
        if (window !== window.top) return
        if (window.fdunavCapture) return window.fdunavCapture(config)
        if (!config) return
        let current = config
        window.fdunavCapture = value => {current = value}
        const matches = (url, method) => current?.rules.some(rule =>
            (rule.method ?? 'GET').toUpperCase() === method &&
            (rule.urlPattern.endsWith('*') ? url.startsWith(rule.urlPattern.slice(0, -1)) : url === rule.urlPattern))
        const collect = (url, method, status, header, body) => {
            if (!matches(url, method) || status < 200 || status >= 300 || typeof body !== 'string' || body.length > 8388608) return
            const headers = {}
            for (const name of current.responseHeaders) {
                const value = header(name)
                if (value !== null) headers[name] = value
            }
            window.ReactNativeWebView.postMessage(JSON.stringify({response: {url, method, status, headers, body}}))
        }
        const fetch = window.fetch
        window.fetch = async function(input, init) {
            const response = await fetch.apply(this, arguments)
            const method = (init?.method ?? input?.method ?? 'GET').toUpperCase()
            if (response.ok && !response.redirected && matches(response.url, method)) {
                response.clone().text().then(body => collect(response.url, method, response.status,
                    name => response.headers.get(name), body)).catch(() => {})
            }
            return response
        }
        const open = XMLHttpRequest.prototype.open
        XMLHttpRequest.prototype.open = function(method, url) {
            const verb = method.toUpperCase()
            const target = new URL(url, document.baseURI).href
            this.addEventListener('load', () => {
                if (this.responseURL !== target || !matches(target, verb)) return
                if (!['', 'text', 'json'].includes(this.responseType)) return
                collect(target, verb, this.status, name => this.getResponseHeader(name),
                    this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText)
            }, {once: true})
            return open.apply(this, arguments)
        }
    })();true;`
}
