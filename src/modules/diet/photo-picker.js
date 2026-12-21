import { fitImage } from './eaten-logic.js';

// 必须在按钮点击的同步调用栈打开，不能先等待配置或 IndexedDB（iPhone Safari 会丢失手势）。
export function pickPhotos(onFiles,onError) {
  const input=document.createElement('input');
  input.type='file'; input.accept='image/*'; input.multiple=true; input.hidden=true;
  document.body.append(input);
  input.addEventListener('change',()=>{
    const files=Array.from(input.files||[]); input.remove();
    if(files.length) Promise.resolve(onFiles(files)).catch(onError);
  },{once:true});
  input.addEventListener('cancel',()=>input.remove(),{once:true});
  try { input.click(); } catch(error) { input.remove(); onError(error); }
}
export async function thumbnail(dataUrl) {
  if (!dataUrl || typeof Image==='undefined') return null;
  const image=new Image();
  await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('无法读取照片缩略图'));image.src=dataUrl;});
  const canvas=document.createElement('canvas');
  try {
    [canvas.width,canvas.height]=fitImage(image.naturalWidth,image.naturalHeight);
    const g=canvas.getContext('2d');
    if(!g) throw Error('无法生成缩略图');
    g.fillStyle='#fff';g.fillRect(0,0,canvas.width,canvas.height);
    g.drawImage(image,0,0,canvas.width,canvas.height);
    const jpeg=canvas.toDataURL('image/jpeg',0.7);
    if(!jpeg.startsWith('data:image/jpeg;base64,')) throw Error('未能生成 JPEG 缩略图');
    return jpeg;
  } finally {
    canvas.width=0;canvas.height=0;
  }
}
