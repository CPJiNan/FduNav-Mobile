import type {DesktopBridge} from '../../shared/desktop'

declare global {
    interface Window {
        fdunav?: DesktopBridge
        ReactNativeWebView?: { postMessage: (data: string) => void }
    }
}
