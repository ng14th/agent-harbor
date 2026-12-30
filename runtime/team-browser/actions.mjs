export const WIDTH=1280, HEIGHT=800;
const commands=new Set(['snapshot','open','navigate','back','forward','reload','new-tab','select-tab','close-tab','close','click','type','key','scroll','click-text','fill-label','resize','dialog-accept','dialog-dismiss']);
export function browserAction(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||!commands.has(value.action))throw Error('Invalid browser action');
  const {action}=value;const result={action};
  if(action==='navigate'||action==='new-tab'&&value.url!==undefined){
    if(typeof value.url!=='string'||value.url.length>2048)throw Error('Invalid URL');
    let u;try{u=new URL(value.url)}catch{throw Error('Invalid URL');}
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port&&u.port!==(u.protocol==='https:'?'443':'80'))throw Error('Public HTTP/HTTPS only');
    result.url=u.href;
  }
  if(action==='click'){
    if(!Number.isFinite(value.x)||!Number.isFinite(value.y)||value.x<0||value.x>=1440||value.y<0||value.y>=1100)throw Error('Invalid coordinate');
    result.x=Math.round(value.x);result.y=Math.round(value.y);
  }
  if(action==='resize'){if(!Number.isInteger(value.width)||!Number.isInteger(value.height)||value.width<360||value.width>1440||value.height<400||value.height>1100)throw Error('Invalid viewport');result.width=value.width;result.height=value.height;}
  if(['select-tab','close-tab'].includes(action)){if(!Number.isInteger(value.index)||value.index<0||value.index>5)throw Error('Invalid tab');result.index=value.index;}
  if(['type','click-text','fill-label'].includes(action)){
    if(typeof value.text!=='string'||value.text.length>4000)throw Error('Invalid text');result.text=value.text;
    if(action==='fill-label'){if(typeof value.label!=='string'||!value.label||value.label.length>200)throw Error('Invalid label');result.label=value.label;}
  }
  if(action==='scroll'){if(!Number.isFinite(value.delta)||Math.abs(value.delta)>1600)throw Error('Invalid scroll');result.delta=Math.round(value.delta);}
  if(action==='key'){if(!['Enter','Tab','Escape','Backspace','Delete','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End','Space'].includes(value.key))throw Error('Invalid key');result.key=value.key;}
  if(value.targetTab!==undefined){if(typeof value.targetTab!=='string'||!/^[a-f0-9-]{36}$/.test(value.targetTab))throw Error('Invalid tab id');result.targetTab=value.targetTab;}
  if(value.viewportWidth!==undefined||value.viewportHeight!==undefined){if(!Number.isInteger(value.viewportWidth)||!Number.isInteger(value.viewportHeight)||value.viewportWidth<360||value.viewportWidth>1440||value.viewportHeight<400||value.viewportHeight>1100)throw Error('Invalid viewport');result.viewportWidth=value.viewportWidth;result.viewportHeight=value.viewportHeight;}
  if(action==='dialog-accept'||action==='dialog-dismiss'){if(typeof value.dialogId!=='string'||!/^[a-f0-9-]{36}$/.test(value.dialogId))throw Error('Invalid dialog');result.dialogId=value.dialogId;if(value.text!==undefined){if(typeof value.text!=='string'||value.text.length>4000)throw Error('Invalid text');result.text=value.text;}}
  return result;
}
