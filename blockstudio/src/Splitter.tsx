import React, { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { T } from './theme';

/**
 * Drag handle between two docked windows, like the sash between Studio windows.
 * The visible line is 1pt; the touch strip is 16pt so a finger can grab it.
 * `onDrag` receives the total movement (points) since the drag started.
 */
export function Splitter({ direction, onStart, onDrag, onEnd }: {
  direction: 'vertical' | 'horizontal'; // vertical = a vertical bar you drag left/right
  onStart?: () => void;
  onDrag: (delta: number) => void;
  onEnd?: () => void;
}) {
  const cb = useRef({ onStart, onDrag, onEnd });
  cb.current = { onStart, onDrag, onEnd };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => cb.current.onStart?.(),
    onPanResponderMove: (_e, g) => cb.current.onDrag(direction === 'vertical' ? g.dx : g.dy),
    onPanResponderRelease: () => cb.current.onEnd?.(),
    onPanResponderTerminate: () => cb.current.onEnd?.(),
  }), [direction]);
  const vertical = direction === 'vertical';
  return (
    <View
      {...pan.panHandlers}
      accessibilityRole="adjustable"
      accessibilityLabel={vertical ? 'Resize panel width' : 'Resize panel height'}
      style={vertical ? s.vHit : s.hHit}
      hitSlop={vertical ? { left: 6, right: 6 } : { top: 6, bottom: 6 }}
    >
      <View style={vertical ? s.vLine : s.hLine} />
      <View style={vertical ? s.vGrip : s.hGrip} />
    </View>
  );
}

const s = StyleSheet.create({
  vHit: { width: 8, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', backgroundColor: T.border, zIndex: 5 },
  hHit: { height: 8, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', backgroundColor: T.border, zIndex: 5 },
  vLine: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: T.divider },
  hLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: T.divider },
  vGrip: { width: 3, height: 28, borderRadius: 2, backgroundColor: T.faint },
  hGrip: { height: 3, width: 28, borderRadius: 2, backgroundColor: T.faint },
});
