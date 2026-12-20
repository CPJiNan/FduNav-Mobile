import {native} from '../mobile/bridge'
import {tmpdir} from 'node:os'
import {isUtf8} from 'node:buffer'
import {mkdtemp, rm} from 'node:fs/promises'
import {extname, join} from 'node:path'
import type {FileSaveRequest, FileSaveResult} from '../shared/plugin-access'
import {validateArchive} from './plugin-archive'
import {withNewDownloadFile} from './plugin-download'
import {detectFileType} from './plugin-file-type'
import {isPluginAssetPath} from './plugin-manifest'

const extensions: ReadonlyMap<string, readonly string[]> = new Map([
    ['text/plain', ['txt', 'srt']], ['text/markdown', ['md']], ['text/vtt', ['vtt']],
    ['application/x-subrip', ['srt']], ['text/calendar', ['ics']], ['text/csv', ['csv']],
    ['application/json', ['json']], ['application/pdf', ['pdf']], ['application/zip', ['zip']],
    ['image/jpeg', ['jpg', 'jpeg']], ['image/png', ['png']], ['image/gif', ['gif']],
    ['image/webp', ['webp']], ['image/avif', ['avif']], ['image/bmp', ['bmp']]
])

function validName(name: string, allowed: readonly string[]) {
    return isPluginAssetPath(name) && !/[/\p{Cc}\p{Cf}]|^[. ]/u.test(name) &&
        allowed.includes(extname(name).slice(1).toLowerCase())
}

class EncryptedPdfError extends Error {
}

async function validatePdf(data: Buffer, check: () => void) {
    if (detectFileType(data) !== 'application/pdf' || !data.subarray(-1024).includes('%%EOF')) {
        throw new Error('PDF 格式无效。')
    }
    const {getDocument, VerbosityLevel} = await import('pdfjs-dist/legacy/build/pdf.mjs')
    check()
    const task = getDocument({data: new Uint8Array(data), stopAtErrors: true, verbosity: VerbosityLevel.ERRORS})
    try {
        const pdf = await task.promise
        if (pdf.numPages < 1 || pdf.numPages > 10000) throw new Error('PDF 页数无效。')
        check()
        await pdf.getPage(1)
        if (pdf.numPages > 1) await pdf.getPage(pdf.numPages)
    } catch (error) {
        if (error instanceof Error && error.name === 'PasswordException') throw new EncryptedPdfError('PDF 已加密，无法验证内容。')
        throw error
    } finally {
        await task.destroy()
    }
}

async function validateContent(type: string, data: Buffer, check: () => void) {
    try {
        if (type === 'application/zip') {
            await validateArchive(data, check)
        } else if (type === 'application/pdf') {
            await validatePdf(data, check)
        } else if (type.startsWith('image/')) {
            if (detectFileType(data) !== type) throw new Error('图片类型无效。')
        } else {
            if (!isUtf8(data) || data.includes(0)) throw new Error('文本编码无效。')
            if (type === 'application/json') JSON.parse(data.toString('utf8'))
        }
    } catch (error) {
        check()
        if (error instanceof EncryptedPdfError) throw error
        if (error instanceof SyntaxError && type === 'application/json') throw new Error('JSON 格式错误，请检查内容后重新导出。')
        throw new Error('文件内容损坏或与格式不符，请重新导出。')
    }
}

export async function savePluginFile(pluginId: string, request: FileSaveRequest,
                                     check: () => void): Promise<FileSaveResult> {
    const {suggestedName, content} = request
    const allowed = extensions.get(content.type)
    if (!allowed || !validName(suggestedName, allowed)) throw new Error('保存文件名或格式无效，请检查扩展名。')
    const data = Buffer.from(content.bytes.buffer, content.bytes.byteOffset, content.bytes.byteLength)
    await validateContent(content.type, data, check)
    check()
    const name = await native<string | null>('saveName', {
        title: '另存为新文件（不覆盖已有文件） · ' + pluginId, suggestedName,
        buttonLabel: '保存为新文件', message: '请选择未使用的文件名，已有文件不会被覆盖。'
    }).catch(() => {
        throw new Error('无法打开另存为窗口，请重试。')
    })
    check()
    if (name === null) return {saved: false}
    if (!validName(name, allowed)) throw new Error('保存位置或扩展名无效，请重新选择。')
    const folder = await native<string | null>('saveDirectory', {})
    check()
    if (!folder) return {saved: false}
    let directory: string | undefined
    try {
        directory = await mkdtemp(join(tmpdir(), 'fdunav-export-'))
        const path = join(directory, 'content')
        await withNewDownloadFile(path, file => file.writeFile(data))
        check()
        const saved = await native<boolean>('saveFile', {path, folder, name, type: content.type})
        if (saved) return {saved: true}
    } catch {
        check()
        throw new Error('文件保存失败，请检查磁盘空间或选择其他本地目录。')
    } finally {
        if (directory) await rm(directory, {recursive: true, force: true})
    }
    throw new Error('文件已存在，请使用新的文件名保存。')
}
