type PdfFile = {id:string;visionPages?:number};
export type ChatMode = 'auto'|'quick'|'review';
export type VisionMode = 'auto'|'text'|'vision';
export type PdfPlan = {full:boolean;visualAll:boolean;targeted:boolean;pages:number[];ranges:Record<string,number[]>;formulaAudit:boolean;allowVision:boolean;visionByFile?:Record<string,VisionMode>};
export function parsePageRange(value:string,total:number):number[];
export function chatPlan(task:string,files:PdfFile[],forceVisual?:boolean,options?:{mode?:ChatMode;vision?:VisionMode;visionByFile?:Record<string,VisionMode>;ranges?:Record<string,string|number[]>}):{direct:boolean;hello:boolean;mode:'quick'|'review';reason:string;min:number;max:number;pdf:PdfPlan};
export function selectedPdfPages(file:PdfFile,plan:PdfPlan):number[];
export function pdfPolicy(plan:PdfPlan,fileId:string):{allowVision:boolean;visualAll:boolean};
