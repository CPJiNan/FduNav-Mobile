export const defaultLayout = ['agenda', 'todos', 'card', 'library', 'news', 'mail', 'weather'] as const
export type WidgetId = typeof defaultLayout[number]
export type SizeTarget = WidgetId | 'banner'
export type WidgetSize = {height?: number; width?: 'half' | 'full'}
export type DashboardLayout = {order: WidgetId[]; sizes: Partial<Record<SizeTarget, WidgetSize>>}

export const heightSteps: Record<SizeTarget, readonly number[]> = {
    agenda: [156, 252, 396],
    todos: [144, 204, 276],
    card: [144, 204],
    library: [144, 252, 348],
    news: [156, 252, 348],
    mail: [156, 252, 348],
    weather: [300, 420, 492],
    banner: [156, 216, 300]
}

export function nearestStep(value: number, steps: readonly number[]) {
    return steps.reduce((best, step) => Math.abs(step - value) < Math.abs(best - value) ? step : best)
}

export function gridWidths(width: number, gap: number) {
    return [(width - gap) / 2, width] as const
}

// Only the renderer reading an old layout knows the actual grid dimensions.
// Writes without a grid must already use the supported sizes.
export function readDashboardLayout(input: unknown, grid?: {width: number; gap: number}): DashboardLayout | null {
    const value = Array.isArray(input) ? {order: input, sizes: {}} : input
    if (!value || typeof value !== 'object' || !('order' in value) || !('sizes' in value)) return null
    const {order, sizes} = value
    if (!Array.isArray(order) || !order.every(id => defaultLayout.includes(id)) ||
        new Set(order).size !== order.length || !sizes || typeof sizes !== 'object' || Array.isArray(sizes)) return null
    const result: DashboardLayout = {order, sizes: {}}
    for (const [key, size] of Object.entries(sizes)) {
        if (key !== 'banner' && !defaultLayout.some(id => id === key)) return null
        if (!size || typeof size !== 'object' || Array.isArray(size)) return null
        const id = key as SizeTarget
        let {width, height} = size
        if (width !== undefined && id === 'banner') return null
        if (width !== undefined && width !== 'half' && width !== 'full') {
            const min = id === 'card' || id === 'library' ? 148 : 280
            if (!grid || !Number.isInteger(width) || width < min || width > 4096) return null
            const steps = gridWidths(grid.width, grid.gap)
            width = nearestStep(width, steps) === steps[0] ? 'half' : 'full'
        }
        if (height !== undefined && !heightSteps[id].includes(height)) {
            if (!grid || !Number.isInteger(height) || height < (id === 'banner' ? 144 : 96) || height > 4096) return null
            height = nearestStep(height, heightSteps[id])
        }
        result.sizes[id] = {width, height}
    }
    return result
}
