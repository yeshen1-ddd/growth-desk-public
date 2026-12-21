/** v1 固定 PBKDF2-SHA256 / 600000 次，16 字节盐、AES-256-GCM、每个快照新 96 位 IV。 */
const bytes = n => crypto.getRandomValues(new Uint8Array(n));
const enc = new TextEncoder();
function encode(data) {
  const a=new Uint8Array(data), chunks=[];
  for(let i=0;i<a.length;i+=8192) chunks.push(String.fromCharCode(...a.subarray(i,i+8192)));
  return btoa(chunks.join(''));
}
const decode = s => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
export async function derive(password, salt=encode(bytes(16))) {
  if(typeof password!=='string'||password.length<12) throw Error('备份口令至少 12 个字符');
  if(decode(salt).length!==16) throw Error('备份盐值无效');
  const base=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:decode(salt),iterations:600000},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  return {key,salt};
}
export async function seal({key,salt},text) {
  const plain=enc.encode(text);
  if(plain.length>2700000) throw Error('备份超过云端单份 2.7 MB 上限，请使用本地文件备份');
  const iv=bytes(12);
  return {v:1,salt,iv:encode(iv),data:encode(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plain))};
}
export async function unseal(password,envelope) {
  if(envelope?.v!==1 || decode(envelope.iv).length!==12) throw Error('备份格式无效');
  const {key}=await derive(password,envelope.salt);
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(envelope.iv)},key,decode(envelope.data))); }
  catch { throw Error('口令不正确或密文已损坏，本机数据未修改'); }
}
