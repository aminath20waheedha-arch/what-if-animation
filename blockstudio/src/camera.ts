/** Shared orbit-camera state (mutable; read every frame by the viewport). */
export interface Cam { yaw: number; pitch: number; dist: number; target: [number, number, number] }
export const cam: Cam = { yaw: 0.7, pitch: 0.32, dist: 36, target: [0, 1, 0] };
export function resetCam() { Object.assign(cam, { yaw: 0.7, pitch: 0.32, dist: 36, target: [0, 1, 0] }); }
