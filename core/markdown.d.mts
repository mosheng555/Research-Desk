export type TableBlock = {type:'table'; header:string[]; align:('left'|'center'|'right')[]; rows:string[][]};
export type MarkdownBlock = TableBlock | {type:'line'|'code'|'math'; text:string};
export function markdownBlocks(text:string):MarkdownBlock[];
export function inlineParts(text:string):{type:'text'|'code'|'strong'|'math'|'break';text:string}[];
export function decodeMathEntities(text:string):string;
export function normalizeTex(text:string):string;
export function summaryMarkup(value:string):string;
