import type { Run } from '../ui/types';
export function replyCandidates(text:string):string[];
export function cleanMeetingText(text:string,options?:{report?:boolean}):string;
export function meetingOverview(text:string):{conclusion:string;reasons:string;next:string;detail:string};
export const voteRuleNames:Record<string,string>;
export function programDecision(run:Run):null|{label:string;rule:string;round?:number;eligible?:number;submitted?:number;abstained?:number;quorum?:number;threshold:number|null;reason:string;tallies:{title:string;value:number}[];unit:string};
