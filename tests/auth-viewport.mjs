import assert from 'node:assert/strict'
import test from 'node:test'
import {runInNewContext} from 'node:vm'
import {authViewport, browserContentMode} from '../mobile/authViewport.js'

function page(origin, content, subframe = false) {
    const window = {}
    window.top = subframe ? {} : window
    const tags = content === undefined ? [] : [{name: 'viewport', content}]
    let loaded
    const document = {
        readyState: 'loading',
        head: {querySelector: () => tags[0], appendChild: tag => tags.push(tag)},
        createElement: () => ({}),
        addEventListener: (name, callback) => {
            assert.equal(name, 'DOMContentLoaded')
            loaded = callback
        }
    }
    const context = {window, document, location: {origin}}
    const inject = () => runInNewContext(authViewport, context)
    function load() {
        document.readyState = 'complete'
        loaded?.()
    }
    return {tags, inject, load}
}

test('only authentication hosts request mobile content on iPad', () => {
    assert.equal(browserContentMode('https://id.fudan.edu.cn/ac/'), 'mobile')
    assert.equal(browserContentMode('https://uis.fudan.edu.cn:443/authserver/login'), 'mobile')
    assert.equal(browserContentMode('https://id.fudan.edu.cn.example.org/'), 'recommended')
    assert.equal(browserContentMode('https://my.fudan.edu.cn/'), 'recommended')
})

test('auth WebView fits missing and desktop viewports without forcing zoom', () => {
    for (const content of [undefined, '', 'width=980, initial-scale=0.4']) {
        const p = page('https://id.fudan.edu.cn', content)
        p.inject()
        p.load()
        p.inject()
        assert.deepEqual(p.tags, [{name: 'viewport', content: 'width=device-width'}])
    }
})

test('late Android injection works and responsive pages retain their own viewport', () => {
    const p = page('https://uis.fudan.edu.cn')
    p.load()
    p.inject()
    assert.equal(p.tags[0].content, 'width=device-width')
    const content = 'width = device-width, initial-scale=1, viewport-fit=cover'
    const responsive = page('https://id.fudan.edu.cn', content)
    responsive.load()
    responsive.inject()
    assert.equal(responsive.tags[0].content, content)
})

test('a redirect to another origin or an embedded document is untouched', () => {
    for (const p of [
        page('https://my.fudan.edu.cn'), page('https://id.fudan.edu.cn.example.org'),
        page('http://id.fudan.edu.cn'), page('https://id.fudan.edu.cn', undefined, true)
    ]) {
        p.inject()
        p.load()
        p.inject()
        assert.deepEqual(p.tags, [])
    }
})
