import { resolve, join } from 'node:path';
import { projectRoot, copyEmployeeWeb } from './web-layout.js';
const mode=process.argv[2], args=process.argv.slice(3), index=args.indexOf('--outDir');
const outDir=resolve(index>=0?args[index+1]:join(projectRoot,'dist'));
if(mode==='employee'){
  copyEmployeeWeb(outDir);
  console.log('Employee built:',join(outDir,'employee'));
}else if(mode==='admin'){
  process.env.HARBOR_ADMIN_ONLY='1';
  const {build}=await import('vite');
  await build({configFile:join(projectRoot,'vite.config.js'),build:{outDir,emptyOutDir:false}});
}else throw new Error('Choose admin or employee');
