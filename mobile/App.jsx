import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {
    AccessibilityInfo,
    Animated,
    AppState,
    BackHandler,
    Easing,
    KeyboardAvoidingView,
    PanResponder,
    Platform,
    Pressable,
    StatusBar,
    StyleSheet,
    Text,
    useAnimatedValue,
    useColorScheme,
    View
} from 'react-native'
import {initialWindowMetrics, SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context'
import {WebView} from 'react-native-webview'
import {captureScript, pageAllowed} from './browser'
import {LaunchLogo} from './LaunchLogo'
import themes from './theme.json'
import {attach, copyStartupFailure, engine, event, schoolUrl, showTray, start, startupFailureCode} from './runtime'

const web = {
    allowFileAccess: false, allowFileAccessFromFileURLs: false, allowUniversalAccessFromFileURLs: false,
    javaScriptCanOpenWindowsAutomatically: false, allowsLinkPreview: false, sharedCookiesEnabled: false,
    thirdPartyCookiesEnabled: false, setSupportMultipleWindows: true, mediaCapturePermissionGrantType: 'deny',
    geolocationEnabled: false, originWhitelist: ['*'], onOpenWindow: () => {
    }, contentInsetAdjustmentBehavior: 'never',
    automaticallyAdjustContentInsets: false, mixedContentMode: 'never', webviewDebuggingEnabled: false
}

const authPage = /^https:\/\/(?:id|uis)\.fudan\.edu\.cn(?::443)?(?:[/?#]|$)/i
const authViewport = String.raw`
(() => {
    if (window !== window.top || !${authPage}.test(location.origin) || !document.head) return
    const meta = document.head.querySelector('meta[name="viewport" i]') || document.createElement('meta')
    if (/\bwidth\s*=\s*device-width\b/i.test(meta.content)) return
    meta.name = 'viewport'
    meta.content = 'width=device-width'
    if (!meta.isConnected) document.head.appendChild(meta)
})();
true;`

const surfaceWeb = Platform.OS === 'ios'
    ? {...web, dataDetectorTypes: ['none'], pullToRefreshEnabled: false, bounces: false}
    : web

const Surface = React.memo(function Surface({origin, id, ref, onMessage}) {
    const [generation, reset] = useState(0)
    const source = useMemo(() => ({uri: origin ? origin + '/#' + id : 'about:blank'}), [origin, id])
    return <WebView {...surfaceWeb} ref={ref} key={generation} source={source} style={styles.web}
                    allowsInlineMediaPlayback allowsFullscreenVideo
                    containerStyle={styles.web}
                    onMessage={onMessage && (({nativeEvent: {url, data}}) => {
                        if (origin && (url === origin || url === origin + '/' || url === source.uri)) onMessage(data)
                    })}
                    onRenderProcessGone={() => reset(n => n + 1)} onContentProcessDidTerminate={() => reset(n => n + 1)}
                    onShouldStartLoadWithRequest={request => {
                        if (!origin) return request.url === 'about:blank'
                        if (request.isTopFrame === false) return /^http:\/\/127\.0\.0\.1:\d+\//.test(request.url) ||
                            request.url === 'about:blank' || request.url === 'about:srcdoc'
                        return request.url === source.uri || request.url === origin + '/'
                    }} onError={() => {
        if (origin && onMessage) {
            onMessage('fdunav:ready')
            void event('safeMode')
        }
    }}/>
})

function Widget({origin, item}) {
    const {x, y, width, height} = item.bounds
    const draggable = useRef(false)
    const moving = useRef(false)
    const [delta, setDelta] = useState(null)

    function cancel() {
        moving.current = false
        setDelta(null)
    }

    useLayoutEffect(cancel, [x, y, width, height, item.visible, item.ignore])
    const responder = useMemo(() => PanResponder.create({
        onStartShouldSetPanResponderCapture: ({nativeEvent: e}) => {
            draggable.current = item.regions?.length ? item.regions.some(r => e.locationX >= r.x && e.locationY >= r.y &&
                e.locationX <= r.x + r.width && e.locationY <= r.y + r.height) : e.locationY < 32
            return false
        },
        onMoveShouldSetPanResponderCapture: (_, g) => item.visible && !item.ignore && (g.numberActiveTouches === 2 ||
            draggable.current) && Math.hypot(g.dx, g.dy) > 5,
        onPanResponderGrant: () => {
            moving.current = true
        },
        onPanResponderMove: (_, gesture) => {
            if (moving.current) setDelta({x: gesture.dx, y: gesture.dy})
        },
        onPanResponderRelease: (_, gesture) => {
            if (!moving.current) return
            cancel()
            void event('move', {id: item.id, x: Math.round(x + gesture.dx), y: Math.round(y + gesture.dy)})
        },
        onPanResponderTerminate: cancel
    }), [x, y, item.id, item.visible, item.ignore, item.regions])
    return <View pointerEvents={item.ignore ? 'none' : 'auto'} {...responder.panHandlers}
                 style={{
                     position: 'absolute', left: x + (delta?.x ?? 0), top: y + (delta?.y ?? 0), width, height,
                     display: item.visible ? 'flex' : 'none', zIndex: item.top ? 2 : 1
                 }}>
        <Surface origin={origin} id={item.id}/>
    </View>
}

function cookieEntry(value) {
    const parts = [value.name + '=' + value.value, 'Path=' + (value.path || '/')]
    if (value.domain && !value.hostOnly) parts.push('Domain=' + value.domain)
    if (value.secure) parts.push('Secure')
    if (value.sameSite) parts.push('SameSite=' + (value.sameSite === 'no_restriction' ? 'None' : value.sameSite))
    if (value.httpOnly) parts.push('HttpOnly')
    if (value.expirationDate) parts.push('Expires=' + new Date(value.expirationDate * 1000).toUTCString())
    return {url: value.url, cookie: parts.join('; ')}
}

function Shell() {
    const [connection, setConnection] = useState()
    const [ready, setReady] = useState(false)
    const [session, setSession] = useState(0)
    const [layout, setLayout] = useState()
    const [failed, setFailed] = useState(null)
    const [widgets, setWidgets] = useState([])
    const [page, setPage] = useState(null)
    const renderer = useRef()
    const pendingBack = useRef(null)
    const browser = useRef()
    const reading = useRef()
    const readerMotion = useAnimatedValue(0)
    const reduceMotion = useRef(false)
    useEffect(() => {
        let active = true
        void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
            if (active) reduceMotion.current = enabled
        })
        const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
            reduceMotion.current = enabled
        })
        return () => {
            active = false
            subscription.remove()
        }
    }, [])

    useLayoutEffect(() => {
        if (!page?.visible) return
        renderer.current?.injectJavaScript("document.documentElement.setAttribute('data-reader-open', '');true;")
        return () => {
            renderer.current?.injectJavaScript("document.documentElement.removeAttribute('data-reader-open');true;")
        }
    }, [page?.visible])

    useLayoutEffect(() => {
        readerMotion.setValue(0)
        if (!page?.visible) return
        if (reduceMotion.current) {
            readerMotion.setValue(1)
            return
        }
        const enter = Animated.timing(readerMotion, {
            toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true
        })
        enter.start()
        return () => enter.stop()
    }, [page?.id, page?.visible, readerMotion])
    const evaluating = useRef(new Map())
    const seen = useRef(new Set())
    const writes = useRef(Promise.resolve())

    const onRendererMessage = useCallback(data => {
        if (data === 'fdunav:ready') setReady(true)
        else if (pendingBack.current && data === pendingBack.current) {
            pendingBack.current = null
            if (!reading.current?.visible && AppState.currentState === 'active') BackHandler.exitApp()
        }
    }, [])

    function seed(cookies, origins = []) {
        writes.current = writes.current.catch(() => {
        }).then(() => engine.seed(cookies, origins))
        return writes.current
    }

    const [theme, setTheme] = useState('auto')
    const system = useColorScheme()
    const dark = theme === 'dark' || ((!theme || theme === 'auto') && system === 'dark')
    const palette = dark ? themes.dark : themes.light
    useEffect(() => {
        if (!connection || ready) return
        const timer = setTimeout(() => setReady(true), 8000)
        return () => clearTimeout(timer)
    }, [connection, ready])

    const close = () => {
        const current = reading.current
        if (!current || current.closing) return
        current.closing = true
        const finish = () => {
            if (reading.current !== current) return
            void event('browser', {id: current.id, action: 'close'}).catch(() => {
                if (reading.current !== current) return
                current.closing = false
                readerMotion.setValue(1)
            })
        }
        if (!current.visible || reduceMotion.current) return finish()
        Animated.timing(readerMotion, {
            toValue: 0, duration: 180, easing: Easing.in(Easing.quad), useNativeDriver: true
        }).start(finish)
    }
    useEffect(() => {
        if (connection && layout) void event('layout', layout)
    }, [connection, layout])
    useEffect(() => {
        let active = true
        const detach = attach(async (type, data) => {
            if (type === 'reconnect' || type === 'startupFailure') {
                pendingBack.current = null
                reading.current?.reject?.()
                reading.current = null
                for (const job of evaluating.current.values()) {
                    clearTimeout(job.timer);
                    job.reject()
                }
                evaluating.current.clear()
                setWidgets([])
                setPage(null)
                if (type === 'reconnect') setSession(n => n + 1)
                setConnection(type === 'reconnect' ? data : null)
                setFailed(type === 'startupFailure' ? data : null)
            } else if (type === 'theme') {
                setTheme(data)
            } else if (type === 'window') {
                if (data.widget) setWidgets(items => {
                    if (data.front) return items.filter(item => item.id !== data.id).concat(data)
                    if (!items.some(item => item.id === data.id)) return items.concat(data)
                    return items.map(item => item.id === data.id ? data : item)
                })
                else if (reading.current?.id === data.id) {
                    reading.current.visible = data.visible
                    setPage(p => p?.id === data.id ? {...p, visible: data.visible} : p)
                }
            } else if (type === 'remove') {
                setWidgets(items => items.filter(item => item.id !== data))
                if (reading.current?.id === data) {
                    const old = reading.current
                    reading.current = null
                    setPage(null)
                    old.reject?.()
                    for (const job of evaluating.current.values()) {
                        clearTimeout(job.timer);
                        job.reject()
                    }
                    evaluating.current.clear()
                    await seed([], old.origins)
                }
            } else if (type === 'capture') {
                const current = reading.current
                if (current?.id !== data.id || !current.origins) return
                current.capture = data.capture
                browser.current?.injectJavaScript(captureScript(data.capture))
                setPage(p => p?.id === data.id ? {...p, capture: data.capture} : p)
            } else if (type === 'browser') {
                if (!pageAllowed(data.url, data.origins)) throw Error()
                if (reading.current && reading.current.id !== data.id) {
                    if (reading.current.visible) throw Error()
                    close()
                }
                const previous = reading.current
                const current = {...data, revision: (previous?.revision ?? 0) + 1}
                reading.current = current
                if (previous?.id !== data.id) {
                    seen.current = new Set(data.origins ?? data.cookies.map(c => c.url).filter(schoolUrl))
                    setPage(null)
                    await seed(data.cookies.filter(c => data.origins || schoolUrl(c.url)).map(cookieEntry), data.origins)
                }
                if (current !== reading.current) throw Error()
                return new Promise((resolve, reject) => {
                    current.resolve = resolve
                    current.reject = reject
                    setPage({...current})
                })
            } else if (type === 'evaluate') {
                if (reading.current?.id !== data.id || !browser.current || !schoolUrl(data.url)) throw Error()
                const key = Math.random().toString(36).slice(2)
                return new Promise((resolve, reject) => {
                    const timer = setTimeout(() => {
                        evaluating.current.delete(key);
                        reject()
                    }, 15000)
                    evaluating.current.set(key, {resolve, reject, timer})
                    browser.current.injectJavaScript(`(()=>{if(location.href===${JSON.stringify(data.url)}) {
                        const value=(${data.code});
                        window.ReactNativeWebView.postMessage(JSON.stringify({key:${JSON.stringify(key)},value}))
                    }})();true;`)
                })
            }
        })
        void start().then(result => {
            if (active) setConnection(result)
            void event('attach').catch(() => {
            })
        }).catch(error => {
            if (active) setFailed(error)
        })
        const status = AppState.addEventListener('change', state => {
            if (state === 'active') void event('resume').catch(() => {
            })
        })
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            if (reading.current?.visible) {
                close();
                return true
            }
            if (!renderer.current) return false
            const token = 'fdunav:back:' + Math.random().toString(36).slice(2)
            pendingBack.current = token
            renderer.current.injectJavaScript(`(() => {
                const back = new Event('fdunav:back', {bubbles: true, cancelable: true})
                if (document.dispatchEvent(back)) window.ReactNativeWebView.postMessage(${JSON.stringify(token)})
            })();true;`)
            return true
        })
        return () => {
            active = false;
            detach();
            status.remove();
            back.remove()
        }
    }, [])

    async function pageEvent(action, url) {
        if (reading.current?.id !== page.id || page.revision !== reading.current.revision) return
        if (!pageAllowed(url, page.origins)) action = 'failed'
        const payload = {id: page.id, action, url}
        if (action === 'loading') seen.current.add(url)
        try {
            if (action === 'loaded') {
                seen.current.add(url)
                payload.cookies = await engine.readCookies(Platform.OS === 'ios' ? page.origins ?? [] : [...seen.current])
                if (reading.current?.id !== page.id || page.revision !== reading.current.revision) return
            }
            await event('browser', payload)
            if (action === 'loaded') page.resolve()
            if (action === 'failed') page.reject()
        } catch {
            page.reject()
        }
    }

    return <SafeAreaView style={[styles.fill, {backgroundColor: palette.bg}]}>
        <StatusBar barStyle={dark ? 'light-content' : 'dark-content'}/>
        <KeyboardAvoidingView style={styles.fill} behavior="padding">
            {failed &&
                <Text onLongPress={() => void copyStartupFailure(failed)} style={{color: palette.text, padding: 16}}>
                    应用初始化失败，请重启 FduNav。{'\n'}错误码 {startupFailureCode(failed)}（长按复制）
                </Text>}
            {!failed && <View style={styles.fill} onTouchStart={e => {
                if (connection && e.nativeEvent.touches.length === 3) showTray()
            }} onLayout={({nativeEvent: {layout: {width, height}}}) => {
                setLayout({width: Math.round(width), height: Math.round(height)})
            }}>
                <Surface key={session} ref={renderer} origin={connection?.origin} id={connection?.renderer}
                         onMessage={onRendererMessage}/>
                {connection && widgets.map(item => <Widget key={item.id} item={item} origin={connection.origin}/>)}
                <LaunchLogo palette={palette} ready={ready}/>
            </View>}
            {page && <Animated.View pointerEvents={page.visible ? 'auto' : 'none'} style={[StyleSheet.absoluteFill,
                {
                    backgroundColor: palette.bg, opacity: page.visible ? readerMotion : 0, zIndex: page.visible ? 3 : -1,
                    transform: [{translateY: readerMotion.interpolate({inputRange: [0, 1], outputRange: [24, 0]})}]
                }]}>
                <View style={styles.bar}>
                    <Text numberOfLines={1} style={[styles.fill, {color: palette.text}]}>{page.title}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel="关闭窗口" onPress={close}
                               style={styles.close}>
                        {['45deg', '-45deg'].map(rotate => <View key={rotate} style={[styles.stroke,
                            {backgroundColor: palette.text, transform: [{rotate}]}]}/>)}
                    </Pressable>
                </View>
                <WebView {...web} key={page.id + ':' + page.revision} ref={browser} source={{uri: page.url}}
                         contentMode={authPage.test(page.url) ? 'mobile' : 'recommended'}
                         injectedJavaScriptBeforeContentLoaded={page.capture ? captureScript(page.capture) : undefined}
                         injectedJavaScript={page.capture ? authViewport + captureScript(page.capture) : authViewport}
                         cacheEnabled={false} onShouldStartLoadWithRequest={req => pageAllowed(req.url, page.origins)}
                         onLoadStart={e => void pageEvent('loading', e.nativeEvent.url)}
                         onLoad={e => void pageEvent('loaded', e.nativeEvent.url)}
                         onHttpError={e => {
                             if (page.origins) void pageEvent('failed', e.nativeEvent.url)
                         }}
                         onError={e => void pageEvent('failed', e.nativeEvent.url)}
                         onMessage={e => {
                             const url = e.nativeEvent.url
                             if (reading.current?.id !== page.id || !pageAllowed(url, page.origins)) return
                             try {
                                 const data = JSON.parse(e.nativeEvent.data)
                                 if (page.origins) {
                                     if (data.response && reading.current.capture) {
                                         void event('browser', {
                                             id: page.id,
                                             action: 'capture',
                                             url,
                                             response: data.response
                                         })
                                     }
                                     return
                                 }
                                 const job = evaluating.current.get(data.key)
                                 if (!job) return
                                 clearTimeout(job.timer)
                                 evaluating.current.delete(data.key)
                                 job.resolve(data.value)
                             } catch {
                             }
                         }}/>
            </Animated.View>}
        </KeyboardAvoidingView>
    </SafeAreaView>
}

export default function App() {
    return <SafeAreaProvider initialMetrics={initialWindowMetrics}><Shell/></SafeAreaProvider>
}
const styles = StyleSheet.create({
    fill: {flex: 1}, web: {flex: 1, backgroundColor: 'transparent'},
    bar: {height: 44, paddingLeft: 16, alignItems: 'center', flexDirection: 'row'},
    close: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
    stroke: {position: 'absolute', width: 18, height: 1.5}
})
