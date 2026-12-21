import { CACHE_KINDS, type CacheKind, type CacheProgress } from "../../shared/pinnacle-caches.ts";
import type { WeeklyStatus } from "../../shared/weekly-caches.ts";

export type HomeCacheEntry = { kind: CacheKind; completed: number; required: number; status: "progress" | "ready" | "claimed" | "choice" | "unavailable" };
const unavailable = (kind: CacheKind): HomeCacheEntry => ({kind,completed:0,required:0,status:"unavailable"});
export function dailyCacheEntries(caches: CacheProgress[] | undefined, day: number): HomeCacheEntry[] {
  return CACHE_KINDS.map(kind => {
    const cache = caches?.find(c => c.kind === kind && c.day === day);
    if (!cache) return unavailable(kind);
    return {kind,completed:Math.min(cache.completedCount,cache.requiredCount),required:cache.requiredCount,status:cache.claimed?"claimed":cache.ready?"ready":"progress"};
  });
}
export function weeklyCacheEntries(status: WeeklyStatus | null): HomeCacheEntry[] {
  return CACHE_KINDS.map(kind => {
    const cache = status?.caches.find(c => c.kind === kind && c.weekStart === status.weekStart);
    if (!cache) return unavailable(kind);
    const objectives = [...cache.website,...cache.inGame];
    return {kind,completed:objectives.reduce((sum,o)=>sum+Math.max(0,Math.min(o.completed,o.required)),0),required:objectives.reduce((sum,o)=>sum+o.required,0),status:cache.receipt?(cache.choiceReceipt?"claimed":"choice"):cache.ready?"ready":"progress"};
  });
}
export function remainingCaches(entries: HomeCacheEntry[]): number | null {
  return entries.some(e=>e.status==="unavailable")?null:entries.filter(e=>e.status!=="claimed"&&e.status!=="choice").length;
}
