import react from '@vitejs/plugin-react'
import {resolve} from 'node:path'

export default {
    server: {open: '/mock/'},
    plugins: [{
        name: 'mobile-preview',
        enforce: 'pre',
        resolveId(id, importer) {
            if (importer && (id.endsWith('/preload/mobile') || (id === './mobile' && importer.endsWith('/preload/index.ts'))))
                return resolve('mock/bridge.mjs')
        }
    }, react()]
}
