// Read-only provider-command projection, not a command parser for execution.
// Only known command forms with ordinary structural flags/paths can show their
// exact native text. An unknown or sensitive argument hides the entire command.
const sensitive = /secret|credential|password|passwd|passphrase|authorization|bearer|(?:api|access|private|client)[-_ ]?key|(?:access|refresh|auth)[-_ ]?token|\btoken\b|\.env\b|id_(?:rsa|ed25519)|\.pem\b|\.key\b|sshpass|chpasswd|sudo\s+[^\n]*-S\b|-----BEGIN|(?:https?|ssh|postgres(?:ql)?|mysql|redis):\/\/[^\s/'"@]+:[^\s/'"@]+@|(?:^|\s)(?:--user|--password|--header|--oauth2-bearer|--token|--api-key|-H|-u)(?:[=\s]|$)|(?:^|[^\w])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|ASIA|eyJ)[a-zA-Z0-9_-]{8,}/i;
const unsafeControl = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/;
const longOpaque = /[A-Za-z0-9_+-]{40,}={0,2}/;
const identifiers = /^(?=[A-Za-z0-9_.-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;
const safeIdentifier = value => typeof value === 'string' && identifiers.test(value) && !sensitive.test(value) && !longOpaque.test(value);
export function safeActivityToolName(value) {
  if(typeof value!=='string'||value.length>96)return undefined;
  if(value.startsWith('mcp__')){
    const parts=value.split('__');
    return parts.length===3&&parts.every(safeIdentifier)?value:undefined;
  }
  const parts=value.split('/');
  return parts.length<=2&&parts.every(safeIdentifier)?value:undefined;
}
export function safeActivitySkillName(value) {
  if(typeof value!=='string'||value.length>80)return undefined;
  const parts=value.split(':');
  return parts.length<=2&&parts.every(safeIdentifier)?value:undefined;
}

const commands=new Set('rtk git python python3 node npm pnpm yarn bun pytest tsc vite eslint prettier go cargo make cmake gcc g++ clang clang++ rustc javac java ls pwd cd cat read head tail sed rg grep find wc stat file du cp mv mkdir rm touch ffmpeg ffprobe curl wget echo printf env printenv sudo bash sh zsh chmod jq sort uniq cut diff'.split(' '));
const gitOps=new Set('status diff log show rev-parse ls-files branch worktree grep check-ignore remote fetch pull push add commit checkout switch restore reset stash merge rebase config'.split(' '));
const packageOps=new Set('run test build lint check typecheck install ci exec dlx'.split(' '));
const scriptNames=new Set('build test lint check typecheck format compile test:unit test:integration'.split(' '));
const goOps=new Set('test build vet fmt list run mod'.split(' '));
const cargoOps=new Set('test build check clippy fmt run'.split(' '));
const shellNames=new Set(['bash','sh','zsh']);
const separators=new Set(['&&','||',';','|']);
const plainBase=word=>{
  if(typeof word!=='string')return undefined;
  const base=word.replaceAll('\\','/').split('/').at(-1);
  if(/^python3\.\d{1,2}$/.test(base))return base;
  return commands.has(base)?base:undefined;
};
function tokenize(value) {
  if(typeof value!=='string'||!value.trim()||value.length>16384||unsafeControl.test(value))return null;
  const tokens=[]; let word='',quote='',started=false,unsafe=false;
  const flush=()=>{if(started){tokens.push(word);word='';started=false;}};
  for(let i=0;i<value.length;i++){
    const ch=value[i];
    if(quote){if(ch===quote){quote='';started=true;}else if(ch==='\\'&&quote==='"'){if(i+1>=value.length)return null;unsafe=true;word+=value[++i];}else{word+=ch;started=true;}continue;}
    if(ch==="'"||ch==='"'){quote=ch;started=true;continue;}
    if(ch==='\\'){if(i+1>=value.length)return null;unsafe=true;word+=value[++i];started=true;continue;}
    if(ch===' '||ch==='\t'){flush();continue;}
    if(ch===';'||ch==='|'||ch==='&'){
      flush();const pair=ch+value[i+1];if(pair==='&&'||pair==='||'){tokens.push({operator:pair});i++;}else if(ch===';'||ch==='|')tokens.push({operator:ch});else{unsafe=true;tokens.push({operator:ch});}continue;
    }
    if('$`<>!(){}#'.includes(ch))unsafe=true;
    word+=ch;started=true;
  }
  if(quote)return null;flush();
  return {tokens,unsafe};
}
function commandLabel(tokens) {
  const base=plainBase(tokens[0]);if(!base)return undefined;
  let args=tokens.slice(1);
  if(base==='rtk'){
    const proxy=args[0]==='proxy';
    const rest=proxy?args.slice(1):args;
    const wrapped=plainBase(rest[0])==='rtk'?undefined:commandLabel(rest);
    return wrapped&&wrapped!=='rtk'&&!wrapped.startsWith('rtk ')?'rtk '+(proxy?'proxy ':'')+wrapped:'rtk';
  }
  if(base==='git'){
    if(args[0]==='-C'&&args.length>=3)args=args.slice(2);
    return gitOps.has(args[0])?'git '+args[0]:'git';
  }
  if(['npm','pnpm','yarn','bun'].includes(base)){
    if(args[0]==='run'&&scriptNames.has(args[1]))return base+' run '+args[1];
    return packageOps.has(args[0])?base+' '+args[0]:base;
  }
  if(base==='go'&&goOps.has(args[0]))return 'go '+args[0];
  if(base==='cargo'&&cargoOps.has(args[0]))return 'cargo '+args[0];
  if(/^python/.test(base)&&args[0]==='-m'&&['pytest','compileall','py_compile','unittest'].includes(args[1]))return base+' -m '+args[1];
  if(base==='node'&&['--test','--check'].includes(args[0]))return base+' '+args[0];
  if(['rg','grep'].includes(base)&&['-n','-l','--files'].includes(args[0]))return base+' '+args[0];
  if(base==='sed'&&args[0]==='-n')return 'sed -n';
  return base;
}
export function safeActivityCommandName(value){
  if(typeof value!=='string'||value.length>120)return undefined;
  const parts=value.split(' + ');
  return parts.length<=4&&parts.every(part=>commandLabel(part.split(' '))===part)?value:undefined;
}
function safePath(value,cwd){
  if(typeof value!=='string'||value.length>180||!value||sensitive.test(value)||longOpaque.test(value))return false;
  // An arbitrary positional value is not assumed to be a path.
  const path=value.replaceAll('\\','/');
  if(!/^[\p{L}\p{N} _./@+():*-]+$/u.test(path)||path.startsWith('-')||path.startsWith('~'))return false;
  if(path==='.'||path==='...')return true;
  if(path.split('/').some(part=>part==='..'||part.startsWith('.')&&part!=='.'&&part!=='.venv'))return false;
  if(path.startsWith('/')||/^[A-Za-z]:\//.test(path)){
    if(typeof cwd!=='string'||!cwd)return false;
    let root=cwd.replaceAll('\\','/').replace(/\/+$/,'')||'/';
    if(/^[A-Za-z]:\//.test(root))return path.toLowerCase()===root.toLowerCase()||path.toLowerCase().startsWith(root.toLowerCase()+'/');
    return path===root||path.startsWith(root==='/'?'/':root+'/');
  }
  return /^[A-Za-z]:/.test(path)?false:path.includes('/')||/\.[A-Za-z0-9]{1,12}$/.test(path)||/^(Makefile|Dockerfile|README|LICENSE|src|source|test|tests|spec|docs|doc|lib|scripts|dist|build|public|assets|studio|config|fixtures|server|client|shared|node_modules)$/i.test(path);
}
export function activitySkillFromPath(path) {
  if(typeof path!=='string'||path.length>1024||unsafeControl.test(path))return undefined;
  const match=path.replaceAll('\\','/').match(/(?:^|\/)skills\/([^/]+)\/SKILL\.md$/i);
  return match?safeActivitySkillName(match[1]):undefined;
}
// Match the documented Markdown rule layouts, not provider executable
// policies, arbitrary markdown, directory listings or configured references.
const conventionalRule = /^(?:AGENTS(?:\.override)?|CLAUDE|GEMINI|RTK|RULES?|INSTRUCTIONS|GUIDELINES)\.md$/i;
const markedRule = /(?:^|[._-])rules?\.md$/i;
export function safeActivityRuleName(value) {
  if(typeof value!=='string'||value.length>56)return undefined;
  const parts=value.split('/');
  if(parts.length===1&&safeIdentifier(value)&&(conventionalRule.test(value)||markedRule.test(value)))return value;
  if(parts.length===2&&parts[0]==='rules'&&safeIdentifier(parts[1])&&/\.(?:md|markdown)$/i.test(parts[1])&&!/^SKILL\.md$/i.test(parts[1]))return value;
  return undefined;
}
export function activityRuleFromPath(path) {
  if(typeof path!=='string'||path.length>1024||unsafeControl.test(path))return undefined;
  const parts=path.replaceAll('\\','/').split('/');
  if(parts.includes('..'))return undefined;
  const file=parts.at(-1);
  if(conventionalRule.test(file)||markedRule.test(file))return safeActivityRuleName(file);
  if(parts.slice(0,-1).some(part=>/^rules$/i.test(part)))return safeActivityRuleName('rules/'+file);
  return undefined;
}
function readResourceFromTokens(tokens, extract) {
  let base=plainBase(tokens[0]),args=tokens.slice(1);
  const wrapped=base==='rtk';
  if(wrapped){if(args[0]==='proxy')args=args.slice(1);base=plainBase(args[0]);args=args.slice(1);}
  if(!['cat','read','head','tail','sed'].includes(base)||base==='read'&&!wrapped)return undefined;
  // Require a known read form; never interpret shell literals or write targets
  // as reads. The raw command can still be hidden for an external path.
  if(base==='sed'){
    if(!(args[0]==='-n'&&/^\d{1,6}(?:,\d{1,6})?p$/.test(args[1]||'')))return undefined;
    args=args.slice(2);
  }else{
    if(['head','tail'].includes(base)&&args[0]==='-n'&&/^\d{1,6}$/.test(args[1]||''))args=args.slice(2);
    while(typeof args[0]==='string'&&(/^-\d{1,6}$/.test(args[0])||['--','-n','-b','-s'].includes(args[0])))args=args.slice(1);
  }
  if(!args.length||args.some(arg=>typeof arg!=='string'||arg.startsWith('-')||/[\x00-\x1f$*`?<>|;&]/.test(arg)))return undefined;
  return args.map(extract).find(Boolean);
}
const binaryPath = word => !word.includes('/')&&!word.includes('\\') || /^(?:\/bin\/|\/usr\/bin\/|\/usr\/local\/bin\/|\/opt\/homebrew\/bin\/)[A-Za-z0-9+_.-]+$/.test(word);
const flags=(args,allowed,path,cwd)=>args.every(arg=>allowed.includes(arg)||path&&safePath(arg,cwd));
const numericFlags=args=>args.every(arg=>/^\d{1,6}$/.test(arg));
function safeCommand(tokens,cwd) {
  const base=plainBase(tokens[0]);if(!base||!binaryPath(tokens[0]))return false;
  let args=tokens.slice(1);
  if(base==='rtk'){if(args[0]==='proxy')args=args.slice(1);return args.length>0&&plainBase(args[0])!=='rtk'&&safeCommand(args,cwd);}
  if(base==='git'){
    if(args[0]==='-C'){if(!safePath(args[1],cwd))return false;args=args.slice(2);}
    const [op,...rest]=args;
    if(!['status','diff','log','show','rev-parse','ls-files','branch','worktree','check-ignore','remote'].includes(op))return false;
    const allowed=['--short','--porcelain','--porcelain=v1','--porcelain=v2','-s','-b','-sb','--branch','--stat','--name-only','--name-status','--cached','--staged','--check','--oneline','--no-pager','--no-color','--show-current','--show-toplevel','--show-prefix','--is-inside-work-tree','--abbrev-ref','HEAD','--','-v','list','--all','--decorate','--relative'];
    return rest.every(arg=>allowed.includes(arg)||/^-(?:n)?\d{1,4}$/.test(arg)||safePath(arg,cwd));
  }
  if(/^python/.test(base)){
    if(args[0]==='-m'&&['py_compile','compileall','pytest','unittest'].includes(args[1]))return flags(args.slice(2),['-q','-v','-r','-f','--quiet','--verbose'],true,cwd);
    return args.length>0&&/\.py$/i.test(args[0])&&args.every(arg=>safePath(arg,cwd));
  }
  if(base==='node'){
    if(['--test','--check'].includes(args[0]))return flags(args.slice(1),['--test-reporter=spec','--test-reporter=tap'],true,cwd);
    return args.length>0&&/\.(?:js|mjs|cjs|ts)$/i.test(args[0])&&args.every(arg=>safePath(arg,cwd));
  }
  if(['npm','pnpm','yarn','bun'].includes(base)){
    if(args[0]==='run'){if(!scriptNames.has(args[1]))return false;args=args.slice(2);}
    else if(['test','build','lint','check','typecheck','ci','install'].includes(args[0]))args=args.slice(1);
    else return false;
    return flags(args,['--','--silent','--quiet','--no-audit','--offline','--no-fund','--watch=false','--runInBand'],false,cwd);
  }
  if(base==='go')return ['test','build','vet','fmt','list'].includes(args[0])&&flags(args.slice(1),['-v','-race','-count=1','-trimpath','-mod=readonly','...','./...'],true,cwd);
  if(base==='cargo')return ['test','build','check','clippy','fmt'].includes(args[0])&&flags(args.slice(1),['--release','--all','--workspace','--all-targets','--all-features','--offline','--locked','--check','-q'],false,cwd);
  if(base==='make')return flags(args,['all','build','test','check','clean','-j','-n','-s','-j2','-j4','-j8'],false,cwd);
  if(base==='cmake')return flags(args,['--build','--parallel','--configure','-S','-B','--target','build','test'],true,cwd);
  if(['gcc','g++','clang','clang++','rustc','javac','tsc','vite','eslint','prettier','pytest'].includes(base))
    return flags(args,['-c','-o','-g','-O0','-O1','-O2','-O3','-Wall','-Wextra','--noEmit','--check','--write','--build','--watch','build','-q','-v','--version'],true,cwd);
  if(base==='pwd')return flags(args,['-P','-L'],false,cwd);
  if(['ls','cat','read','cp','mv','mkdir','rm','touch','cd','wc','stat','file','du','diff'].includes(base))
    return args.every(arg=>['--','-a','-l','-la','-al','-lh','-h','-R','-1','-p','-r','-f','-n','-v','-i','-s','-lA','-A','-L','-d','-u','-c','-w','-b','-t'].includes(arg)||safePath(arg,cwd));
  if(['head','tail'].includes(base)){
    if(args[0]==='-n'&&numericFlags([args[1]]))args=args.slice(2);
    return args.every(arg=>/^-\d{1,6}$/.test(arg)||safePath(arg,cwd));
  }
  if(base==='sed')return args[0]==='-n'&&/^\d{1,6}(?:,\d{1,6})?p$/.test(args[1]||'')&&args.slice(2).length>0&&args.slice(2).every(arg=>safePath(arg,cwd));
  // Search patterns, shell source, URLs, stdin/redirection, arbitrary package
  // names, and script arguments may contain private data; expose names only.
  if(base==='rg')return args.includes('--files')&&flags(args,['--files','--hidden','--no-ignore','-l','-n','-i','--glob','-g'],true,cwd);
  if(base==='ffmpeg'||base==='ffprobe')return flags(args,['-i','-y','-n','-hide_banner','-v','-loglevel','quiet','error','warning','-show_format','-show_streams'],true,cwd);
  return false;
}
function segments(tokens) {
  const rows=[[]];
  for(const token of tokens){if(separators.has(token?.operator)){if(!rows.at(-1).length)return [];rows.push([]);}else rows.at(-1).push(token);}
  return rows.at(-1).length?rows:[];
}
export function teamCommandPreview(value,{cwd}={}) {
  if(typeof value!=='string'||!value.trim())return {};
  let parsed=tokenize(value);
  if(!parsed)return {commandHidden:true};

  const first=plainBase(parsed.tokens[0]);
  if(shellNames.has(first)&&binaryPath(parsed.tokens[0])&&['-lc','-c'].includes(parsed.tokens[1])&&parsed.tokens.length===3){
    const inner=tokenize(parsed.tokens[2]);if(inner){parsed={tokens:inner.tokens,unsafe:parsed.unsafe||inner.unsafe};}
  }
  const rows=segments(parsed.tokens);
  const labels=rows.slice(0,4).map(commandLabel).filter(Boolean);
  const commandName=safeActivityCommandName(labels.join(' + '));
  const skillName=!parsed.unsafe&&rows.length===1&&rows.map(row=>readResourceFromTokens(row,activitySkillFromPath)).find(Boolean);
  const ruleName=!parsed.unsafe&&rows.length===1&&rows.map(row=>readResourceFromTokens(row,activityRuleFromPath)).find(Boolean);
  const info={...(commandName?{commandName}:{}),...(skillName?{skillName,skillEvidence:'read'}:{}),...(ruleName?{ruleName,ruleEvidence:'read'}:{})};
  if(parsed.unsafe||sensitive.test(value)||longOpaque.test(value)||!rows.length||rows.length>4||rows.some(row=>!safeCommand(row,cwd)))return {...info,commandHidden:true};
  // No raw strings from tools other than actual safe native commands.
  const limited=value.slice(0,2048);
  return {...info,command:limited,...(value.length>limited.length?{commandTruncated:true}:{})};
}
