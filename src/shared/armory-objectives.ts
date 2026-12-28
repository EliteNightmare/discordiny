export const ARMORY_UNDETERMINED="UNDETERMINED";
export const ARMORY_OBJECTIVE_MAX_LENGTH=1500;
export const ARMORY_SUGGESTION_MAX_LENGTH=1500;
export type ArmoryObjectiveOverview={canEdit:boolean;objectives:Record<string,string>;suggestionCounts:Record<string,number>};
export type ArmorySuggestion={id:number;author:string;message:string;createdAt:string;canDelete:boolean};
export type ArmorySuggestionPage={messages:ArmorySuggestion[];nextBefore:number|null;total:number};
