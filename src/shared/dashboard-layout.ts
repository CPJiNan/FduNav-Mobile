export const defaultLayout = ['agenda', 'todos', 'card', 'library', 'news', 'mail', 'weather'] as const
export type WidgetId = typeof defaultLayout[number]
export type SizeTarget = WidgetId | 'banner'
export type WidgetSize = {columns: 1 | 2; rows: 1 | 2 | 3}
export type DashboardLayout = {order: WidgetId[]; sizes: Partial<Record<SizeTarget, WidgetSize>>}

const single = {columns: 1, rows: 1} as const
const wide = {columns: 2, rows: 1} as const
const tall = {columns: 1, rows: 2} as const
const double = {columns: 2, rows: 2} as const
const column = {columns: 1, rows: 3} as const
const large = {columns: 2, rows: 3} as const

export const widgetSizes: Record<SizeTarget, readonly WidgetSize[]> = {
    agenda: [single, wide, tall, double, column, large],
    todos: [single, wide, tall, double],
    card: [single, wide],
    library: [single, wide, tall],
    news: [wide, tall, double, column, large],
    mail: [wide, tall, double, column, large],
    weather: [double, column, large],
    banner: [wide, double, large]
}

export const rowMinimum = 144
export const bannerHeights = [156, 216, 300] as const

export function nearestSize(id: SizeTarget, columns: number, rows: number) {
    const distance = (size: WidgetSize) => (size.columns - columns) ** 2 + (size.rows - rows) ** 2
    return widgetSizes[id].reduce((best, size) => distance(size) < distance(best) ? size : best)
}

const defaults: Record<SizeTarget, WidgetSize> = {
    banner: wide, card: wide, library: wide, todos: wide, news: double, mail: double, weather: large, agenda: double
}

function fitColumn(id: SizeTarget, columns: number, rows: number) {
    return widgetSizes[id].filter(size => size.columns === columns)
        .reduce((best, size) => Math.abs(size.rows - rows) < Math.abs(best.rows - rows) ? size : best)
}

// Defaults follow the available width. Explicit spans stay fixed across rotations.
export function dashboardSizes({order, sizes}: DashboardLayout, wideScreen: boolean, agendaCount: number) {
    const result: Record<SizeTarget, WidgetSize> = {
        ...defaults,
        agenda: agendaCount > 4 ? large : agendaCount > 1 ? double : wide,
        ...sizes
    }
    const metric = (id: WidgetId) => id === 'card' || id === 'library'
    for (let i = 0; i + 1 < order.length; i++) {
        const first = order[i], second = order[i + 1]
        if (sizes[first]?.columns === 2 || sizes[second]?.columns === 2) continue
        // Keep the balance and occupancy cards together when either is resized.
        const next = order[i + 2]
        if (!sizes[first] && metric(second) && metric(next) && sizes[next]?.columns !== 2) continue
        if (!sizes[first] && !sizes[second]) {
            const pair = metric(first) && metric(second)
            if (!pair && (!wideScreen || first === 'weather' || second === 'weather')) continue
            // Keep adjacent automatic cards level so the next pair starts on a fresh row.
            const common = widgetSizes[first].filter(size => size.columns === 1 &&
                widgetSizes[second].some(other => other.columns === 1 && other.rows === size.rows))
            if (!common.length) continue
            const rows = Math.max(result[first].rows, result[second].rows)
            result[first] = result[second] = common.find(size => size.rows >= rows) ?? common.at(-1)!
        } else if (!sizes[first]) {
            result[first] = fitColumn(first, 1, result[second].rows)
        } else if (!sizes[second]) {
            result[second] = fitColumn(second, 1, result[first].rows)
        }
        i++
    }
    return result
}

function nearestStep(value: number, steps: readonly number[]) {
    return steps.reduce((best, step) => Math.abs(step - value) < Math.abs(best - value) ? step : best)
}

// Old installs saved either pixel bounds or a width preset and a pixel height.
// Only the renderer can resolve these against the current screen. New writes
// must contain a supported pair of spans.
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
        if ('columns' in size || 'rows' in size) {
            const match = widgetSizes[id].find(s => s.columns === size.columns && s.rows === size.rows)
            if (!match || 'width' in size || 'height' in size) return null
            result.sizes[id] = match
            continue
        }
        if (!grid) return null
        const {width, height} = size
        if (width === undefined && height === undefined) continue
        if (width !== undefined && id === 'banner') return null
        let columns = id === 'card' || id === 'library' ? 1 : 2
        if (width === 'half' || width === 'full') columns = width === 'half' ? 1 : 2
        else if (width !== undefined) {
            if (!Number.isInteger(width) || width < (columns === 1 ? 148 : 280) || width > 4096) return null
            const half = (grid.width - grid.gap) / 2
            columns = nearestStep(width, [half, grid.width]) === half ? 1 : 2
        }
        if (height !== undefined && (!Number.isInteger(height) || height < (id === 'banner' ? 144 : 96) || height > 4096)) return null
        const steps: readonly number[] = id === 'banner' ? bannerHeights : [rowMinimum, 2 * rowMinimum + grid.gap, 3 * rowMinimum + 2 * grid.gap]
        const rows = height === undefined ? defaults[id].rows : steps.indexOf(nearestStep(height, steps)) + 1
        result.sizes[id] = fitColumn(id, columns, rows)
    }
    return result
}
