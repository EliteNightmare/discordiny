export const EXPLORE_MAX_SECONDS=24*60*60;
export const EXPLORATION_TOKEN_INTERVAL_SECONDS=4*60*60;

// Only full elapsed blocks count. No random roll, fractional credit, or
// accrual beyond the exploration timer's existing 24-hour cap.
export function explorationWeaponTokens(elapsedSeconds:number):number {
  if(!Number.isFinite(elapsedSeconds)||elapsedSeconds<=0)return 0;
  return Math.floor(Math.min(EXPLORE_MAX_SECONDS,elapsedSeconds)/EXPLORATION_TOKEN_INTERVAL_SECONDS);
}
