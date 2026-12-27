import React, {useEffect, useState} from 'react'
import * as SplashScreen from 'expo-splash-screen'
import {AccessibilityInfo, Animated, Easing, StyleSheet, useAnimatedValue, useWindowDimensions} from 'react-native'
import Svg, {Path} from 'react-native-svg'

SplashScreen.setOptions({duration: 0})

const Stroke = Animated.createAnimatedComponent(Path)
const easing = Easing.bezier(0.36, 0, 0.24, 1)
const letters = [
    [0, 68, 'M6 52 V8 H30 M6 28 H25'],
    [34, 86, 'M28 7 V52 M28 37 C28 27 24 21 17 21 C8 21 4 28 4 37 C4 47 9 53 17 53 Q26 53 28 42'],
    [70, 58, 'M5 22 V42 Q5 53 15 53 Q25 53 28 40 M28 22 V52'],
    [105, 141, 'M5 52 V8 L34 52 V8'],
    [146, 63, 'M5 26 Q10 21 18 21 Q28 21 28 32 V52 M28 34 Q6 32 4 42 Q3 52 14 53 Q23 54 28 44'],
    [181, 65, 'M3 22 L15.5 52 L28 22']
]

function line(progress, length, start, end) {
    return {
        strokeDasharray: [length, length],
        strokeDashoffset: progress.interpolate({
            inputRange: [start, end], outputRange: [length, 0], easing, extrapolate: 'clamp'
        }),
        strokeOpacity: progress.interpolate({
            inputRange: [start, start + 0.02], outputRange: [0, 1], extrapolate: 'clamp'
        })
    }
}

export function LaunchLogo({palette, ready}) {
    const {width, height} = useWindowDimensions()
    const scale = Math.min(1, width / 320, height / 240)
    const progress = useAnimatedValue(0)
    const opacity = useAnimatedValue(1)
    const [reduced, setReduced] = useState(null)
    const [hidden, setHidden] = useState(false)

    useEffect(() => {
        void AccessibilityInfo.isReduceMotionEnabled().then(setReduced, () => setReduced(false))
    }, [])

    useEffect(() => {
        if (reduced !== false) {
            if (reduced === null && !ready) return
            progress.setValue(1)
            if (ready) setHidden(true)
            return
        }
        progress.stopAnimation(value => {
            const duration = Math.round((1 - value) * (ready ? 520 : 1100))
            if (duration > 0) Animated.timing(progress, {
                toValue: 1, duration, easing: Easing.linear, useNativeDriver: false, isInteraction: false
            }).start()
            if (ready) Animated.timing(opacity, {
                toValue: 0, duration: duration + 190, easing: Easing.in(Easing.cubic),
                useNativeDriver: true, isInteraction: false
            }).start(({finished}) => {
                if (finished) setHidden(true)
            })
        })
        return () => {
            progress.stopAnimation()
            opacity.stopAnimation()
        }
    }, [progress, opacity, ready, reduced])

    if (hidden) return null
    const translateX = progress.interpolate({
        inputRange: [0.43, 0.68], outputRange: [0, -93 * scale],
        easing: Easing.bezier(0.45, 0, 0.15, 1), extrapolate: 'clamp'
    })
    return <Animated.View pointerEvents={ready ? 'none' : 'auto'}
                          style={[styles.cover, {backgroundColor: palette.bg, opacity}]}>
        <Animated.View style={{transform: [{translateX}]}}>
            <Svg width={120 * scale} height={120 * scale} viewBox="0 0 512 512" fill="none" stroke={palette.text}
                 strokeWidth={33} strokeLinecap="round" strokeLinejoin="round">
                <Stroke d="M256 106a150 150 0 1 1 0 300a150 150 0 1 1 0-300"
                        {...line(progress, Math.ceil(300 * Math.PI), 0, 0.39)}/>
                <Stroke d="M322 189l-33 100-100 33 33-100Z"
                        {...line(progress, Math.ceil(4 * Math.hypot(33, 100)), 0.23, 0.48)}/>
            </Svg>
        </Animated.View>
        <Svg width={168 * scale} height={50 * scale} viewBox="0 0 214 64" fill="none" stroke={palette.text}
             style={{position: 'absolute', left: '50%', marginLeft: -36 * scale}}
             strokeWidth={4.4} strokeLinecap="round" strokeLinejoin="round">
            {letters.map(([x, length, d], index) => {
                const start = 0.62 + index * 0.04
                return <Stroke key={x} transform={`translate(${x} 0)`} d={d}
                               {...line(progress, length, start, start + 0.18)}/>
            })}
        </Svg>
    </Animated.View>
}

const styles = StyleSheet.create({
    cover: {...StyleSheet.absoluteFill, zIndex: 3, alignItems: 'center', justifyContent: 'center'}
})
