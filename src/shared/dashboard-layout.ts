export const defaultLayout = ['agenda', 'todos', 'news', 'mail', 'weather', 'library', 'card'] as const
export type WidgetId = typeof defaultLayout[number]
export type WidgetSize = {
    columns: 1 | 2
    rows: 1 | 2 | 3
    tablet?: { width: number; height: number }
}
export const tabletGridWidth = 640
export const tabletMinWidth = 240
export const tabletMinHeight = 112
export const tabletMaxSize = 4096
export type DashboardLayout = { order: WidgetId[]; sizes: Partial<Record<WidgetId, WidgetSize>> }

const single = {columns: 1, rows: 1} as const
const wide = {columns: 2, rows: 1} as const
const tall = {columns: 1, rows: 2} as const
const double = {columns: 2, rows: 2} as const
const column = {columns: 1, rows: 3} as const
const large = {columns: 2, rows: 3} as const

export const widgetSizes: Record<WidgetId, readonly WidgetSize[]> = {
    agenda: [single, wide, tall, double, column, large],
    todos: [single, wide, tall, double],
    card: [single, wide],
    library: [single, wide, tall],
    news: [wide, tall, double, column, large],
    mail: [wide, tall, double, column, large],
    weather: [double, column, large]
}

export const rowMinimum = 144

export function nearestSize(id: WidgetId, columns: number, rows: number) {
    const distance = (size: WidgetSize) => (size.columns - columns) ** 2 + (size.rows - rows) ** 2
    return widgetSizes[id].reduce((best, size) => distance(size) < distance(best) ? size : best)
}

const defaults: Record<WidgetId, WidgetSize> = {
    card: wide, library: wide, todos: wide, news: double, mail: double, weather: large, agenda: double
}

function fitColumn(id: WidgetId, columns: number, rows: number) {
    return widgetSizes[id].filter(size => size.columns === columns)
        .reduce((best, size) => Math.abs(size.rows - rows) < Math.abs(best.rows - rows) ? size : best)
}

export function dashboardSizes({order, sizes}: DashboardLayout, wideScreen: boolean) {
    const result: Record<WidgetId, WidgetSize> = {
        ...defaults,
        ...sizes
    }
    const metric = (id: WidgetId) => id === 'card' || id === 'library'
    for (let i = 0; i + 1 < order.length; i++) {
        const first = order[i], second = order[i + 1]
        if (sizes[first]?.columns === 2 || sizes[second]?.columns === 2) continue
        const next = order[i + 2]
        if (!sizes[first] && metric(second) && metric(next) && sizes[next]?.columns !== 2) continue
        if (!sizes[first] && !sizes[second]) {
            const pair = metric(first) && metric(second)
            if (!pair && (!wideScreen || first === 'agenda' || second === 'agenda' ||
                first === 'weather' || second === 'weather')) continue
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

export function readDashboardLayout(input: unknown, grid?: { width: number; gap: number }): DashboardLayout | null {
    const value = Array.isArray(input) ? {order: input, sizes: {}} : input
    if (!value || typeof value !== 'object' || !('order' in value) || !('sizes' in value)) return null
    const {order, sizes} = value
    if (!Array.isArray(order) || !order.every(id => defaultLayout.includes(id)) ||
        new Set(order).size !== order.length || !sizes || typeof sizes !== 'object' || Array.isArray(sizes)) return null
    const result: DashboardLayout = {order, sizes: {}}
    for (const [key, size] of Object.entries(sizes)) {
        if (key === 'banner') continue
        if (!defaultLayout.some(id => id === key)) return null
        if (!size || typeof size !== 'object' || Array.isArray(size)) return null
        const id = key as WidgetId
        if ('columns' in size || 'rows' in size) {
            const match = widgetSizes[id].find(s => s.columns === size.columns && s.rows === size.rows)
            if (!match || 'width' in size || 'height' in size) return null
            if ('tablet' in size) {
                const custom = size.tablet
                if (!custom || !Number.isInteger(custom.width) || !Number.isInteger(custom.height) ||
                    custom.width < tabletMinWidth || custom.width > tabletMaxSize ||
                    custom.height < tabletMinHeight || custom.height > tabletMaxSize) return null
                result.sizes[id] = {...match, tablet: {width: custom.width, height: custom.height}}
            } else result.sizes[id] = match
            continue
        }
        if (!grid) return null
        const {width, height} = size
        if (width === undefined && height === undefined) continue
        let columns = id === 'card' || id === 'library' ? 1 : 2
        if (width === 'half' || width === 'full') columns = width === 'half' ? 1 : 2
        else if (width !== undefined) {
            if (!Number.isInteger(width) || width < (columns === 1 ? 148 : 280) || width > 4096) return null
            const half = (grid.width - grid.gap) / 2
            columns = nearestStep(width, [half, grid.width]) === half ? 1 : 2
        }
        if (height !== undefined && (!Number.isInteger(height) || height < 96 || height > 4096)) return null
        const steps: readonly number[] = [rowMinimum, 2 * rowMinimum + grid.gap, 3 * rowMinimum + 2 * grid.gap]
        const rows = height === undefined ? defaults[id].rows : steps.indexOf(nearestStep(height, steps)) + 1
        const preset = fitColumn(id, columns, rows)
        result.sizes[id] = typeof width === 'number' && width >= tabletMinWidth && height >= tabletMinHeight
            ? {...preset, tablet: {width, height}} : preset
    }
    return result
}
