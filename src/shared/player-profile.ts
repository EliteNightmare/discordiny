import type {OrbitProfileProgress} from "./live-orbit.ts";

export type PlayerDirectoryEntry={
  id:number;
  name:string;
  username:string;
  avatarUrl:string;
};
export type PlayerActivityStats={runs:number;activeDays:number;activitySeconds:number};
export type PlayerProfile={
  player:PlayerDirectoryEntry;
  level:{current:number;totalXp:number;currentXp:number;nextXp:number;percentage:number};
  power:{total:number;breakdown:{weapons:number;armor:number;artifacts:number;level:number}};
  weapons:{owned:number;total:number;masterworked:number};
  orbitProgress:OrbitProfileProgress;
  activityStats:PlayerActivityStats|null;
};
export type PlayerSearchResponse={players:PlayerDirectoryEntry[]};
