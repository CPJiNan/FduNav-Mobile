import {useEffectEvent, useLayoutEffect} from 'react'

window.addEventListener('fdunav:back', event => {
    const dialog = document.activeElement?.closest('dialog[open]') ??
        Array.from(document.querySelectorAll('dialog[open]')).at(-1)
    const menu = (dialog ?? document).querySelector<HTMLButtonElement>(
        'button[aria-expanded="true"]:is([aria-haspopup="menu"], [aria-controls="summary-queue-panel"])')
    if (menu) {
        event.preventDefault()
        menu.click()
    } else if (dialog instanceof HTMLDialogElement) {
        event.preventDefault()
        if (typeof dialog.requestClose === 'function') dialog.requestClose()
        else if (dialog.dispatchEvent(new Event('cancel', {cancelable: true}))) dialog.close()
    }
}, true)

export function useBack(action: () => boolean, target: Window | Document = document) {
    const handle = useEffectEvent((event: Event) => {
        if (!event.defaultPrevented && action()) event.preventDefault()
    })
    useLayoutEffect(() => {
        target.addEventListener('fdunav:back', handle)
        return () => target.removeEventListener('fdunav:back', handle)
    }, [target])
}
