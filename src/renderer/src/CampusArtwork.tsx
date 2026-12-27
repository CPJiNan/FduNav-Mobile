import type {CalendarOccurrence} from '../../shared/calendar'
import './styles/campus-art.css'

export function DayPrint({minute, items}: { minute: number; items: CalendarOccurrence[] }) {
    const timed = items.filter(item => !item.allDay)
    const timeX = (value: number) => 8 + value * 304 / 1440
    const night = minute < 360 || minute >= 1140
    const x = timeX(minute)
    const y = 26 - 14 * Math.sin(Math.PI * minute / 1440)
    return <svg className="day-print" viewBox="0 0 320 57" aria-hidden="true" fill="none">
        <path d="M0 34Q40 30 65 22T117 25T183 19T246 23T320 13V39H0Z" fill="var(--print-haze)"/>
        <g className="print-orb" style={{translate: x + 'px ' + y + 'px'}}>
            {night ? <path d="M3 -7A7.6 7.6 0 1 0 7 4A8 8 0 0 1 3 -7" fill="var(--print-moon)"/> : <>
                <circle r="12" fill="var(--print-sun)" opacity=".14"/>
                <circle r="7.5" fill="var(--print-sun)"/>
            </>}
        </g>
        <path d="M0 27C33 17 55 29 83 32S128 26 155 26S189 32 213 28S272 9 320 27V39H0Z" fill="var(--print-hill)"/>
        <path d="M0 30Q32 20 73 30T151 32T222 34T320 24V39H0Z" fill="var(--print-ridge)"/>
        <g stroke="var(--print-paper)" strokeWidth=".6" opacity=".65">
            {[0, 1, 2, 3].map(i => <path key={i} transform={`translate(0 ${i * 2.3})`}
                                         d="M0 31Q33 22 72 31T151 33T222 35T320 25"/>)}
        </g>
        <path d="M83 12q3 0 5 2q2-3 6-4m4-3q2 0 3.5 1.5q2-2 4-2.5m-34 11q2 0 3 1q2-2 4-2.5"
              stroke="var(--print-ink)" strokeWidth=".95" strokeLinecap="round"/>
        <path d="M0 39H320V57H0Z" fill="var(--print-paper)"/>
        <g stroke="var(--print-ink)" opacity=".42" strokeWidth=".8">
            {Array.from({length: 25}, (_, hour) =>
                <path key={hour} d={`M${timeX(hour * 60)} 40v${hour % 6 ? 2 : 4}`}/>)}
        </g>
        {timed.map(item => <path key={item.key} d={`M${timeX(item.startMinute)} 39H${timeX(item.endMinute)}`}
                                 stroke={item.startMinute <= minute && minute < item.endMinute ? 'var(--print-sun)' : 'var(--print-ink)'}
                                 strokeLinecap="round" strokeWidth="2.5"/>)}
        <circle cx={x} cy="39" r="2.6" stroke="var(--print-paper)" strokeWidth="1.2" fill="var(--print-pointer)"/>
        {[0, 6, 12, 18, 24].map(hour => <text key={hour} x={timeX(hour * 60)} y="54" textAnchor="middle"
                                              fill="var(--color-text-secondary)"
                                              fontSize="9">{String(hour).padStart(2, '0')}</text>)}
    </svg>
}

function Leaf({transform}: { transform: string }) {
    return <g transform={transform}>
        <path
            d="M0 0C-9-18-28-13-35-31Q-38-36-32-38Q-30-44-23-43Q-19-49-12-46Q-6-50-3-44L0-30L4-46Q10-51 16-46Q24-47 26-41Q33-42 34-35Q39-30 35-27C29-14 10-18 0 0Z"
            fill="var(--leaf-wash)" stroke="currentColor" strokeWidth=".9"/>
        {Array.from({length: 21}, (_, i) => {
            const t = (i - 10) / 10
            return <path key={i} d={`M0 0 Q${t * 14} -20 ${t * 33} ${i === 10 ? -29 : -45 + t * t * 14}`}
                         fill="none" stroke="currentColor" strokeWidth=".65"/>
        })}
    </g>
}

export function CampusArtwork({kind}: { kind: 'card' | 'library' }) {
    return <svg className="campus-print" viewBox={kind === 'card' ? '-4 -8 114 120' : '6 -5 117 123'} aria-hidden="true"
                fill="none"
                strokeLinecap="round" strokeLinejoin="round">
        {kind === 'card' ? <>
            <path d="M64 110Q71 73 69 44M64 108Q56 93 36 82M66 95Q76 78 86 73" stroke="currentColor" strokeWidth="1.5"/>
            <Leaf transform="translate(69 44) rotate(16) scale(.82)"/>
            <Leaf transform="translate(36 82) rotate(-42) scale(.74)"/>
            <Leaf transform="translate(86 73) rotate(4) scale(.52)"/>
        </> : <g transform="rotate(-17 65 76)" stroke="currentColor">
            <path d="M13 87V45Q43 44 62 65Q80 46 113 49V91Q86 86 62 99Q43 85 13 87Z"
                  fill="var(--leaf-wash)" strokeWidth="1.5"/>
            <path d="M17 82V35Q47 40 62 64Q78 45 109 38V85Q80 82 62 98Q42 81 17 82Z"
                  fill="var(--print-paper)" strokeWidth="1.2"/>
            {Array.from({length: 10}, (_, i) => <path key={i} strokeWidth=".85"
                                                      d={`M${20 + i} ${79 - i * 4.5} Q49 ${81 - i * 3.8} 62 ${96 - i * 3.5} Q80 ${80 - i * 3.9} ${107 - i} ${82 - i * 4.6}`}/>)}
            <path d="M62 96V60Q60 36 44 21Q65 31 67 55Q71 35 87 25Q75 41 73 58" fill="var(--leaf-wash)"/>
            <path d="M76 9v12m-6-6h12M94 16v6m-3-3h6" strokeWidth="1.6"/>
        </g>}
    </svg>
}
