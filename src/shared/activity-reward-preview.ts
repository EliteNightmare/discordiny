// Display potential Beta reward types, not rolled quantities. Weapon rewards
// remain conditional on a populated pool, ownership and the actual roll.
const rewards:Record<string,readonly string[]>={
  solo_ops:["Glimmer","Enhancement Core","XP","Weapon"],
  fireteam_ops:["Glimmer","Armor Plating","Enhancement Core","Enhancement Prism","XP","Weapon"],
  arena_ops:["Enhancement Prism","Ascendant Shard","Ascendant Alloy","XP","Weapon"],
  infiltration:["Glimmer","Pinnacle Cipher","Ascendant Alloy","XP","Weapon"],
  showdown:["Glimmer","Pinnacle Cipher","Enhancement Prism","Ascendant Shard","XP","Weapon"],
  daily_showdown:["Glimmer","Pinnacle Cipher","Enhancement Prism","Ascendant Shard","XP","Weapon"],
  crawl:["Glimmer","Pinnacle Cipher","Armor Plating","Ascendant Shard","Ascendant Alloy","XP","Weapon"],
  raid:["Glimmer","Synthweave","Spoils of Conquest","Enhancement Core","Enhancement Prism","XP","Weapon"],
  dungeon:["Glimmer","Armor Plating","Synthweave","Enhancement Core","Enhancement Prism","XP","Weapon"],
  exploration:["Glimmer","Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy","XP","Weapon"],
};
export function activityRewardNames(type:string):readonly string[]{return Object.prototype.hasOwnProperty.call(rewards,type)?rewards[type]:[];}
