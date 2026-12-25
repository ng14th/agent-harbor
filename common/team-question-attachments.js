// Only recognize the managed, opaque attachment links appended to a user
// question. Never interpret arbitrary URLs, workspace paths or tool output.
export function questionAttachmentLinks(value) {
  const text=String(value??'');
  const result=[];
  for(const match of text.matchAll(/!?\[((?:\\.|[^\\\]\r\n])+)\]\((harbor-(?:file|image):[a-f0-9-]{36})(?: "[^"\r\n]*")?\)/g)){
    result.push({source:match[2],start:match.index,end:match.index+match[0].length});
  }
  return result;
}
export function questionAttachmentSources(value) {
  return [...new Set(questionAttachmentLinks(value).map(link=>link.source))].slice(0,20);
}
export function withoutQuestionImageLinks(value, sources) {
  const text=String(value??''),allowed=new Set(sources);
  if(!allowed.size)return text;
  let i=0,out='';
  for(const link of questionAttachmentLinks(text)){
    if(!allowed.has(link.source))continue;
    out+=text.slice(i,link.start);i=link.end;
  }
  return (out+text.slice(i)).trimEnd();
}
export function questionImageItems(value,items) {
  const sources=questionAttachmentSources(value);
  return sources.flatMap(source=>{
    const row=(items||[]).find(item=>item.key===source&&item.origin==='user'&&['image','legacy-image'].includes(item.format));
    return row?[row]:[];
  });
}
