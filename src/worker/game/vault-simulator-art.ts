/**
 * The uploaded Cosmodrome SVGs were auto-traced from images with a black
 * backdrop. The first path in each export is that opaque backdrop, not the
 * weapon. Retain the twelve verified hashes (including the irregular Carbine
 * backdrop), then recognise full-canvas export backgrounds in any collection.
 *
 * The R2 originals remain unchanged. Other paths, viewBox, dimensions and
 * SVG formatting are preserved byte-for-byte.
 */
export const COSMODROME_BACKGROUND_PATH_HASHES:Readonly<Record<string,string>>={
  "Seventh Seraph CQC-12":"e611aa85a13fd6d4530263e4817b4d4de36458d02d676ab82e513ad58ed3a824",
  "Seventh Seraph CQC-12 (Adept)":"9d4cd5ceb69f498088e5564b3126feefaca3a8ca146ec1060f88423bcd91b405",
  "Seventh Seraph Carbine":"3bb3b1f503c3469bb3ea857a6c02f26bb599da52c6d12efc4788aec97a364597",
  "Seventh Seraph Carbine (Adept)":"f19d5e0f2b2a209b81be300ac9acd43a5c6fac507efd8b0abf3e442028164bb5",
  "Seventh Seraph Officer Revolver":"2ac7f468c139f7f3f7e43eb7f19319e6eaae6112ece3f6ce1eaf69d70fdb93e8",
  "Seventh Seraph Officer Revolver (Adept)":"f21771749d88381282376abca278b207c5fe8567b287b781574b5597d7259436",
  "Seventh Seraph SAW":"db1cb653939ca730bdb7a6c905446665f02f8fa25e5b0f57be451f871d04c5c0",
  "Seventh Seraph SAW (Adept)":"21e55f132a747ae8581a7a53dcd7a8ea751bb800ffb0c41916283048245ca8a9",
  "Seventh Seraph SI-2":"6d9bc5ad3e6c45083508b177eac0a285eee53eb36c43cbdaf8bce779d2aab3c7",
  "Seventh Seraph SI-2 (Adept)":"cdc5a5295e7850efad85a2b1d3491db0108995bb28a5f4cdcda4b84c46db91e0",
  "Seventh Seraph VY-7":"1bdf7ec07453d34d702993a02de51b5810d6e0f3db99932d4551d66664065cc4",
  "Seventh Seraph VY-7 (Adept)":"0ab56776cb3017d282229c8fce79eda76d0ca8aff86f1ad30dc7dbf58cf8c2c7",
};

type Box={x:number;y:number;width:number;height:number};
type Point={x:number;y:number};

function attribute(tag:string,name:string):string|undefined{
  return tag.match(new RegExp("(?:^|\\s)"+name+"\\s*=\\s*([\"'])([\\s\\S]*?)\\1","i"))?.[2];
}
function number(value:string|undefined):number{
  return value!==undefined&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:px)?$/i.test(value.trim())?parseFloat(value):NaN;
}
function viewport(root:string):Box|null{
  const view=attribute(root,"viewBox")?.trim().split(/[\s,]+/).map(Number);
  const [x,y,width,height]=view?.length===4?view:[0,0,number(attribute(root,"width")),number(attribute(root,"height"))];
  return [x,y,width,height].every(Number.isFinite)&&width>0&&height>0?{x,y,width,height}:null;
}
function solidLayer(tag:string,root:string):boolean{
  // Reject transformed, clipped, masked or styled layers whose true painted
  // geometry cannot safely be inferred from their path alone.
  if(["transform","clip-path","mask","filter","class","style"].some(name=>attribute(tag,name)!==undefined||attribute(root,name)!==undefined))return false;
  const fill=attribute(tag,"fill")??attribute(root,"fill")??"black";
  if(!/^(?:#[\da-f]{3}|#[\da-f]{6}|rgba?\(\s*[\d.% ,]+\)|[a-z]+)$/i.test(fill.trim())||/^(none|transparent|inherit|currentcolor)$/i.test(fill.trim()))return false;
  if(/^rgba\(/i.test(fill))return false;
  return ["opacity","fill-opacity"].every(name=>[attribute(tag,name),attribute(root,name)].every(value=>value===undefined||Number(value)===1));
}
function rectCovers(tag:string,box:Box):boolean{
  const coordinate=(name:string,axis:"x"|"y",extent:boolean)=> {
    const raw=attribute(tag,name)??(extent?"":"0");
    const length=axis==="x"?box.width:box.height;
    if(/^[-+]?\d+(?:\.\d+)?%$/.test(raw))return parseFloat(raw)*length/100;
    return number(raw);
  };
  const x=coordinate("x","x",false),y=coordinate("y","y",false),w=coordinate("width","x",true),h=coordinate("height","y",true);
  const tx=box.width*.025,ty=box.height*.025;
  return Math.abs(x-box.x)<=tx&&Math.abs(y-box.y)<=ty&&Math.abs(x+w-box.x-box.width)<=tx&&Math.abs(y+h-box.y-box.height)<=ty;
}

// Sample filled SVG contours, without evaluating SVG or altering its other
// elements. Unknown commands are left untouched. Sampling curved segments
// also handles the slightly rounded frame from raster-to-vector exports.
function firstContour(d:string):Point[]|null{
  if(d.length>150000)return null;
  const tokens=d.match(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/gi)??[];
  if(!tokens.length||tokens.length>20000||d.replace(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?|[\s,]/gi,""))return null;
  let i=0,command="",current:Point={x:0,y:0},start:Point|null=null;
  let cubic:Point|null=null,quadratic:Point|null=null;
  const points:Point[]=[];
  // SVG fill implicitly closes a contour at the next moveto or end of the
  // path. Last Foray's export returns to its first coordinate and starts
  // the weapon-shaped cutout without an explicit Z.
  const closeContour=()=>{if(!start||points.length<4)return null;points.push(start);return points;};
  const point=(x:number,y:number,relative:boolean):Point=>({x:x+(relative?current.x:0),y:y+(relative?current.y:0)});
  while(i<tokens.length){
    if(/^[a-z]$/i.test(tokens[i]))command=tokens[i++];
    if(!command)return null;
    const relative=command===command.toLowerCase(),op=command.toUpperCase();
    if(op==="Z")return closeContour();
    const arity:Record<string,number>={M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2};
    const count=arity[op];
    if(!count||i+count>tokens.length)return null;
    const v=tokens.slice(i,i+count).map(Number);
    if(v.some(n=>!Number.isFinite(n)))return null;
    i+=count;
    if(op==="M"){
      if(start)return closeContour();
      current=point(v[0],v[1],relative);start=current;points.push(current);command=relative?"l":"L";continue;
    }
    if(!start)return null;
    let end:Point;
    if(op==="H")end={x:v[0]+(relative?current.x:0),y:current.y};
    else if(op==="V")end={x:current.x,y:v[0]+(relative?current.y:0)};
    else if(op==="C"||op==="S"){
      const a:Point=op==="C"?point(v[0],v[1],relative):cubic?{x:2*current.x-cubic.x,y:2*current.y-cubic.y}:current;
      const b=point(v[count-4],v[count-3],relative);
      end=point(v[count-2],v[count-1],relative);
      for(let step=1;step<12;step++){const t=step/12,u=1-t;points.push({x:u**3*current.x+3*u*u*t*a.x+3*u*t*t*b.x+t**3*end.x,y:u**3*current.y+3*u*u*t*a.y+3*u*t*t*b.y+t**3*end.y});}
      cubic=b;
    }else if(op==="Q"||op==="T"){
      const a:Point=op==="Q"?point(v[0],v[1],relative):quadratic?{x:2*current.x-quadratic.x,y:2*current.y-quadratic.y}:current;
      end=point(v[count-2],v[count-1],relative);
      for(let step=1;step<12;step++){const t=step/12,u=1-t;points.push({x:u*u*current.x+2*u*t*a.x+t*t*end.x,y:u*u*current.y+2*u*t*a.y+t*t*end.y});}
      quadratic=a;
    }else end=point(v[0],v[1],relative);
    if(op!=="C"&&op!=="S")cubic=null;
    if(op!=="Q"&&op!=="T")quadratic=null;
    points.push(end);current=end;
  }
  return closeContour();
}
function pathCovers(tag:string,box:Box):boolean{
  const contour=firstContour(attribute(tag,"d")??"");
  if(!contour)return false;
  // Normalize to the actual viewBox, not a particular weapon resolution.
  const points=contour.map(p=>({x:(p.x-box.x)/box.width,y:(p.y-box.y)/box.height}));
  const near=.035;
  if(points.some(p=>p.x<-.035||p.y<-.035||p.x>1.035||p.y>1.035))return false;
  if(![[0,0],[1,0],[0,1],[1,1]].every(([x,y])=>points.some(p=>Math.abs(p.x-x)<near&&Math.abs(p.y-y)<near)))return false;
  // Cover almost the entire length of each canvas edge, even if a traced
  // weapon joins one edge and cuts a notch into the background. Use union
  // lengths so a repeated short segment cannot masquerade as an entire edge.
  const edgeCoverage=(axis:"x"|"y",edge:number)=>{
    const along=axis==="x"?"y":"x";
    const intervals:[number,number][]=[];
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];
      if(Math.abs(a[axis]-edge)<=near&&Math.abs(b[axis]-edge)<=near)intervals.push([Math.max(0,Math.min(a[along],b[along])),Math.min(1,Math.max(a[along],b[along]))]);
    }
    intervals.sort((a,b)=>a[0]-b[0]);
    let covered=0,end=0;
    for(const [a,b] of intervals){covered+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
    return covered;
  };
  if(!(["x","y"] as const).every(axis=>[0,1].every(edge=>edgeCoverage(axis,edge)>=.90)))return false;
  const area=Math.abs(points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p.x*q.y-q.x*p.y;},0))/2;
  return area>=.5&&area<=1.12;
}

export async function removeSimulatorBackdrop(name:string,svg:string):Promise<string>{
  // Inspect only the first direct drawable in the root. Preserve the SVG's
  // viewBox, metadata, subsequent paths, and all other bytes.
  const first=svg.match(/^(\s*(?:<\?xml[^?]*\?>\s*)?(<svg\b[^>]*>)\s*(?:(?:<!--[\s\S]*?-->|<(?:title|desc|metadata|defs)\b[^>]*>[\s\S]*?<\/(?:title|desc|metadata|defs)>)\s*)*)(<(path|rect)\b[^>]*(?:\/>|>\s*<\/\4>))/i);
  if(!first)return svg;
  const [,prefix,root,layer,kind]=first;
  const rest=svg.slice(first[0].length);
  // Never remove the only artwork in an SVG.
  if(!/<(?:path|rect|circle|ellipse|polygon|polyline|line|image|use|g)\b/i.test(rest))return svg;
  const expected=Object.hasOwn(COSMODROME_BACKGROUND_PATH_HASHES,name)?COSMODROME_BACKGROUND_PATH_HASHES[name]:undefined;
  if(expected&&kind.toLowerCase()==="path"){
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(layer));
    const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
    if(hash===expected)return prefix+rest;
  }
  const box=viewport(root);
  if(!box||!solidLayer(layer,root))return svg;
  const backdrop=kind.toLowerCase()==="rect"?rectCovers(layer,box):pathCovers(layer,box);
  return backdrop?prefix+rest:svg;
}
