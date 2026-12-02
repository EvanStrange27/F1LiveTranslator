import {randomBytes,randomUUID,pbkdf2 as derive,createCipheriv,createDecipheriv} from 'node:crypto';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {readdir,readFile,unlink} from 'node:fs/promises';
import {atomicJSON,readJSON} from './files.mjs';
const pbkdf2=promisify(derive);
const UUID=/^[a-f0-9-]{36}$/;
export const KDF={name:'PBKDF2',hash:'SHA-256',iterations:600000,derivedKeyBytes:32,encoding:'UTF-8',normalization:'NFC'};
function decode(value,length){if(typeof value!=='string'||value.length>64000||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw new Error('密钥库编码无效');const b=Buffer.from(value,'base64');if(length!==undefined&&b.length!==length)throw new Error('密钥库长度无效');return b;}
export function seal(key,plain,metadata,nonce=randomBytes(12)) {
  const aad=Buffer.from(JSON.stringify({format:'videolivetrans-vault',version:1,aead:'AES-256-GCM',...metadata}),'utf8');
  const cipher=createCipheriv('aes-256-gcm',key,nonce,{authTagLength:16});cipher.setAAD(aad);
  const ciphertext=Buffer.concat([cipher.update(plain),cipher.final()]);
  return {protected:aad.toString('base64'),nonce:nonce.toString('base64'),ciphertext:ciphertext.toString('base64'),tag:cipher.getAuthTag().toString('base64')};
}
export function header(envelope){const h=JSON.parse(decode(envelope.protected).toString('utf8'));if(h.format!=='videolivetrans-vault'||h.version!==1||h.aead!=='AES-256-GCM'||!UUID.test(h.vaultId)||!UUID.test(h.masterKeyId))throw new Error('不支持的密钥库格式');return h;}
export function unseal(key,envelope,kind) {
  const h=header(envelope);if(h.kind!==kind)throw new Error('密钥库类型不匹配');
  const cipher=createDecipheriv('aes-256-gcm',key,decode(envelope.nonce,12),{authTagLength:16});cipher.setAAD(decode(envelope.protected));cipher.setAuthTag(decode(envelope.tag,16));
  try{return Buffer.concat([cipher.update(decode(envelope.ciphertext)),cipher.final()]);}catch{throw new Error('同步口令错误或密钥库已损坏');}
}
export async function createWrap(passphrase,{vaultId=randomUUID(),masterKeyId=randomUUID(),masterKey=randomBytes(32),salt=randomBytes(32)}={}) {
  if(typeof passphrase!=='string'||passphrase.length<10||passphrase.length>1024)throw new Error('同步口令请使用 10–1024 个字符');
  const kek=await pbkdf2(passphrase.normalize('NFC'),salt,600000,32,'sha256');
  try{return {masterKey,envelope:seal(kek,masterKey,{kind:'key-wrap',vaultId,masterKeyId,kdf:{...KDF,salt:salt.toString('base64')}})};}finally{kek.fill(0);}
}
export async function unlockWrap(passphrase,envelope) {
  const h=header(envelope);if(h.kind!=='key-wrap'||Object.entries(KDF).some(([k,v])=>h.kdf?.[k]!==v)||typeof passphrase!=='string'||passphrase.length>1024)throw new Error('不支持的口令派生参数');
  const kek=await pbkdf2(passphrase.normalize('NFC'),decode(h.kdf.salt,32),600000,32,'sha256');
  try{const key=unseal(kek,envelope,'key-wrap');if(key.length!==32)throw new Error('密钥库主密钥损坏');return key;}finally{kek.fill(0);}
}
export function credentialHeads(revisions){const parents=new Set(revisions.flatMap(r=>r.parents));return revisions.filter(r=>!parents.has(r.id));}
export class Vault {
  constructor({localFolder,syncFolder,protect,unprotect,deviceId}) {Object.assign(this,{localFolder,syncFolder,protect,unprotect,deviceId});this.key=null;this.master=null;this.meta=null;this.revisions=[];this.error='';this.available=[];this.operations=Promise.resolve();}
  exclusive(fn){const next=this.operations.then(fn);this.operations=next.catch(()=>{});return next;}
  scan(){return this.exclusive(()=>this.scanInner());}
  setKey(key){return this.exclusive(()=>this.setKeyInner(key));}
  create(passphrase){return this.exclusive(()=>this.createInner(passphrase));}
  unlock(passphrase,id){return this.exclusive(()=>this.unlockInner(passphrase,id));}
  resolve(id){return this.exclusive(()=>this.resolveInner(id));}
  forget(){return this.exclusive(()=>this.forgetInner());}
  async init(){
    try {const local=await readJSON(join(this.localFolder,'credentials.local.json'),null);if(local?.wrapped){const payload=JSON.parse(await this.unprotect(Buffer.from(local.wrapped,'base64')));this.key=payload.key||null;this.meta=payload.meta||null;this.master=payload.master?Buffer.from(payload.master,'base64'):null;}}catch{this.error='本机凭据无法解锁，请重新输入 Key 或同步口令';}
    await this.scan();
  }
  async remember(){const value=JSON.stringify({key:this.key,meta:this.meta,master:this.master?.toString('base64')});const wrapped=await this.protect(value);await atomicJSON(join(this.localFolder,'credentials.local.json'),{version:1,wrapped:Buffer.from(wrapped).toString('base64')});}
  async scanInner(){
    if(!this.syncFolder)return;
    try {
      let dirs;try{dirs=await readdir(join(this.syncFolder,'secrets'),{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return;throw e;}
      this.available=dirs.filter(d=>d.isDirectory()&&UUID.test(d.name)).map(d=>d.name);
      if(!this.meta||!this.master)return;
      const folder=join(this.syncFolder,'secrets',this.meta.vaultId,'revisions');let files;try{files=await readdir(folder);}catch(e){if(e.code==='ENOENT')return;throw e;}
      const revisions=[];const failures=[];
      for(const name of files.filter(n=>/^[a-f0-9-]{36}\.json$/.test(n))){
        try {const envelope=await readJSON(join(folder,name));const h=header(envelope);if(h.vaultId!==this.meta.vaultId||h.masterKeyId!==this.meta.masterKeyId||!UUID.test(h.revisionId)||!Array.isArray(h.parents)||h.parents.some(id=>!UUID.test(id)))throw new Error('凭据版本无效');const data=JSON.parse(unseal(this.master,envelope,'credential-revision').toString('utf8'));if(data.provider!=='openai'||typeof data.key!=='string'||!/^sk-[A-Za-z0-9_-]+$/.test(data.key))throw new Error('凭据内容无效');revisions.push({id:h.revisionId,parents:h.parents,...data});}catch(e){failures.push(e.message);}
      }
      this.revisions=revisions;const heads=credentialHeads(revisions);
      if(heads.length===1){this.key=heads[0].key;await this.remember();}
      this.error=failures.length?'部分密钥文件尚不可读取，请等待下载或检查文件':'';
    }catch(e){this.error=e.message;}
  }
  status(){const heads=credentialHeads(this.revisions);return {hasKey:!!this.key,masked:this.key?'•••• '+this.key.slice(-4):'',synced:!!this.meta,unlocked:!!this.master,available:this.available,error:this.error,conflicts:heads.length>1?heads.map(r=>({id:r.id,deviceId:r.deviceId,updatedAt:r.updatedAt,masked:'•••• '+r.key.slice(-4)})):[]};}
  getKey(){if(credentialHeads(this.revisions).length>1)throw new Error('API Key 存在同步冲突，请在设置中选择版本');if(!this.key)throw new Error('请先配置 OpenAI API Key');return this.key;}
  async setKeyInner(key){if(typeof key!=='string'||!/^sk-[A-Za-z0-9_-]{12,}$/.test(key.trim()))throw new Error('请输入有效格式的 OpenAI API Key');const next=key.trim();if(this.master)await this.writeRevision(next);this.key=next;this.error='';await this.remember();}
  async createInner(passphrase){
    if(!this.syncFolder)throw new Error('请先选择 iCloud 同步文件夹');
    if(this.available.length)throw new Error('同步文件夹已存在密钥库，请先解锁现有密钥库');
    const key=this.getKey(),created=await createWrap(passphrase),meta=header(created.envelope);
    await atomicJSON(join(this.syncFolder,'secrets',meta.vaultId,'wrap.json'),created.envelope);
    this.master=created.masterKey;this.meta={vaultId:meta.vaultId,masterKeyId:meta.masterKeyId};this.available=[meta.vaultId];
    await this.remember();await this.writeRevision(key);await this.remember();
  }
  async unlockInner(passphrase,vaultId){
    if(!UUID.test(vaultId)||!this.available.includes(vaultId))throw new Error('请选择已有密钥库');
    const envelope=await readJSON(join(this.syncFolder,'secrets',vaultId,'wrap.json')),h=header(envelope),key=await unlockWrap(passphrase,envelope);
    this.master?.fill(0);this.master=key;this.meta={vaultId:h.vaultId,masterKeyId:h.masterKeyId};await this.scanInner();if(!this.revisions.length)throw new Error('凭据文件尚未到达，请等待 iCloud 下载');await this.remember();
  }
  async writeRevision(key){const id=randomUUID(),data={provider:'openai',key,updatedAt:new Date().toISOString(),deviceId:this.deviceId},parents=credentialHeads(this.revisions).map(r=>r.id);
    const envelope=seal(this.master,Buffer.from(JSON.stringify(data),'utf8'),{kind:'credential-revision',...this.meta,revisionId:id,parents});
    await atomicJSON(join(this.syncFolder,'secrets',this.meta.vaultId,'revisions',id+'.json'),envelope);this.revisions.push({id,parents,...data});
  }
  async resolveInner(id){const candidate=credentialHeads(this.revisions).find(r=>r.id===id);if(!candidate)throw new Error('凭据版本不存在');await this.setKeyInner(candidate.key);}
  async forgetInner(){await unlink(join(this.localFolder,'credentials.local.json')).catch(e=>{if(e.code!=='ENOENT')throw e;});this.key=null;this.master?.fill(0);this.master=null;this.meta=null;this.revisions=[];}
}
