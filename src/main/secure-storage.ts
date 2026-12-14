import {safeStorage} from '../mobile/platform'
import type {SecretStorage} from './llm-settings'

export const secureStorage: SecretStorage = {
    available: async () => await safeStorage.isAsyncEncryptionAvailable(),
    encrypt: value => safeStorage.encryptStringAsync(value),
    decrypt: async value => (await safeStorage.decryptStringAsync(Buffer.from(value))).result,
}
