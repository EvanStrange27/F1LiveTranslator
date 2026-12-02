import {mkdir,open,rename,readFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
export function canonical(value) {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value && typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  if(typeof value==='number'&&!Number.isFinite(value))throw new Error('Invalid number');
  return JSON.stringify(value);
}
export const digest=value=>createHash('sha256').update(canonical(value),'utf8').digest('hex');
export async function atomicJSON(path,value) {
  await mkdir(dirname(path),{recursive:true});
  const temporary=path+'.'+randomUUID()+'.tmp';
  const file=await open(temporary,'wx',0o600);
  try {await file.writeFile(JSON.stringify(value,null,2),'utf8');await file.sync();} finally {await file.close();}
  await rename(temporary,path);
}
export async function readJSON(path,fallback) {
  try{return JSON.parse(await readFile(path,'utf8'));}catch(error){if(error.code==='ENOENT' && arguments.length>1)return fallback;throw error;}
}
export const cleanError=error=>String(error?.message||error).replace(/sk-[A-Za-z0-9_-]+/g,'[redacted]').slice(0,350);
export function f1URL(url) {
  try {const u=new URL(url);if(u.origin!=='https://f1tv.formula1.com'||!/^\/detail\/\d+\//.test(u.pathname))return null;return u.origin+u.pathname+'?action=play';}catch{return null;}
}
