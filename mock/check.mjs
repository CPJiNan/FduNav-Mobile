import assert from 'node:assert/strict'
import {fixtures} from './fixtures.mjs'
import {parseCampusCardBalance} from '../src/main/campus-card-parser.ts'
import {parseNotices} from '../src/main/notice-parser.ts'
import {
    dashboardSizes,
    defaultLayout,
    nearestSize,
    readDashboardLayout,
    widgetSizes
} from '../src/shared/dashboard-layout.ts'

assert.equal(parseCampusCardBalance(
    '<b class="custname">测试</b><div class="payway-box-bottom-item"><p>¥123.45</p></div>'
), '123.45')
assert.deepEqual(parseNotices(
    '<ul><li><a href="/1/page.htm">公告</a><time datetime="2026-12-27"></time></li></ul>',
    'https://example.org/', 'jwc'
), [{url: 'https://example.org/1/page.htm', title: '公告', published: '2026-12-27'}])

globalThis.window = {name: ''}
globalThis.location = {search: '?state=normal'}
const {ipcRenderer} = await import('./bridge.mjs')
const invoke = async (key, input) => {
    const result = await ipcRenderer.invoke(key, input)
    assert.equal(result.ok, true, result.error)
    return result.data
}
const todo = (await invoke('todos:list'))[0]
await invoke('todos:save', {...todo, completed: true})
assert.equal((await invoke('todos:list'))[0].completed, true)
assert.equal(fixtures('normal').todos[0].completed, false)
const notice = (await invoke('notices:list')).items[0]
await invoke('notices:mark-read', notice)
assert.equal((await invoke('notices:get', notice)).read, true)
const chat = await invoke('chat:create-session')
assert.equal(chat.turns.length, 0)
assert.equal((await invoke('chat:send', {text: '今天的日程', sourceMode: 'auto'})).turns.length, 1)
const item = (await invoke('daily:view')).report.items.find(i => i.candidateIds.length)
await invoke('daily:decide', {ids: item.candidateIds, state: 'ignored'})
assert.equal((await invoke('daily:view')).ignored.length, 1)
assert.equal(fixtures('empty').events.length, 0)
assert.equal(fixtures('long').mail.length, 30)
assert.equal((await ipcRenderer.invoke('unimplemented')).ok, false)
assert.equal(fixtures('done').todos.every(todo => todo.completed), true)
for (const state of ['upcoming', 'ongoing', 'tomorrow']) {
    const sample = fixtures(state)
    assert.equal(sample.events.length, 1)
    const event = sample.events[0]
    const delta = new Date(event.startDate + 'T' + event.startTime) - new Date(sample.updatedAt)
    if (state === 'upcoming') assert.ok(delta > 20 * 60000 && delta <= 22 * 60000)
    if (state === 'ongoing') assert.ok(delta <= 0 && delta > -12 * 60000)
    if (state === 'tomorrow') assert.ok(event.startDate > sample.today)
}
const layout = ['library', 'card', 'agenda']
await invoke('mobile:save-dashboard', layout)
assert.deepEqual(await invoke('mobile:dashboard'), {order: layout, sizes: {}})
const legacy = {
    order: layout,
    sizes: {agenda: {width: 487, height: 196}, banner: {height: 210}, weather: {width: 'half', height: 300}}
}
const converted = readDashboardLayout(legacy, {width: 1000, gap: 16})
assert.deepEqual(converted.sizes.agenda, {columns: 1, rows: 1})
assert.deepEqual(converted.sizes.banner, {columns: 2, rows: 2})
assert.deepEqual(converted.sizes.weather, {columns: 1, rows: 3})
assert.equal(readDashboardLayout(legacy, {width: 360, gap: 10}).sizes.agenda.columns, 2)
assert.deepEqual(nearestSize('agenda', 1.45, 2.6), {columns: 1, rows: 3})
assert.deepEqual(nearestSize('card', 1.6, 3), {columns: 2, rows: 1})
for (const [id, choices] of Object.entries(widgetSizes)) {
    for (const size of choices) {
        assert.ok([1, 2].includes(size.columns) && [1, 2, 3].includes(size.rows))
        assert.deepEqual(readDashboardLayout({order: layout, sizes: {[id]: size}}).sizes[id], size)
        assert.deepEqual(nearestSize(id, size.columns, size.rows), size)
    }
}
const sizes = {agenda: {columns: 1, rows: 2}, banner: {columns: 2, rows: 2}}
for (const wide of [true, false]) {
    const automatic = dashboardSizes({order: defaultLayout, sizes: {}}, wide)
    assert.deepEqual(automatic.card, {columns: 1, rows: 1})
    assert.deepEqual(automatic.library, automatic.card)
    assert.deepEqual(automatic.agenda, {columns: 2, rows: 2})
    const pinned = dashboardSizes({order: defaultLayout, sizes: {card: automatic.card}}, wide)
    assert.deepEqual(pinned, automatic)
    const grid = dashboardSizes({order: defaultLayout, sizes}, wide)
    assert.deepEqual(grid.agenda, sizes.agenda)
    for (const [id, size] of Object.entries(grid)) assert.ok(widgetSizes[id].some(s => s.rows === size.rows && s.columns === size.columns))
}
await invoke('mobile:save-dashboard', {order: layout, sizes})
const saved = await invoke('mobile:dashboard')
assert.deepEqual(saved.sizes.agenda, sizes.agenda)
assert.deepEqual(saved.sizes.banner, sizes.banner)
for (const input of [
    ...[{columns: 2, rows: 2}, {columns: 3, rows: 1}, {columns: 1, rows: 4}, {columns: 1}, {rows: 2}, {
        columns: 1,
        rows: 1,
        height: 200
    }].map(card => ({order: layout, sizes: {card}})),
    legacy, {order: layout, sizes: {agenda: {height: 196}}}, {order: layout, sizes: {banner: {width: 'full'}}},
    ...[0, 147, 175, 4097, 350.5].map(width => ({order: layout, sizes: {card: {width}}})),
    ['agenda', 'agenda'], ['unknown'], {order: layout, sizes: {agenda: {height: -10}}},
    {order: layout, sizes: {card: {width: 'invalid'}}}, {order: layout, sizes: {banner: {height: NaN}}},
    {order: layout, sizes: {unknown: {height: 180}}}
]) assert.equal((await ipcRenderer.invoke('mobile:save-dashboard', input)).ok, false)
assert.deepEqual(await invoke('mobile:dashboard'), saved)
assert.equal((await invoke('library:crowding')).items.reduce((n, item) => n + item.count, 0), 899)
const forecast = await invoke('weather:forecast')
assert.equal(forecast.campuses.length, 4)
assert.deepEqual(forecast.campuses[0].days.map(day => day.condition), ['晴', '小雨', '大雨', '阴', '小雪'])
assert.ok(forecast.campuses.every(campus => campus.days.every(day => day.low <= day.high)))

const packed = fixtures('packed')
const todayEvents = packed.events.filter(item => item.startDate === packed.today)
assert.equal(todayEvents.length, 5)
assert.ok(todayEvents.some(item => item.allDay))
assert.equal(packed.timetable.courses.length, 2)
const current = await invoke('daily:view')
const archived = await invoke('daily:view', current.dates[0])
assert.equal(archived.report.date, current.dates[0])
assert.notEqual(archived.report.date, current.report.date)

const [mailbox] = await invoke('mail:accounts')
assert.match(mailbox.id, /^[a-zA-Z0-9_-]{16}$/)
const updated = await invoke('mail:save-account', {
    ...mailbox,
    label: '测试邮箱',
    password: '',
    smtp: {...mailbox.smtp, password: ''}
})
assert.equal(updated.label, '测试邮箱')
assert.ok(!('password' in updated) && !('password' in updated.smtp))
assert.equal((await invoke('mail:accounts')).length, 1)
assert.equal((await invoke('mail:folders', [updated.id])).folders[0].accountId, updated.id)
await invoke('mail:remove-account', updated.id)
assert.equal((await invoke('mail:overview')).configured, false)
assert.equal((await invoke('mail:messages', {})).items.length, 0)
const research = await invoke('research:save', {searchApiKey: '', clearSearchApiKey: true})
assert.ok(!('searchApiKey' in research))
