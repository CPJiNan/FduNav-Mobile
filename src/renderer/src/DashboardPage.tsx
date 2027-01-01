import {
    type DashboardLayout,
    dashboardSizes,
    defaultLayout,
    readDashboardLayout,
    rowMinimum,
    tabletGridWidth,
    type WidgetId,
    type WidgetSize
} from '../../shared/dashboard-layout'
import './styles/campus-art.css'
import {useBack} from './back'
import {animateResize, SizeHandle} from './SizeHandle'
import {widgetNames} from './widgetNames'
import {argv, ipcRenderer} from '../../preload/mobile'
import {type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {createPortal, flushSync} from 'react-dom'
import type {Result} from '../../shared/accounts'
import type {Notice, NoticeList} from '../../shared/notices'
import type {Todo} from '../../shared/todos'
import {dateAfter, type Timetable} from '../../shared/timetable'
import type {MailItem} from '../../shared/mail'
import {
    type CalendarEvent,
    calendarOccurrences,
    type CalendarView,
    dayDifference,
    localToday,
    timeLabel,
    weekStartDate
} from '../../shared/calendar'
import {Icon} from './Icon'
import {DashboardSkeleton} from './DashboardSkeleton'
import {dragWidget} from './widgetDrag'
import {CampusIcon} from './CampusIcon'
import {DashboardAgenda} from './DashboardAgenda'
import {NoticePreview} from './NoticePreview'
import {CampusCardWidget} from './CampusCardWidget'
import {LibraryWidget} from './LibraryWidget'
import {useWeather, WeatherGlyph, WeatherWidget} from './WeatherWidget'
import {MailWidget} from './MailWidget'
import './styles/dashboard.css'
import './styles/dashboard-editor.css'

const widgetIcons = {
    agenda: 'calendar', todos: 'todo', card: 'card', library: 'book',
    weather: 'sun', mail: 'mail', news: 'notices'
} as const

let savedLayout: unknown
let currentLayout: DashboardLayout | null = null
const initialLayout: DashboardLayout = {order: [...defaultLayout], sizes: {}}
let layoutSaving = Promise.resolve()

export async function initializeDashboardLayout() {
    if (argv.length) return
    const saved = await ipcRenderer.invoke('mobile:dashboard').catch(() => null)
    savedLayout = saved?.data
    currentLayout = readDashboardLayout(savedLayout)
}

type Resource<T> = { data: T; error: string }
const read = async <T, >(request: Promise<Result<T>> | undefined, empty: T): Promise<Resource<T>> => {
    if (!request) return {data: empty, error: '请在桌面应用中查看'}
    try {
        const result = await request
        return result.ok ? {data: result.data, error: ''} : {data: empty, error: result.error}
    } catch {
        return {data: empty, error: '加载失败，请刷新重试'}
    }
}

export function DashboardPage({campus, onNavigate, onOpenNotice, onOpenMail}: {
    campus?: string
    onNavigate: (page: 'notices' | 'calendar' | 'todos' | 'mail', calendarView?: CalendarView) => void;
    onOpenNotice: (notice: Notice) => void;
    onOpenMail: (item: MailItem) => void
}) {
    const [now, setNow] = useState(() => new Date())
    const [refresh, setRefresh] = useState(0)
    const [widgetRefresh, setWidgetRefresh] = useState(0)
    const [loading, setLoading] = useState(true)
    const [refreshing, setRefreshing] = useState(false)
    const [configuration, setLayout] = useState(currentLayout ?? initialLayout)
    const grid = useRef<HTMLDivElement>(null)
    const [tablet, setTablet] = useState(false)
    useLayoutEffect(() => {
        const element = grid.current!
        const observer = new ResizeObserver(([entry]) => setTablet(entry.contentRect.width >= tabletGridWidth))
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    useLayoutEffect(() => {
        if (currentLayout || !grid.current) return
        currentLayout = readDashboardLayout(savedLayout, {
            width: grid.current.clientWidth, gap: parseFloat(getComputedStyle(grid.current).columnGap)
        }) ?? initialLayout
        setLayout(currentLayout)
    }, [])
    const {order: layout, sizes} = configuration
    const [editing, setEditing] = useState(false)
    const [preview, setPreview] = useState(false)
    const [history, setHistory] = useState<DashboardLayout[]>([])
    const picker = useRef<HTMLDialogElement>(null)
    const arranging = editing && !preview
    const [ordering, setOrdering] = useState(false)
    const [dragOrder, setDragOrder] = useState<WidgetId[] | null>(null)
    const [layoutError, setLayoutError] = useState('')
    const [notices, setNotices] = useState<Resource<NoticeList>>({
        data: {items: [], sources: [], updatedAt: null},
        error: ''
    })
    const [todos, setTodos] = useState<Resource<Todo[]>>({data: [], error: ''})
    const [events, setEvents] = useState<Resource<CalendarEvent[]>>({data: [], error: ''})
    const [timetable, setTimetable] = useState<Resource<Timetable | null>>({data: null, error: ''})

    async function closePicker() {
        const sheet = picker.current
        if (!sheet?.open || sheet.dataset.closing) return
        sheet.dataset.closing = 'true'
        const exit = sheet.getAnimations?.().find(animation =>
            'animationName' in animation && animation.animationName === 'widget-sheet-exit')
        if (exit) await exit.finished.catch(() => {
        })
        sheet.close()
        sheet.style.removeProperty('--pull')
        delete sheet.dataset.closing
        setOrdering(false)
    }

    function toggleEditor() {
        setEditing(!editing)
        setPreview(false)
        setHistory([])
        setOrdering(false)
    }

    function leaveEditor() {
        if (preview) setPreview(false)
        else setEditing(false)
    }

    useBack(() => {
        if (!editing) return false
        leaveEditor()
        return true
    })

    useEffect(() => {
        if (!editing) return

        function escape(event: KeyboardEvent) {
            if (event.key !== 'Escape' || document.querySelector('dialog:modal') || grid.current?.closest('.dashboard-page')?.querySelector('.is-dragging, [data-resizing]')) return
            event.preventDefault()
            leaveEditor()
        }

        window.addEventListener('keydown', escape, true)
        return () => window.removeEventListener('keydown', escape, true)
    }, [editing, preview])

    function saveLayout(value: WidgetId[] | DashboardLayout, undo = false) {
        const next = Array.isArray(value) ? {order: value, sizes} : value
        setHistory(previous => undo ? previous.slice(0, -1) : [...previous.slice(-49), configuration])
        setLayout(next)
        currentLayout = next
        layoutSaving = layoutSaving.then(async () => {
            const result = await ipcRenderer.invoke('mobile:save-dashboard', next)
            if (!result.ok) throw new Error(result.error)
            if (currentLayout === next) setLayoutError('')
        }).catch(() => {
            if (currentLayout === next) setLayoutError('布局保存失败，重新打开页面后可能恢复原布局。')
        })
    }

    function restoreLayout(previous: DashboardLayout, undo = false) {
        if (!grid.current) return
        animateResize(grid.current, () => saveLayout(previous, undo))
    }

    function resize(id: WidgetId, size?: WidgetSize) {
        const next = {...sizes}
        if (size) next[id] = size
        else delete next[id]
        saveLayout({order: layout, sizes: next})
    }

    function reordered(id: WidgetId, to: number) {
        const next = layout.filter(value => value !== id)
        next.splice(to, 0, id)
        return next
    }

    function moveWidget(id: WidgetId, target: WidgetId) {
        if (target && id !== target) saveLayout(reordered(id, layout.indexOf(target)))
    }

    useEffect(() => {
        let active = true
        setRefreshing(true)
        void Promise.all([
            read(window.fdunav?.host.notices?.list(), {items: [], sources: [], updatedAt: null} as NoticeList),
            read(window.fdunav?.host.todos?.list(), [] as Todo[]),
            read(window.fdunav?.host.calendar?.list(), [] as CalendarEvent[]),
            read(window.fdunav?.host.timetable?.cached(), null as Timetable | null)
        ]).then(([noticeResult, todoResult, eventResult, timetableResult]) => {
            if (!active) return
            setNotices(noticeResult);
            setTodos(todoResult);
            setEvents(eventResult);
            setTimetable(timetableResult)
            setLoading(false)
            setRefreshing(false)
        })
        return () => {
            active = false
        }
    }, [refresh])

    useEffect(() => {
        const reload = () => {
            setNow(new Date());
            setRefresh(value => value + 1)
        }
        const timer = window.setInterval(() => {
            setNow(new Date());
        }, 30_000)
        const unsubscribe = window.fdunav?.host.notices?.onChanged(reload)
        const unread = window.fdunav?.host.notices?.onUnreadChanged(reload)
        const agendaChanged = window.fdunav?.host.todos?.onChanged(reload)
        window.addEventListener('focus', reload)
        return () => {
            clearInterval(timer);
            unsubscribe?.();
            unread?.();
            agendaChanged?.()
            window.removeEventListener('focus', reload)
        }
    }, [])

    const weather = useWeather(widgetRefresh, layout.includes('weather'))
    const campuses = weather.data?.campuses
    const [weatherCampus, setWeatherCampus] = useState('')
    const [weatherPeriod, setWeatherPeriod] = useState(0)
    const forecast = campuses?.find(item => item.id === weatherCampus) ??
        campuses?.find(item => item.name === campus) ?? campuses?.[0]
    const conditions = layout.includes('weather') && forecast?.days[0]
    const today = localToday()
    const tomorrow = dateAfter(today, 1)
    const term = timetable.data
    const week = term?.startDate ? Math.floor(dayDifference(weekStartDate(today), term.startDate) / 7) + 1 : 0
    const teachingWeek = week > 0 && term?.courses.some(course => course.weeks.includes(week))
    const [saving, setSaving] = useState<string | null>(null)
    const [saveError, setSaveError] = useState('')

    async function complete(todo: Todo) {
        if (saving || !window.fdunav?.host.todos) return
        setSaving(todo.id)
        setSaveError('')
        try {
            const result = await window.fdunav?.host.todos.save({...todo, completed: true})
            if (result.ok) setTodos(current => ({
                ...current, data: current.data.map(item => item.id === todo.id ? result.data : item)
            }))
            else setSaveError(result.error)
        } catch {
            setSaveError('未能完成待办，请重试。')
        } finally {
            setSaving(null)
        }
    }

    const hour = now.getHours()
    const minute = hour * 60 + now.getMinutes()
    const greeting = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
    const agenda = calendarOccurrences(timetable.data, events.data, today, today)
    const gridOrder = dragOrder ?? layout
    const spans = dashboardSizes({order: gridOrder, sizes}, tablet)
    const freeLayout = tablet && layout.some(id => sizes[id]?.tablet)
    const customized = layout.length !== defaultLayout.length || layout.some((id, index) => id !== defaultLayout[index]) ||
        Object.keys(sizes).length > 0
    const pending = todos.data.filter(item => !item.completed).sort((a, b) =>
        (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.dueTime.localeCompare(b.dueTime))
    const wideTodos = spans.todos.columns === 2
    const completed = todos.data.length - pending.length
    const isRelevant = (notice: Notice) => notice.relevance === 'related' || notice.relevance === 'maybe'
    const latest = [...notices.data.items].sort((a, b) =>
        Number(isRelevant(b)) - Number(isRelevant(a)) || b.published.localeCompare(a.published)
    ).slice(0, spans.news.rows === 3 ? 5 : 3)
    const scheduleError = events.error || timetable.error

    const content: Record<WidgetId, ReactNode> = {
        library: <LibraryWidget refreshVersion={widgetRefresh} stacked={spans.library.rows === 2}/>,
        card: <CampusCardWidget refreshVersion={widgetRefresh}/>,
        weather: <WeatherWidget {...weather} campus={forecast} period={weatherPeriod} onPeriod={setWeatherPeriod}
                                onCampus={id => {
                                    setWeatherCampus(id)
                                    setWeatherPeriod(0)
                                }}/>,
        mail: <MailWidget limit={spans.mail.rows === 3 ? 5 : 3} refreshVersion={widgetRefresh} onOpenMail={onOpenMail}
                          onOpenMailbox={() => {
                              onNavigate('mail');
                          }}/>,
        agenda: <DashboardAgenda items={agenda} minute={minute} loading={loading} error={scheduleError}
                                 open={() => onNavigate('calendar', 'agenda')}/>,
        todos: <>
            <div className="dashboard-widget-heading">
                <h2>
                    {todos.data.length > 0 && <svg className="todo-ring" viewBox="0 0 24 24" role="img"
                                                   aria-label={`已完成 ${completed} 项，共 ${todos.data.length} 项`}>
                        <circle cx="12" cy="12" r="9"/>
                        <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray="100"
                                strokeDashoffset={100 - completed * 100 / todos.data.length}/>
                    </svg>}
                    {widgetNames.todos}
                    {!loading && !todos.error && <span className="dashboard-count">{pending.length} 项</span>}
                </h2>
                <button type="button" onClick={() => onNavigate('todos')}>全部<Icon name="chevron"/></button>
            </div>
            {loading && <DashboardSkeleton label="读取待办" rows={3}/>}
            {(todos.error || saveError) && <p className="dashboard-error" role="alert">{todos.error || saveError}</p>}
            {!loading && !todos.error && !pending.length &&
                <p className="dashboard-empty">{completed ? '待办已全部完成' : '暂无待办'}</p>}
            <ul className="dashboard-todo-list">{pending.slice(0, spans.todos.rows === 2 ? 5 : 3).map(todo => {
                const late = todo.dueDate && todo.dueDate + 'T' + todo.dueTime < today + 'T' + timeLabel(minute)
                return <li key={todo.id}>
                    <button className="todo-check" type="button" aria-busy={saving === todo.id}
                            aria-label={'完成' + todo.title}
                            disabled={!!saving || !window.fdunav?.host.todos} onClick={() => void complete(todo)}>
                        <span className="dashboard-todo-circle">{saving === todo.id && <Icon name="check"/>}</span>
                    </button>
                    <button type="button" onClick={() => onNavigate('todos')}>
                        <strong>{todo.title}</strong>
                        {todo.dueDate && <small className={late ? 'is-late' : undefined}>
                            {late && <span className="sr-only">已逾期</span>}
                            {todo.dueDate === today ? '今天' : todo.dueDate === tomorrow ? '明天' : todo.dueDate.slice(5)}
                            {wideTodos && todo.dueTime && ` ${todo.dueTime}`}
                        </small>}
                    </button>
                </li>
            })}</ul>
        </>,
        news: <>
            <div className="dashboard-widget-heading"><h2>{widgetNames.news}</h2>
                <button type="button" onClick={() => {
                    onNavigate('notices');
                }}>全部<Icon name="chevron"/></button>
            </div>
            {loading && <DashboardSkeleton label="读取通知" rows={3}/>}
            {notices.error && <p className="dashboard-error">{notices.error}</p>}
            {!loading && !notices.error && !latest.length &&
                <p className="dashboard-empty">暂无通知</p>}
            {latest.length > 0 && <ul>{latest.map(notice =>
                <li key={notice.sourceId + ':' + notice.url}>
                    <NoticePreview compact notice={notice} onOpen={() => onOpenNotice(notice)}/>
                </li>
            )}</ul>}
        </>
    }

    return <section className="dashboard-page" aria-label="仪表盘">
        <header className="dashboard-header">
            <div className="dashboard-intro">
                <time dateTime={today}>
                    <span>{now.getMonth() + 1}月{now.getDate()}日</span>
                    <span>星期{'日一二三四五六'[now.getDay()]}</span>
                    {teachingWeek && <span className="term-week">{'第' + week + '周'}</span>}
                </time>
                <div className="greeting-line">
                    <h1>{greeting}</h1>
                    {conditions && <button className="day-weather" type="button"
                                           aria-label={forecast?.name + conditions.condition + '，查看天气'}
                                           onClick={() => {
                                               setWeatherPeriod(0)
                                               const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
                                               document.querySelector('.dashboard-weather')?.scrollIntoView({
                                                   block: 'center', behavior: reduce ? 'instant' : 'smooth'
                                               })
                                           }}>
                        <WeatherGlyph condition={conditions.condition}/>
                        <span>{conditions.low}–{conditions.high}°</span>
                    </button>}
                </div>
            </div>
            <div className="dashboard-actions">
                <button type="button" className="icon-button"
                        title={editing ? '完成编辑' : '编辑小组件'} aria-label={editing ? '完成编辑' : '编辑小组件'}
                        aria-pressed={editing} onClick={toggleEditor}>
                    <Icon name={editing ? 'check' : 'pencil'}/>
                </button>
                <button type="button" className="icon-button" title="刷新仪表盘" aria-label="刷新仪表盘"
                        aria-busy={refreshing} disabled={refreshing}
                        onClick={() => {
                            setRefresh(value => value + 1);
                            setWidgetRefresh(value => value + 1)
                        }}><Icon name="refresh"/></button>
            </div>
        </header>
        {layoutError && <p className="dashboard-layout-error" role="alert">{layoutError}</p>}
        {createPortal(<>
            <div className="dashboard-edit-dock" role="group" aria-label="编辑首页" inert={!editing} data-local-motion>
                <button type="button" aria-label="撤销上一步" disabled={!history.length}
                        onClick={() => {
                            const previous = history.at(-1)
                            if (previous) restoreLayout(previous, true)
                        }}><Icon name="reset"/>撤销
                </button>
                <button type="button" aria-label="添加小组件与排序" aria-haspopup="dialog"
                        onClick={() => picker.current?.showModal()}>
                    <Icon name="plus"/>小组件
                </button>
                <button type="button" aria-pressed={preview} aria-label={preview ? '继续编辑' : '预览首页'}
                        onClick={() => setPreview(value => !value)}>
                    <Icon name={preview ? 'pencil' : 'eye'}/>{preview ? '编辑' : '预览'}
                </button>
                <button type="button" aria-label="重置首页布局" disabled={!customized}
                        onClick={() => restoreLayout(initialLayout)}>
                    <Icon name="refresh"/>重置
                </button>
                <button type="button" className="editor-done" onClick={toggleEditor}>完成</button>
            </div>
            {editing && <dialog className="widget-sheet" aria-label="管理小组件" ref={picker}
                    onCancel={event => {
                        event.preventDefault()
                        void closePicker()
                    }}
                    onClick={event => {
                        if (event.target === picker.current) void closePicker()
                    }}>
                <div>
                    <header onPointerDown={event => {
                        const sheet = picker.current
                        if (!sheet || sheet.dataset.closing || !event.isPrimary || event.button !== 0 ||
                            (event.target as Element).closest('button')) return
                        event.currentTarget.setPointerCapture(event.pointerId)
                        sheet.dataset.start = String(event.clientY)
                    }} onPointerMove={event => {
                        const sheet = picker.current
                        if (!sheet?.dataset.start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                        const distance = Math.max(0, event.clientY - Number(sheet.dataset.start))
                        sheet.style.setProperty('--pull', distance + 'px')
                    }} onPointerUp={event => {
                        const sheet = picker.current
                        if (!sheet?.dataset.start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                        const distance = event.clientY - Number(sheet.dataset.start)
                        delete sheet.dataset.start
                        if (distance > Math.min(90, sheet.offsetHeight / 4)) void closePicker()
                        else sheet.style.removeProperty('--pull')
                    }} onLostPointerCapture={() => {
                        const sheet = picker.current
                        if (sheet?.dataset.start) {
                            delete sheet.dataset.start
                            sheet.style.removeProperty('--pull')
                        }
                    }}>
                        <h2>小组件</h2>
                        <button type="button" className="widget-sort-toggle" aria-label="点按排序"
                                aria-pressed={ordering} disabled={layout.length < 2 && !ordering}
                                onClick={() => setOrdering(value => !value)}>
                            {ordering ? <Icon name="check"/> :
                                <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                                     strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4"/>
                                </svg>}
                        </button>
                        <button type="button" aria-label="关闭小组件面板" onClick={() => void closePicker()}>
                            <Icon name="close"/>
                        </button>
                    </header>
                    <ul aria-label="首页显示">
                        {layout.map((id, index) => <li key={id} data-widget-item={id}>
                            <button type="button" className="sheet-remove" aria-label={'移除' + widgetNames[id]}
                                    onClick={() => saveLayout(layout.filter(item => item !== id))}>
                                <Icon name="minimize"/>
                            </button>
                            <span className="widget-symbol"><CampusIcon name={widgetIcons[id]}/></span>
                            <span className="widget-name">{widgetNames[id]}</span>
                            {ordering ? <>
                                <button type="button" className="dashboard-move-up" disabled={!index}
                                        aria-label={'上移' + widgetNames[id]}
                                        onClick={() => moveWidget(id, layout[index - 1])}>
                                    <Icon name="chevron"/>
                                </button>
                                <button type="button" className="dashboard-move-down"
                                        disabled={index === layout.length - 1}
                                        aria-label={'下移' + widgetNames[id]}
                                        onClick={() => moveWidget(id, layout[index + 1])}>
                                    <Icon name="chevron"/>
                                </button>
                            </> : <button type="button" className="sheet-grip" aria-label={'排序' + widgetNames[id]}
                                          onPointerDown={event => dragWidget(event, to => flushSync(() => moveWidget(id, layout[to])))}
                                          onClick={event => {
                                              if (!event.detail) setOrdering(true)
                                          }}>
                                <Icon name="menu"/>
                            </button>}
                        </li>)}
                    </ul>
                    {layout.length < defaultLayout.length &&
                        <div className="widget-add-list" role="group" aria-label="可添加">
                            {defaultLayout.filter(id => !layout.includes(id)).map(id =>
                                <button type="button" key={id} className="widget-add"
                                        aria-label={'添加' + widgetNames[id]}
                                        onClick={() => saveLayout([...layout, id])}>
                                    <Icon name="plus"/>{widgetNames[id]}
                                </button>)}
                        </div>}
                </div>
            </dialog>}
        </>, document.body)}
        {!layout.length &&
            <p className="dashboard-layout-empty">暂无小组件</p>}
        <div ref={grid} data-local-motion={dragOrder ? true : undefined}
             data-free={freeLayout || undefined}
             className={`dashboard-grid${arranging ? ' is-editing' : ''}`}>
            {layout.map((id, index) => <section key={id} aria-label={widgetNames[id]} data-widget-item={id}
                                                data-columns={spans[id].columns} data-rows={spans[id].rows}
                                                data-sized={sizes[id] && !sizes[id].tablet ? true : undefined}
                                                data-custom={tablet && spans[id].tablet ? true : undefined}
                                                style={{
                                                    '--custom-width': tablet && spans[id].tablet ? spans[id].tablet.width + 'px' : undefined,
                                                    '--custom-height': tablet && spans[id].tablet ? spans[id].tablet.height + 'px' : undefined,
                                                    '--preset-height': sizes[id] && !sizes[id].tablet
                                                        ? `calc(${spans[id].rows * rowMinimum}px + ${spans[id].rows - 1} * var(--panel-gap))` : undefined,
                                                    gridColumn: 'span ' + spans[id].columns,
                                                    order: dragOrder?.indexOf(id)
                                                } as CSSProperties}
                                                className={`dashboard-widget dashboard-${id}`}>
                {arranging && <div className="dashboard-widget-editor">
                    <button type="button" className="icon-button widget-remove" title={`移除${widgetNames[id]}`}
                            aria-label={`删除${widgetNames[id]}`}
                            onClick={() => saveLayout(layout.filter(value => value !== id))}>
                        <Icon name="minimize"/>
                    </button>
                    <button type="button" className="icon-button dashboard-drag-handle"
                            title={`拖动排序${widgetNames[id]}`}
                            aria-label={`拖动排序${widgetNames[id]}，可使用方向键移动`}
                            onPointerDown={event => dragWidget(event,
                                to => flushSync(() => {
                                    setDragOrder(null)
                                    saveLayout(reordered(id, to))
                                }),
                                to => flushSync(() => setDragOrder(to === index ? null : reordered(id, to))))}
                            onKeyDown={event => {
                                const step = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : 0
                                if (!step) return
                                event.preventDefault()
                                const target = index + step < 0 ? undefined : layout.at(index + step)
                                if (target) moveWidget(id, target)
                            }}><Icon name="grip"/></button>
                </div>}
                {arranging && <SizeHandle id={id} size={spans[id]} tablet={tablet}
                                           customized={!!sizes[id]} save={size => resize(id, size)}/>}
                <div className="widget-content" inert={arranging} aria-busy={loading}>{content[id]}</div>
            </section>)}
        </div>
    </section>
}
