export const EXPLORE_MAX_SECONDS=24*60*60;
export const EXPLORATION_TOKEN_INTERVAL_SECONDS=4*60*60;

// Only full elapsed blocks count. No random roll, fractional credit, or
// accrual beyond the exploration timer's existing 24-hour cap.
export function explorationWeaponTokens(elapsedSeconds:number):number {
  if(!Number.isFinite(elapsedSeconds)||elapsedSeconds<=0)return 0;
  return Math.floor(Math.min(EXPLORE_MAX_SECONDS,elapsedSeconds)/EXPLORATION_TOKEN_INTERVAL_SECONDS);
}

// The active travel list excludes event-only locations. Legacy profiles still
// pointing to a retired destination can claim safely without losing elapsed time.
export const EXPLORATION_DESTINATIONS=["Cosmodrome","EDZ","Nessus","Dreaming City","Moon","Europa","Throne World","Neomuna","Pale Heart"] as const;
export type ExplorationDestination=typeof EXPLORATION_DESTINATIONS[number];
export function activeExplorationDestination(zone:string):ExplorationDestination {
  return EXPLORATION_DESTINATIONS.find(destination=>destination.toLowerCase()===zone?.trim().toLowerCase())??"Cosmodrome";
}
export function isExplorationDestination(zone:unknown):zone is ExplorationDestination {
  return typeof zone==="string"&&EXPLORATION_DESTINATIONS.some(destination=>destination===zone);
}
