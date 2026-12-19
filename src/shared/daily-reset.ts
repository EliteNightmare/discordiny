// Use the UTC date on which the reset window ENDS as the persisted key.
// This keeps keys monotonic when migrating from midnight resets: before
// 17:00 today's existing key stays valid; at 17:00 the next key begins.
export const DAILY_RESET_SECONDS=86400;
export const DAILY_RESET_OFFSET_SECONDS=17*3600;
export function dailyResetIndex(nowSeconds:number):number {
  return Math.floor((nowSeconds+DAILY_RESET_SECONDS-DAILY_RESET_OFFSET_SECONDS)/DAILY_RESET_SECONDS);
}
export function dailyResetStartSeconds(index:number):number {
  return (index-1)*DAILY_RESET_SECONDS+DAILY_RESET_OFFSET_SECONDS;
}
export function secondsUntilDailyReset(nowSeconds:number):number {
  return dailyResetStartSeconds(dailyResetIndex(nowSeconds)+1)-nowSeconds;
}
