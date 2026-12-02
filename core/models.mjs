export const MODELS = [
  {id:'gpt-6-luna',name:'GPT-6 Luna',label:'默认 · 快速经济',effort:'none',input:0.10,output:0.50,cached:0.01,write:0.125,longWrite:0.25},
  {id:'gpt-6.1-terra',name:'GPT-6.1 Terra',label:'自然表达',effort:'none',input:1,output:5,cached:0.05,write:1.25,longWrite:2.5},
  {id:'gpt-6.1-sol',name:'GPT-6.1 Sol',label:'复杂语境',effort:'low',input:2,output:10,cached:0.10,write:2.5,longWrite:5},
  {id:'gpt-6-astra',name:'GPT-6 Astra',label:'高能力 · 较高费用',effort:'low',input:10,output:50,cached:1,write:12.5,longWrite:25}
];
export const PRICE_DATE='2026-11-15';
export const PROMPT_VERSION='f1-zh-v5-natural-drivers-2';
export const SERVICE_TIERS=[
  {id:'default',name:'标准',description:'默认；按需计费'},
  {id:'fast',name:'Fast / Priority',description:'加速；单价为标准的 2 倍'},
  {id:'ultrafast',name:'Ultrafast',description:'Sol / Astra 极速；单价为标准的 6 倍'},
  {id:'flex',name:'Flex',description:'半价；可能排队或资源不可用'},
  {id:'auto',name:'Auto',description:'跟随 OpenAI 项目设置'},
  {id:'scale',name:'Scale',description:'需已购买企业预留容量'}
];
export function modelOptions(id){const m=modelSpec(id);return {efforts:m.effort==='none'?['none','low','medium','high','xhigh','max']:['low','medium','high','xhigh','max'],tiers:SERVICE_TIERS.filter(t=>t.id!=='ultrafast'||['gpt-6.1-sol','gpt-6-astra'].includes(id))};}
export function validateModelOptions(model,tier,effort){const opts=modelOptions(model);if(!opts.tiers.some(t=>t.id===(tier==='priority'?'fast':tier)))throw new Error('该模型不支持此处理档位');if(!opts.efforts.includes(effort))throw new Error('该模型不支持此推理强度');}
export function modelSpec(id) { const model=MODELS.find(m=>m.id===id); if(!model)throw new Error('不支持的模型'); return model; }
export function estimateCost(usage={},model='gpt-6-luna',tier='default') {
  if(tier==='scale')return null;
  const m=modelSpec(model),d=usage.input_tokens_details||{};
  const cached=d.cached_tokens||0,written=d.cache_write_tokens||0,long=d.cache_write_tokens_details?.ttl_12h_tokens||0;
  return (Math.max(0,(usage.input_tokens||0)-cached-written)*m.input+cached*m.cached+Math.max(0,written-long)*m.write+long*m.longWrite+(usage.output_tokens||0)*m.output)/1e6*(['fast','priority'].includes(tier)?2:tier==='ultrafast'?6:tier==='flex'||tier==='batch'?.5:1);
}
