import {randomBytes, randomUUID} from 'node:crypto'
import {EventEmitter, once} from 'node:events'
import {readFileSync, unlinkSync} from 'node:fs'

const configFile = process.argv[2]
export const config = JSON.parse(readFileSync(configFile, 'utf8')) as {
    home: string,
    key: string,
    ready: string,
    width: number,
    height: number,
    version: string,
    platform: 'android' | 'ios'
}
unlinkSync(configFile)

export function token() {
    return randomBytes(32).toString('hex')
}

export const events = new EventEmitter()

export class Queue {
    private pending: unknown[] = []
    private wake = new EventEmitter()
    private reader = 0

    nextReader() {
        this.reader++
        this.wake.emit('ready')
        return this.reader
    }

    send(value: unknown) {
        this.pending.push(value)
        this.wake.emit('ready')
    }

    async poll(ms: number, closed: AbortSignal, reader = 0) {
        if (!this.pending.length && reader === this.reader && !closed.aborted) {
            const signal = AbortSignal.any([closed, AbortSignal.timeout(ms)])
            await once(this.wake, 'ready', {signal}).catch(() => undefined)
        }
        if (reader !== this.reader) return null
        return closed.aborted ? [] : this.pending.splice(0)
    }
}

export const nativeQueue = new Queue()
const calls = new Map<string, (reply: { value: unknown, error?: string }) => void>()

export function dispatch(type: string, data: Record<string, unknown>) {
    if (type === 'reply') {
        calls.get(String(data.id))?.({value: data.value, error: data.error as string | undefined})
    } else events.emit(type, data)
}

export function send(type: string, data: unknown) {
    nativeQueue.send({type, data})
}

export function native<T>(type: string, data: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
        const id = randomUUID()
        const timer = setTimeout(() => {
            calls.delete(id)
            reject(new Error('请求超时'))
        }, 300000)
        calls.set(id, reply => {
            clearTimeout(timer)
            calls.delete(id)
            if (reply.error) reject(new Error(reply.error))
            else resolve(reply.value as T)
        })
        nativeQueue.send({id, type, data})
    })
}
