import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {
    cpSync,
    createReadStream,
    createWriteStream,
    existsSync,
    mkdirSync,
    readdirSync,
    renameSync,
    rmSync
} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'
import {pipeline} from 'node:stream/promises'

const platform = process.argv[2] ?? process.env.EAS_BUILD_PLATFORM
if (!['android', 'ios'].includes(platform)) throw Error('android | ios')
const version = '24.22.1-0'
const source = 'https://github.com/fogtape/nodejs-mobile/releases/download/v' + version + '/'
const dir = resolve('modules/fdunav/vendor')
const archive = 'nodejs-mobile-' + platform + '-' + version + '.zip'
const target = join(dir, archive)
mkdirSync(dir, {recursive: true})

async function download(name) {
    const response = await fetch(source + name)
    if (!response.ok) throw Error(String(response.status) + ' ' + name)
    await pipeline(response.body, createWriteStream(join(dir, name + '.tmp')))
    renameSync(join(dir, name + '.tmp'), join(dir, name))
}

const hash = {
    android: 'd6fd9f610fe5d81fede8f0d400c5a62723247725a19831835f15abf4f0604250',
    ios: '3fa1b8fb0720768b01c2e0dae3a17e788476e8c1613a1d9a54e206793b45326e'
}[platform]
if (!existsSync(target)) await download(archive)
const sum = createHash('sha256')
for await (const chunk of createReadStream(target)) sum.update(chunk)
if (sum.digest('hex') !== hash) throw Error('SHA256 ' + archive)
const stage = join(dir, 'unzip-' + platform)
rmSync(stage, {recursive: true, force: true})
execFileSync('unzip', ['-qo', target, '-d', stage])
const entries = readdirSync(stage, {recursive: true}).map(name => join(stage, name))

function copy(name, to, abi) {
    const src = entries.find(file => basename(file) === name && (!abi || basename(dirname(file)) === abi))
    if (!src) throw Error(name + ' ' + abi)
    cpSync(src, join(dir, to), {recursive: true})
}

if (platform === 'ios') copy('NodeMobile.xcframework', 'NodeMobile.xcframework')
else for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) copy('libnode.so', 'android/' + abi + '/libnode.so', abi)
rmSync(stage, {recursive: true, force: true})
