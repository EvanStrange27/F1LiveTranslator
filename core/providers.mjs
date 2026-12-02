import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {atomicJSON,readJSON,digest} from './files.mjs';

export function providerConfig(value={}){
 const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
 const name=text(value.name,80),model=text(value.model,200);if(!name||!model||/[\r\n]/.test(model))throw new Error('请填写服务名称和模型 ID');
 let url;try{url=new URL(value.baseUrl);}catch{throw new Error('请输入有效的 API 基础地址');}
 if(url.username||url.password||url.search||url.hash)throw new Error('API 地址不能包含口令、查询参数或片段');
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw new Error('远程 API 请使用 HTTPS；本机服务可使用 HTTP');
 const protocol=value.protocol||'chat';if(!['chat','responses'].includes(protocol))throw new Error('请选择接口格式');
 url.pathname=url.pathname.replace(/\/(?:chat\/completions|responses)\/?$/,'').replace(/\/+$/,'');
 const numeric=(key,fallback,min,max)=>{const n=Number(value[key]??fallback);if(!Number.isFinite(n)||!Number.isInteger(n)||n<min||n>max)throw new Error('无效的服务参数：'+key);return n;};
 const format=value.format||'json';if(!['schema','json','prompt'].includes(format))throw new Error('无效的 JSON 输出模式');
 const reasoningEffort=text(value.reasoningEffort,20);if(!['','none','minimal','low','medium','high','xhigh','max'].includes(reasoningEffort))throw new Error('无效的推理强度');
 const price=key=>{if(value[key]===null||value[key]===undefined||value[key]==='')return null;const n=Number(value[key]);if(!Number.isFinite(n)||n<0||n>10000)throw new Error('请输入有效的每百万 token 美元单价');return n;};
 return {name,model,baseUrl:url.href.replace(/\/$/,''),protocol,format,reasoningEffort,stream:value.stream!==false,rpm:numeric('rpm',60,1,10000),concurrency:numeric('concurrency',3,1,4),timeoutSeconds:numeric('timeoutSeconds',30,5,180),maxOutputTokens:numeric('maxOutputTokens',4096,256,16384),inputPrice:price('inputPrice'),outputPrice:price('outputPrice')};
}
export function providerCacheConfig(p){return {provider:p.id,endpoint:digest(p.baseUrl),protocol:p.protocol,format:p.format,reasoningEffort:p.reasoningEffort,maxOutputTokens:p.maxOutputTokens};}

// Custom credentials stay separate from the existing portable OpenAI vault.
export class Providers{
 constructor({folder,protect,unprotect}){this.path=join(folder,'providers.local.json');this.protect=protect;this.unprotect=unprotect;this.selected='openai';this.profiles=[];this.error='';this.operations=Promise.resolve();}
 exclusive(fn){const job=this.operations.then(fn);this.operations=job.catch(()=>{});return job;}
 async init(){try{const data=await readJSON(this.path,null);if(!data)return;if(data.version!==1)throw new Error('Unsupported provider store');const value=JSON.parse(await this.unprotect(Buffer.from(data.wrapped,'base64')));this.profiles=(value.profiles||[]).map(p=>({id:p.id,...providerConfig(p),key:String(p.key||'')}));this.selected=this.profiles.some(p=>p.id===value.selected)?value.selected:'openai';}catch{this.error='自定义服务配置无法解锁，请重新保存；OpenAI 配置仍可使用';}}
 public(){return {selected:this.selected,error:this.error,profiles:this.profiles.map(({key,...p})=>({...p,hasKey:!!key,masked:key?'•••• '+key.slice(-4):''}))};}
 active(){return this.profiles.find(p=>p.id===this.selected)||null;}
 async persist(profiles,selected){const wrapped=await this.protect(JSON.stringify({profiles,selected}));await atomicJSON(this.path,{version:1,wrapped:Buffer.from(wrapped).toString('base64')});this.profiles=profiles;this.selected=selected;this.error='';}
 save(value){return this.exclusive(async()=>{const config=providerConfig(value),old=this.profiles.find(p=>p.id===value.id),id=old?.id||randomUUID(),input=typeof value.key==='string'?value.key.trim():'';
  if(input&&(/[\r\n]/.test(input)||input.length>4096))throw new Error('API Key 格式无效');
  const key=input||(!old||old.baseUrl!==config.baseUrl?'':old.key);if(!key)throw new Error('请填写此服务的 API Key；更换地址后需重新填写');
  const profile={id,...config,key},profiles=[...this.profiles.filter(p=>p.id!==id),profile];await this.persist(profiles,this.selected);return id;
 });}
 select(id){return this.exclusive(async()=>{if(id!=='openai'&&!this.profiles.some(p=>p.id===id&&p.key))throw new Error('请先保存自定义服务配置及 Key');await this.persist(this.profiles,id);});}
 remove(id){return this.exclusive(()=>this.persist(this.profiles.filter(p=>p.id!==id),this.selected===id?'openai':this.selected));}
}

// Sliding request window: waiting happens before dispatch, so a low rate cap
// cannot consume the slot reserved for the current subtitle.
export class RequestGate{
 constructor(){this.times=new Map();}
 waitMs(id,rpm,now=Date.now()){const rows=(this.times.get(id)||[]).filter(t=>now-t<60000);this.times.set(id,rows);return rows.length>=rpm?Math.max(1,60000-(now-rows[0])):0;}
 take(id,now=Date.now()){this.times.set(id,[...(this.times.get(id)||[]).filter(t=>now-t<60000),now]);}
}
