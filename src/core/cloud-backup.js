import {captureBackup} from './backup.js';
import {seal} from './cloud-crypto.js';
import {cloudRequest} from './cloud-request.js';

let running=false;
export async function uploadBackup(db,settings,automatic=false,{storage,fetchImpl}={}){
  if(running){if(automatic)return;throw Error('正在云备份，请稍候');}
  running=true;
  try{
    if(automatic&&(!await settings.get('cloud.auto')||Date.now()-Number(await settings.get('cloud.last',0))<86400000))return;
    const device=await settings.get('cloud.device');
    if(!device)throw Error('请先输入备份口令并保存本机密钥');
    const previous=await settings.get('cloud.revision','');
    const payload=await captureBackup(db,{storage});
    const envelope=await seal(device,JSON.stringify(payload));
    if(automatic&&!await settings.get('cloud.auto'))return;
    const saved=await cloudRequest(settings,'backup','PUT',{previous,envelope},{fetchImpl});
    await settings.set('cloud.revision',saved.revision);
    await settings.set('cloud.last',Date.now());
    await settings.remove('cloud.error');
  }finally{running=false;}
}
export function installAutoBackup(db,settings){
  const attempt=()=>{
    if(document.visibilityState!=='hidden'&&navigator.onLine!==false)
      uploadBackup(db,settings,true).catch(e=>settings.set('cloud.error',e.message).catch(()=>{}));
  };
  window.addEventListener('online',attempt);document.addEventListener('visibilitychange',attempt);attempt();
}
