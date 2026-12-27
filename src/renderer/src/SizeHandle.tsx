import {dismissPanel} from './dialog-motion'
import {useLayoutEffect, useRef, useState} from 'react'
import {createPortal, flushSync} from 'react-dom'
import {gridWidths, heightSteps, nearestStep, type SizeTarget, type WidgetSize} from '../../shared/dashboard-layout'
import {widgetNames} from './widgetNames'
import {Icon} from './Icon'
import './styles/widget-size.css'

const widthLabels = {half: '一格', full: '两格'}
const heightLabels = ['紧凑', '标准', '加高']

type ResizeDrag = {
    node: HTMLElement
    pointer: number
    x: number
    y: number
    left: boolean
    width: number
    height: number
    widths: readonly number[]
    heights: readonly number[]
    target?: WidgetSize
}

// Ease the edge towards a nearby stop without moving the midpoint between stops.
function previewLength(value: number, stop: number) {
    const distance = value - stop
    const pull = Math.max(0, 1 - Math.abs(distance) / 28)
    return (value - distance * pull * pull) + 'px'
}

function clearPreview(node: HTMLElement) {
    delete node.dataset.resizing
    node.style.removeProperty('--drag-width')
    node.style.removeProperty('--drag-height')
}

function settle(node: HTMLElement, commit: () => void) {
    const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches
    const items = animate ? [...node.closest('.dashboard-page')!.querySelectorAll<HTMLElement>('.dashboard-header, .dashboard-widget')] : []
    const before = items.map(item => item.getBoundingClientRect())
    clearPreview(node)
    flushSync(commit)
    // Animate from the last preview to the real grid cells, including displaced neighbours.
    items.forEach((item, index) => {
        const from = before[index]
        const to = item.getBoundingClientRect()
        const dx = from.left - to.left, dy = from.top - to.top
        if (!to.width || !to.height || (!dx && !dy && from.width === to.width && from.height === to.height)) return
        item.animate([
            {transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`},
            {transformOrigin: '0 0', transform: 'none'}
        ], {duration: 320, easing: item === node ? 'cubic-bezier(.2, 1.32, .34, 1)' : 'cubic-bezier(.2, .85, .3, 1)'})
    })
}

export function SizeHandle({id, size, save}: {id: SizeTarget; size?: WidgetSize; save: (size: WidgetSize) => void}) {
    const name = id === 'banner' ? '首页背景' : widgetNames[id]
    const dialog = useRef<HTMLDialogElement>(null)
    const handle = useRef<HTMLButtonElement>(null)
    const drag = useRef<ResizeDrag | null>(null)
    const [choice, setChoice] = useState<WidgetSize>({})
    const dismiss = () => void dismissPanel(dialog.current, () => {})
    const skipClick = useRef(false)
    const steps = heightSteps[id]

    // A right-hand card needs an inward-facing grip to expand on a phone.
    useLayoutEffect(() => {
        const button = handle.current!
        if (id === 'banner') return
        const node = button.parentElement!
        const grid = node.parentElement!
        const position = () => {
            if (drag.current) return
            button.toggleAttribute('data-left', node.offsetLeft > grid.clientWidth / 3)
        }
        position()
        const observer = new ResizeObserver(position)
        observer.observe(grid)
        return () => observer.disconnect()
    })

    useLayoutEffect(() => () => {
        if (drag.current) clearPreview(drag.current.node)
    }, [])

    function preview(current: ResizeDrag, x: number, y: number) {
        const {node, widths, heights} = current
        const dx = id === 'banner' ? 0 : (x - current.x) * (current.left ? -1 : 1)
        const dy = y - current.y
        if (!current.target && Math.max(Math.abs(dx), Math.abs(dy)) < 5) return
        skipClick.current = true
        const target = {...size}
        const height = Math.max(Math.min(...heights), Math.min(Math.max(...heights), current.height + dy))
        const row = nearestStep(height, heights)
        if (row !== current.height) target.height = row
        node.style.setProperty('--drag-height', previewLength(height, row))
        let label = target.height ? heightLabels[steps.indexOf(target.height)] : '自动'
        if (id !== 'banner') {
            const width = Math.max(widths[0], Math.min(widths[1], current.width + dx))
            const snapped = nearestStep(width, widths)
            const column = snapped === widths[0] ? 'half' : 'full'
            if (nearestStep(current.width, widths) !== snapped) target.width = column
            node.style.setProperty('--drag-width', previewLength(width, snapped))
            label = widthLabels[column] + ' ' + label
        }
        node.dataset.resizing = label
        current.target = target
    }

    function finish(pointer: number, release?: {clientX: number; clientY: number}) {
        const current = drag.current
        if (!current || current.pointer !== pointer) return
        drag.current = null
        if (release) preview(current, release.clientX, release.clientY)
        const target = current.target
        if (!target) return
        settle(current.node, () => { if (release) save(target) })
    }

    return <>
        <button ref={handle} className="widget-size-handle" type="button" aria-label={'调整' + name + '尺寸'}
                title={id === 'banner' ? '拖动调高，点按选择高度' : '拖动调整宽高，点按选择尺寸'} aria-haspopup="dialog"
                onPointerDown={event => {
                    if (!event.isPrimary || event.button !== 0) return
                    const node = event.currentTarget.parentElement!
                    const grid = node.parentElement!
                    skipClick.current = false
                    drag.current = {
                        node, pointer: event.pointerId, x: event.clientX, y: event.clientY,
                        left: event.currentTarget.hasAttribute('data-left'),
                        width: node.offsetWidth, height: node.offsetHeight,
                        widths: gridWidths(grid.clientWidth, parseFloat(getComputedStyle(grid).columnGap)),
                        heights: size?.height ? steps : [node.offsetHeight, ...steps]
                    }
                    event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerMove={event => {
                    const current = drag.current
                    if (current?.pointer === event.pointerId) preview(current, event.clientX, event.clientY)
                }}
                onPointerUp={event => finish(event.pointerId, event)}
                onLostPointerCapture={event => finish(event.pointerId)}
                onPointerCancel={event => finish(event.pointerId)}
                onClick={event => {
                    if (event.detail && skipClick.current) return
                    setChoice(size ?? {})
                    dialog.current?.showModal()
                }}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none"
                 stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M3 13 13 3M9 13 13 9"/>
            </svg>
        </button>
        {createPortal(<dialog className="size-sheet calendar-dialog" ref={dialog} aria-label={name + '尺寸'}
                onCancel={event => {
                    event.preventDefault()
                    dismiss()
                }}
                onClick={event => {
                    if (event.target !== dialog.current) return
                    const box = event.currentTarget.getBoundingClientRect()
                    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
                        dismiss()
                }}>
            <form onSubmit={event => {
                event.preventDefault()
                save(choice)
                dismiss()
            }}>
                <header><strong>{name}尺寸</strong>
                    <button type="button" className="icon-button" aria-label="关闭尺寸设置"
                            onClick={() => dismiss()}><Icon name="close"/></button>
                </header>
                {id !== 'banner' && <div>
                    <span>宽度</span>
                    <div className="size-choices" role="group" aria-label="宽度">
                        {([undefined, 'half', 'full'] as const).map(width =>
                            <button key={width ?? 'auto'} type="button" aria-pressed={choice.width === width}
                                    onClick={() => setChoice({...choice, width})}>{width ? widthLabels[width] : '自动'}</button>)}
                    </div>
                </div>}
                <div>
                    <span>高度</span>
                    <div className="size-choices" role="group" aria-label="高度">
                        {[undefined, ...steps].map((height, index) =>
                            <button key={height ?? 'auto'} type="button" aria-pressed={choice.height === height}
                                    onClick={() => setChoice({...choice, height})}>{height ? heightLabels[index - 1] : '自动'}</button>)}
                    </div>
                </div>
                <footer>
                    <button type="button" className="secondary-button" onClick={() => setChoice({})}>恢复自动</button>
                    <button className="primary-button" type="submit">应用</button>
                </footer>
            </form>
        </dialog>, document.body)}
    </>
}
