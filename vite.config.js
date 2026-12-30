import { defineConfig } from 'vite';
import { createReadStream } from 'node:fs';
import { join, resolve } from 'node:path';
import express from 'express';
import { projectRoot, adminRoot, employeeRoot, commonRoot, copyCommonWeb, copyEmployeeWeb, copyAdminManagement } from './scripts/web-layout.js';
let harborOutDir=join(projectRoot,'dist');
export default defineConfig({
  root:adminRoot,
  publicDir:join(adminRoot,'public'),
  build:{outDir:join(projectRoot,'dist'),emptyOutDir:process.env.HARBOR_ADMIN_ONLY !== '1'},
  server:{fs:{allow:[projectRoot]}},
  plugins:[{
    name:'harbor-site-modules',
    configureServer(server) {
      const files={
        '/employee/zip-store.js':join(commonRoot,'zip-store.js'),
        '/employee/mobile-session-swipe.js':join(commonRoot,'mobile-session-swipe.js'),
        '/employee/team-browser-panel.js':join(commonRoot,'team-browser-panel.js'),
        '/employee/team-browser-feature.js':join(commonRoot,'team-browser-feature.js'),
        '/employee/browser-frame-decoder.js':join(commonRoot,'browser-frame-decoder.js'),
        '/employee/codex.svg':join(commonRoot,'assets/ai/codex.svg'),
        '/employee/antigravity.png':join(commonRoot,'assets/ai/antigravity-color.png'),
      };
      server.middlewares.use((req,res,next)=>{
        const path=req.url?.split('?')[0],file=files[path];if(!file)return next();
        res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.svg')?'image/svg+xml':'image/png');
        createReadStream(file).pipe(res);
      });
      server.middlewares.use('/employee',express.static(join(adminRoot,'employee-management')));
      server.middlewares.use('/employee',express.static(employeeRoot));
      server.middlewares.use(express.static(join(commonRoot,'public')));
    },
    configResolved(config){harborOutDir=resolve(config.root,config.build.outDir);},
    closeBundle(){
      const outDir=harborOutDir;
      copyCommonWeb(outDir);copyAdminManagement(outDir);
      if(process.env.HARBOR_ADMIN_ONLY!=='1')copyEmployeeWeb(outDir);
    },
  }],
});
