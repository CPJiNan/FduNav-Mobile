import {widgetNames} from './widgetNames'
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import type {LibraryCrowding} from '../../shared/library'
import {CampusIcon} from './CampusIcon'
import {Icon} from './Icon'
import {DashboardSkeleton} from './DashboardSkeleton'

function LibraryCounts({items, stacked}: {items: LibraryCrowding['items']; stacked: boolean}) {
    const slot = useRef<HTMLDivElement>(null)
    const list = useRef<HTMLDListElement>(null)

    useLayoutEffect(() => {
        if (stacked) return
        const area = slot.current!
        const counts = list.current!
        // Keep the list measurable even when it cannot fit in the available space.
        const resize = new ResizeObserver(() => {
            area.toggleAttribute('data-fits', counts.offsetHeight <= area.clientHeight)
        })
        resize.observe(area)
        resize.observe(counts)
        return () => resize.disconnect()
    }, [stacked])

    const table = <dl className="dashboard-library-counts" ref={list}>
        {items.map(item => <div key={item.id}>
            <dt>{item.name}</dt>
            <dd aria-label={item.count === null ? '人数暂不可用' : `${item.count} 人在馆`}>
                <strong>{item.count === null ? '—' : item.count.toLocaleString('zh-CN')}</strong>
                {item.count !== null && <span>人</span>}
            </dd>
        </div>)}
    </dl>
    return stacked ? table : <div className="library-detail" ref={slot}>{table}</div>
}

export function LibraryWidget({refreshVersion, stacked}: {refreshVersion: number; stacked: boolean}) {
    const [data, setData] = useState<LibraryCrowding | null>(null)
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const [bookingError, setBookingError] = useState('')
    async function reserve() {
        setBookingError('')
        try {
            const result = await window.fdunav?.host.mail?.openLink('https://libsrs.fudan.edu.cn/h5/index.html#/home')
            if (!result?.ok) setBookingError(result?.error || '无法打开座位预约。')
        } catch {
            setBookingError('无法打开座位预约。')
        }
    }
    const mounted = useRef(false)
    const pending = useRef(false)
    const previousVersion = useRef(refreshVersion)
    const api = window.fdunav?.host.library

    const load = useCallback(async (refresh = false) => {
        if (pending.current) return
        if (!api) {
            setBusy(false)
            setError('请在桌面应用中查询图书馆人数。')
            return
        }
        pending.current = true
        setBusy(true)
        setError('')
        try {
            const result = await api.crowding(refresh)
            if (!mounted.current) return
            if (result.ok) setData(result.data)
            else setError(result.error)
        } catch {
            if (mounted.current) setError('无法连接图书馆服务，请刷新重试。')
        } finally {
            pending.current = false
            if (mounted.current) setBusy(false)
        }
    }, [api])

    useEffect(() => {
        mounted.current = true
        void load()
        return () => {
            mounted.current = false
        }
    }, [load])

    useEffect(() => {
        if (previousVersion.current === refreshVersion) return
        previousVersion.current = refreshVersion
        void load(true)
    }, [refreshVersion, load])

    const counts = data?.items.map(item => item.count) ?? []
    const total = counts.length && counts.every(value => value !== null)
        ? counts.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null

    const details = data && data.items.length > 0 && <LibraryCounts items={data.items} stacked={stacked}/>

    return <>
        <div className="campus-metric" aria-busy={busy}>
            <div className="dashboard-widget-heading">
                <h2><CampusIcon name="book"/>{widgetNames.library}</h2>
                <button type="button" aria-busy={busy} disabled={busy || !api} onClick={() => void load(true)} aria-label="刷新图书馆人数">
                    <Icon name="refresh"/>刷新
                </button>
            </div>
            {busy && !data && <DashboardSkeleton label="读取在馆人数"/>}
            {data && <>
                {!!counts.length && <div className="library-total">
                    {total === null ? '—' : total.toLocaleString('zh-CN')}<small> 人</small>
                </div>}
                {total !== null && total > 0 && <div className="library-share" role="img"
                        aria-label={data.items.map(item => item.name + ' ' + item.count + ' 人').join('，')}>
                    {data.items.map(item => <span key={item.id} style={{flexGrow: item.count ?? 0}}/>)}
                </div>}
                {!data.items.length && <p className="dashboard-empty">暂无图书馆人数数据</p>}
            </>}
            {stacked && details}
            <button type="button" className="library-reserve" onClick={() => void reserve()}>
                预约座位<Icon name="chevron"/>
            </button>
            {bookingError && <p className="dashboard-error" role="alert">{bookingError}</p>}
            {error && <p className="dashboard-error" role="alert">{error}</p>}
        </div>
        {!stacked && details}
    </>
}
