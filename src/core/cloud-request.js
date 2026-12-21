/** 只允许同源固定入口；请求不进浏览器缓存，不跟随重定向。 */
export async function cloudRequest(settings,op,method='GET',data,options={}) {
  const token=await settings.get('cloud.access','');
  if(!token)throw Error('请先在「我的服务器」保存访问口令');
  const body=data===undefined?undefined:JSON.stringify(data);
  if(body&&new Blob([body]).size>3800000)throw Error('请求超过上限，请减少照片或使用文件备份');
  const controller=new AbortController(),abort=()=>controller.abort();
  options.signal?.addEventListener('abort',abort,{once:true});
  if(options.signal?.aborted)abort();
  let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;abort()},55000);
  try{
    let res;
    try{
      res=await (options.fetchImpl||fetch)('/api/cloud?op='+encodeURIComponent(op),{method,cache:'no-store',redirect:'error',credentials:'omit',signal:controller.signal,
        headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body});
    }catch{
      throw Error(timedOut?'服务器响应超时，请稍后重试':controller.signal.aborted?'已取消请求':'无法连接服务器，请检查网络。本地记录仍可使用。');
    }
    const j=await res.json().catch(()=>null);
    if(!res.ok||!j)throw Object.assign(Error(j?.error||'云服务不可用，请检查服务器配置'),{status:res.status});
    return j;
  }finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort);}
}
