import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {app, BrowserWindow, type MenuItemConstructorOptions} from '../mobile/platform'
import {events, send} from '../mobile/bridge'
import {ready, startServer} from '../mobile/server'
import {registerMobileServices} from '../mobile/services'
import {scheduleAgenda} from '../mobile/agenda'
import {AppDatabase} from './database'
import {registerAccountHandlers} from './accounts'
import {registerNoticeHandlers} from './notices'
import {registerMessagePreferenceHandlers} from './message-preferences'
import {registerDailyReport} from './daily-report'
import {registerLlmHandlers} from './llm'
import {registerTimetableHandlers} from './timetable'
import {registerCalendarHandlers} from './calendar'
import {registerChatHandlers} from './chat'
import {registerTodoHandlers} from './todos'
import {registerMailHandlers} from './mail'
import {registerCampusCardHandlers} from './campus-card'
import {registerLibraryHandlers} from './library'
import {registerWeatherHandlers} from './weather'
import {registerGeneralSettingsHandlers} from './general-settings'
import {registerAppInfoHandlers} from './app-info'
import {registerResearchHandlers} from './research'
import {registerPluginHandlers} from './plugins'
import {builtinSettingLabels, isPluginSettingRoute} from '../shared/plugins'
import {createBusinessHandlers} from './business-handlers'

async function start() {
    const mainWindow = new BrowserWindow()
    const showMainWindow = () => mainWindow.focus()
    let plugins: Awaited<ReturnType<typeof registerPluginHandlers>> | undefined
    const business = createBusinessHandlers((event, channel, input) =>
            event.sender === mainWindow.webContents || plugins?.widgets.authorize(event, channel, input) === true,
        () => mainWindow)
    await startServer(business.call)
    mkdirSync(app.getPath('userData'), {recursive: true})
    const database = new AppDatabase(join(app.getPath('userData'), 'fdunav.sqlite'))
    const {register} = business
    registerMobileServices(database, register)
    registerAppInfoHandlers(register)
    registerGeneralSettingsHandlers(database, register, () => plugins?.pageIds() ?? [])
    let trayRevision = 0
    let tray: MenuItemConstructorOptions[] = []

    function publishTray() {
        tray = [{
            label: '原生设置',
            submenu: Object.entries(builtinSettingLabels).flatMap(([id, label]) => {
                const route = `settings.${id}`
                if (!isPluginSettingRoute(route)) return []
                return [{label, click: () => plugins?.navigateMain(route, '')}]
            })
        }, {label: '管理插件', click: () => plugins?.openManager(mainWindow, {host: true})},
            ...plugins?.widgets.trayItems() ?? []]
        send('widgets', {items: tray, revision: ++trayRevision})
    }

    events.on('tray', ({revision, path}) => {
        if (revision !== trayRevision || !Array.isArray(path)) return
        let item: MenuItemConstructorOptions | undefined
        let items = tray
        for (const index of path) {
            if (!Number.isInteger(index) || !items[index] || items[index].enabled === false) return
            item = items[index]
            items = item!.submenu ?? []
        }
        item?.click?.()
    })
    events.on('attach', () => {
        send('theme', database.getTheme())
        send('refreshInterval', database.getNoticeRefreshInterval())
        publishTray()
    })
    const accounts = await registerAccountHandlers(database, register)
    let agendaNotification: ReturnType<typeof setImmediate> | undefined
    database.onAgendaChanged = username => {
        if (agendaNotification || accounts.getState().username !== username) return
        agendaNotification = setImmediate(() => {
            agendaNotification = undefined
            scheduleAgenda(database)
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('daily:changed')
                mainWindow.webContents.send('agenda:changed')
            }
            plugins?.widgets.broadcast('agenda:changed')
            plugins?.widgets.broadcast('daily:changed')
        })
    }
    const timetable = registerTimetableHandlers(database, accounts, register)
    const card = registerCampusCardHandlers(accounts, register)
    const library = registerLibraryHandlers(register)
    const weather = registerWeatherHandlers(register)
    const calendar = registerCalendarHandlers(database, accounts, register, showMainWindow)
    const todos = registerTodoHandlers(database, accounts, register, showMainWindow)
    const llm = registerLlmHandlers(database, register)
    const research = registerResearchHandlers(database, accounts, register)
    plugins = await registerPluginHandlers(register, accounts, research.campus, () => {
        showMainWindow()
        return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
    }, {db: database, llm, mainWindow: () => mainWindow, prepareTray: showMainWindow, changed: publishTray})
    const notices = registerNoticeHandlers(database, accounts, llm, register, showMainWindow)
    const mail = registerMailHandlers(database, accounts, register)
    registerDailyReport(database, accounts, llm, register, {
        timetable, calendar, todos, notices, mail, weather, card, library, plugins
    })
    registerChatHandlers(database, accounts, llm, notices, calendar, todos, mail, research, register)
    registerMessagePreferenceHandlers(database, register)
    plugins.attach(mainWindow)
    accounts.sessionEvents.on('change', () => scheduleAgenda(database))
    events.on('safeMode', () => plugins?.enterSafeMode(mainWindow))
    events.on('resume', () => scheduleAgenda(database))
    events.on('background', async ({id}) => {
        try {
            if (database.getNoticeRefreshInterval()) await notices.autoRefresh()
        } finally {
            send('completed', id)
        }
    })
    scheduleAgenda(database)
    await ready(mainWindow)
    await plugins.widgets.restore()
}

void start().catch(error => {
    process.emit('fdunavStartupFailure', error)
    console.error('FduNav 启动失败', error)
})
