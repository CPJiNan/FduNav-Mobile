import type {Notice, NoticeRelevance} from '../../shared/notices'
import './styles/notices.css'

export function NoticePreview({notice, compact, unread = !notice.read, relevance, onOpen}: {
    notice: Notice
    compact?: boolean
    unread?: boolean
    relevance?: NoticeRelevance | null
    onOpen: () => void
}) {
    const Title = compact ? 'strong' : 'h2'
    return <button type="button" className="notice-open" onClick={onOpen}>
        <Title className="notice-title">{notice.title}</Title>
        {unread && <span className="notice-read-indicator" role="img" aria-label="未读"/>}
        <span className="notice-byline">
            <span className="notice-source-badge">{notice.sourceName}</span>
            <time dateTime={notice.published}>{notice.published}</time>
            {relevance && <span className={`notice-relevance notice-relevance--${relevance}`}>
                {relevance === 'related' ? '[@与我有关]' : '[@可能有关]'}
            </span>}
        </span>
    </button>
}
