/** A hit region in the same intrinsic coordinate space as displayed artwork. */
export type WeaponHitShape={width:number;height:number;path:string;left:number;right:number};

// High enough for fine sights, barrels and trigger gaps, while bounding CPU
// and memory when a collection contains many very large SVG exports.
const MAX_DIMENSION=640;
const SHAPE_CACHE_LIMIT=192;
const hitShapeCache=new Map<string,WeaponHitShape|null>();
const ALPHA_THRESHOLD=16;

export function hitShapeFromAlpha(data:ArrayLike<number>,width:number,height:number,threshold=ALPHA_THRESHOLD):WeaponHitShape{
  // Merge identical horizontal opaque runs on adjacent rows into rectangles.
  // Nonzero fill of their union preserves holes and detached weapon details.
  type Run={left:number;right:number;top:number;bottom:number};
  let active=new Map<string,Run>();
  const commands:string[]=[];
  let minX=width,maxX=0;
  const flush=({left,right,top,bottom}:Run)=>{
    const span=right-left;
    commands.push("M"+left+" "+top+"h"+span+"v"+(bottom-top)+"h-"+span+"Z");
  };
  for(let y=0;y<height;y++){
    const next=new Map<string,Run>();
    for(let x=0;x<width;){
      while(x<width&&data[(y*width+x)*4+3]<threshold)x++;
      const left=x;
      while(x<width&&data[(y*width+x)*4+3]>=threshold)x++;
      if(left===x)break;
      minX=Math.min(minX,left);maxX=Math.max(maxX,x);
      const key=left+":"+x;
      const previous=active.get(key);
      if(previous){previous.bottom=y+1;next.set(key,previous);active.delete(key);}
      else next.set(key,{left,right:x,top:y,bottom:y+1});
    }
    for(const run of active.values())flush(run);
    active=next;
  }
  for(const run of active.values())flush(run);
  return {width,height,path:commands.join(""),left:commands.length?minX:0,right:commands.length?maxX:width};
}

/** Sample the already loaded image, without a second SVG request. */
export function sampleWeaponHitShape(image:HTMLImageElement):WeaponHitShape|null{
  const {naturalWidth,naturalHeight}=image;
  if(!naturalWidth||!naturalHeight)return null;
  const src=image.currentSrc||image.src;
  const key=src?src+"|"+naturalWidth+"x"+naturalHeight:"";
  if(key&&hitShapeCache.has(key)){
    const cached=hitShapeCache.get(key)??null;
    hitShapeCache.delete(key);hitShapeCache.set(key,cached);
    return cached;
  }
  const remember=(shape:WeaponHitShape|null)=>{
    if(key){
      hitShapeCache.set(key,shape);
      if(hitShapeCache.size>SHAPE_CACHE_LIMIT)hitShapeCache.delete(hitShapeCache.keys().next().value!);
    }
    return shape;
  };
  const scale=Math.min(1,MAX_DIMENSION/Math.max(naturalWidth,naturalHeight));
  const width=Math.max(1,Math.round(naturalWidth*scale)),height=Math.max(1,Math.round(naturalHeight*scale));
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  try{
    const context=canvas.getContext("2d",{willReadFrequently:true});
    if(!context)return null;
    context.drawImage(image,0,0,width,height);
    return remember(hitShapeFromAlpha(context.getImageData(0,0,width,height).data,width,height));
  }catch{
    // Cross-origin fallback icons may not allow canvas reads. SVG artwork is
    // same-origin, and must never silently become a rectangular hit area.
    return remember(null);
  }finally{canvas.width=0;canvas.height=0;}
}

/** An opaque fallback icon can be selected within its displayed image only. */
export function iconHitShape(image:HTMLImageElement):WeaponHitShape|null{
  const width=image.naturalWidth,height=image.naturalHeight;
  return width>0&&height>0?{width,height,path:"M0 0H"+width+"V"+height+"H0Z",left:0,right:width}:null;
}

/** Right-hand clipping offset relative to the center of the fitted image.
 * Measure progress over the painted silhouette, not transparent SVG padding.
 * Mirroring changes the artwork bounds, not the displayed fill direction.
 */
export function weaponOutlineCut(shape:WeaponHitShape,progress:number,mirrored:boolean){
  const fraction=Math.min(1,Math.max(0,Number.isFinite(progress)?progress:0));
  const left=mirrored?shape.width-shape.right:shape.left;
  const right=mirrored?shape.width-shape.left:shape.right;
  return .5-(left+(right-left)*fraction)/shape.width;
}
