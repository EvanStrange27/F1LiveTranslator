import {join} from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import manifest from '../package.json' with {type:'json'};
import {EventEmitter} from 'node:events';
import {Archive,ArchiveSync,exportTranscript} from '../core/archive.mjs';
import {SubtitleCache,translationKey} from '../core/subtitle-cache.mjs';
import {Vault} from '../core/vault.mjs';
import {MODELS,PROMPT_VERSION,PRICE_DATE,modelSpec,modelOptions,validateModelOptions} from '../core/models.mjs';
import {Providers,RequestGate,providerCacheConfig} from '../core/providers.mjs';
import {subtitleStyle} from '../core/subtitle-style.mjs';
import {readJSON,atomicJSON,cleanError,f1URL} from '../core/files.mjs';
import {validateInput} from '../server/openai-translation.mjs';
import {translate} from '../server/translate.mjs';
import {BrowserBridge} from './bridge.mjs';
import {Annotations} from '../core/annotations.mjs';
import {mediaProfile,DRIVER_CATALOG,annotateDriverNames,DRIVER_ANNOTATION_VERSION} from '../core/drivers.mjs';
import {sentenceInputs} from '../core/sentences.mjs';
import {cleanRuns} from '../core/rich-text.mjs';
import {rememberNatural,archiveNatural,advanceNatural} from '../core/natural-runtime.mjs';
import {naturalTranscript} from '../core/natural-subtitles.mjs';
import {compactSyncFolder} from '../core/sync-maintenance.mjs';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export class AppService extends EventEmitter {
  constructor({folder,syncFolder,protect,unprotect,openURL,translateRequest=translate}){
    super();this.folder=folder;this.openURL=openURL;this.translate=translateRequest;this.archive=new Archive(join(folder,'archive.sqlite'));
    this.archive.deviceId=this.archive.setting('deviceId',this.archive.deviceId);this.archive.setSetting('deviceId',this.archive.deviceId);
    this.openaiModel=this.model=this.archive.setting('model','gpt-6-luna');this.serviceTier=this.archive.setting('serviceTier','default');
    this.reasoningEffort=this.archive.setting('reasoningEffort',modelSpec(this.openaiModel).effort);
    try{validateModelOptions(this.openaiModel,this.serviceTier,this.reasoningEffort);}catch{this.serviceTier='default';this.reasoningEffort=modelSpec(this.openaiModel).effort;}
    this.providers=new Providers({folder,protect,unprotect});this.requestGate=new RequestGate();this.unknownCostRequests=0;
    this.sync=new ArchiveSync(this.archive,this.archive.setting('syncFolder',syncFolder));this.subtitles=new SubtitleCache(this.archive);this.annotations=new Annotations(this.archive);this.sourcePlans=new Map();this.profiles=new Map();this.lastFlag=null;
    const revision=PROMPT_VERSION+':'+DRIVER_CATALOG.revision;if(this.archive.setting('translationRevision',null)!==revision){this.archive.retry();this.archive.setSetting('translationRevision',revision);}
    this.vault=new Vault({localFolder:folder,syncFolder:this.sync.folder,protect,unprotect,deviceId:this.archive.deviceId});
    this.active=null;this.current=null;this.displayedEn=null;this.displayedZh=null;this.displayOrders=new Map();this.nextDisplayOrder=0;this.generation=0;this.captionRevision=0;this.error='';this.notice='';
    this.inflight=new Map();this.failures=new Map();this.bindings=new Map();this.metrics=[];this.apiBlocked=false;this.overlay=false;this.closing=false;this.lastProgress=0;this.cost=0;
    this.prefetch={state:'idle',aheadMs:0,coverageEndMs:0,message:''};this.style=subtitleStyle(this.archive.setting('overlayStyle',{}));this.lastCloudPublish=Date.now();this.naturalResults=new Map();this.naturalAnchors=new Map();this.generationStartMs=null;
  }
  async init(){
    await this.vault.init();await this.providers.init();this.model=this.providers.active()?.model||this.openaiModel;const saved=await readJSON(join(this.folder,'bridge.local.json'),null);this.token=saved?.token||randomBytes(32).toString('hex');
    if(!saved)await atomicJSON(join(this.folder,'bridge.local.json'),{token:this.token});
    this.bridge=new BrowserBridge(this.token);this.bridge.onEvent=(key,e)=>this.receive(key,e);this.bridge.onWindow=(key,e)=>this.receiveWindow(key,e);
    this.bridge.on('state',tab=>this.onPlayer(tab));this.bridge.on('clock',tab=>this.onPlayer(tab));this.bridge.on('issue',e=>{this.error=cleanError(e);});
    this.bridge.on('closed',key=>{if(this.active?.tabKey===key){this.saveProgress();this.active=null;this.resetDisplay();this.notice='浏览器已断开，已保存收到的字幕';void this.publish();}});
    await this.bridge.listen();await this.syncNow().catch(()=>{});
    this.syncTimer=setInterval(()=>{void this.syncNow({force:false}).catch(e=>{this.error=cleanError(e);});},15000);
  }
  cacheConfig(){const provider=this.providers.active();return provider?providerCacheConfig(provider):this.reasoningEffort===modelSpec(this.openaiModel).effort?undefined:{reasoningEffort:this.reasoningEffort};}
  configureTranslation(){
    for(const job of this.inflight.values())job.controller.abort();clearTimeout(this.rateTimer);this.rateTimer=null;clearTimeout(this.retryTimer);this.sourcePlans.clear();this.failures.clear();this.apiBlocked=false;this.error='';
    this.model=this.providers.active()?.model||this.openaiModel;
    const prefetch=this.prefetch,current=this.current;this.resetDisplay();this.prefetch=prefetch;
    if(this.active){if(prefetch.state==='ready')this.advanceTimeline();else if(current)this.setCurrent(current);this.pump();}
  }
  setModel(model){
    modelSpec(model);const saved=this.archive.setting('modelReasoningEfforts',{});saved[this.openaiModel]=this.reasoningEffort;this.archive.setSetting('modelReasoningEfforts',saved);
    this.openaiModel=model;this.archive.setSetting('model',model);const options=modelOptions(model);if(!options.tiers.some(t=>t.id===this.serviceTier))this.serviceTier='default';
    this.reasoningEffort=options.efforts.includes(saved[model])?saved[model]:modelSpec(model).effort;
    this.archive.setSetting('serviceTier',this.serviceTier);this.archive.setSetting('reasoningEffort',this.reasoningEffort);if(this.providers.selected==='openai')this.configureTranslation();
  }
  setServiceTier(tier){if(tier==='priority')tier='fast';validateModelOptions(this.openaiModel,tier,this.reasoningEffort);this.serviceTier=tier;this.archive.setSetting('serviceTier',tier);if(this.providers.selected==='openai')this.configureTranslation();}
  setReasoningEffort(effort){validateModelOptions(this.openaiModel,this.serviceTier,effort);this.reasoningEffort=effort;this.archive.setSetting('reasoningEffort',effort);if(this.providers.selected==='openai')this.configureTranslation();}
  async saveProvider(value){const id=await this.providers.save(value);if(id===this.providers.selected)this.configureTranslation();return id;}
  async selectProvider(id){await this.providers.select(id);this.configureTranslation();}
  async deleteProvider(id){const active=id===this.providers.selected;await this.providers.remove(id);if(active)this.configureTranslation();}
  captionState(){return {captionRevision:this.captionRevision,current:this.current,displayedEn:this.displayedEn,displayedZh:this.displayedZh,prefetch:this.prefetch,lastFlag:this.lastFlag,playerPositionMs:this.active?.positionMs??null,clockMeasuredAt:Date.now()};}
  notifyCaption(){this.captionRevision++;this.emit('caption',this.captionState());}
  resetDisplay(){this.generation++;for(const job of this.inflight.values())if(job.kind!=='backfill')job.controller.abort();this.current=null;this.displayedEn=null;this.displayedZh=null;this.displayOrders.clear();this.nextDisplayOrder=0;this.naturalResults.clear();this.naturalAnchors.clear();this.generationStartMs=null;this.prefetch={state:'idle',aheadMs:0,coverageEndMs:0,message:''};this.notifyCaption();}
  onPlayer(tab){
    if(!this.active||this.active.tabKey!==tab.key)return;
    if(tab.contentId!==this.active.mediaId){this.resetDisplay();void this.stop();this.notice='播放场次已变化，记录已停止';return;}
    if(!this.active.starting&&tab.recordingId!==this.active.recordingId){this.saveProgress();this.active=null;this.resetDisplay();this.notice=tab.error||'播放器采集已停止，收到的字幕已保存';void this.publish();return;}
    if(!Number.isSafeInteger(tab.positionMs)||tab.positionMs<0||tab.resuming)return;
    const old=this.active,wasPaused=old.paused;
    if((tab.epoch!==undefined&&old.epoch!==undefined&&tab.epoch!==old.epoch)||(tab.trackId&&old.trackId&&tab.trackId!==old.trackId)||(tab.seeking&&!old.seeking))this.resetDisplay();
    Object.assign(old,{paused:tab.paused,positionMs:tab.positionMs,seeking:!!tab.seeking,epoch:tab.epoch??old.epoch,trackId:tab.trackId||old.trackId});
    if(!tab.seeking&&(!tab.paused&&Date.now()-this.lastProgress>=5000||tab.paused!==wasPaused||tab.reason))this.saveProgress();
    if((tab.paused&&!wasPaused)||tab.reason==='ended')void this.publish();if(tab.error)this.notice=tab.error;
    if(!tab.seeking)this.advanceTimeline();this.pump();
  }
  saveProgress(){if(!this.active||!Number.isSafeInteger(this.active.positionMs))return;const e=this.archive.saveProgress(this.active.mediaId,this.active.positionMs,this.active.recordingId,this.active.progressId);this.active.progressId=e.id;this.lastProgress=Date.now();}
  async start(tabKey,{progressId}={}){
    if(this.active)await this.stop();const tab=this.bridge.tabs.get(tabKey);if(!tab?.ready||!tab.contentId||!f1URL(tab.url))throw new Error('请等待 F1 TV 回放加载完成');
    if(tab.capabilities?.flags!==1)throw new Error('请在浏览器扩展管理页重新加载 F1LiveTranslator，再开始记录；无需刷新比赛页面');
    const recordingId=randomUUID();this.archive.emit('media',tab.contentId,{title:tab.title,url:f1URL(tab.url),kind:tab.kind});this.archive.emit('recording',tab.contentId,{id:recordingId,startedAt:new Date().toISOString()});this.profiles.set(tab.contentId,mediaProfile(tab.title,this.annotations.profile(tab.contentId)));
    const heads=this.archive.progressHeads(tab.contentId);this.active={tabKey,mediaId:tab.contentId,recordingId,starting:true,positionMs:tab.positionMs,paused:tab.paused,epoch:undefined,trackId:tab.trackId,progressId:progressId||(heads.length===1?heads[0].id:undefined)};
    this.error='';this.notice='';this.resetDisplay();this.apiBlocked=false;
    try{await this.bridge.command(tabKey,'start',{contentId:tab.contentId,recordingId,overlay:this.overlay});if(this.active)this.active.starting=false;this.saveProgress();this.pump();}catch(error){this.active=null;this.resetDisplay();throw error;}
  }
  async stop(){if(this.active){const active=this.active;try{await this.bridge?.command(active.tabKey,'stop',{},5000);}catch{}if(this.active){this.saveProgress();this.active=null;}}this.resetDisplay();for(const job of this.inflight.values())if(job.kind==='prefetch')job.controller.abort();await this.publish();}
  async setOverlay(visible){this.overlay=!!visible;if(this.active)await this.bridge.command(this.active.tabKey,'overlay',{visible:this.overlay}).catch(e=>{this.error=cleanError(e);});}
  async receiveWindow(tabKey,message){
    if(!this.active||this.active.tabKey!==tabKey||message.recordingId!==this.active.recordingId||message.mediaId!==this.active.mediaId||message.epoch!==this.active.epoch)return;
    if(message.state!=='ready'){this.prefetch={...this.prefetch,state:'unavailable',message:String(message.message||'当前轨道不能预读').slice(0,160),aheadMs:0};this.notifyCaption();return;}
    if(message.trackId!==this.active.trackId||!Number.isSafeInteger(message.coverageEndMs))return;
    this.subtitles.putSources(message.mediaId,message.trackId,message.cues.map(c=>({...c,verified:message.verified===true})));this.prefetch={state:'ready',aheadMs:0,coverageEndMs:message.coverageEndMs,message:'',verified:message.verified===true};
    this.advanceTimeline();this.pump();this.notifyCaption();if(this.active.paused)this.schedulePublish();
  }
  async receive(tabKey,e){
    if(e?.kind==='flag')return this.receiveFlag(tabKey,e);
    if(!e||!['cue','cueEnd'].includes(e.kind)||typeof e.eventId!=='string')throw new Error('无效字幕事件');
    const recording=this.archive.db.prepare('SELECT * FROM recordings WHERE id=?').get(e.recordingId);
    if(!recording||recording.device_id!==this.archive.deviceId||recording.media_id!==e.mediaId)throw new Error('字幕与当前观看记录不匹配');if(e.kind==='cue'&&e.data?.recordingId!==e.recordingId)throw new Error('字幕来源不匹配');
    this.archive.ingest([{version:1,id:e.eventId,type:e.kind,mediaId:e.mediaId,deviceId:this.archive.deviceId,createdAt:e.createdAt,data:e.data}],false);if(!this.active||this.active.paused)this.schedulePublish();
    if(e.kind==='cue'){
      const cue={...e.data,mediaId:e.mediaId,receivedAt:e.createdAt},source=this.subtitles.match(e.mediaId,cue.trackId,cue);
      const work=this.work(source?{...source,sourceId:source.id}:cue,'current'),binding={cueId:cue.id,mediaId:e.mediaId,source,cue};
      const bindingKey=source?.id||cue.id;if(!this.bindings.has(bindingKey))this.bindings.set(bindingKey,new Map());this.bindings.get(bindingKey).set(cue.id,binding);
      const whole=this.subtitles.get(work.key),result=this.segmentResult(work,whole);if(whole?.layout==='natural'){rememberNatural(this,work,whole);archiveNatural(this,work,whole,true);}else if(result)this.saveTranslation(binding,result,true);
      if(this.active?.recordingId===e.recordingId&&Date.now()-Date.parse(e.createdAt)<10000&&Math.abs(this.active.positionMs-cue.startMs)<10000){
        if(this.active.epoch===undefined)this.active.epoch=cue.epoch;if(cue.epoch!==this.active.epoch)return;
        this.active.trackId=cue.trackId;
        // SDK subtitle callbacks may precede the content clock. Cached cues are
        // displayed only by the timeline, never by that early callback.
        if(source&&this.prefetch.state==='ready')this.advanceTimeline();else this.setCurrent(cue);
      }
    }else if(this.active?.recordingId===e.recordingId){if(['seek','navigation','stop','track'].includes(e.data.reason))this.resetDisplay();else if(e.data.reason==='clear'&&!this.active.paused&&this.prefetch.state!=='ready'){this.current=null;this.notifyCaption();}}
    this.pump();
  }
  setCurrent(cue){
    if(this.current?.id===cue.id)return;this.displayOrders.set(cue.id,++this.nextDisplayOrder);this.current={...cue,zh:'',status:'pending',generation:this.generation,receivedAt:cue.receivedAt||new Date().toISOString()};
    this.displayedEn={cueId:cue.id,text:cue.en,startMs:cue.startMs,generation:this.generation};
    const work=this.work(this.current,'current'),whole=this.subtitles.get(work.key),result=this.segmentResult(work,whole);if(result){this.current.zh=result.text;this.current.status='complete';if(whole?.layout==='natural')rememberNatural(this,work,whole);else this.showCompleted(work,result);}this.notifyCaption();
  }
  advanceTimeline(){
    if(!this.active)return;const {positionMs,mediaId,trackId}=this.active;this.generationStartMs??=positionMs;if(this.prefetch.state!=='ready'){advanceNatural(this);return;}
    const current=this.subtitles.range(mediaId,trackId,positionMs,positionMs+1).at(-1);if(current)this.setCurrent({...current,sourceId:current.id,epoch:this.active.epoch});else if(!this.active.paused&&this.current?.sourceId&&this.current.endMs<=positionMs){this.current=null;this.notifyCaption();}
    let end=Math.min(this.prefetch.coverageEndMs,positionMs+30000);
    for(const cue of this.subtitles.range(mediaId,trackId,positionMs,positionMs+30000)){const work=this.work({...cue,sourceId:cue.id},'prefetch'),whole=this.subtitles.get(work.key);if(whole?.layout==='natural')rememberNatural(this,work,whole);if(!this.segmentResult(work,whole)){end=Math.min(end,Math.max(positionMs,cue.startMs));break;}}this.prefetch.aheadMs=Math.max(0,end-positionMs);advanceNatural(this);
  }
  profile(mediaId){if(!this.profiles.has(mediaId)){const title=[...this.bridge?.tabs.values()||[]].find(t=>t.contentId===mediaId)?.title||this.archive.db.prepare('SELECT title FROM media WHERE id=?').get(mediaId)?.title||'';this.profiles.set(mediaId,mediaProfile(title,this.annotations.profile(mediaId)));}return this.profiles.get(mediaId);}
  plans(mediaId,trackId){
    const profile=this.profile(mediaId),config=this.cacheConfig(),id=JSON.stringify([mediaId,trackId,this.model,profile,config]),cached=this.sourcePlans.get(id);if(cached?.revision===this.subtitles.revision)return cached.map;
    const sources=this.subtitles.range(mediaId,trackId,0,Number.MAX_SAFE_INTEGER),byId=new Map(sources.map(c=>[c.id,c])),map=new Map();
    for(const raw of sentenceInputs(sources,profile)){const input=validateInput({...raw,layout:'natural'}),plan={input,key:translationKey(input,this.model,config),members:input.cues.map(c=>byId.get(c.id))};for(const c of input.cues)map.set(c.id,plan);}
    this.sourcePlans.set(id,{revision:this.subtitles.revision,map});return map;
  }
  work(cue,kind){
    const source=cue.sourceId?cue:this.subtitles.match(cue.mediaId,cue.trackId,cue);let plan=source?this.plans(source.mediaId,source.trackId).get(source.id):null;
    if(!plan){const epoch=cue.epoch??this.active?.epoch??null;let previous=this.archive.db.prepare("SELECT id,en,start_ms FROM cues WHERE media_id=? AND recording_id=? AND track_id=? AND start_ms<? AND start_ms>=? AND (? IS NULL OR json_extract(body,'$.epoch')=?) ORDER BY start_ms DESC LIMIT 2").all(cue.mediaId,cue.recordingId||this.active?.recordingId||'',cue.trackId,cue.startMs,Math.max(0,cue.startMs-40000),epoch,epoch).reverse().map(c=>({id:c.id,en:c.en,startMs:c.start_ms,endMs:c.start_ms+1}));const input=validateInput({cues:[{id:cue.id,en:cue.en,startMs:cue.startMs,endMs:cue.endMs>cue.startMs?cue.endMs:cue.startMs+1}],previous,profile:this.profile(cue.mediaId),complete:false});plan={input,key:translationKey(input,this.model,this.cacheConfig()),members:[cue]};}
    // Snapshot request settings; a later service switch must not reuse its key.
    const activeProvider=this.providers.active(),provider=activeProvider?Object.fromEntries(Object.entries(activeProvider).filter(([k])=>k!=='key')):null;
    if(!source)plan.key=translationKey(plan.input,this.model,this.cacheConfig());
    return {...plan,targetId:source?.id||cue.id,source:cue,kind,model:this.model,provider,reasoningEffort:this.reasoningEffort,serviceTier:this.serviceTier,generation:this.generation,recordingId:this.active?.recordingId};
  }
  segmentResult(work,result,id=work.targetId){
    if(result?.layout==='natural'){if(!result.blocks.some(b=>b.sourceCueIds.includes(id)))return null;return {...result,natural:true,naturalBlocks:[],text:'',runs:[]};}
    if(!result)return null;const segment=Array.isArray(result.segments)?result.segments.find(s=>s?.cueId===id&&typeof s.text==='string'&&s.text.trim()):!result.segments&&work.members.length===1?result:null;if(!segment)return null;
    const en=work.input?.cues?.find(c=>c.id===id)?.en||work.members.find(c=>c.id===id)?.en||'',profile=work.input?.profile||result.profile;
    return {...result,text:segment.text,runs:annotateDriverNames(en,segment.text,segment.runs,profile),annotationVersion:DRIVER_ANNOTATION_VERSION};
  }
  bound(work){return work.members.flatMap(c=>[...(this.bindings.get(c.id)?.values()||[])]);}
  showCompleted(work,result){
    if(result.natural||result.layout==='natural')return;
    const cue=work.source;if(work.kind==='backfill'||!this.active||work.model!==this.model||work.recordingId!==this.active.recordingId||work.generation!==this.generation||(cue.startMs>this.active.positionMs&&this.current?.id!==cue.id))return;
    const order=this.displayOrders.get(cue.id);if(order===undefined||this.displayedZh&&(cue.startMs<this.displayedZh.startMs||this.displayedZh.layout!=='natural'&&order<this.displayedZh.order))return;this.displayedZh={cueId:cue.id,text:result.text,runs:result.runs||[],startMs:cue.startMs,order,generation:this.generation,completedAt:Date.now()};
    if(this.current?.id===cue.id){this.current.zh=result.text;this.current.runs=result.runs||[];this.current.status='complete';this.current.displayDelayMs=Date.now()-Date.parse(this.current.receivedAt);}this.notifyCaption();
  }
  pump(){
    if(this.closing||this.apiBlocked||!this.active||this.active.starting||this.active.seeking)return;const provider=this.providers.active(),limit=provider?.concurrency||4;let apiKey;try{apiKey=provider?provider.key:this.vault.getKey();if(!apiKey)return;}catch{return;}
    try{
      let current=this.current&&this.current.status!=='complete'?this.work(this.current,'current'):null;
      if(current){const running=[...this.inflight.values()].find(j=>j.kind!=='backfill'&&!j.controller.signal.aborted&&j.model===current.model&&j.generation===current.generation&&j.members.some(c=>c.id===current.targetId));if(running){running.kind='current';current=null;}}
      if(current&&!this.inflight.has(current.key)&&!this.subtitles.get(current.key)&&this.inflight.size>=limit){[...this.inflight.values()].filter(j=>j.kind==='prefetch').sort((a,b)=>b.source.startMs-a.source.startMs)[0]?.controller.abort();}
      const candidates=current?[current]:[];
      if(this.prefetch.state==='ready')for(const cue of this.subtitles.range(this.active.mediaId,this.active.trackId,this.active.positionMs,this.active.positionMs+30000))candidates.push(this.work({...cue,sourceId:cue.id,epoch:this.active.epoch},'prefetch'));
      if(this.active.paused&&(!this.current||this.current.status==='complete')&&![...this.inflight.values()].some(j=>j.kind==='backfill')){
        const job=this.archive.pending({mediaId:this.active.mediaId});if(job){const cue={...JSON.parse(job.body),mediaId:job.media_id,receivedAt:job.received_at};candidates.push({...this.work(cue,'backfill'),rawId:job.id});}
      }
      for(const work of candidates){
        if(this.inflight.size>=limit)break;if(work.kind!=='current'&&[...this.inflight.values()].filter(j=>j.kind!=='current').length>=Math.max(1,limit-1))continue;if(this.inflight.has(work.key))continue;
        if(work.kind!=='backfill'&&[...this.inflight.values()].some(j=>j.kind!=='backfill'&&!j.controller.signal.aborted&&j.model===work.model&&j.generation===work.generation&&j.members.some(c=>work.members.some(m=>m.id===c.id))))continue;
        if(work.kind==='prefetch'&&!work.input.complete&&work.members.at(-1).endMs>=this.prefetch.coverageEndMs-2000)continue;
        const cached=this.subtitles.get(work.key);if(cached){if(work.kind==='backfill'||work.kind==='current')this.applyResult(work,cached,true);continue;}const failure=this.failures.get(work.key);if(failure&&(failure.attempts>=3||failure.retryAt>Date.now()))continue;
        if(provider){const wait=this.requestGate.waitMs(provider.id,provider.rpm);if(wait){if(!this.rateTimer)this.rateTimer=setTimeout(()=>{this.rateTimer=null;this.pump();},wait);continue;}this.requestGate.take(provider.id);}
        const controller=new AbortController();Object.assign(work,{controller,attempts:(failure?.attempts||0)+1});
        for(const bound of this.bound(work))this.archive.jobStart(bound.cueId);if(work.rawId)this.archive.jobStart(work.rawId);
        this.inflight.set(work.key,work);work.promise=this.runJob(work,apiKey).finally(()=>{if(this.inflight.get(work.key)===work)this.inflight.delete(work.key);queueMicrotask(()=>this.pump());});
      }
    }catch(e){this.error=cleanError(e);}
  }
  saveTranslation(binding,result,cached=false){
    const row=this.archive.db.prepare("SELECT body,created_at FROM translations WHERE cue_id=? AND status='complete' ORDER BY created_at DESC,id DESC LIMIT 1").get(binding.cueId),old=row?JSON.parse(row.body):null;
    if(old){if(!result.natural||!old.natural)return;const blocks=[...new Map([...(old.naturalBlocks||[]),...(result.naturalBlocks||[])].map(b=>[b.id,b])).values()].sort((a,b)=>a.startMs-b.startMs);if(blocks.length===(old.naturalBlocks||[]).length)return;result={...result,naturalBlocks:blocks,text:blocks.map(b=>b.text).join(''),runs:blocks.flatMap(b=>b.runs)};cached=true;}
    const data={cueId:binding.cueId,text:result.text,runs:result.runs||[],profile:result.profile||this.profile(binding.mediaId),annotationVersion:DRIVER_ANNOTATION_VERSION,model:result.model,status:'complete',promptVersion:PROMPT_VERSION,usage:cached?{}:result.usage||{},costMicrousd:cached?0:result.estimatedUsd==null?null:Math.round(result.estimatedUsd*1e6),costKnown:cached||result.estimatedUsd!=null,providerId:result.providerId||'openai',reasoningEffort:result.reasoningEffort,firstTokenMs:cached?0:result.firstTokenMs||0,completeMs:cached?0:result.completeMs||0,cached,serviceTier:result.serviceTier||'default',...(result.natural?{natural:true,naturalUnitId:result.unitId,naturalBlocks:result.naturalBlocks||[]}:{}),...(binding.source?{sourceCueId:binding.source.id,...(binding.source.verified?{sourceStartMs:binding.source.startMs,sourceEndMs:binding.source.endMs}:{})}:{})};
    this.archive.ingest([{version:1,id:randomUUID(),type:'translation',mediaId:binding.mediaId,deviceId:this.archive.deviceId,createdAt:new Date(Math.max(Date.now(),row?Date.parse(row.created_at)+1:0)).toISOString(),data}],false);
  }
  repairDriverAnnotations(){
    // Append metadata-only revisions through the existing sync protocol. Keep
    // original translations/events intact; never schedule another API request.
    const rows=this.archive.db.prepare(`SELECT t.id,t.body,t.created_at,c.en,c.media_id FROM translations t JOIN cues c ON c.id=t.cue_id
      WHERE t.status='complete' AND json_extract(t.body,'$.profile.season') IS NOT NULL
      AND COALESCE(json_extract(t.body,'$.annotationVersion'),'')<>?
      AND t.id=(SELECT id FROM translations WHERE cue_id=c.id AND status='complete' ORDER BY created_at DESC,id DESC LIMIT 1)`).all(DRIVER_ANNOTATION_VERSION);
    let repaired=0;
    for(const row of rows){const old=JSON.parse(row.body),prior=cleanRuns(old.text,old.runs),runs=annotateDriverNames(row.en,old.text,prior,old.profile);
      if(runs.filter(r=>r.driver).length<=prior.filter(r=>r.driver).length)continue;
      const data={...old,runs,annotationVersion:DRIVER_ANNOTATION_VERSION,annotationOnly:true,annotatedFrom:row.id,usage:{},costMicrousd:0,firstTokenMs:0,completeMs:0,cached:true};
      const createdAt=new Date(Math.max(Date.now(),Date.parse(row.created_at)+1)).toISOString();
      this.archive.ingest([{version:1,id:randomUUID(),type:'translation',mediaId:row.media_id,deviceId:this.archive.deviceId,createdAt,data}],false);repaired++;
    }return repaired;
  }
  applyResult(work,result,cached=false){
    if(result.layout==='natural'){rememberNatural(this,work,result);archiveNatural(this,work,result,cached);if(work.generation===this.generation&&work.model===this.model&&this.current&&work.members.some(m=>m.id===this.current.id||m.id===this.current.sourceId))this.current.status='complete';this.advanceTimeline();if(cached&&work.kind==='backfill')queueMicrotask(()=>this.pump());return;}
    let attributed=cached;
    for(const member of work.members){const segment=this.segmentResult(work,result,member.id);if(!segment)continue;
      for(const binding of this.bindings.get(member.id)?.values()||[]){this.saveTranslation(binding,segment,attributed);attributed=true;if(binding.cue)this.showCompleted({...work,source:binding.cue},segment);}
      if(work.rawId&&member.id===work.targetId){this.saveTranslation({cueId:work.rawId,mediaId:work.source.mediaId},segment,attributed);attributed=true;}
      this.showCompleted({...work,source:member},segment);
    }
    this.advanceTimeline();if(cached&&work.kind==='backfill')queueMicrotask(()=>this.pump());
  }
  async runJob(work,apiKey){
    try{
      const result=await this.translate({apiKey,input:work.input,model:work.model,provider:work.provider,reasoningEffort:work.reasoningEffort,serviceTier:work.serviceTier,signal:work.controller.signal,onDelta:()=>{}});
      work.controller.signal.throwIfAborted();
      if(!result.segments&&result.layout!=='natural'&&work.members.length>1)throw new Error('模型未返回完整句组译文');
      this.subtitles.put(work.key,result);const recovered=this.failures.get(work.key)?.message;this.failures.delete(work.key);if(recovered&&this.error===recovered)this.error=[...this.failures.values()].find(f=>f.message)?.message||'';this.applyResult(work,result);this.cost+=result.estimatedUsd||0;
      if(result.estimatedUsd==null)this.unknownCostRequests++;
      this.metrics.push({cueId:work.source.id,kind:work.kind,firstTokenMs:result.firstTokenMs,completeMs:result.completeMs,estimatedUsd:result.estimatedUsd});if(this.metrics.length>5000)this.metrics.shift();if(this.active?.paused)this.schedulePublish();
    }catch(error){
      if(this.closing||work.controller.signal.aborted){for(const id of new Set([work.rawId,...this.bound(work).map(b=>b.cueId)].filter(Boolean)))this.archive.db.prepare("UPDATE jobs SET status='pending',attempts=MAX(0,attempts-1) WHERE cue_id=? AND status='active'").run(id);return;}const message=cleanError(error),retryAt=Date.now()+(error.status===429?30000:3000*2**(work.attempts-1));this.failures.set(work.key,{attempts:work.attempts,retryAt,message});
      for(const b of this.bound(work))this.archive.jobFailure(b.cueId,message,retryAt);if(work.rawId)this.archive.jobFailure(work.rawId,message,retryAt);
      this.error=message;if([401,403].includes(error.status))this.apiBlocked=true;if(work.generation===this.generation&&(work.members.some(c=>c.id===this.current?.id)||this.bound(work).some(b=>b.cueId===this.current?.id))){this.current.status='failed';this.notifyCaption();}
      clearTimeout(this.retryTimer);this.retryTimer=setTimeout(()=>this.pump(),Math.max(0,retryAt-Date.now()));
    }
  }
  retry(){this.archive.retry();this.failures.clear();this.apiBlocked=false;this.error='';if(this.current?.status==='failed')this.current.status='pending';this.pump();}
  schedulePublish(){if(this.publishTimer||this.closing)return;this.publishTimer=setTimeout(()=>{this.publishTimer=null;void this.publish();},5000);}
  pendingSyncBytes(){return this.archive.db.prepare(`SELECT COALESCE((SELECT SUM(length(CAST(body AS BLOB))) FROM events WHERE exported=0),0)+COALESCE((SELECT SUM(length(CAST(body AS BLOB))) FROM subtitle_outbox),0)+COALESCE((SELECT SUM(length(CAST(body AS BLOB))) FROM annotation_events WHERE exported=0),0) AS bytes`).get().bytes;}
  async publish({force=true}={}){if(!force&&Date.now()-this.lastCloudPublish<60000&&this.pendingSyncBytes()<256*1024)return;try{await this.sync.publish();await this.subtitles.publish(this.sync.folder);await this.annotations.publish(this.sync.folder);this.lastCloudPublish=Date.now();}catch(e){this.error=cleanError(e);}}
  async syncNow({force=true}={}){const before=this.active?JSON.stringify(this.profile(this.active.mediaId)):null;await this.sync.scan({force});await this.subtitles.scan(this.sync.folder,{force});await this.annotations.scan(this.sync.folder,{force});this.repairDriverAnnotations();this.profiles.clear();if(this.active&&before!==JSON.stringify(this.profile(this.active.mediaId))){const prefetch=this.prefetch;this.resetDisplay();this.prefetch=prefetch;this.advanceTimeline();}await this.publish({force});await this.vault.scan();this.pump();await this.maintainSync();}
  async maintainSync(){
    if(this.closing||!this.sync.folder||this.active&&!this.active.paused||this.inflight.size)return;
    if(this.maintenance)return this.maintenance;
    const last=this.archive.setting('syncMaintenanceAt',0);if(Date.now()-last<6*60*60*1000)return;
    this.archive.setSetting('syncMaintenanceAt',Date.now());
    this.maintenance=compactSyncFolder({folder:this.sync.folder,backupFolder:join(this.folder,'sync-backups',String(Date.now())),deviceId:this.archive.deviceId}).then(report=>{if(report.removedFiles)this.archive.setSetting('syncMaintenance',report);}).catch(e=>{this.sync.status.error='同步文件整理：'+cleanError(e);this.archive.setSetting('syncMaintenanceAt',Date.now()-6*60*60*1000+5*60*1000);}).finally(()=>{this.maintenance=null;});return this.maintenance;
  }
  async receiveFlag(tabKey,e){
    if(typeof e.eventId!=='string'||!Number.isFinite(Date.parse(e.createdAt)))throw new Error('无效标记事件');
    const recording=this.archive.db.prepare('SELECT * FROM recordings WHERE id=?').get(e.recordingId);if(!recording||recording.device_id!==this.archive.deviceId||recording.media_id!==e.mediaId)throw new Error('标记与观看记录不匹配');
    const live=this.active?.recordingId===e.recordingId&&this.active.tabKey===tabKey&&(this.active.epoch===undefined||e.data?.epoch===this.active.epoch);
    const existing=this.annotations.events(e.mediaId).find(a=>a.id===e.eventId);if(existing){if(existing.data.positionMs!==e.data?.positionMs||existing.data.recordingId!==e.recordingId)throw new Error('标记 ID 冲突');return existing;}
    // The browser timestamp and English snapshot survive queued delivery/reconnects.
    const data={positionMs:e.data?.positionMs,timebase:'f1tv-content-ms',recordingId:e.recordingId,en:String(e.data?.en||''),zh:live?this.displayedZh?.text||'':'',enCueId:e.data?.cueId||null,zhCueId:live?this.displayedZh?.cueId||null:null,epoch:e.data?.epoch??null};
    const saved=this.annotations.emit('flag',e.mediaId,data,e.eventId,e.createdAt);if(live){this.lastFlag={id:saved.id,positionMs:data.positionMs,at:Date.now()};this.notifyCaption();}await this.annotations.publish(this.sync.folder);return saved;
  }
  async addFlag(){if(!this.active||this.active.seeking)throw new Error('请在开启记录且播放器定位完成后标记');return this.bridge.command(this.active.tabKey,'flag',{contentId:this.active.mediaId,recordingId:this.active.recordingId});}
  async deleteFlag(mediaId,flagId){if(!this.annotations.flags(mediaId).some(f=>f.id===flagId))return;this.annotations.emit('deleteFlag',mediaId,{flagId});await this.annotations.publish(this.sync.folder);}
  async setProfile(mediaId,profile){
    if(!this.archive.db.prepare('SELECT 1 FROM media WHERE id=?').get(mediaId))throw new Error('场次不存在');
    if(!profile||profile.season!==null&&!DRIVER_CATALOG.seasons.some(s=>s.year===profile.season))throw new Error('尚未收录该赛季');
    if(profile.eventId&&!DRIVER_CATALOG.seasons.find(s=>s.year===profile.season)?.events.some(e=>e.id===profile.eventId))throw new Error('该赛季不存在此场次');
    this.annotations.emit('profile',mediaId,{season:profile.season??null,eventId:profile.eventId??null});this.profiles.delete(mediaId);this.sourcePlans.clear();
    if(this.active?.mediaId===mediaId){const prefetch=this.prefetch;this.resetDisplay();this.prefetch=prefetch;this.advanceTimeline();this.pump();}await this.annotations.publish(this.sync.folder);
  }
  async seekFlag(mediaId,flagId){
    const flag=this.annotations.flags(mediaId).find(f=>f.id===flagId),media=this.archive.db.prepare('SELECT * FROM media WHERE id=?').get(mediaId);if(!flag||!media)throw new Error('标记不存在或已删除');
    if(this.active&&this.active.mediaId!==mediaId)await this.stop();let tab=[...this.bridge.tabs.values()].find(t=>t.contentId===mediaId&&t.ready),opened=false;
    if(!tab){opened=true;const target=new URL(media.url);target.searchParams.set('action','play');const url=target.href;if(this.bridge.clients.size)await this.bridge.command(null,'open',{url});else await this.openURL(url);const until=Date.now()+40000;while(Date.now()<until){tab=[...this.bridge.tabs.values()].find(t=>t.contentId===mediaId&&t.ready);if(tab)break;await delay(250);}}
    if(!tab)throw new Error('请检查 F1 TV 登录状态及浏览器扩展连接');
    return this.bridge.command(tab.key,'seekFlag',{contentId:mediaId,positionMs:flag.positionMs,pauseAfter:opened},25000);
  }
  async resume(mediaId,progressId){
    await this.sync.scan({force:true});const media=this.archive.mediaList().find(m=>m.id===mediaId);if(!media)throw new Error('场次记录不存在');const heads=this.archive.progressHeads(mediaId),checkpoint=progressId?heads.find(p=>p.id===progressId):heads.length===1?heads[0]:null;
    if(!checkpoint)throw new Error(heads.length>1?'请选择一个设备的续播进度':'尚无可恢复的播放进度');if(this.active)await this.stop();let tab=[...this.bridge.tabs.values()].find(t=>t.contentId===mediaId&&t.ready);
    if(!tab){if(this.bridge.clients.size)await this.bridge.command(null,'open',{url:media.url});else await this.openURL(media.url);const until=Date.now()+40000;while(Date.now()<until){tab=[...this.bridge.tabs.values()].find(t=>t.contentId===mediaId&&t.ready);if(tab)break;await delay(300);}}
    if(!tab)throw new Error('请检查浏览器登录和扩展连接后再次继续观看');const result=await this.bridge.command(tab.key,'resume',{contentId:mediaId,positionMs:checkpoint.positionMs},55000);
    if(result.contentId!==mediaId||Math.abs(result.positionMs-checkpoint.positionMs)>2000)throw new Error('恢复位置验证失败');if(!result.playing){this.notice='已定位到保存的位置，请点击网页播放，再点击开始记录';return result;}
    await this.start(tab.key,{progressId:checkpoint.id});this.notice='已恢复回放并开始记录';return result;
  }
  snapshot(){const stats=this.archive.stats(),sorted=this.metrics.map(m=>m.firstTokenMs).sort((a,b)=>a-b);return {version:manifest.version,tabs:[...this.bridge?.tabs.values()||[]],connected:!!this.bridge?.clients.size,active:this.active,...this.captionState(),profile:this.active?this.profile(this.active.mediaId):null,model:this.model,openaiModel:this.openaiModel,providers:this.providers.public(),reasoningEffort:this.reasoningEffort,serviceTier:this.serviceTier,models:MODELS.map(m=>({...m,...modelOptions(m.id)})),priceDate:PRICE_DATE,stats:{...stats,inflight:this.inflight.size,backfill:[...this.inflight.values()].filter(j=>j.kind==='backfill').length,estimatedUsd:this.cost,unknownCostRequests:this.unknownCostRequests,firstTokenMs:sorted.length?sorted[Math.floor(sorted.length/2)]:null},media:this.archive.mediaList().map(m=>({...m,flagCount:this.annotations.flags(m.id).length,profile:this.profile(m.id)})),sync:{folder:this.sync.folder,...this.sync.status},vault:this.vault.status(),overlay:this.overlay,style:this.style,error:this.error,notice:this.notice,deviceId:this.archive.deviceId,apiBlocked:this.apiBlocked};}
  sourceTranscript(id){return this.archive.cues(id).map(c=>{const source=this.subtitles.match(id,c.trackId,c);return source?.verified?{...c,observedStartMs:c.startMs,observedEndMs:c.endMs,startMs:source.startMs,endMs:source.endMs,timingSource:'source',sourceCueId:source.id}:{...c,timingSource:'observed',sourceCueId:c.sourceCueId||source?.id};});}
  transcript(id,query=''){return naturalTranscript(this.sourceTranscript(id)).filter(c=>!query||(c.en+' '+c.zh).toLowerCase().includes(query.toLowerCase()));}
  export(id,format){const media=this.archive.mediaList().find(m=>m.id===id);if(!media)throw new Error('场次不存在');return exportTranscript({...media,profile:this.profile(id)},this.transcript(id),format,this.annotations.flags(id),this.sourceTranscript(id));}
  async shutdown(){this.closing=true;clearInterval(this.syncTimer);clearTimeout(this.rateTimer);clearTimeout(this.publishTimer);clearTimeout(this.retryTimer);await this.stop();for(const job of this.inflight.values())job.controller.abort();await Promise.allSettled([...this.inflight.values()].map(j=>j.promise));await this.sync.scanning;await this.subtitles.scanning;await this.annotations.scanning;await this.publish();await this.maintenance;await this.bridge.close();this.archive.close();}
}
