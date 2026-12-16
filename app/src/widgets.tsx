import type { Glance } from './core/os';
import type { Goal } from './core/goals';

// Widgets and Live Activities are iPhone only. Metro picks widgets.ios.tsx there, as long as both
// files end in .tsx: it looks for every kind of .ts file first.

export const liveSupported = false;
export function showGlance(_glance: Glance): void {}
export async function startDeadline(_goal: Goal): Promise<void> {}
export const deadlineShowing = (): boolean => false;
