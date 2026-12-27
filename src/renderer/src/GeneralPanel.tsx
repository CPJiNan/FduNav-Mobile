import {type ComponentProps, useEffect, useState} from 'react'
import {
    type GeneralSettings,
    isSidebarItemId,
    type SidebarItem,
    type SidebarItemId,
    type SidebarItemKey
} from '../../shared/general-settings'
import {Icon} from './Icon'
import {SettingsDragHandle} from './SettingsDragHandle'
import type {PluginRuntime} from './plugins/runtime'
import {readTheme, saveTheme, type Theme} from './theme'
import {applySidebarItems, onSidebarItemsChange, readSidebarItems} from './sidebar'
import './styles/general.css'
import './styles/llm.css'

const themes = [
    {value: 'light', label: '浅色主题', icon: 'sun'},
    {value: 'dark', label: '深色主题', icon: 'moon'},
    {value: 'auto', label: '跟随系统', icon: 'monitor'},
] as const

type IconName = ComponentProps<typeof Icon>['name']

const sidebarLabels: Record<SidebarItemId, { label: string; icon: IconName }> = {
    daily: {label: '日报', icon: 'news'},
    dashboard: {label: '仪表盘', icon: 'dashboard'},
    notices: {label: '通知', icon: 'notices'},
    chat: {label: '聊天', icon: 'chat'},
    mail: {label: '邮箱', icon: 'mail'},
    calendar: {label: '日历', icon: 'calendar'},
    todos: {label: '待办', icon: 'todo'},
}

function sidebarMeta(id: SidebarItemKey, runtime: PluginRuntime) {
    if (isSidebarItemId(id)) return sidebarLabels[id]
    const page = runtime.pages.get(id)
    return page ? {label: page.title, icon: page.icon ?? 'puzzle', plugin: page.manifest.name} : undefined
}

export function GeneralPanel({runtime}: { runtime: PluginRuntime }) {
    const [theme, setTheme] = useState<Theme>(readTheme)
    const [storageError, setStorageError] = useState(false)
    const [settings, setSettings] = useState<GeneralSettings | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [retry, setRetry] = useState(0)
    const [sidebar, setSidebar] = useState(readSidebarItems)
    const api = window.fdunav?.host.generalSettings

    useEffect(() => {
        if (!api) return
        let active = true
        const previousSidebar = readSidebarItems()
        setBusy(true)
        setError('')
        void api.get().then(result => {
            if (!active) return
            if (result.ok) {
                setSettings(result.data)
                if (readSidebarItems() === previousSidebar) applySidebarItems(result.data.sidebar)
            } else setError(result.error)
        }).catch(() => {
            if (active) setError('无法读取通用设置，请重试。')
        }).finally(() => {
            if (active) setBusy(false)
        })
        return () => {
            active = false
        }
    }, [api, retry])

    useEffect(() => onSidebarItemsChange(setSidebar), [])

    async function saveSidebar(next: SidebarItem[]) {
        if (!api || busy) return
        const previous = readSidebarItems()
        applySidebarItems(next)
        setBusy(true)
        setError('')
        try {
            const result = await api.setSidebar(next)
            if (result.ok) {
                setSettings(result.data)
                if (readSidebarItems() === next) applySidebarItems(result.data.sidebar)
            } else {
                setError(result.error)
                if (readSidebarItems() === next) applySidebarItems(previous)
            }
        } catch {
            setError('无法保存侧边栏设置，请重试。')
            if (readSidebarItems() === next) applySidebarItems(previous)
        } finally {
            setBusy(false)
        }
    }

    function move(id: SidebarItemKey, target: SidebarItemKey, after: boolean) {
        if (!api || busy || id === target) return
        const source = sidebar.find(item => item.id === id)
        if (!source) return
        const next = sidebar.filter(item => item.id !== id)
        const index = next.findIndex(item => item.id === target)
        if (index < 0) return
        next.splice(index + Number(after), 0, source)
        if (next.every((item, position) => item.id === sidebar.at(position)?.id)) return
        void saveSidebar(next)
    }

    function toggle(id: SidebarItemKey, enabled: boolean) {
        void saveSidebar(sidebar.map(item => item.id === id ? {...item, enabled} : item))
    }

    async function selectTheme(next: Theme) {
        setTheme(next)
        setStorageError(!await saveTheme(next))
    }

    const visible = sidebar.flatMap(item => {
        const meta = sidebarMeta(item.id, runtime)
        return meta ? [{item, meta}] : []
    })

    return <div className="general-panel">
        {(busy || error) && <fieldset className="general-setting-group" aria-busy={busy}>
            <legend>应用</legend>
            {busy && <p className="save-status" role="status">{settings ? '正在保存…' : '正在读取设置…'}</p>}
            {error && <p className="account-error" role="alert">{error}{!settings &&
                <button type="button" className="text-button" disabled={busy}
                        onClick={() => {
                            setRetry(value => value + 1);
                        }}>重试</button>}</p>}
        </fieldset>}
        <fieldset className="general-setting-group theme-options">
            <legend>主题</legend>
            <div className="theme-grid">{themes.map(item => <label
                className={`theme-option ${theme === item.value ? 'is-selected' : ''}`} key={item.value}>
                <input type="radio" name="theme" value={item.value} checked={theme === item.value}
                       onChange={() => void selectTheme(item.value)}/>
                <div className={`theme-preview preview-${item.value}`} aria-hidden="true">
                    {(item.value === 'auto' ? ['light', 'dark'] : [item.value]).map(mode =>
                        <div key={mode} data-theme={mode} className="mini-app">
                            <div className="mini-rail"/>
                            <div className="mini-content">
                                <div className="mini-toolbar"/>
                                <div className="mini-bubble"/>
                                <div className="mini-input"/>
                            </div>
                        </div>)}
                </div>
                <div className="theme-option-title"><Icon name={item.icon}/><span>{item.label}</span>
                    <span className="radio-indicator">{theme === item.value && <Icon name="check"/>}</span>
                </div>
            </label>)}</div>
            {storageError && <p className="save-status has-error" role="alert">主题已生效，但无法保存偏好。</p>}
        </fieldset>
        <fieldset className="general-setting-group" aria-busy={busy}>
            <legend>侧边栏</legend>
            <ul className="sidebar-list settings-sortable" aria-label="侧边栏图标" data-local-motion>
                {visible.map(({item, meta}, index) =>
                    <li key={item.id}>
                        <SettingsDragHandle label={meta.label} index={index} count={visible.length}
                                            disabled={busy || !api || !settings}
                                            onMove={to => move(item.id, visible[to].item.id, to > index)}/>
                        <span className="sidebar-item-icon"><Icon name={meta.icon}/></span>
                        <div className="sidebar-item-info">
                            <strong>{meta.label}</strong>
                            {'plugin' in meta && <small>{meta.plugin}</small>}
                        </div>
                        <label className="sidebar-item-enabled">
                            <input type="checkbox" checked={item.enabled} disabled={busy || !api || !settings}
                                   aria-label={`显示 ${meta.label}`}
                                   onChange={event => {
                                       toggle(item.id, event.target.checked);
                                   }}/>
                            显示
                        </label>
                    </li>)}
            </ul>
        </fieldset>
    </div>
}
