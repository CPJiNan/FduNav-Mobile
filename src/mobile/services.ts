import {readDashboardLayout} from '../shared/dashboard-layout'
import type {RegisterBusinessHandler} from '../main/business-handlers'
import type {AppDatabase} from '../main/database'
import {native} from './bridge'
import {shareFile} from './platform'

export function registerMobileServices(db: AppDatabase, register: RegisterBusinessHandler) {
    register('mobile:dashboard', () => ({ok: true, data: db.dashboardLayout()}), 'renderer')
    register('mobile:save-dashboard', (_, value) => {
        const layout = readDashboardLayout(value)
        if (!layout) {
            return {ok: false, error: '布局保存失败，重新打开页面后可能恢复原布局。'}
        }
        db.saveDashboardLayout(layout)
        return {ok: true, data: null}
    }, 'renderer')
    register('mobile:clipboard', async (_, value) => {
        if (typeof value === 'string' && await native('clipboard', value)) return {ok: true, data: null}
        return {ok: false, error: '复制失败'}
    }, 'renderer')
    register('mobile:export', async (_, input) => {
        const {filename, value} = input as { filename: string, value: unknown }
        if (typeof filename !== 'string' || !filename.endsWith('.json')) throw new Error('操作未完成，请重试。')
        await shareFile(filename, JSON.stringify(value, null, 2))
        return {ok: true, data: null}
    }, 'renderer')
}
