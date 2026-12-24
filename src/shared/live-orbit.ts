import type {OrbitConceptData,OrbitPreviewState,OrbitId} from "./orbit-concept.ts";
import type {OrbitClaimResult} from "./orbit-crate-rewards.ts";
export type LiveOrbitSnapshot={data:OrbitConceptData;state:OrbitPreviewState;serverTime:number;version:number;legacySeconds:number;legacyZone:string|null};
export type LiveOrbitMutation={snapshot:LiveOrbitSnapshot;receipt?:OrbitClaimResult;before?:{current:number;currentXp:number;nextXp:number;percentage:number}};
export type OrbitProfileProgress={
  currentOrbit:OrbitId|null;
  unlocked:number;
  total:number;
  orbits:{id:OrbitId;name:string;unlocked:number;total:number}[];
  nextDestination:string|null;
};
