import {prepareTranslation,finishTranslation,parseSSE} from './openai-translation.mjs';
export async function translateCustom({apiKey,input,signal,onDelta,provider}){
 const prepared=prepareTranslation(input),{wire,structured,format}=prepared,p=provider;
 const instructions=prepared.instructions+(structured&&p.format!=='schema'?'\nReturn ONLY a JSON object matching this schema (no Markdown): '+JSON.stringify(format.schema):'');
 const body=p.protocol==='responses'?{model:p.model,instructions,input:JSON.stringify(wire),stream:p.stream,max_output_tokens:p.maxOutputTokens,...(p.reasoningEffort?{reasoning:{effort:p.reasoningEffort}}:{}),...(structured&&p.format!=='prompt'?{text:{format:p.format==='schema'?format:{type:'json_object'}}}:{})}:{model:p.model,messages:[{role:'system',content:instructions},{role:'user',content:JSON.stringify(wire)}],stream:p.stream,max_tokens:p.maxOutputTokens,...(p.reasoningEffort?{reasoning_effort:p.reasoningEffort}:{}),...(structured&&p.format!=='prompt'?{response_format:p.format==='schema'?{type:'json_schema',json_schema:{name:format.name,strict:true,schema:format.schema}}:{type:'json_object'}}:{})};
 const started=performance.now(),response=await fetch(p.baseUrl+(p.protocol==='responses'?'/responses':'/chat/completions'),{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(p.timeoutSeconds*1000)].filter(Boolean))});
 if(!response.ok){const e=new Error(`自定义服务 HTTP ${response.status}`);e.status=response.status;throw e;}
 let text='',usage,firstTokenMs=null,finished=false,returnedModel=p.model;
 const delta=value=>{if(typeof value==='string'&&value){firstTokenMs??=performance.now()-started;text+=value;onDelta?.(value);}};
 if(p.stream){for await(const e of parseSSE(response.body)){
  if(e.error)throw new Error('自定义服务返回流式错误');if(e.model)returnedModel=e.model;if(e.usage)usage=e.usage;
  if(p.protocol==='responses'){
   if(e.type==='response.output_text.delta')delta(e.delta);
   else if(e.type==='response.completed'){finished=true;usage=e.response?.usage;returnedModel=e.response?.model||p.model;}
   else if(['response.failed','response.incomplete','error'].includes(e.type))throw new Error('自定义服务未完整返回译文');
  }else{const choice=e.choices?.[0];delta(choice?.delta?.content);if(choice?.finish_reason){if(choice.finish_reason!=='stop')throw new Error('自定义服务译文被截断或拒绝');finished=true;}}
 }}else{const e=await response.json();if(e.error)throw new Error('自定义服务返回错误');usage=e.usage;returnedModel=e.model||p.model;
  if(p.protocol==='responses'){finished=e.status==='completed';delta((e.output||[]).flatMap(o=>o.content||[]).filter(c=>c.type==='output_text').map(c=>c.text).join(''));}
  else{finished=e.choices?.[0]?.finish_reason==='stop';delta(e.choices?.[0]?.message?.content);}
 }
 if(!finished||!text.trim())throw new Error('自定义服务没有完整译文');
 const normalized=usage?{input_tokens:usage.input_tokens??usage.prompt_tokens??0,output_tokens:usage.output_tokens??usage.completion_tokens??0}:null;
 const estimatedUsd=normalized&&p.inputPrice!==null&&p.outputPrice!==null?(normalized.input_tokens*p.inputPrice+normalized.output_tokens*p.outputPrice)/1e6:null;
 // JSON-prompt compatibility mode may wrap an otherwise valid JSON object.
 if(structured&&p.format==='prompt')text=text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1');
 return {...finishTranslation(text,prepared),model:returnedModel,providerId:p.id,usage:normalized||{},estimatedUsd,serviceTier:'custom',reasoningEffort:p.reasoningEffort||'provider-default',firstTokenMs:Math.round(firstTokenMs),completeMs:Math.round(performance.now()-started)};
}
