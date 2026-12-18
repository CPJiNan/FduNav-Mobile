import assert from 'node:assert/strict'
import test from 'node:test'
import {Queue} from '../src/mobile/queue.ts'

test('a superseded WebView poll cannot consume the first manager event after reload', async () => {
    const queue = new Queue()
    const previous = queue.poll(12000)
    queue.resetReader()
    const current = queue.poll(12000)
    const event = {channel: 'plugins:open-manager', value: {host: true}}
    queue.send(event)
    assert.deepEqual(await previous, [])
    assert.deepEqual(await current, [event])
})

test('events queued while the document changes survive in order and only once', async () => {
    const queue = new Queue()
    const old = queue.poll(12000)
    queue.send('one')
    queue.resetReader()
    queue.send('two')
    queue.resetReader()
    assert.deepEqual(await old, [])
    assert.deepEqual(await queue.poll(12000), ['one', 'two'])
    const next = queue.poll(12000)
    queue.send('three')
    assert.deepEqual(await next, ['three'])
})
