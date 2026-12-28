/** Armory prototype progression only. No account data or materials are mutated. */
export const ARMORY_MAJOR_RANKS=[11,21,31,41,50] as const;
export function canSimulateArmoryEvolution(rank:number,target:number,forged:readonly number[],attuned:boolean):boolean{
  return Number.isInteger(rank)&&rank>=1&&target===rank+1&&target<=50&&
    attuned&&[0,1,2,3,4].every(slot=>forged.includes(slot));
}
