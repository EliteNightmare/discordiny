/**
 * The uploaded Cosmodrome SVGs were auto-traced from images with a black
 * backdrop. The first path in each export is that opaque backdrop, not the
 * weapon. Fingerprint only the twelve inspected paths, so replacing an SVG
 * later cannot accidentally delete its first real weapon detail.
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
export async function removeSimulatorBackdrop(name:string,svg:string):Promise<string>{
  const expected=Object.hasOwn(COSMODROME_BACKGROUND_PATH_HASHES,name)?COSMODROME_BACKGROUND_PATH_HASHES[name]:undefined;
  if(!expected)return svg;
  // Match the root's first direct path only, never a path elsewhere in the artwork.
  const first=svg.match(/^(\s*(?:<\?xml[^?]*\?>\s*)?<svg\b[^>]*>\s*)(<path\b[^>]*(?:\/>|>\s*<\/path>))/i);
  if(!first)return svg;
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(first[2]));
  const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  if(hash!==expected)return svg;
  return first[1]+svg.slice(first[0].length);
}
