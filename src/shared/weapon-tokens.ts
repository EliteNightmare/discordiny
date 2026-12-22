export const WEAPON_TOKEN = "Weapon Token";
export const DAILY_WEAPON_TOKENS = 3;
export const WEEKLY_WEAPON_TOKENS = 7;
export const EMPTY_WEAPON_SLOT_TOKENS = 3;
export const CACHE_ADEPT_CHANCE = .20;
export const COMPLETE_NORMAL_ADEPT_CHANCE = .30;
export const WEAPON_TOKEN_COST = {normal:4,adept:8} as const;
export const WEAPON_TOKEN_TOOLTIP = "Weapon Tokens: Obtain these from Daily and Weekly caches. Spend them in the Vault to unlock any regular activity weapon of your choice. Exchange them for upgrade materials in the Token Store.";
export const CACHE_WEAPON_TOOLTIP = "Each roll can grant an unowned weapon from the full cache category pool. While normal weapons remain, there is a 20% Adept chance. Once all normal weapons are owned, each roll has a 30% chance of an unowned Adept, otherwise it grants 3 extra Weapon Tokens. Empty rolls also grant 3 extra tokens.";

export const TOKEN_STORE_OFFERS = [
  {id:"enhancement-core",material:"Enhancement Core",label:"Enhancement Cores",cost:1,amount:500},
  {id:"enhancement-prism",material:"Enhancement Prism",label:"Enhancement Prisms",cost:1,amount:350},
  {id:"ascendant-shard",material:"Ascendant Shard",label:"Ascendant Shards",cost:2,amount:175},
  {id:"ascendant-alloy",material:"Ascendant Alloy",label:"Ascendant Alloys",cost:3,amount:100},
] as const;
export type TokenStoreOffer = typeof TOKEN_STORE_OFFERS[number];
export type TokenStoreReceipt = {
  success:true;
  offerId:TokenStoreOffer["id"];
  material:TokenStoreOffer["material"];
  amount:number;
  cost:number;
  balance:number;
  materialBalance:number;
};
