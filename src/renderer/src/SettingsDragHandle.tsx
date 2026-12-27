import {type PointerEvent as ReactPointerEvent, useEffect, useRef} from 'react'
import {Icon} from './Icon'
import './styles/settings-drag.css'

interface Props {
    label: string
    index: number
    count: number
    disabled: boolean
    onMove: (to: number) => void
}

export function SettingsDragHandle({label, index, count, disabled, onMove}: Props) {
    const cancel = useRef<(() => void) | undefined>(undefined)
    const locked = disabled || count < 2
    useEffect(() => () => cancel.current?.(), [locked, index, count])

    return <button type="button" className="icon-button settings-drag-handle"
                   aria-label={`排序 ${label}`} title="拖动排序" aria-disabled={locked}
                   onPointerDown={event => {
                       if (locked || !event.isPrimary || event.button !== 0) return
                       cancel.current = dragRow(event, onMove)
                   }}
                   onKeyDown={event => {
                       if (locked || event.currentTarget.closest('.is-dragging')) return
                       if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                       event.preventDefault()
                       const to = index + (event.key === 'ArrowDown' ? 1 : -1)
                       if (to >= 0 && to < count) onMove(to)
                   }}><Icon name="grip"/></button>
}

function dragRow(start: ReactPointerEvent<HTMLButtonElement>, drop: (index: number) => void) {
    const handle: HTMLButtonElement = start.currentTarget
    const item = handle.closest('li')!
    const list = item.parentElement!
    const scroller = list.closest<HTMLElement>('.settings-panel, .main-content')!
    const rows = [...list.querySelectorAll<HTMLLIElement>(':scope > li')]
    const from = rows.indexOf(item)
    const bounds = rows.map(row => row.getBoundingClientRect())
    const origin = bounds[from]
    const slots = bounds.map((rect, index) => index > from ? rect.bottom - origin.bottom : rect.top - origin.top)
    const stride = origin.height + parseFloat(getComputedStyle(list).rowGap)
    const initialScroll = scroller.scrollTop
    const viewport = scroller.getBoundingClientRect()
    const header = scroller.querySelector('.settings-mobile-bar')
    const top = header && getComputedStyle(header).position === 'sticky'
        ? header.getBoundingClientRect().bottom : viewport.top
    const dock = scroller.closest('.app-shell')?.querySelector('.app-rail')
    const bottom = dock?.getBoundingClientRect().top || viewport.bottom
    const edgeSize = 32
    const controller = new AbortController()
    const options = {signal: controller.signal}
    const {pointerId, clientY: startY} = start
    let y = startY, target = from, frame = 0, lastTime = 0

    function preview() {
        const rowTop = Math.max(top, Math.min(bottom - origin.height, origin.top + y - startY))
        const offset = rowTop - origin.top + scroller.scrollTop - initialScroll
        const dy = Math.max(slots[0], Math.min(slots.at(-1)!, offset))
        item.style.translate = `0 ${dy}px`
        const next = slots.reduce((best, slot, index) =>
            Math.abs(dy - slot) < Math.abs(dy - slots[best]) ? index : best, target)
        if (next === target) return
        target = next
        rows.forEach((row, index) => {
            if (index === from) return
            const shift = index > from && index <= target ? -stride : index < from && index >= target ? stride : 0
            row.style.translate = `0 ${shift}px`
        })
    }

    function update(time: number) {
        frame = 0
        const edge = y < top + edgeSize ? y - top - edgeSize : Math.max(0, y - bottom + edgeSize)
        const before = scroller.scrollTop
        if (edge) {
            const speed = Math.sign(edge) * Math.min(1, Math.abs(edge) / edgeSize)
            scroller.scrollTop += speed * Math.min(32, time - lastTime) * .55
        }
        lastTime = time
        preview()
        if (scroller.scrollTop !== before) frame = requestAnimationFrame(update)
    }

    function finish(event?: PointerEvent) {
        if (controller.signal.aborted || (event && event.pointerId !== pointerId)) return
        controller.abort()
        cancelAnimationFrame(frame)
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
        if (!item.classList.contains('is-dragging')) return
        const commit = event?.type === 'pointerup' && item.isConnected
        if (commit) {
            y = event.clientY
            preview()
        }
        item.classList.remove('is-dragging')
        for (const row of rows) row.style.removeProperty('translate')
        if (commit && target !== from) drop(target)
    }

    handle.setPointerCapture(pointerId)
    handle.addEventListener('pointermove', event => {
        if (event.pointerId !== pointerId) return
        y = event.clientY
        if (!item.classList.contains('is-dragging')) {
            if (Math.abs(y - startY) < 5) return
            item.classList.add('is-dragging')
        }
        if (!frame) frame = requestAnimationFrame(update)
    }, options)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        handle.addEventListener(type, finish, options)
    }
    window.addEventListener('blur', () => finish(), options)
    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        finish()
    }, {...options, capture: true})
    return () => finish()
}
