const authOrigin = /^https:\/\/(?:id|uis)\.fudan\.edu\.cn(?::443)?(?:[/?#]|$)/i

// Request the mobile page on iPads too, but only when opening an SSO URL.
export const browserContentMode = url => authOrigin.test(url) ? 'mobile' : 'recommended'

// A school browser can redirect to or from SSO. Check the loaded document,
// including redirects, and leave other sites, subframes and mobile pages alone.
export const authViewport = String.raw`
(() => {
    if (window !== window.top || !${authOrigin}.test(location.origin)) return
    const fit = () => {
        if (!document.head) return
        const meta = document.head.querySelector('meta[name="viewport" i]')
        if (meta && /\bwidth\s*=\s*device-width\b/i.test(meta.content)) return
        const viewport = meta || document.createElement('meta')
        viewport.name = 'viewport'
        // Let the WebView fit any legacy fixed-width content and allow manual zoom.
        viewport.content = 'width=device-width'
        if (!meta) document.head.appendChild(viewport)
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fit, {once: true})
    else fit()
})();
true;`
