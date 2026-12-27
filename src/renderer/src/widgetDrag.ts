import type {PointerEvent as ReactPointerEvent} from 'react'

const moving = new WeakMap<HTMLElement, Animation>()
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

function settle(item: HTMLElement, before: DOMRect, lifted: boolean) {
    const after = item.getBoundingClientRect()
    const x = before.left - after.left
    const y = before.top - after.top
    if (!after.width || !after.height || !item.animate) return
    if (Math.abs(x) + Math.abs(y) < .5 && before.width === after.width && before.height === after.height) return
    item.dataset.widgetMotion = lifted ? 'lifted' : 'moving'
    // Keep translate free for the pointer even while a cell change is animating.
    const animation = item.animate([
        {transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) scale(${before.width / after.width}, ${before.height / after.height})`},
        {transformOrigin: '0 0', transform: 'none'}
    ], {
        duration: lifted ? 230 : 190,
        easing: lifted ? 'cubic-bezier(.2,1.22,.32,1)' : 'cubic-bezier(.2,.82,.24,1)'
    })
    moving.set(item, animation)
    const cleanup = () => {
        if (moving.get(item) !== animation) return
        moving.delete(item)
        delete item.dataset.widgetMotion
    }
    void animation.finished.then(cleanup, cleanup)
}

// Hold the grip in the cell, then let it stretch a little before the next snap.
function pull(distance: number) {
    return Math.sign(distance) * Math.min(48, Math.max(0, Math.abs(distance) - 16) * .44)
}

function gridTarget(cells: DOMRect[], current: number, x: number, y: number) {
    // Use the original rows throughout the gesture. A reflow must not move the
    // crossing point back under the pointer when two cards have different heights.
    let row = cells[current].top
    for (const cell of cells) {
        if (Math.abs(y - cell.top) + 16 < Math.abs(y - row)) row = cell.top
    }
    let best = current, distance = Infinity
    cells.forEach((cell, index) => {
        if (Math.abs(cell.top - row) > 1) return
        const score = Math.abs(x - cell.left - cell.width / 2) - (index === current ? 16 : 0)
        if (score < distance) {
            distance = score
            best = index
        }
    })
    return best
}

export function dragWidget(start: ReactPointerEvent<HTMLButtonElement>, drop: (index: number) => void,
                           preview?: (index: number) => void) {
    if (!start.isPrimary || start.button !== 0) return
    const handle: HTMLButtonElement = start.currentTarget
    const source = handle.closest<HTMLElement>('[data-widget-item]')
    const parent = source?.parentElement
    const viewportElement = source?.closest<HTMLElement>('.main-content, .widget-sheet')
    if (!source || !parent || !viewportElement || parent.querySelector('.is-dragging')) return
    const item = source, list = parent, scroller = viewportElement
    const items = [...list.querySelectorAll<HTMLElement>(':scope > [data-widget-item]')]
    const from = items.indexOf(item)
    if (from < 0) return
    const startScroll = scroller.scrollTop
    const sheet = scroller.matches('.widget-sheet')
    const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const controller = new AbortController()
    const options = {signal: controller.signal}
    let x = start.clientX, y = start.clientY, frame = 0, target = from, active = false
    let cells: DOMRect[]
    let previousTime = 0

    function rearrange(change: () => void) {
        const positions = animate && item.isConnected ? items.map(node => node.getBoundingClientRect()) : []
        for (const node of items) moving.get(node)?.cancel()
        change()
        positions.forEach((rect, index) => settle(items[index], rect, index === from))
    }

    function update(time = 0) {
        frame = 0
        if (!item.isConnected) return finish()
        const viewport = scroller.getBoundingClientRect()
        const top = sheet ? scroller.querySelector('header')!.getBoundingClientRect().bottom : viewport.top
        const bottom = sheet ? viewport.bottom : document.querySelector('.dashboard-edit-dock')?.getBoundingClientRect().top ?? viewport.bottom
        const edge = y < top + 56 ? y - top - 56 : Math.max(0, y - bottom + 56)
        const previous = scroller.scrollTop
        if (edge && time) {
            const dt = clamp(time - previousTime, 0, 32)
            const speed = Math.min(1, Math.abs(edge) / 56)
            scroller.scrollTop += Math.sign(edge) * Math.max(1, dt * .65 * speed * speed)
        }
        previousTime = time
        if (previous !== scroller.scrollTop) frame = requestAnimationFrame(update)

        const scroll = scroller.scrollTop - startScroll
        const origin = cells[from]
        const rowY = clamp(y - start.clientY + origin.top, top + 6, bottom - 24) + scroll
        if (preview) {
            const centerX = origin.left + origin.width / 2 + x - start.clientX
            const next = gridTarget(cells, target, centerX, rowY)
            const cell = cells[next]
            const position = () => {
                const dx = clamp(pull(centerX - cell.left - cell.width / 2),
                    -item.offsetLeft, Math.max(0, list.clientWidth - item.offsetLeft - item.offsetWidth))
                const dy = pull(rowY - cell.top)
                item.style.translate = `${dx}px ${dy}px`
            }
            if (next === target) return position()
            target = next
            rearrange(() => {
                preview(next)
                position()
            })
            return
        }

        const dy = Math.min(rowY - origin.top, cells.at(-1)!.bottom - origin.bottom)
        item.style.translate = `0px ${dy}px`
        const next = cells.reduce((best, rect, index) =>
            Math.abs(rowY - rect.top) < Math.abs(rowY - cells[best].top) ? index : best, target)
        if (next !== target) {
            items[target].removeAttribute('data-insert')
            target = next
            if (target !== from) items[target].dataset.insert = target < from ? 'before' : 'after'
        }
    }

    function finish(event?: PointerEvent) {
        if (controller.signal.aborted || (event && event.pointerId !== start.pointerId)) return
        cancelAnimationFrame(frame)
        const commit = event?.type === 'pointerup' && item.isConnected
        if (commit && active) {
            x = event.clientX
            y = event.clientY
            update()
        }
        controller.abort()
        if (handle.hasPointerCapture(start.pointerId)) handle.releasePointerCapture(start.pointerId)
        if (!active) return
        rearrange(() => {
            item.style.removeProperty('translate')
            item.classList.remove('is-dragging')
            items[target].removeAttribute('data-insert')
            if (target !== from) {
                if (commit) drop(target)
                else preview?.(from)
            }
        })
    }

    handle.setPointerCapture(start.pointerId)
    handle.addEventListener('pointermove', event => {
        if (event.pointerId !== start.pointerId) return
        x = event.clientX
        y = event.clientY
        if (!active) {
            if (Math.hypot(x - start.clientX, y - start.clientY) < 5) return
            active = true
            for (const node of items) moving.get(node)?.cancel()
            cells = items.map(node => node.getBoundingClientRect())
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
}
