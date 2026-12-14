import { t } from './i18n';
import { normalizeTex } from '../core/markdown.mjs';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export default function Formula({text,block=false}:{text:string;block?:boolean}) {
  const source=normalizeTex(text);
  let html;
  try {
    html=katex.renderToString(source,{displayMode:block,trust:false,strict:'ignore',maxExpand:256,maxSize:24});
  }catch{
    return <code className={block?'formula-block':'formula-fallback'} title={t("公式暂无法排版，已保留 LaTeX")}>{source}</code>;
  }
  return <span className={block?'formula-block':'formula-inline'} dangerouslySetInnerHTML={{__html:html}}/>;
}
