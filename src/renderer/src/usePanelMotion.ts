import {useLayoutEffect, useRef, useState} from 'react'

type Motion = 'left' | 'right' | 'bottom' | 'menu' | 'expand' | 'fade'

function keyframes(panel: HTMLElement, motion: Motion): [Keyframe, Keyframe] {
    const outside: Keyframe = {opacity: 0}
    const inside: Keyframe = {opacity: 1}
    if (motion === 'expand') {
        const style = getComputedStyle(panel)
        outside.clipPath = 'inset(0 0 100% 0)'
        outside.marginBottom = -(panel.offsetHeight + parseFloat(style.marginTop)) + 'px'
        Object.assign(inside, {marginBottom: style.marginBottom, clipPath: 'inset(0)'})
    } else if (motion === 'left' || motion === 'right') {
        const left = motion === 'left'
        if (getComputedStyle(panel).position === 'absolute') {
            outside.transform = left ? 'translateX(-100%)' : 'translateX(100%)'
            inside.transform = 'none'
        } else {
            const margin = left ? 'marginLeft' : 'marginRight'
            const gap = parseFloat(getComputedStyle(panel.parentElement!).columnGap) || 0
            outside[margin] = -(panel.offsetWidth + gap) + 'px'
            inside[margin] = '0px'
        }
    } else if (motion !== 'fade') {
        outside.transform = motion === 'bottom' ? 'translateY(100%)' : 'translateY(-5px)'
        inside.transform = 'none'
    }
    return [outside, inside]
}

export function usePanelMotion<T, E extends HTMLElement = HTMLButtonElement>(
    active: T | null, motion: Motion | ((value: T) => Motion), selector?: string
) {
    const [retained, setRetained] = useState<T | null>(null)
    const ref = useRef<E | null>(null)
    const running = useRef<Animation[]>([])
    const shown = active ?? retained
    const kind = shown === null ? null : typeof motion === 'function' ? motion(shown) : motion

    useLayoutEffect(() => {
        const anchor = ref.current
        const panel = selector ? anchor?.parentElement?.querySelector<HTMLElement>(selector) : anchor
        const closing = active === null
        const previous = running.current
        running.current = []
        if (!kind || !anchor || !panel || !panel.animate || !panel.getClientRects().length ||
            (selector && !anchor.getClientRects().length && panel.matches('.mailbox-sidebar')) ||
            window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            previous.forEach(animation => animation.cancel())
            setRetained(active)
            return
        }

        const reversing = previous[0]?.id === 'panel-' + kind
        const style = getComputedStyle(panel)
        const snapshot = reversing ? {
            opacity: style.opacity, transform: style.transform, clipPath: style.clipPath,
            marginBottom: style.marginBottom, marginLeft: style.marginLeft, marginRight: style.marginRight
        } : null
        const shadeOpacity = previous.length ? Number(getComputedStyle(anchor).opacity) : closing ? 1 : 0
        previous.forEach(animation => animation.cancel())
        const [outside, inside] = keyframes(panel, kind)
        const start = snapshot ?? (closing ? inside : outside)
        const end = closing ? outside : inside

        const drawer = kind === 'left' || kind === 'right' || kind === 'bottom'
        const options: KeyframeAnimationOptions = {
            duration: drawer ? (closing ? 200 : 280) : (closing ? 150 : 190),
            easing: closing ? 'cubic-bezier(.32,0,.58,1)' : 'cubic-bezier(.22,.75,.25,1)',
            fill: 'both'
        }
        const slide = panel.animate([start, end], {...options, id: 'panel-' + kind})
        const animations = [slide]
        if (selector && anchor.getClientRects().length) {
            animations.push(anchor.animate([{opacity: shadeOpacity}, {opacity: closing ? 0 : 1}], options))
        }
        running.current = animations
        if (!closing) setRetained(active)
        let interrupted = false
        const finish = () => {
            if (interrupted) return
            if (closing) setRetained(null)
            else {
                animations.forEach(animation => animation.cancel())
                running.current = []
            }
        }
        void slide.finished.then(finish, finish)
        return () => { interrupted = true }
    }, [active, kind, selector])

    return {shown, ref}
}

export function useDisclosure<E extends HTMLElement = HTMLDivElement>(open: boolean, kind: Motion = 'expand') {
    const {shown, ref} = usePanelMotion<boolean, E>(open ? true : null, kind)
    return {shown, props: {ref, inert: !open, 'data-disclosure': ''}}
}
