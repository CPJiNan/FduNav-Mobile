import assert from 'node:assert/strict'
import {test} from 'node:test'
import {dashboardSizes, defaultLayout, readDashboardLayout, widgetSizes} from '../src/shared/dashboard-layout.ts'

const order = [...defaultLayout]
const tablet = {width: 462, height: 247}
const preset = {columns: 2, rows: 2}

test('平板自由尺寸和行列尺寸可以同时保存', () => {
    const layout = {order, sizes: {agenda: {...preset, tablet}, card: {columns: 1, rows: 1}}}
    const saved = readDashboardLayout(JSON.parse(JSON.stringify(layout)))
    assert.deepEqual(saved, layout)
    for (const wide of [true, false]) {
        assert.deepEqual(dashboardSizes(saved, wide).agenda, layout.sizes.agenda)
    }
})

test('旧像素布局迁移后保留平板尺寸、顺序和隐藏状态', () => {
    const saved = readDashboardLayout({order: ['agenda', 'card'], sizes: {agenda: tablet}}, {width: 940, gap: 16})
    assert.deepEqual(saved.order, ['agenda', 'card'])
    assert.deepEqual(saved.sizes.agenda, {columns: 1, rows: 2, tablet})
    assert.deepEqual(readDashboardLayout(saved), saved)
})

test('拒绝异常自由尺寸和组件不支持的档位', () => {
    for (const data of [null, {}, {...tablet, width: 0}, {...tablet, width: 480.5}, {...tablet, height: NaN},
        {...tablet, height: 4097}, {...tablet, width: '462'}]) {
        assert.equal(readDashboardLayout({order, sizes: {agenda: {...preset, tablet: data}}}), null)
    }
    assert.equal(readDashboardLayout({order, sizes: {card: {...preset, tablet}}}), null)
})

test('默认布局和各组件的预设尺寸可往返读取', () => {
    assert.deepEqual(readDashboardLayout(order), {order, sizes: {}})
    for (const [id, choices] of Object.entries(widgetSizes)) {
        for (const size of choices) {
            const layout = {order, sizes: {[id]: size}}
            assert.deepEqual(readDashboardLayout(layout), layout)
        }
    }
})
