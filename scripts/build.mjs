import {themeFallback} from './theme.mjs'
import {build} from 'vite'
import react from '@vitejs/plugin-react'
import {rolldown} from 'rolldown'
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join, relative, resolve, sep} from 'node:path'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {spawnSync} from 'node:child_process'

function git(...args) {
    const result = spawnSync('git', args, {encoding: 'utf8', timeout: 5000})
    return result.status === 0 ? result.stdout.trim() : undefined
}

function appBuild() {
    if (git('rev-parse', '--show-prefix') !== '') return {}
    const revision = git('rev-parse', 'HEAD')
    if (!revision) return {}
    for (const remote of ['upstream', 'origin']) {
        const url = git('remote', 'get-url', remote) ?? ''
        if (/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)CPJiNan\/FduNav-Mobile(?:\.git)?$/i.test(url)) {
            return {revision, base: git('merge-base', 'HEAD', `refs/remotes/${remote}/main`)}
        }
    }
    return {revision}
}

const output = resolve('build')
rmSync(output, {recursive: true, force: true})
const shell = await rolldown({
    input: 'index.js',
    external: id => !id.startsWith('.') && !id.startsWith('/') && !id.includes(':\\')
})
await shell.generate({format: 'esm'})
await shell.close()
await build({
    root: 'src/renderer', configFile: false, plugins: [react(), themeFallback], build: {
        outDir: join(output, 'renderer'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1600
    }
})
const server = await rolldown({
    input: {server: 'src/main/index.ts', 'plugin-worker': 'src/main/plugin-worker.ts'},
    platform: 'node',
    transform: {define: {__FDUNAV_BUILD__: JSON.stringify(appBuild())}},
    external: id => !id.startsWith('.') && !id.startsWith('/') && !id.includes(':\\')
})
await server.write({dir: output, entryFileNames: '[name].cjs', chunkFileNames: '[name]-[hash].cjs', format: 'cjs'})
await server.close()
const files = []

function collect(dir, root) {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'test' || entry.name === 'tests') continue
        const file = join(dir, entry.name)
        if (entry.isDirectory()) collect(file, root)
        else if (entry.isFile() && !/\.(map|node|ts|md)$/.test(file)) {
            files.push([relative(root, file).split(sep).join('/'), readFileSync(file).toString('base64')])
        }
    }
}

collect(output, output)
const seen = new Set()

function include(name, from = process.cwd()) {
    let folder = from
    while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
        if (folder === process.cwd() || folder === dirname(folder)) throw Error(name)
        folder = dirname(folder)
    }
    const dir = join(folder, 'node_modules', name)
    if (seen.has(dir)) return
    seen.add(dir)
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json')))
    if (name === 'pdfjs-dist') {
        for (const file of ['package.json', 'legacy/build/pdf.mjs', 'legacy/build/pdf.worker.mjs']) {
            files.push(['node_modules/pdfjs-dist/' + file, readFileSync(join(dir, file)).toString('base64')])
        }
        return
    }
    collect(dir, process.cwd())
    for (const sub of Object.keys(pkg.dependencies ?? {})) include(sub, dir)
}

for (const pkg of ['cheerio', 'imapflow', 'nodemailer', 'pdfjs-dist', 'sanitize-html', 'semver', 'tough-cookie']) include(pkg)
const payload = gzipSync(JSON.stringify(files))
const revision = createHash('sha256').update(payload).digest('hex')
const root = 'modules/fdunav/assets'
mkdirSync(root, {recursive: true})
writeFileSync(join(root, 'runtime.bin'), payload)
writeFileSync(join(root, 'runtime.cjs'), `
const fs = require('node:fs')
const path = require('node:path')
const base = path.dirname(process.argv[2])
const target = path.join(base,'engine-${revision}')
function startupFailure(error) {
    const ready = path.join(base,'ready')
    if (fs.existsSync(ready)) return
    const code = String(error?.code || error?.name || 'startup')
    const failure = /^[a-zA-Z0-9_]{1,64}$/.test(code) ? code : 'startup'
    fs.writeFileSync(ready+'.tmp',JSON.stringify({failure}),{mode:0o600})
    fs.renameSync(ready+'.tmp',ready)
}
process.once('uncaughtExceptionMonitor',startupFailure)
process.once('fdunavStartupFailure',startupFailure)
if (!fs.existsSync(target)) {
    const payload = fs.readFileSync(path.join(__dirname,'runtime.bin'))
    const entries = JSON.parse(require('node:zlib').gunzipSync(payload))
    const stage = fs.mkdtempSync(path.join(base,'staging-'))
    for (const [name,value] of entries) {
        const file = path.join(stage,name)
        fs.mkdirSync(path.dirname(file),{recursive:true})
        fs.writeFileSync(file,Buffer.from(value,'base64'))
    }
    fs.renameSync(stage,target)
}
require(path.join(target,'server.cjs'))
for (const name of fs.readdirSync(base)) {
    if (/^engine-[0-9a-f]{64}$/.test(name) && name !== path.basename(target)) {
        fs.rm(path.join(base,name),{recursive:true,force:true},()=>{})
    }
}
`)
