import { readdirSync, realpathSync, lstatSync, fstatSync, openSync, readSync, closeSync, constants } from 'node:fs';
import { join, resolve, relative, dirname, basename, isAbsolute, sep } from 'node:path';
import { storedZip } from '../../../shared/zip-store.js';
import { attachmentBytes } from '../../../shared/attachment-limits.js';
const forbidden = name => name.startsWith('.') || name==='node_modules';
const err=(message,status=400)=>Object.assign(new Error(message),{status});
const inside=(base,path)=>path===base||path.startsWith(base+sep);
export function hostAttachmentPicker({cwd,adminView,grantedCwd}) {
  const root=realpathSync(cwd);
  if(!adminView&&(!grantedCwd||realpathSync(grantedCwd)!==root))throw err('Dự án không thuộc quyền được cấp.',403);
  const encode=path=>adminView?path:relative(root,path);
  function pathFor(token='',kind) {
    if(typeof token!=='string'||token.length>4096||token.includes('\0'))throw err('Đường dẫn không hợp lệ.');
    if(!adminView&&(isAbsolute(token)||token.split(/[\\/]/).some(p=>p==='..'||p==='.'||forbidden(p))))throw err('Đường dẫn ngoài dự án được cấp.',403);
    const requested=adminView&&token?resolve(token):resolve(root,token);
    const actual=realpathSync(requested);
    if(!adminView&&(!inside(root,actual)||actual!==requested||relative(root,actual).split(sep).some(forbidden)))throw err('Đường dẫn ngoài dự án được cấp.',403);
    const info=lstatSync(actual);
    if(info.isSymbolicLink()||(kind==='folder'&&!info.isDirectory())||(kind==='file'&&!info.isFile()))throw err('Tệp hoặc thư mục không hợp lệ.');
    return {actual,info};
  }
  function list(token='') {
    const {actual}=pathFor(token,'folder');
    const items=readdirSync(actual,{withFileTypes:true}).filter(e=>(adminView||!forbidden(e.name))&&(e.isDirectory()||e.isFile()))
      .sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||a.name.localeCompare(b.name,'vi',{numeric:true})).slice(0,500)
      .map(entry=>({name:entry.name,path:encode(join(actual,entry.name)),folder:entry.isDirectory()}));
    return {path:encode(actual),label:adminView?actual:(relative(root,actual)||'Dự án được cấp'),parent:actual===(adminView?dirname(actual):root)?null:encode(dirname(actual)),items};
  }
  function readFile(path, remaining) {
    const {actual,info}=pathFor(encode(path),'file');
    if(info.size>remaining)throw err('Tệp hoặc thư mục vượt giới hạn 64 MiB.');
    const fd=openSync(actual,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const before=fstatSync(fd);
      if(!before.isFile()||before.dev!==info.dev||before.ino!==info.ino||before.size!==info.size||realpathSync(actual)!==actual)throw err('Tệp đã thay đổi, chọn lại.');
      const data=Buffer.alloc(before.size);
      for(let offset=0;offset<data.length;){const n=readSync(fd,data,offset,data.length-offset,offset);if(!n)throw err('Tệp đã thay đổi, chọn lại.');offset+=n;}
      const after=fstatSync(fd);
      if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||realpathSync(actual)!==actual)throw err('Tệp đã thay đổi, chọn lại.');
      return data;
    }finally{closeSync(fd);}
  }
  function read(token,folder) {
    const {actual}=pathFor(token,folder?'folder':'file');
    if(!folder)return {name:basename(actual),bytes:readFile(actual,attachmentBytes)};
    const entries=[];let size=0,visited=0;
    function walk(path,depth=0){
      if(depth>32||++visited>2000)throw err('Thư mục quá lớn, chọn thư mục nhỏ hơn.');
      for(const entry of readdirSync(path,{withFileTypes:true})){
        if(forbidden(entry.name))continue;
        const child=join(path,entry.name);
        if(entry.isDirectory()) { pathFor(encode(child),'folder');walk(child,depth+1); }
        else if(entry.isFile()){
          if(entries.length>=1000)throw err('Tối đa 1.000 tệp trong một thư mục.');
          const data=readFile(child,attachmentBytes-size);size+=data.length;
          entries.push({name:relative(actual,child).split(sep).join('/'),data});
        }
      }
    }
    walk(actual);
    return {name:(basename(actual)||'folder').slice(0,116)+'.zip',bytes:Buffer.from(storedZip(entries,attachmentBytes))};
  }
  return {list,read};
}
