import {Alert, Dimensions, Linking, Platform} from 'react-native'
import {requireOptionalNativeModule} from 'expo'
import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'
import * as SecureStore from 'expo-secure-store'
import * as Crypto from 'expo-crypto'
import * as Notifications from 'expo-notifications'
import * as DocumentPicker from 'expo-document-picker'
import * as Clipboard from 'expo-clipboard'
import * as Sharing from 'expo-sharing'
import {Directory, File, Paths} from 'expo-file-system'
import app from '../app.json'

export const engine = requireOptionalNativeModule('FduNav')
let starting
let client
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const jobs = new Map()
const taskName = 'fdunav-refresh'
let pendingAgenda = Promise.resolve()
let windows
let tray

export function showTray() {
    if (!tray) return
    const {items, revision} = tray

    function menu(title, entries, path) {
        const choices = entries.flatMap((item, index) => item.enabled === false ? [] : [{
            text: item.label, onPress: () => {
                const next = [...path, index]
                if (item.file) void Sharing.shareAsync(item.file.uri)
                else if (item.submenu) menu(item.label, item.submenu, next)
                else void event('tray', {path: next, revision})
            }
        }])
        if (Platform.OS === 'android' && choices.length > 3) {
            const half = Math.ceil(choices.length / 2)
            const group = list => ({text: list.map(c => c.text).join('、'), onPress: () => show(list)})

            function show(list) {
                if (list.length <= 3) Alert.alert(title, undefined, list, {cancelable: true})
                else {
                    const middle = Math.ceil(list.length / 2)
                    Alert.alert(title, undefined, [group(list.slice(0, middle)), group(list.slice(middle))], {cancelable: true})
                }
            }

            Alert.alert(title, undefined, [group(choices.slice(0, half)), group(choices.slice(half))], {cancelable: true})
        } else {
            if (Platform.OS === 'ios' || choices.length < 3) choices.push({text: '取消', style: 'cancel'})
            Alert.alert(title, undefined, choices, {cancelable: true})
        }
    }

    const folder = new Directory(Paths.document, 'exports')
    const files = folder.exists ? folder.list().filter(file => file instanceof File) : []
    menu('FduNav', files.length ? [...items, {
        label: '下载', submenu: files.map(file => ({label: file.name, file}))
    }] : items, [])
}

const waiting = []
const reminders = new Set()
let refreshRegistration = Promise.resolve()
export const schoolUrl = url => /^https:\/\/(?:[a-z0-9-]+\.)*fudan\.edu\.cn(?::443)?(?:[/?#]|$)/i.test(url)

export function startupFailureCode(error) {
    const code = String(error?.code ?? error?.name ?? 'startup')
    return /^[a-zA-Z0-9_-]{1,96}$/.test(code) ? code : 'startup'
}

export function copyStartupFailure(error) {
    return Clipboard.setStringAsync(['FduNav', app.expo.version, Platform.OS, Platform.Version, startupFailureCode(error)].join(' ')).catch(() => {
    })
}

async function connect() {
    if (!engine) throw Object.assign(Error(), {code: 'ERR_FDUNAV_MODULE'})
    const name = 'fdunav.vault'
    let key = await SecureStore.getItemAsync(name)
    if (key === null) {
        const bytes = await Crypto.getRandomBytesAsync(32)
        key = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
        await SecureStore.setItemAsync(name, key, {keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY})
    }
    const {width, height} = Dimensions.get('window')
    const settings = {
        key,
        platform: Platform.OS,
        width: Math.round(width),
        height: Math.round(height),
        version: app.expo.version
    }
    const result = JSON.parse(await engine.start(JSON.stringify(settings)))
    if (result.failure) throw Object.assign(Error(), {code: result.failure})
    if (!result.origin || !result.secret || !result.renderer) throw Object.assign(Error(), {code: 'ERR_FDUNAV_READY'})
    return result
}

async function launch() {
    client = await connect()
    void poll()
    return client
}

export function start() {
    starting ??= launch().catch(error => {
        starting = undefined;
        throw error
    })
    return starting
}

async function post(path, body) {
    const {origin, secret} = client ?? await start()
    const response = await fetch(origin + path, {
        method: 'POST', headers: {
            Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json'
        }, body: JSON.stringify(body)
    })
    if (!response.ok) throw Error('请求来源无效或组件已锁定。')
    return response.json()
}

export function event(type, data = {}) {
    return post('/native', {type, data})
}

export function command(channel, input) {
    return post('/command', {channel, input})
}

export function attach(handler) {
    windows = handler
    for (const [run, type, data] of waiting.splice(0)) run(type, data)
    return () => {
        windows = null
    }
}

function localPath(uri) {
    if (!uri.startsWith('file://')) throw Error('请提供插件包的绝对路径。')
    return decodeURIComponent(uri.slice(7))
}

async function pick({directory, multiple}) {
    if (directory) {
        const source = await Directory.pickDirectoryAsync().catch(() => null)
        if (!source) return null
        const root = new Directory(Paths.cache, Crypto.randomUUID())
        source.copy(root)
        return localPath(root.uri)
    }
    const result = await DocumentPicker.getDocumentAsync({copyToCacheDirectory: true, multiple})
    return result.canceled ? null : result.assets.map(asset => ({path: localPath(asset.uri), name: asset.name}))
}

async function permission() {
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('fdunav', {
        name: 'FduNav', importance: Notifications.AndroidImportance.HIGH
    })
    const current = await Notifications.getPermissionsAsync()
    if (current.granted) return true
    return current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted
}

async function agenda(items) {
    const active = await Notifications.getAllScheduledNotificationsAsync()
    const next = new Map(items.slice(0, Platform.OS === 'ios' ? 60 : 450).map(item => [item.id, item]))
    for (const {identifier} of active) {
        if (!identifier.startsWith('agenda-')) continue
        if (next.delete(identifier)) reminders.add(identifier)
        else {
            reminders.delete(identifier)
            await Notifications.cancelScheduledNotificationAsync(identifier)
        }
    }
    if (!next.size || !await permission()) return
    for (const {id, title, body, time} of next.values()) {
        if (time <= Date.now()) continue
        await Notifications.scheduleNotificationAsync({
            identifier: id, content: {title, body, sound: true},
            trigger: {type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(time), channelId: 'fdunav'}
        })
        reminders.add(id)
    }
}

async function handle(type, data) {
    switch (type) {
        case 'clipboard':
            return Clipboard.setStringAsync(data)
        case 'open':
            return Linking.openURL(data)
        case 'pick':
            return pick(data)
        case 'pluginSavePath': {
            const name = await handle('saveName', {
                title: '保存', message: '', suggestedName: data, buttonLabel: '保存'
            })
            if (name === null) return null
            if (!name.trim() || name === '.' || name === '..' || /[\\/\x00-\x1f]/.test(name)) throw Error()
            const folder = new Directory(Paths.document, 'exports')
            folder.create({idempotent: true})
            let file = new File(folder, name)
            const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length
            for (let i = 1; file.exists; i++) {
                file = new File(folder, name.slice(0, dot) + ' (' + i + ')' + name.slice(dot))
            }
            return localPath(file.uri)
        }
        case 'saveName':
            if (Platform.OS === 'android') return engine.saveName(data)
            return new Promise(resolve => Alert.prompt(data.title, data.message, [
                {text: '取消', style: 'cancel', onPress: () => resolve(null)},
                {text: data.buttonLabel, onPress: value => resolve(value ?? '')}
            ], 'plain-text', data.suggestedName))
        case 'saveDirectory':
            return Directory.pickDirectoryAsync().then(folder => folder.uri).catch(() => null)
        case 'saveFile':
            return engine.saveFile(data)
        case 'share':
            return Sharing.shareAsync('file://' + data.split('/').map(encodeURIComponent).join('/'))
        case 'confirm':
            return new Promise(resolve => Alert.alert(data.title ?? data.message,
                data.title ? data.message : data.detail,
                data.buttons.map((text, index) => ({text, onPress: () => resolve(index)})), {cancelable: false}))
        case 'agenda':
            pendingAgenda = pendingAgenda.catch(() => {
            }).then(() => agenda(data))
            return pendingAgenda
        case 'notify': {
            if (data.time) {
                await pendingAgenda.catch(() => {
                })
                if (reminders.delete(data.id)) return
                const shown = await Notifications.getPresentedNotificationsAsync()
                if (shown.some(item => item.request.identifier === data.id)) return
            }
            if (!await permission()) throw Error('通知加载失败，请稍后重试。')
            return Notifications.scheduleNotificationAsync({
                identifier: data.id,
                content: {title: data.title, body: data.body, sound: true}, trigger: null
            })
        }
        case 'dismiss':
            return Notifications.dismissNotificationAsync(data)
        case 'refreshInterval':
            refreshRegistration = refreshRegistration.catch(() => {
            }).then(() => registerBackground(data))
            return refreshRegistration
        case 'completed':
            return jobs.get(data)?.()
        case 'widgets':
            tray = data;
            return
        default:
            return windows ? windows(type, data) : new Promise((resolve, reject) => {
                waiting.push([(...args) => Promise.resolve(windows(...args)).then(resolve, reject), type, data])
            })
    }
}

async function processMessage({type, data, id}) {
    try {
        const value = await handle(type, data)
        if (id) await event('reply', {id, value})
    } catch {
        if (id) await event('reply', {id, error: '操作未完成，请重试。'}).catch(() => {
        })
    }
}

async function poll() {
    let failures = 0
    for (; ;) {
        try {
            for (const message of await post('/poll', {})) void processMessage(message)
            failures = 0
        } catch {
            await delay(1000)
            if (Platform.OS !== 'android' || ++failures < 3) continue
            failures = 0
            try {
                const next = await connect()
                if (next.secret === client.secret) continue
                client = next
                starting = Promise.resolve(next)
                await handle('reconnect', next)
                await event('attach')
            } catch (error) {
                client = undefined
                starting = undefined
                await handle('startupFailure', error)
                return
            }
        }
    }
}

TaskManager.defineTask(taskName, async () => {
    const id = Crypto.randomUUID()
    try {
        await start()
        const done = new Promise(resolve => jobs.set(id, resolve))
        await event('background', {id})
        return await Promise.race([done.then(() => BackgroundTask.BackgroundTaskResult.Success),
            delay(25000).then(() => BackgroundTask.BackgroundTaskResult.Failed)])
    } catch {
        return BackgroundTask.BackgroundTaskResult.Failed
    } finally {
        jobs.delete(id)
    }
})

async function registerBackground(interval) {
    if (await TaskManager.isTaskRegisteredAsync(taskName)) {
        const previous = await TaskManager.getTaskOptionsAsync(taskName)
        if (interval && previous?.minimumInterval === interval) return
        await BackgroundTask.unregisterTaskAsync(taskName)
    }
    if (interval) await BackgroundTask.registerTaskAsync(taskName, {minimumInterval: interval})
}

Notifications.setNotificationHandler({
    handleNotification: async () => ({
        shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false
    })
})
Notifications.addNotificationResponseReceivedListener(({notification}) => {
    void event('notification', {id: notification.request.identifier})
})
