import { t } from './i18n';
import { useEffect, useState } from 'react';
import { Button, Field, Plain, type Task } from './common';
import { api, type PdfRegion } from './types';

export type PageImage={mime:string;preview:string};
export const imageUrl=(value:PageImage)=>'data:'+value.mime+';base64,'+value.preview;
export const regionStyle=([x0,y0,x1,y1]:PdfRegion)=>({left:x0*100+'%',top:y0*100+'%',width:(x1-x0)*100+'%',height:(y1-y0)*100+'%'});
export function figureError(error:unknown){
  return (error instanceof Error?error.message:String(error)).replace(/^Error invoking remote method '[^']+': Error: /,'');
}

export function FigureQuestion({projectId,fileId,page,region,ready,close,settings,task,initialQuestion=''}:{
  projectId:string;fileId:string;page:number;region:PdfRegion;ready:boolean;close:()=>void;settings:()=>void;task:Task;initialQuestion?:string;
}){
  const [image,setImage]=useState<PageImage|null>(null);
  const [question,setQuestion]=useState(initialQuestion);
  const [asked,setAsked]=useState('');
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const payload={projectId,fileId,page,region};
  useEffect(()=>{
    let active=true;
    void api<PageImage>('research.figure.crop',payload).then(value=>{if(active)setImage(value);})
      .catch(error=>{if(active)setError(figureError(error));});
    return ()=>{active=false;};
  },[projectId,fileId,page,region]);
  async function ask(){
    if(!ready){settings();return;}
    setError('');setBusy(true);
    try{
      const answer=await api<string>('research.figure.ask',{...payload,question:question.trim()});
      if(!answer)throw new Error('模型没有返回可读内容');
      setAsked(question.trim());
      setNote(answer);
    }catch(error){setError(figureError(error));}
    finally{setBusy(false);}
  }
  return <section className="figure-question">
    <div className="lit-tools"><h3>图表提问 · 第 {page}{' '+t("页")}</h3><Button level="ghost" icon="x" onClick={close} aria-label={t("关闭图表提问")}/></div>
    {image?<img src={imageUrl(image)} alt={t("原文第")+' '+page+' 页框选的图表'}/>:!error&&<p role="status">{t("正在提取框选区域…")}</p>}
    <form onSubmit={event=>{event.preventDefault();if(!busy&&image&&question.trim())void ask();}}>
      <Field name={t("你想核对什么？")}>
        <textarea rows={2} maxLength={800} value={question} onChange={event=>setQuestion(event.target.value)}
          placeholder={t("例如 哪个数据集提升最大？请注明表中的基线、行和列。")}/>
      </Field>
      <Button type="submit" icon="spark" disabled={!image||busy||!question.trim()}>{busy?t("正在处理…"):!ready?t("配置视觉模型"):initialQuestion&&question===initialQuestion?t("生成中文释义"):t("问这张图表")}</Button>
    </form>
    {error&&<p className="notice" role="alert">{error}</p>}
    {note&&<div className="figure-answer"><strong>{asked?t("图表解读"):t("我的笔记")}</strong><Plain value={note}/></div>}
  </section>;
}

