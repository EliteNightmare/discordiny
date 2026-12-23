import type {OrbitConceptData,OrbitPreviewState} from "./orbit-concept.ts";
import type {OrbitClaimResult} from "./orbit-crate-rewards.ts";
export type LiveOrbitSnapshot={data:OrbitConceptData;state:OrbitPreviewState;serverTime:number;version:number;legacySeconds:number;legacyZone:string|null};
export type LiveOrbitMutation={snapshot:LiveOrbitSnapshot;receipt?:OrbitClaimResult;before?:{current:number;currentXp:number;nextXp:number;percentage:number}};
