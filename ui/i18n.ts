import english from './locales/en';
import type { Language } from './types';

let currentLanguage:Language='zh-CN';

export function setUiLanguage(language:Language){
  currentLanguage=language==='en'?'en':'zh-CN';
  document.documentElement.lang=currentLanguage;
  document.title=currentLanguage==='en'?'Research Desk':'研读台 · Research Desk';
}

export function uiLanguage(){return currentLanguage;}

export function t(source:string,values?:Record<string,string|number>){
  const text=currentLanguage==='en'&&Object.hasOwn(english,source)?english[source]:source;
  return values?text.replace(/\{(\w+)\}/g,(placeholder,key:string)=>Object.hasOwn(values,key)?String(values[key]):placeholder):text;
}

export function sourceLocation(location:string){
  if(currentLanguage==='zh-CN')return location;
  return location.split(' · ').map(part=>{
    const page=part.match(/^第\s*(\d+)\s*页$/);
    return page?'Page '+page[1]:t(part);
  }).join(' · ');
}
