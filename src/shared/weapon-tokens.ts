export const WEAPON_TOKEN = "Weapon Token";
export const DAILY_WEAPON_TOKENS = 3;
export const WEEKLY_WEAPON_TOKENS = 7;
export const EMPTY_WEAPON_SLOT_TOKENS = 3;
export const CACHE_ADEPT_CHANCE = .20;
export const COMPLETE_NORMAL_ADEPT_CHANCE = .30;
// Category pricing is independent of the daily and weekly cache loot pools.
export const WEAPON_TOKEN_COST = {
  pinnacle:{normal:7,adept:11},
  vanguard:{normal:6,adept:9},
  destinations:{normal:7,adept:11},
  endgame:{normal:8,adept:13},
} as const;
export type TokenWeaponCategory = keyof typeof WEAPON_TOKEN_COST;
export const WEAPON_TOKEN_TOOLTIP = "Weapon Tokens: Obtain these from Daily and Weekly caches and exploration. Spend them in the Vault to unlock any regular activity weapon of your choice. Tokens can also be converted into materials in the Exchange Store in the Vault.";
export const CACHE_WEAPON_TOOLTIP = "Each roll can grant an unowned weapon from the full cache category pool. While normal weapons remain, there is a 20% Adept chance. Once all normal weapons are owned, each roll has a 30% chance of an unowned Adept, otherwise it grants 3 extra Weapon Tokens. Empty rolls also grant 3 extra tokens.";

export const TOKEN_STORE_OFFERS = [
  {id:"enhancement-core",material:"Enhancement Core",label:"Enhancement Cores",cost:1,amount:500},
  {id:"enhancement-prism",material:"Enhancement Prism",label:"Enhancement Prisms",cost:1,amount:350},
  {id:"ascendant-shard",material:"Ascendant Shard",label:"Ascendant Shards",cost:2,amount:175},
  {id:"ascendant-alloy",material:"Ascendant Alloy",label:"Ascendant Alloys",cost:3,amount:100},
] as const;
export type TokenStoreOffer = typeof TOKEN_STORE_OFFERS[number];
export type ExchangeInput = {name:string;kind:"currency"|"material";amount:number};
export type ExchangeOffer = {id:string;material:TokenStoreOffer["material"];label:string;amount:number;inputs:readonly ExchangeInput[];group:"tokens"|"materials"};
export const EXCHANGE_STORE_OFFERS:readonly ExchangeOffer[] = [
  ...TOKEN_STORE_OFFERS.map(offer=>({...offer,group:"tokens" as const,inputs:[{name:WEAPON_TOKEN,kind:"currency" as const,amount:offer.cost}]})),
  {id:"core-to-prism",material:"Enhancement Prism",label:"Enhancement Prisms",amount:1,group:"materials",inputs:[{name:"Enhancement Core",kind:"material",amount:10},{name:"Glimmer",kind:"currency",amount:5000}]},
  {id:"prism-to-shard",material:"Ascendant Shard",label:"Ascendant Shards",amount:1,group:"materials",inputs:[{name:"Enhancement Prism",kind:"material",amount:7},{name:"Glimmer",kind:"currency",amount:10000}]},
  {id:"prism-to-alloy",material:"Ascendant Alloy",label:"Ascendant Alloys",amount:1,group:"materials",inputs:[{name:"Enhancement Prism",kind:"material",amount:14},{name:"Glimmer",kind:"currency",amount:15000}]},
  {id:"shard-to-alloy",material:"Ascendant Alloy",label:"Ascendant Alloys",amount:1,group:"materials",inputs:[{name:"Ascendant Shard",kind:"material",amount:2},{name:"Glimmer",kind:"currency",amount:10000}]},
  {id:"alloy-to-shard",material:"Ascendant Shard",label:"Ascendant Shards",amount:1,group:"materials",inputs:[{name:"Ascendant Alloy",kind:"material",amount:2},{name:"Glimmer",kind:"currency",amount:10000}]},
];
export const EXCHANGE_QUANTITY_PRESETS=[1,10,25,50,100] as const;
export const MAX_EXCHANGE_QUANTITY=100000;
export function validExchangeQuantity(value:unknown):value is number {
  return typeof value==="number"&&Number.isSafeInteger(value)&&value>=1&&value<=MAX_EXCHANGE_QUANTITY;
}
export type ExchangeWallet={balance:number;currencies:Record<string,number>;upgradeMaterials:Record<string,number>};
export type TokenStoreReceipt = ExchangeWallet & {
  success:true;
  offerId:string;
  quantity:number;
  material:TokenStoreOffer["material"];
  amount:number;
  cost:number;
  materialBalance:number;
};
