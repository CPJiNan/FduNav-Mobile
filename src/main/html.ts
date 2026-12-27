import {createRequire} from 'node:module'

const loadModule = createRequire(import.meta.url)
export const load: typeof import('cheerio').load = (...args) => loadModule('cheerio').load(...args)
