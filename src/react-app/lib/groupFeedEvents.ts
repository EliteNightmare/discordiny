type Event = {id:number; playerId?:number; player:string; avatarUrl?:string|null; activity:string; activityType:string; bundleId?:string; origin?:"destiny2"|"discordiny"; createdAt:string; weapon:{name:string;adept:boolean}|null};
export function groupFeedEvents<T extends Event>(events: readonly T[]) {
  const groups: (T & {drops: NonNullable<T["weapon"]>[]})[] = [];
  const seen = new Set<number>();
  const explorationBundles = new Map<string, (typeof groups)[number]>();
  const time = (value:string) => Date.parse(value.replace(" ","T") + (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? "" : "Z"));
  const identity=(event:Event)=>event.playerId===undefined?JSON.stringify([event.player,event.avatarUrl??null]):String(event.playerId);
  const isDrop = (event:Event) => !!event.weapon && !["masterwork","legendary_achievement","exotic_achievement"].includes(event.activityType);
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const exploration=event.activityType==="exploration"&&(event.origin??"discordiny")==="discordiny"&&isDrop(event);
    // New claims have an exact transaction ID, so another player's interleaved
    // announcement or a new claim can never split or merge their weapon bundle.
    if(exploration&&event.bundleId){
      const bundleKey=JSON.stringify([identity(event),event.bundleId]);
      const existing=explorationBundles.get(bundleKey);
      if(existing){existing.drops.push(event.weapon! as NonNullable<T["weapon"]>);continue;}
      const group={...event,activity:"Exploration",drops:[event.weapon! as NonNullable<T["weapon"]>]};
      groups.push(group);explorationBundles.set(bundleKey,group);continue;
    }
    const previous = groups[groups.length-1];
    if (previous && ((isDrop(event) && isDrop(previous) && (previous.activity === event.activity || (exploration&&previous.activityType==="exploration")) && previous.activityType === event.activityType && !previous.bundleId && !event.bundleId && (previous.origin??"discordiny")===(event.origin??"discordiny")) || (event.activityType === "masterwork" && previous.activityType === "masterwork" && !!event.weapon && !!previous.weapon)) && identity(previous) === identity(event) && Math.abs(time(previous.createdAt)-time(event.createdAt)) <= 600000) {
      previous.drops.push(event.weapon! as NonNullable<T["weapon"]>);
    } else {
      groups.push({...event,...(exploration?{activity:"Exploration"}:{}),drops: event.weapon ? [event.weapon as NonNullable<T["weapon"]>] : []});
    }
  }
  return groups;
}
