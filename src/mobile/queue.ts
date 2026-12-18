import {EventEmitter, once} from 'node:events'

export class Queue {
    private pending: unknown[] = []
    private wake = new EventEmitter()
    private reader = 0

    // A reloaded WebView keeps its WebContents. Release the previous
    // document's outstanding poll without draining events for its successor.
    resetReader() {
        this.reader++
        this.wake.emit('ready')
    }

    send(value: unknown) {
        this.pending.push(value)
        this.wake.emit('ready')
    }

    async poll(ms: number) {
        const reader = this.reader
        if (!this.pending.length) {
            await once(this.wake, 'ready', {signal: AbortSignal.timeout(ms)}).catch(() => undefined)
        }
        return reader === this.reader ? this.pending.splice(0) : []
    }
}
