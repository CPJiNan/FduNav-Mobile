import {dismissPanel} from './dialog-motion'
import {useLayoutEffect, useRef} from 'react'
import {createPortal, flushSync} from 'react-dom'
import {
    bannerHeights,
    nearestSize,
    rowMinimum,
    type SizeTarget,
    type WidgetSize,
    widgetSizes
} from '../../shared/dashboard-layout'
import {widgetNames} from './widgetNames'
import {Icon} from './Icon'
import './styles/widget-size.css'

type ResizeDrag = {
    node: HTMLElement
    pointer: number
    x: number
    y: number
    left: boolean
    pitch: number
    gap: number
    height: number
    target?: WidgetSize
}

function label(id: SizeTarget, size: WidgetSize) {
    return id === 'banner' ? bannerHeights[size.rows - 1] + ' px' : size.columns + ' × ' + size.rows
}

function snap(value: number) {
    const base = Math.floor(value)
    const t = Math.max(0, Math.min(1, (value - base - .2) / .6))
    return base + t * t * (3 - 2 * t)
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
    items.forEach((item, index) => {
        const from = before[index]
        const to = item.getBoundingClientRect()
        const dx = from.left - to.left, dy = from.top - to.top
        if (!to.width || !to.height || (!dx && !dy && from.width === to.width && from.height === to.height)) return
        item.animate([
            {
                transformOrigin: '0 0',
                transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`
            },
            {transformOrigin: '0 0', transform: 'none'}
        ], {duration: 320, easing: item === node ? 'cubic-bezier(.2, 1.32, .34, 1)' : 'cubic-bezier(.2, .85, .3, 1)'})
    })
}

export function SizeHandle({id, size, save}: { id: SizeTarget; size: WidgetSize; save: (size: WidgetSize) => void }) {
    const name = id === 'banner' ? '首页背景' : widgetNames[id]
    const dialog = useRef<HTMLDialogElement>(null)
    const handle = useRef<HTMLButtonElement>(null)
    const drag = useRef<ResizeDrag | null>(null)
    const dismiss = () => void dismissPanel(dialog.current, () => {
    })
    const skipClick = useRef(false)
    const choices = widgetSizes[id]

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
        const {node, pitch, gap} = current
        const dx = id === 'banner' ? 0 : (x - current.x) * (current.left ? -1 : 1)
        const dy = y - current.y
        if (!current.target && Math.max(Math.abs(dx), Math.abs(dy)) < 5) return
        skipClick.current = true
        let target: WidgetSize
        let height: number
        if (id === 'banner') {
            height = Math.max(bannerHeights[0], Math.min(bannerHeights[2], current.height + dy))
            const i = height < bannerHeights[1] ? 0 : 1
            const step = bannerHeights[i + 1] - bannerHeights[i]
            const fraction = (height - bannerHeights[i]) / step
            target = choices[i + Math.round(fraction)]
            height = bannerHeights[i] + step * snap(fraction)
        } else {
            const columns = Math.max(1, Math.min(2, size.columns + dx / pitch))
            const rows = Math.max(choices[0].rows, Math.min(choices.at(-1)!.rows, size.rows + dy / (rowMinimum + gap)))
            target = nearestSize(id, columns, rows)
            const width = snap(columns) * pitch - gap
            node.style.setProperty('--drag-width', width + 'px')
            height = current.height + (snap(rows) - size.rows) * (rowMinimum + gap)
        }
        node.style.setProperty('--drag-height', height + 'px')
        node.dataset.resizing = label(id, target)
        current.target = target
    }

    function finish(pointer: number, release?: { clientX: number; clientY: number }) {
        const current = drag.current
        if (!current || current.pointer !== pointer) return
        drag.current = null
        if (release) preview(current, release.clientX, release.clientY)
        const target = current.target
        if (!target) return
        settle(current.node, () => {
            if (release && (target.rows !== size.rows || target.columns !== size.columns)) save(target)
        })
    }

    return <>
        <button ref={handle} className="widget-size-handle" type="button" aria-label={'调整' + name + '尺寸'}
                aria-haspopup="dialog"
                onPointerDown={event => {
                    if (!event.isPrimary || event.button !== 0) return
                    const node = event.currentTarget.parentElement!
                    const grid = node.parentElement!
                    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0
                    skipClick.current = false
                    drag.current = {
                        node,
                        pointer: event.pointerId,
                        x: event.clientX,
                        y: event.clientY,
                        left: event.currentTarget.hasAttribute('data-left'),
                        pitch: (grid.getBoundingClientRect().width + gap) / 2,
                        gap,
                        height: node.getBoundingClientRect().height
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
            <header><strong>{name}尺寸</strong>
                <button type="button" className="icon-button" aria-label="关闭尺寸设置"
                        onClick={dismiss}><Icon name="close"/></button>
            </header>
            <div className="size-choices">
                {choices.map(option => <button key={label(id, option)} type="button"
                                               aria-pressed={size.columns === option.columns && size.rows === option.rows}
                                               onClick={() => void dismissPanel(dialog.current, () => save(option))}>
                    <span aria-hidden="true" style={{width: option.columns * 14, height: option.rows * 10}}/>
                    {label(id, option)}
                </button>)}
            </div>
        </dialog>, document.body)}
    </>
}
