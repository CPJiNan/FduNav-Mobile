import {readFileSync, writeFileSync} from 'node:fs'

const source = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const tokens = [...source.matchAll(/^\s*(--[\w-]+):\s*(.*?)light-dark\(([^,]+),\s*(.+)\);$/gm)]
const rules = index => tokens.map(([, name, prefix, light, dark]) =>
    name + ':' + prefix + (index === 'light' ? light : dark) + ';').join('\n')
const palette = {}
for (const [index, theme] of ['light', 'dark'].entries()) {
    const color = name => tokens.find(token => token[1] === name)[index + 3]
    palette[theme] = {bg: color('--color-bg-canvas'), text: color('--color-text-primary')}
}
writeFileSync('mobile/theme.json', JSON.stringify(palette, null, 2) + '\n')
export const themeFallback = {
    name: 'fdunav-theme',
    enforce: 'pre',
    transform(code, id) {
        if (!id.endsWith('/styles/mobile.css')) return
        return code + `
@supports not (color: light-dark(black,white)) {
    :root { ${rules('light')} }
    :root[data-theme="dark"] { ${rules('dark')} }
    @media (prefers-color-scheme:dark) {
        :root:not([data-theme="light"]) { ${rules('dark')} }
    }
}`
    }
}
