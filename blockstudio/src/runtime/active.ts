/** The game runtime of the current Play session (null while editing). Read by the play HUD. */
import type { Runtime } from './runtime';
export const active: { rt: Runtime | null } = { rt: null };
