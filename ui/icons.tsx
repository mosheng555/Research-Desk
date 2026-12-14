import { t, uiLanguage } from './i18n';
import type { SVGProps } from 'react';

const paths:Record<string,string> = {
  sidebar:'M3 4h18v16H3z M9 4v16',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 2.8Q12 12 12 14 M12 17h.01',
  star:'M12 3l2.8 5.7 6.3.9-4.5 4.4 1 6.3-5.6-3-5.6 3 1-6.3-4.5-4.4 6.3-.9z',
  filter:'M3 6h6 M13 6h8 M3 18h10 M17 18h4 M3 12h2 M9 12h12 M9 4h4v4H9z M5 10h4v4H5z M13 16h4v4h-4z',
  expand:'M4 10V4h6 M14 4h6v6 M20 14v6h-6 M10 20H4v-6',
  collapse:'M10 4v6H4 M20 10h-6V4 M14 20v-6h6 M4 14h6v6',
  library:'M4 4v16 M8 4v16 M12 6v14 M15 4l5 15 M4 8h4',
  book:'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
  graph:'M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M10.5 8l-4 7 M13.5 8l4 7 M8 18h8',
  bulb:'M9 17h6c0-4 4-4 4-9a7 7 0 0 0-14 0c0 5 4 5 4 9z M10 21h4',
  alert:'M12 8v5 M12 16h.01 M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
  pin:'M9 4h6l-1 5 3 3v2H7v-2l3-3z M12 14v6',
  home:'M3 10l9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M9 21v-7h6v7',
  forum:'M20 11c0 4-4 7-8 7-1 0-2-.1-3-.4L4 20l1.5-4A6 6 0 0 1 4 11c0-4 4-7 8-7s8 3 8 7z M8 11h.01 M12 11h.01 M16 11h.01',
  folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  roles:'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M20 21v-2a4 4 0 0 0-2-3.5 M17 3.5a4 4 0 0 1 0 7',
  workflow:'M3 4h6v6H3z M15 14h6v6h-6z M15 4h6v6h-6z M9 7h6 M12 7v10h3',
  vote:'M8 11l3 3 6-6 M4 3h16v18H4z',
  report:'M14 3H5v18h14V8z M14 3v5h5 M8 12h8 M8 16h5',
  history:'M3 11a9 9 0 1 1 2.5 6 M3 5v6h6 M12 7v5l3 2',
  tools:'M8 8l-5 4 5 4 M16 8l5 4-5 4 M14 5l-4 14',
  sync:'M4 11a8 8 0 0 1 13.5-5.8L20 8 M20 4v4h-4 M20 13a8 8 0 0 1-13.5 5.8L4 16 M4 20v-4h4',
  gear:'M9 3h6l.7 3 2.7 1 2.6 2-1 3 1 3-2.6 2-2.7 1-.7 3H9l-.7-3-2.7-1L3 15l1-3-1-3 2.6-2 2.7-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  plus:'M12 5v14 M5 12h14', arrow:'M5 12h14 M13 6l6 6-6 6', chevron:'M9 6l6 6-6 6', down:'M6 9l6 6 6-6',
  edit:'M4 20l4.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11L4 20z M14.5 7.5l3 3',
  play:'M8 5l12 7-12 7z', pause:'M9 5v14 M15 5v14', stop:'M6 6h12v12H6z',
  search:'M15 15l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  upload:'M12 15V3 M7 8l5-5 5 5 M4 15v6h16v-6', download:'M12 3v12 M7 10l5 5 5-5 M4 15v6h16v-6',
  check:'M5 12l4 4L19 6', x:'M6 6l12 12 M18 6L6 18', clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l3 2',
  link:'M10 13l4-4 M8 15l-2 2a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0 M14 9l2-2a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-4 0',
  lock:'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3', grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  spark:'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z', file:'M5 3h9l5 5v13H5z M14 3v5h5',
  branch:'M6 7v10 M18 7c0 6-12 6-12 10 M8 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M20 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M8 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  eye:'M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  terminal:'M3 4h18v16H3z M7 8l4 4-4 4 M13 16h4',
  more:'M5 12h.01 M12 12h.01 M19 12h.01', moon:'M20 15a8 8 0 0 1-11-11A9 9 0 1 0 20 15z',
  trash:'M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6 M10 11v6 M14 11v6',
  minimize:'M5 12h14', maximize:'M6 6h12v12H6z',
};

export function Icon({name,...props}:SVGProps<SVGSVGElement>&{name:string}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name] ?? paths.spark}/></svg>;
}

export function Brand({edition}:{edition?:string}) {
  return <div className="brand"><div className="brand-mark"><svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <path fill="currentColor" d="M3 9Q10 9 16.5 14V30Q10 25 3 25zM33 9Q26 9 19.5 14V30Q26 25 33 25z"/>
    <path fill="#efc887" d="M18 11Q16 5 10 3Q17 2 19 6Q21 3 27 3Q21 6 18 11"/>
  </svg></div><div><strong>{t("研读台")}</strong>{(edition||uiLanguage()==='zh-CN')&&<span>{edition??'RESEARCH DESK'}</span>}</div></div>;
}
