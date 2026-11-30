/**
 * Multi-touch router. React Native has one responder at a time, so two PanResponders (camera and
 * joystick) can't both track a finger: the second finger is delivered to whichever view owns the
 * gesture. Instead the viewport owns every finger and this router assigns each one a role from
 * where it first landed (joystick, jump, camera, ...), tracked by touch identifier.
 */
import { GestureResponderEvent } from 'react-native';

export interface Finger { id: number; role: string; sx: number; sy: number; x: number; y: number; px: number; py: number; t: number }

export interface RouterHooks {
  /** Pick a role for a finger that just landed at (x, y) in viewport coordinates. */
  roleAt: (x: number, y: number) => string;
  down: (f: Finger, all: Finger[]) => void;
  /** Called once per move event with every finger that moved. */
  move: (moved: Finger[], all: Finger[]) => void;
  up: (f: Finger, all: Finger[]) => void;
  /** First finger down / last finger up (used to switch to continuous rendering). */
  active?: (on: boolean) => void;
}

interface RawTouch { identifier: number | string; pageX: number; pageY: number }

export function createRouter(origin: { x: number; y: number }, hooks: RouterHooks) {
  const fingers = new Map<number, Finger>();
  const list = () => [...fingers.values()].sort((a, b) => a.t - b.t);
  const idOf = (t: RawTouch) => Number(t.identifier);

  const add = (t: RawTouch) => {
    const id = idOf(t);
    if (fingers.has(id)) remove(t); // a lost "up" for a reused identifier
    const x = t.pageX - origin.x, y = t.pageY - origin.y;
    const f: Finger = { id, role: hooks.roleAt(x, y), sx: x, sy: y, x, y, px: x, py: y, t: Date.now() + fingers.size * 1e-3 };
    if (!fingers.size) hooks.active?.(true);
    fingers.set(id, f);
    hooks.down(f, list());
  };
  const remove = (t: RawTouch) => {
    const f = fingers.get(idOf(t));
    if (!f) return;
    f.x = t.pageX - origin.x; f.y = t.pageY - origin.y;
    fingers.delete(f.id);
    hooks.up(f, list());
    if (!fingers.size) hooks.active?.(false);
  };
  const clear = () => {
    for (const f of list()) { fingers.delete(f.id); hooks.up(f, list()); }
    hooks.active?.(false);
  };

  const touchesOf = (e: GestureResponderEvent, key: 'changedTouches' | 'touches'): RawTouch[] => {
    const arr = (e.nativeEvent as any)[key] as RawTouch[] | undefined;
    if (arr && arr.length) return arr;
    // Mouse on web: a single pointer without a touch list.
    const n = e.nativeEvent as any;
    return [{ identifier: 0, pageX: n.pageX, pageY: n.pageY }];
  };

  return {
    clear,
    handlers: {
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onResponderStart: (e: GestureResponderEvent) => {
        // changedTouches = fingers that just went down; anything in `touches` we don't know yet
        // (a start we missed) is added too.
        for (const t of touchesOf(e, 'changedTouches')) if (!fingers.has(idOf(t))) add(t);
        for (const t of touchesOf(e, 'touches')) if (!fingers.has(idOf(t))) add(t);
      },
      onResponderMove: (e: GestureResponderEvent) => {
        const moved: Finger[] = [];
        for (const t of touchesOf(e, 'touches')) {
          const f = fingers.get(idOf(t));
          if (!f) continue;
          const x = t.pageX - origin.x, y = t.pageY - origin.y;
          if (x === f.x && y === f.y) continue;
          f.px = f.x; f.py = f.y; f.x = x; f.y = y;
          moved.push(f);
        }
        if (moved.length) hooks.move(moved, list());
      },
      onResponderEnd: (e: GestureResponderEvent) => {
        for (const t of touchesOf(e, 'changedTouches')) remove(t);
      },
      onResponderRelease: () => { if (fingers.size) clear(); },
      onResponderTerminate: () => clear(),
    },
  };
}
