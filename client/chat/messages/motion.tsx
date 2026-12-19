import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Platform } from "react-native";

const nativeDriver = Platform.OS !== "web";

/** The system's Reduce Motion (prefers-reduced-motion on the web). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then((value) => alive && setReduced(value)).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener?.("reduceMotionChanged", (value: boolean) => setReduced(value));
    return () => {
      alive = false;
      subscription?.remove?.();
    };
  }, []);
  return reduced;
}

export type EntranceKind = "send" | "reply" | "pop";

/**
 * Messages' arrivals: a sent bubble springs up from the input and settles, a reply
 * fades in growing from its tail, the typing bubble pops. `flipped` is set inside an
 * inverted list, where a cell's "up" is reversed.
 */
export function Entrance({ kind, active, flipped = false, origin, children }: { kind: EntranceKind; active: boolean; flipped?: boolean; origin: "left" | "right"; children: ReactNode }) {
  const reduced = useReducedMotion();
  const animate = active && !reduced;
  const progress = useRef(new Animated.Value(animate ? 0 : 1)).current;
  useEffect(() => {
    if (!animate) {
      progress.setValue(1);
      return;
    }
    const animation = kind === "reply"
      ? Animated.spring(progress, { toValue: 1, damping: 18, stiffness: 220, mass: 0.9, useNativeDriver: nativeDriver })
      : Animated.spring(progress, { toValue: 1, damping: 13, stiffness: 260, mass: 0.8, useNativeDriver: nativeDriver });
    animation.start();
    return () => animation.stop();
  }, [animate, kind, progress]);
  // Always the same wrapper, so content never remounts when motion settles or the setting changes.
  if (!animate) return <Animated.View>{children}</Animated.View>;
  const rise = kind === "send" ? 46 : kind === "reply" ? 10 : 4;
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [flipped ? -rise : rise, 0] });
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [kind === "send" ? 0.86 : kind === "reply" ? 0.94 : 0.6, 1] });
  const opacity = progress.interpolate({ inputRange: [0, 0.35, 1], outputRange: [kind === "send" ? 0.6 : 0, 1, 1], extrapolate: "clamp" });
  return (
    <Animated.View style={{ opacity, transform: [{ translateY }, { scale }], transformOrigin: origin === "right" ? "right bottom" : "left bottom" } as object}>
      {children}
    </Animated.View>
  );
}
