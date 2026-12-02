import React,{useState} from 'react';
import type {State,Run,Act} from './main';

export type Provider={id:string;name:string;model:string;baseUrl:string;protocol:string;format:string;reasoningEffort:string;stream:boolean;rpm:number;concurrency:number;timeoutSeconds:number;maxOutputTokens:number;inputPrice:number|null;outputPrice:number|null;hasKey:boolean;masked:string};
type Draft=Omit<Provider,'id'|'hasKey'|'masked'|'inputPrice'|'outputPrice'> & {id?:string;key:string;inputPrice:string;outputPrice:string};
const blank=():Draft=>({name:'',baseUrl:'',model:'',key:'',protocol:'chat',format:'json',reasoningEffort:'',stream:true,rpm:60,concurrency:3,timeoutSeconds:30,maxOutputTokens:4096,inputPrice:'',outputPrice:''});
const efforts:Record<string,string>={none:'无 · 翻译速度优先',low:'低',medium:'中',high:'高',xhigh:'很高',max:'最高'};

export function TranslationSettings({state,run,act,busy}:{state:State;run:Run;act:Act;busy:string}){
 const [key,setKey]=useState(''),[testResult,setTestResult]=useState(''),[switching,setSwitching]=useState(false),[draft,setDraft]=useState<Draft|null>(null),[saved,setSaved]=useState('');
 const providers=state.providers,active=providers.profiles.find(p=>p.id===providers.selected),model=state.models.find(m=>m.id===state.openaiModel)!;
 const change=(key:keyof Draft,value:string|number|boolean)=>setDraft(d=>d?{...d,[key]:value}:d);
 const edit=(p:Provider)=>{setDraft({...p,key:'',inputPrice:p.inputPrice===null?'':String(p.inputPrice),outputPrice:p.outputPrice===null?'':String(p.outputPrice)});setSaved('');};
 const select=(id:string)=>void act('selectProvider',{id},'翻译服务已切换').then(()=>{setSwitching(false);setDraft(null);setTestResult('');}).catch(()=>{});
 const save=()=>{if(!draft)return;void act('saveProvider',{...draft},'服务配置已加密保存').then(id=>{setSaved(id);setDraft(null);}).catch(()=>{});};
 return <section className="panel settings-panel translation-settings"><div className="panel-header"><h3>翻译服务</h3><span className="badge">{active?.name||'OPENAI'}</span></div><div className="form-body">
  <div className="provider-heading"><div className="setting-status"><i className="dot green"/>{active?`${active.name} · ${active.model}`:'OpenAI 官方接口'}</div><button className="button secondary small" onClick={()=>setSwitching(!switching)}>切换模型服务</button></div>
  {providers.error&&<p className="inline-error">{providers.error}</p>}
  {switching&&<div className="provider-list"><button className={'provider-choice '+(!active?'chosen':'')} disabled={!!busy} onClick={()=>select('openai')}><b>OpenAI</b><small>官方接口 · 保留原有 Key 与模型设置</small></button>{providers.profiles.map(p=><div className="provider-row" key={p.id}><button className={'provider-choice '+(providers.selected===p.id?'chosen':'')} disabled={!!busy} onClick={()=>select(p.id)}><b>{p.name}</b><small>{p.model} · {p.rpm} 次/分钟 · 并发 {p.concurrency}</small></button><button className="text-button" onClick={()=>edit(p)}>编辑</button></div>)}<button className="button secondary" onClick={()=>{setDraft(blank());setSaved('');}}>＋ 添加自定义服务</button></div>}
  {saved&&<div className="test-result">配置已保存。<button className="text-button" disabled={!!busy} onClick={()=>select(saved)}>使用此服务 →</button></div>}
  {draft&&<div className="provider-editor"><h4>{draft.id?'编辑自定义服务':'添加自定义服务'}</h4>
   <p className="form-help">支持 OpenAI 兼容接口。选择服务后，待翻译字幕和上下文将发送至该地址；保存配置不会自动测试连接。</p>
   <label>服务名称<input value={draft.name} onChange={e=>change('name',e.target.value)} placeholder="例如：我的翻译服务" maxLength={80}/></label>
   <label>API 基础地址<input value={draft.baseUrl} onChange={e=>change('baseUrl',e.target.value)} placeholder="https://api.example.com/v1" spellCheck={false}/></label>
   <label>自定义 API Key<input type="password" autoComplete="new-password" value={draft.key} onChange={e=>change('key',e.target.value)} placeholder={draft.id?'留空保留原 Key；更换地址需重新输入':'填写此服务的 API Key'}/></label>
   <label>模型名称 / ID<input value={draft.model} onChange={e=>change('model',e.target.value)} placeholder="服务商提供的模型 ID" maxLength={200} spellCheck={false}/></label>
   <div className="form-pair"><label>接口格式<select value={draft.protocol} onChange={e=>change('protocol',e.target.value)}><option value="chat">Chat Completions</option><option value="responses">Responses</option></select></label><label>JSON 输出<select value={draft.format} onChange={e=>change('format',e.target.value)}><option value="json">JSON Object</option><option value="schema">Strict JSON Schema</option><option value="prompt">提示词约定 JSON</option></select></label></div>
   <div className="form-pair"><label>每分钟请求上限<input type="number" min={1} max={10000} value={draft.rpm} onChange={e=>change('rpm',Number(e.target.value))}/></label><label>最大并发请求<input type="number" min={1} max={4} value={draft.concurrency} onChange={e=>change('concurrency',Number(e.target.value))}/></label></div>
   <p className="form-help">速率为本机派发上限，实际生成速度由模型服务决定。并发大于 1 时，为当前字幕保留一个名额。</p>
   <details className="provider-advanced"><summary>高级参数与费用估算</summary><div className="form-pair"><label>请求超时（秒）<input type="number" min={5} max={180} value={draft.timeoutSeconds} onChange={e=>change('timeoutSeconds',Number(e.target.value))}/></label><label>最大输出 token<input type="number" min={256} max={16384} value={draft.maxOutputTokens} onChange={e=>change('maxOutputTokens',Number(e.target.value))}/></label></div>
    <label>推理强度<select value={draft.reasoningEffort} onChange={e=>change('reasoningEffort',e.target.value)}><option value="">不发送 · 使用服务商默认</option>{['none','minimal','low','medium','high','xhigh','max'].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
    <label className="checkbox-label"><input type="checkbox" checked={draft.stream} onChange={e=>change('stream',e.target.checked)}/>流式接收（仍等完整译文后显示）</label>
    <div className="form-pair"><label>输入单价 / 百万 token<input type="number" min={0} step="any" value={draft.inputPrice} placeholder="美元，可留空" onChange={e=>change('inputPrice',e.target.value)}/></label><label>输出单价 / 百万 token<input type="number" min={0} step="any" value={draft.outputPrice} placeholder="美元，可留空" onChange={e=>change('outputPrice',e.target.value)}/></label></div><p className="form-help">未填价格或服务未返回用量时，费用显示为未计价；自填价格仅作估算。</p>
   </details>
   <div className="inline-actions"><button className="button primary" disabled={!!busy||!draft.name||!draft.model||!draft.baseUrl} onClick={save}>保存服务配置</button><button className="text-button" onClick={()=>setDraft(null)}>取消</button>{draft.id&&<button className="text-button" disabled={!!busy} onClick={()=>void act('deleteProvider',{id:draft.id},'自定义服务已删除').then(()=>{setDraft(null);setSaved('');}).catch(()=>{})}>删除配置</button>}</div>
   <p className="form-help">自定义 Key 与配置使用本机系统存储加密，不与 OpenAI Key 混用。本版自定义配置不参与 iCloud 同步。</p>
  </div>}
  {!active?<>
   <label>翻译模型<select value={state.openaiModel} disabled={!!busy} onChange={e=>run('model',{model:e.target.value})}>{state.models.map(m=><option value={m.id} key={m.id}>{m.name} · {m.label}</option>)}</select></label>
   <p className="form-help">标准档：输入 ${model.input} / 输出 ${model.output} 每百万 token。价格日期：{state.priceDate}。</p>
   <label>处理档位<select value={state.serviceTier} disabled={!!busy} onChange={e=>run('serviceTier',{tier:e.target.value})}>{model.tiers.map(t=><option key={t.id} value={t.id}>{t.name} · {t.description}</option>)}</select></label>
   <p className="form-help">{state.serviceTier==='flex'?'Flex 用较长等待换取低价，不建议实时字幕使用。':state.serviceTier==='scale'?'Scale 需预先购买企业容量，选择此项不会开通或购买。':state.serviceTier==='auto'?'Auto 跟随 OpenAI 项目设置，实际档位以服务返回为准。':state.serviceTier==='ultrafast'?'Ultrafast 单价为此模型标准档的 6 倍；历史字幕实测中仍未快于 Luna Fast。':'Fast 与 Priority 是同一档位。本机两轮历史字幕测试中，Luna Fast 整体吞吐比标准提高约 81%。'}</p>
   <label>推理强度<select value={state.reasoningEffort} disabled={!!busy} onChange={e=>run('reasoningEffort',{effort:e.target.value})}>{model.efforts.map(e=><option key={e} value={e}>{efforts[e]} · {e}</option>)}</select></label><p className="form-help">实时翻译建议选该模型的最低档。更强推理通常增加完整译文的等待时间。Batch 为离线任务，不用于实时字幕。</p>
   <label>OpenAI API Key <span>{state.vault.hasKey?`已保存 ${state.vault.masked}`:'尚未配置'}</span><input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} placeholder="粘贴新的 sk-…，替换当前 Key"/></label>
   <div className="inline-actions"><button className="button primary" disabled={!key||!!busy} onClick={()=>void act('saveKey',{key},'OpenAI Key 已保存').then(()=>setKey('')).catch(()=>{})}>保存 Key</button><button className="button secondary" disabled={!state.vault.hasKey||!!busy} onClick={()=>void act('testKey').then(r=>setTestResult(`${r.text} · ${(r.completeMs/1000).toFixed(2)} 秒 · ${r.estimatedUsd==null?'费用未计价':'$'+r.estimatedUsd.toFixed(6)}`)).catch(()=>{})}>{busy==='testKey'?'测试中…':'测试连接'}</button></div>
   {testResult&&<p className="test-result">{testResult}</p>}<p className="form-help">测试连接会发送一句短文本并产生少量 API 费用。Key 保留在桌面服务中，不传入 F1 TV 页面。</p>
  </>:<div className="active-provider"><div className="path-box">{active.baseUrl}</div><p>{active.protocol==='chat'?'Chat Completions':'Responses'} · {active.rpm} 次/分钟 · 并发 {active.concurrency}</p><p className="form-help">已保存 Key {active.masked}。仅兼容接口可直接使用，服务商原生格式需要单独适配。</p><button className="button secondary" onClick={()=>edit(active)}>编辑当前服务</button></div>}
 </div></section>;
}
