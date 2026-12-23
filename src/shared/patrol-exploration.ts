// Patrol is a separate exploration bonus, not a regular reward-rule category.
export const PATROL_MODE=6;
export const PATROL_CRATE_SECONDS=120;
export const patrolCycles=(seconds:number)=>Number.isSafeInteger(seconds)&&seconds>0?Math.floor(seconds/PATROL_CRATE_SECONDS):0;
// Empty destination = verified, unattributed patrol time; no bonus crates.
export type PatrolCredit={destination:string;seconds:number;cycles:number;reports:number};
