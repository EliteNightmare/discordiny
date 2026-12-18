/** Private per-tab snapshots, separated by response shape. */
export type ProfileView = "full" | "overview" | "level" | "materials";
const cached = new Map<ProfileView, {at:number; data:unknown}>();
const pending = new Map<ProfileView, Promise<unknown>>();
let generation = 0;

export function invalidateProfileSnapshot(): void {
  generation++;
  cached.clear();
  pending.clear();
}

export async function fetchProfileSnapshot<T>(maxAgeMs = 8000, view: ProfileView = "full"): Promise<T> {
  const snapshot = cached.get(view);
  if (snapshot && Date.now() - snapshot.at < maxAgeMs) return snapshot.data as T;
  const existing = pending.get(view);
  if (existing) return existing as Promise<T>;
  const started = generation;
  const request = (async () => {
    const response = await fetch(`/api/game/profile?view=${view}`, { credentials:"include" });
    if (!response.ok) throw new Error("Unable to load profile");
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || (data as {authenticated?:boolean}).authenticated !== true) throw new Error("Not authenticated");
    if (started === generation) cached.set(view,{at:Date.now(),data});
    return data;
  })();
  pending.set(view,request);
  try { return await request as T; }
  finally { if (pending.get(view) === request) pending.delete(view); }
}
