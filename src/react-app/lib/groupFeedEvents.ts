type Event = {id:number; player:string; avatarUrl?:string|null; activity:string; activityType:string; origin?:"destiny2"|"discordiny"; createdAt:string; weapon:{name:string;adept:boolean}|null};
export function groupFeedEvents<T extends Event>(events: readonly T[]) {
  const groups: (T & {drops: NonNullable<T["weapon"]>[]})[] = [];
  const seen = new Set<number>();
  const time = (value:string) => Date.parse(value.replace(" ","T") + (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? "" : "Z"));
  const isDrop = (event:Event) => !!event.weapon && !["masterwork","legendary_achievement","exotic_achievement"].includes(event.activityType);
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    const previous = groups[groups.length-1];
    if (previous && ((isDrop(event) && isDrop(previous) && previous.activity === event.activity && previous.activityType === event.activityType && (previous.origin??"discordiny")===(event.origin??"discordiny")) || (event.activityType === "masterwork" && previous.activityType === "masterwork" && !!event.weapon && !!previous.weapon)) && previous.player === event.player && previous.avatarUrl === event.avatarUrl && Math.abs(time(previous.createdAt)-time(event.createdAt)) <= 600000) {
      previous.drops.push(event.weapon! as NonNullable<T["weapon"]>);
    } else {
      groups.push({...event,drops: event.weapon ? [event.weapon as NonNullable<T["weapon"]>] : []});
    }
  }
  return groups;
}
