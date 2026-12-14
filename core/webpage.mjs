export function webpageSource(answer) {
  const fenced=/^\s*```(?:html)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/im.exec(answer);
  const raw=fenced?.[1]??answer;
  const page=/(?:<!doctype\s+html\s*>\s*)?<html\b[\s\S]*?<\/html\s*>/i.exec(raw)?.[0];
  if(!page||!/<body\b[\s\S]*<\/body\s*>/i.test(page)||page.length>60000)throw new Error('模型需返回完整的单文件 HTML，包含 html 和 body 标签');
  return page;
}

const previewPolicy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";

export function webpagePreview(source) {
  // The policy appears before any generated markup or script.
  const guard='<script>for(const key of ["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","WebTransport"])Object.defineProperty(globalThis,key,{value:undefined,writable:false,configurable:false});</script>';
  const prefix='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'+previewPolicy+'">'+guard;
  return prefix+source.replace(/^\s*<!doctype\s+html\s*>/i,'');
}
