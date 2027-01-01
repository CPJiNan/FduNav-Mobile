import {dismissPanel} from './dialog-motion'
import {useLayoutEffect, useRef, useState} from 'react'
import {createPortal, flushSync} from 'react-dom'
import {
    nearestSize, rowMinimum, tabletMaxSize, tabletMinHeight, tabletMinWidth, type WidgetId, type WidgetSize, widgetSizes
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
    width: number
    target?: WidgetSize
}

function label(size: WidgetSize) {
    return size.columns + ' × ' + size.rows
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

export function animateResize(node: HTMLElement, commit: () => void) {
    const animate = !matchMedia('(prefers-reduced-motion: reduce)').matches
    const items = animate ? [...node.closest('.dashboard-page')!.querySelectorAll<HTMLElement>('.dashboard-widget')] : []
    const before = items.map(item => item.getBoundingClientRect())
    clearPreview(node)
    flushSync(commit)
    items.forEach((item, index) => {
        if (!item.isConnected) return
        const from = before[index]
        const to = item.getBoundingClientRect()
        const dx = from.left - to.left, dy = from.top - to.top
        if (!to.width || !to.height || (!dx && !dy && from.width === to.width && from.height === to.height)) return
        item.dataset.widgetMotion = 'resizing'
        const animation = item.animate([
            {
                transformOrigin: '0 0',
                transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`
            },
            {transformOrigin: '0 0', transform: 'none'}
        ], {duration: 320, easing: item === node ? 'cubic-bezier(.2, 1.32, .34, 1)' : 'cubic-bezier(.2, .85, .3, 1)'})
        const finish = () => {
            if (item.dataset.widgetMotion === 'resizing') delete item.dataset.widgetMotion
        }
        void animation.finished.then(finish, finish)
    })
}

export function SizeHandle({id, size, save, tablet, customized}: {
    id: WidgetId
    size: WidgetSize
    tablet: boolean
    customized: boolean
    save: (size?: WidgetSize) => void
}) {
    const [dimensions, setDimensions] = useState({width: '', height: ''})
    const name = widgetNames[id]
    const dialog = useRef<HTMLDialogElement>(null)
    const handle = useRef<HTMLButtonElement>(null)
    const drag = useRef<ResizeDrag | null>(null)
    const dismiss = () => void dismissPanel(dialog.current, () => {})
    const skipClick = useRef(false)
    const [widthLimit, setWidthLimit] = useState(tabletMaxSize)
    const choices = widgetSizes[id]
    const apply = (next?: WidgetSize) => void dismissPanel(dialog.current, () => {
        const node = handle.current?.parentElement
        if (node) animateResize(node, () => save(next))
    })

    useLayoutEffect(() => {
        const button = handle.current!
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
        const dx = (x - current.x) * (current.left ? -1 : 1)
        const dy = y - current.y
        if (!current.target && Math.max(Math.abs(dx), Math.abs(dy)) < 5) return
        skipClick.current = true
        if (tablet) {
            const available = Math.min(tabletMaxSize, Math.floor(2 * pitch - gap))
            const width = Math.min(available, Math.max(tabletMinWidth, Math.round(current.width + dx)))
            const height = Math.min(tabletMaxSize, Math.max(tabletMinHeight, Math.round(current.height + dy)))
            current.target = {...size, tablet: {width, height}}
            node.style.setProperty('--drag-width', width + 'px')
            node.style.setProperty('--drag-height', height + 'px')
            node.dataset.resizing = width + ' × ' + height + ' px'
            return
        }
        const columns = Math.max(1, Math.min(2, size.columns + dx / pitch))
        const rows = Math.max(choices[0].rows, Math.min(choices.at(-1)!.rows, size.rows + dy / (rowMinimum + gap)))
        const target = nearestSize(id, columns, rows)
        const width = snap(columns) * pitch - gap
        const height = current.height + (snap(rows) - size.rows) * (rowMinimum + gap)
        node.style.setProperty('--drag-width', width + 'px')
        node.style.setProperty('--drag-height', height + 'px')
        node.dataset.resizing = label(target)
        current.target = target
    }

    function finish(pointer: number, release?: { clientX: number; clientY: number }) {
        const current = drag.current
        if (!current || current.pointer !== pointer) return
        drag.current = null
        if (release) preview(current, release.clientX, release.clientY)
        const target = current.target
        if (!target) return
        animateResize(current.node, () => {
            if (release && (target.tablet || target.rows !== size.rows || target.columns !== size.columns)) save(target)
        })
    }

    return <>
        <button ref={handle} className="widget-size-handle" type="button" aria-label={'调整' + name + '尺寸'}
                title={tablet ? '拖动调节宽高，点按设置尺寸' : '拖动或点按选择尺寸'}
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
                        width: node.offsetWidth,
                        height: node.offsetHeight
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
                    const node = event.currentTarget.parentElement!
                    setWidthLimit(Math.min(tabletMaxSize, node.parentElement!.clientWidth))
                    setDimensions({width: String(node.offsetWidth), height: String(node.offsetHeight)})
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
                {choices.map(option => <button key={label(option)} type="button"
                                               aria-pressed={customized && !(tablet && size.tablet) && size.columns === option.columns && size.rows === option.rows}
                                               onClick={() => apply(option)}>
                    <span aria-hidden="true" style={{width: option.columns * 14, height: option.rows * 10}}/>
                    {label(option)}
                </button>)}
            </div>
            {tablet && <form className="size-custom" onSubmit={event => {
                event.preventDefault()
                apply({...size, tablet: {width: Number(dimensions.width), height: Number(dimensions.height)}})
            }}>
                <label>宽度（px）<input type="number" inputMode="numeric" required min={tabletMinWidth}
                    max={widthLimit}
                    value={dimensions.width} onChange={event => setDimensions({...dimensions, width: event.target.value})}/></label>
                <label>高度（px）<input type="number" inputMode="numeric" required min={tabletMinHeight}
                    max={tabletMaxSize} value={dimensions.height}
                    onChange={event => setDimensions({...dimensions, height: event.target.value})}/></label>
                <button type="submit" className="primary-button">应用</button>
            </form>}
            <button type="button" className="size-auto" disabled={!customized} onClick={() => apply()}>恢复自适应</button>
        </dialog>, document.body)}
    </>
}
