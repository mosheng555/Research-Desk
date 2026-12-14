import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { documentWorker } from '../core/documents.mjs';
import { Qwen } from '../core/provider.mjs';

const output=resolve('.local-data','document-smoke');
mkdirSync(output,{recursive:true});
const seed = `import sys, pathlib, zipfile
import fitz, openpyxl
from docx import Document
from PIL import Image, ImageFont, ImageDraw
p=pathlib.Path(sys.argv[1])
doc=fitz.open(); pg=doc.new_page(); pg.insert_text((70,70),'Budget 30000'); doc.save(p/'text.pdf')
img=Image.new('RGB',(1000,280),'white')
font=ImageFont.truetype(r'C:\\Windows\\Fonts\\msyh.ttc',46)
draw=ImageDraw.Draw(img); draw.text((50,60),'会议预算：三万元',(0,0,0),font=font); draw.text((50,150),'先试点再评估',(0,0,0),font=font)
img.save(p/'scan.png'); img.save(p/'scan.pdf','PDF')
doc=Document(); doc.add_heading('会议资料',1); doc.add_paragraph('项目预算三万元'); doc.add_table(rows=1,cols=1).cell(0,0).text='试点'; doc.add_picture(str(p/'scan.png')); doc.save(p/'sample.docx')
book=openpyxl.Workbook(); s=book.active; s.title='预算'; s.append(['金额',30000]); s.append(['总计','=B1']); book.save(p/'sample.xlsx')
with zipfile.ZipFile(p/'sample.pptx','w') as z:
 z.writestr('ppt/slides/slide1.xml','<p:sld xmlns:p="urn:p" xmlns:a="urn:a" xmlns:r="urn:r"><a:t>试点讨论</a:t><a:blip r:embed="rId1" /></p:sld>')
 z.writestr('ppt/notesSlides/notesSlide1.xml','<p:notes xmlns:p="urn:p" xmlns:a="urn:a"><a:t>讲者备注</a:t></p:notes>')
 z.writestr('ppt/slides/_rels/slide1.xml.rels','<Relationships><Relationship Id="rId1" Type="urn:test/image" Target="../media/scan.png"/></Relationships>')
 z.write(p/'scan.png','ppt/media/scan.png')
`;
const seeded=spawnSync(process.env.COUNCIL_PYTHON || 'python',['-c',seed,output],{ encoding:'utf8',env:{...process.env,PYTHONPATH:process.env.COUNCIL_PYTHON_LIBS} });
assert.equal(seeded.status,0,seeded.stderr);
const cases = [['text.pdf','.pdf',/Budget 30000/],['scan.png','.png',/预算|试点/],['scan.pdf','.pdf',/预算|试点/],['sample.docx','.docx',/项目预算/],['sample.xlsx','.xlsx',/B1=30000/],['sample.pptx','.pptx',/讲者备注/]];
for(const [name,ext,pattern] of cases){
  const extracted=await documentWorker(['extract',ext],readFileSync(join(output,name)));
  assert.match(extracted.chunks.map(chunk=>chunk.text).join(' '),pattern);
  if (['.docx','.pptx'].includes(ext)) {
    const figure=extracted.chunks.find(chunk=>chunk.mediaIndex===1);
    assert.match(figure?.location??'',/嵌入图片/);
    const image=await documentWorker(['media',ext,'1'],readFileSync(join(output,name)));
    assert.equal(image.mime,'image/png');
  }
  console.log(name,extracted.chunks.length,extracted.chunks[0].location);
}
const preview=await documentWorker(['extract','.png','1'],readFileSync(join(output,'scan.png')));
assert.ok(preview.preview && preview.mime==='image/png');
if(process.env.COUNCIL_API_KEY){
  const qwen=new Qwen(()=>process.env.COUNCIL_API_KEY);
  try {
    const response=await qwen.chat([{role:'user',content:[{type:'text',text:'图片里的中文预算是多少？只输出金额。'},{type:'image_url',image_url:{url:'data:image/png;base64,'+preview.preview}}]}],{maxTokens:250,timeouts:{total:45000}});
    const readable=/三万|3\s*万|30[ ,，]?000/.test(response.text);
    console.log('vision',JSON.stringify({accepted:true,correct:readable,answer:response.text.trim().slice(0,100)}));
  } catch(error){ console.log('vision',JSON.stringify({accepted:false,status:error.status??null,error:error.message})); }
}
