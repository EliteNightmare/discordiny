/** Four complete, 16:9 fragments form a 2×2 image. Keep the IDs in
 * row-major order for the existing server-side validation. */
export function swapContestPieces<T>(pieces:readonly T[],from:number,to:number):T[] {
  const next=[...pieces];
  if(Number.isInteger(from)&&Number.isInteger(to)&&from>=0&&to>=0&&from<next.length&&to<next.length&&from!==to)
    [next[from],next[to]]=[next[to],next[from]];
  return next;
}
export function scrambleContestSlider<T extends {id:number}>(pieces:readonly T[],random=Math.random):T[] {
  const shuffled=[...pieces];
  for(let i=shuffled.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));
    [shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];
  }
  return shuffled.length>1&&shuffled.every((piece,index)=>piece.id===index+1)
    ?swapContestPieces(shuffled,0,1):shuffled;
}
export function contestPosition(rect:{left:number;top:number;width:number;height:number},clientX:number,clientY:number):number|null{
  const x=clientX-rect.left,y=clientY-rect.top;
  if(rect.width<=0||rect.height<=0||x<0||y<0||x>=rect.width||y>=rect.height)return null;
  return Math.floor(y/(rect.height/2))*2+Math.floor(x/(rect.width/2));
}
