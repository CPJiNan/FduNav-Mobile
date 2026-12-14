import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import type {AppDatabase} from './database'
import type {Result} from '../shared/accounts'
import {type GeneralSettings, isCloseAction, parseSidebarItems} from '../shared/general-settings'

export function registerGeneralSettingsHandlers(db: AppDatabase, register: RegisterBusinessHandler,
                                                pluginPageIds: () => readonly string[]) {
    function get(): GeneralSettings {
        return {
            launchAtLogin: false, launchAtLoginAvailable: false,
            closeAction: db.getCloseAction(),
            sidebar: db.getSidebarItems(pluginPageIds()),
        }
    }

    function handle(channel: string, action: (input: unknown, event: BusinessContext) => GeneralSettings) {
        register(channel, (event, input): Result<GeneralSettings> => {
            try {
                return {ok: true, data: action(input, event)}
            } catch (error) {
                return {ok: false, error: error instanceof Error ? error.message : '无法保存通用设置，请重试。'}
            }
        })
    }

    handle('settings:get-general', get)
    handle('settings:set-launch-at-login', input => {
        if (typeof input !== 'boolean') throw new Error('开机启动设置无效。')
        throw new Error('请在支持开机启动的系统中使用 FduNav 安装版设置此选项。')
    })
    handle('settings:set-close-action', input => {
        if (!isCloseAction(input)) throw new Error('关闭方式无效。')
        db.setCloseAction(input)
        return get()
    })
    handle('settings:set-sidebar', (input, event) => {
        const pages = pluginPageIds()
        const items = parseSidebarItems(input, pages)
        if (!items) throw new Error('侧边栏图标设置无效。')
        db.setSidebarItems(items)
        if (event.source === 'cli' && event.window && !event.window.isDestroyed()) {
            event.window.webContents.send('settings:sidebar-changed', items)
        }
        return get()
    })
}
