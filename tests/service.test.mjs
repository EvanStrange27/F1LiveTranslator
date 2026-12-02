import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {AppService} from '../desktop/service.mjs';
import {Archive,ArchiveSync} from '../core/archive.mjs';
import {mediaProfile,DRIVER_ANNOTATION_VERSION} from '../core/drivers.mjs';
import {naturalResult} from '../core/natural-subtitles.mjs';
const settle=()=>new Promise(r=>setImmediate(r));
const result=text=>({text,model:'gpt-6-luna',serviceTier:'default',usage:{input_tokens:100,output_tokens:5},estimatedUsd:.00001,firstTokenMs:20,completeMs:40});
async function setup(t){
  const folder=await mkdtemp(join(tmpdir(),'fltl-service-')),pending=[];
  const service=new AppService({folder,syncFolder:join(folder,'cloud'),translateRequest:options=>new Promise((resolve,reject)=>{pending.push({options,resolve,reject});options.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true});}),protect:async()=>Buffer.from('unused'),unprotect:async()=>''});
  service.vault.getKey=()=> 'test-key';service.archive.emit('media','123',{title:'Test replay',url:'https://f1tv.formula1.com/detail/123/test?action=play',kind:'vod'});const recordingId=randomUUID();service.archive.emit('recording','123',{id:recordingId,startedAt:new Date().toISOString()});
  service.active={mediaId:'123',recordingId,positionMs:10000,paused:false,tabKey:'tab',starting:false,epoch:0,trackId:'en'};
  t.after(async()=>{service.closing=true;clearTimeout(service.rateTimer);clearTimeout(service.publishTimer);clearTimeout(service.retryTimer);for(const w of service.inflight.values())w.controller.abort();await Promise.allSettled([...service.inflight.values()].map(j=>j.promise));await service.sync.publishing;await service.subtitles.publishing;service.archive.close();await rm(folder,{recursive:true,force:true});});
  return {s:service,pending};
}
function event(s,text,startMs=10000,age=0){return {eventId:randomUUID(),mediaId:'123',recordingId:s.active.recordingId,createdAt:new Date(Date.now()-age).toISOString(),kind:'cue',data:{id:randomUUID(),recordingId:s.active.recordingId,trackId:'en',en:text,startMs,timebase:'f1tv-content-ms',epoch:s.active.epoch,previous:[]}};}
test('dispatch immediately after persistence; partial output retains the previous completed Chinese',async t=>{
  const {s,pending}=await setup(t);const a=event(s,'First.');await s.receive('tab',a);assert.equal(s.archive.cues('123').length,1);assert.equal(pending.length,1);assert.equal(s.displayedZh,null);
  pending[0].options.onDelta('未完成');assert.equal(s.displayedZh,null);pending[0].resolve(result('第一句'));await settle();
  s.active.positionMs=11000;await s.receive('tab',event(s,'Second.',11000));assert.equal(s.current.en,'Second.');assert.equal(s.displayedZh.text,'第一句');pending[1].options.onDelta('第二');assert.equal(s.displayedZh.text,'第一句');
  pending[1].resolve(result('第二句'));await settle();assert.equal(s.displayedZh.text,'第二句');assert.equal(s.current.zh,'第二句');
});
test('out-of-order completions never move Chinese backwards',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'First.'));s.active.positionMs=11000;await s.receive('tab',event(s,'Second.',11000));pending[1].resolve(result('第二句'));await settle();pending[0].resolve(result('第一句'));await settle();assert.equal(s.displayedZh.text,'第二句');assert.equal(s.archive.cues('123').filter(c=>c.zh).length,2);
});

test('distinct captions observed in the same clock tick still preserve completion order',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'First revision.',10000));await s.receive('tab',event(s,'Second revision.',10000));pending[1].resolve(result('新句'));await settle();pending[0].resolve(result('旧句'));await settle();assert.equal(s.displayedZh.text,'新句');assert.equal(s.archive.cues('123').filter(c=>c.zh).length,2);
});
test('backfill starts only when paused and current translation is complete; resume stops new backfill',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'Older.',5000,60000));await s.receive('tab',event(s,'Other old.',6000,60000));assert.equal(pending.length,0);
  await s.receive('tab',event(s,'Now.'));s.active.paused=true;s.pump();assert.equal(pending.length,1);
  pending[0].resolve(result('当前句'));await settle();assert.equal(pending.length,2);assert.equal([...s.inflight.values()].filter(j=>j.kind==='backfill').length,1);
  s.active.paused=false;s.pump();pending[1].resolve(result('旧句'));await settle();assert.equal(pending.length,2);assert.equal(s.displayedZh.text,'当前句');
});
test('no active recording means no background API calls',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'Older.',5000,60000));s.active=null;s.pump();assert.equal(pending.length,0);
});
test('authorization failure blocks API calls but source capture continues',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'Box.'));pending[0].reject(Object.assign(new Error('unauthorized'),{status:401}));await settle();assert.equal(s.apiBlocked,true);await s.receive('tab',event(s,'Stay out.',11000));assert.equal(pending.length,1);assert.equal(s.archive.cues('123').length,2);
});
test('seek resets Chinese and invalidates old in-flight display updates',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'Old position.'));s.onPlayer({key:'tab',contentId:'123',recordingId:s.active.recordingId,positionMs:30000,paused:false,seeking:true,epoch:1,trackId:'en'});pending[0].resolve(result('旧位置'));await settle();assert.equal(s.displayedZh,null);assert.equal(s.current,null);
});
test('prefetch is separate from watched history, reserves a current slot, and never displays future Chinese',async t=>{
  const {s,pending}=await setup(t);const cues=Array.from({length:10},(_,i)=>({startMs:12000+i*2000,endMs:13500+i*2000,en:`Future ${i}.`}));
  await s.receiveWindow('tab',{state:'ready',mediaId:'123',recordingId:s.active.recordingId,epoch:0,trackId:'en',coverageEndMs:35000,cues});assert.equal(s.archive.cues('123').length,0);assert.equal(pending.length,3);
  pending[0].resolve(result('未来第一句'));await settle();assert.equal(s.displayedZh,null);
  await s.receive('tab',event(s,'Current.'));assert.ok(s.inflight.size<=4);assert.ok([...s.inflight.values()].some(j=>j.kind==='current'));
  s.active.positionMs=12000;s.advanceTimeline();assert.equal(s.current.en,'Future 0.');assert.equal(s.displayedZh.text,'未来第一句');
});

test('failed current cue keeps Chinese and blocks paused backfill until retry succeeds',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'Older.',5000,60000));await s.receive('tab',event(s,'First.'));pending[0].resolve(result('第一句'));await settle();
  s.active.positionMs=11000;await s.receive('tab',event(s,'Current.',11000));s.active.paused=true;pending[1].reject(new Error('network unavailable'));await settle();
  assert.equal(s.current.status,'failed');assert.equal(s.displayedZh.text,'第一句');assert.equal(pending.length,2);s.pump();assert.equal(pending.length,2);
  s.retry();assert.equal(pending.length,3);pending[2].resolve(result('当前句'));await settle();assert.equal(pending.length,4);assert.equal(s.displayedZh.text,'当前句');
});

test('track changes clear both lines, cancel obsolete requests, and ignore their results',async t=>{
  const {s,pending}=await setup(t);await s.receive('tab',event(s,'First.'));pending[0].resolve(result('第一句'));await settle();s.active.positionMs=11000;await s.receive('tab',event(s,'Second.',11000));
  s.onPlayer({key:'tab',contentId:'123',recordingId:s.active.recordingId,positionMs:11020,paused:false,seeking:false,epoch:1,trackId:'other'});await settle();
  assert.equal(pending[1].options.signal.aborted,true);assert.equal(s.current,null);assert.equal(s.displayedZh,null);assert.equal(s.prefetch.state,'idle');
});

test('only source timestamps calibrated against playback replace observed export times',async t=>{
  const {s}=await setup(t);const cue=event(s,'Source.',10020);await s.receive('tab',cue);
  const source={startMs:10000,endMs:11000,en:'Source.'};s.subtitles.putSources('123','en',[source]);assert.equal(s.transcript('123')[0].timingSource,'observed');
  s.subtitles.putSources('123','en',[{...source,verified:true}]);const exported=s.transcript('123')[0];assert.equal(exported.timingSource,'source');assert.equal(exported.startMs,10000);assert.equal(exported.observedStartMs,10020);
});

test('English survives native cue gaps and pauses without keeping an expired current task',async t=>{
  const {s,pending}=await setup(t);assert.equal(s.displayedEn,null);const a=event(s,'Hold this line.');await s.receive('tab',a);pending[0].resolve(result('保留这句'));await settle();
  await s.receive('tab',{eventId:randomUUID(),mediaId:'123',recordingId:s.active.recordingId,createdAt:new Date().toISOString(),kind:'cueEnd',data:{cueId:a.data.id,endMs:10500,revision:1,reason:'clear'}});
  assert.equal(s.current,null);assert.equal(s.displayedEn.text,'Hold this line.');assert.equal(s.displayedZh.text,'保留这句');s.active.paused=true;s.pump();assert.equal(s.current,null);
  assert.equal(s.archive.cues('123')[0].endMs,10500);s.resetDisplay();assert.equal(s.displayedEn,null);assert.equal(s.displayedZh,null);
});

test('one sentence request serves several timed cues, promotes in-flight work, and archives only watched cues',async t=>{
  const {s,pending}=await setup(t);const cues=[{startMs:12000,endMs:13000,en:'He sets a'},{startMs:13000,endMs:14000,en:'new benchmark.'}];
  await s.receiveWindow('tab',{state:'ready',mediaId:'123',recordingId:s.active.recordingId,epoch:0,trackId:'en',coverageEndMs:50000,cues});assert.equal(pending.length,1);assert.equal(pending[0].options.input.cues.length,2);
  s.active.positionMs=12000;s.advanceTimeline();s.pump();assert.equal(pending.length,1);assert.equal([...s.inflight.values()][0].kind,'current');
  const ids=pending[0].options.input.cues.map(c=>c.id);pending[0].resolve({...result('他创下新的标杆成绩。'),segments:[{cueId:ids[0],text:'他创下',runs:[{text:'他创下'}]},{cueId:ids[1],text:'新的标杆成绩。',runs:[{text:'新的标杆成绩。'}]}]});await settle();
  assert.equal(s.displayedZh.text,'他创下');assert.equal(s.archive.cues('123').length,0);await s.receive('tab',event(s,'He sets a',12000));assert.equal(s.archive.cues('123')[0].zh,'他创下');
  s.active.positionMs=13000;s.advanceTimeline();assert.equal(s.displayedEn.text,'new benchmark.');assert.equal(s.displayedZh.text,'新的标杆成绩。');assert.equal(s.archive.cues('123').length,1);
  s.active.positionMs=14500;s.advanceTimeline();assert.equal(s.current,null);assert.equal(s.displayedEn.text,'new benchmark.');assert.equal(s.displayedZh.text,'新的标杆成绩。');
});

test('flag uses captured player time during a subtitle gap, deduplicates and does not advance progress',async t=>{
 const {s}=await setup(t);const before=s.archive.stats();const e={eventId:randomUUID(),mediaId:'123',recordingId:s.active.recordingId,createdAt:new Date().toISOString(),kind:'flag',data:{positionMs:12987,epoch:0,en:'',cueId:null}};
 await s.receive('tab',e);await s.receive('tab',e);assert.equal(s.annotations.flags('123').length,1);assert.equal(s.annotations.flags('123')[0].positionMs,12987);assert.equal(s.lastFlag.id,e.eventId);assert.equal(s.archive.stats().events,before.events);assert.equal(s.archive.progressHeads('123').length,0);
 await assert.rejects(()=>s.receive('tab',{...e,data:{...e.data,positionMs:13000}}),/冲突/);await s.deleteFlag('123',e.eventId);assert.equal(s.annotations.flags('123').length,0);
});

test('flag navigation preserves an existing player and opens a missing player paused without recording',async t=>{
 const {s}=await setup(t),mediaId='123',flagId=randomUUID();s.annotations.emit('flag',mediaId,{positionMs:12123,timebase:'f1tv-content-ms',recordingId:s.active.recordingId,en:'',zh:'',enCueId:null,zhCueId:null,epoch:0},flagId);
 const calls=[];s.bridge={clients:new Map([['client',{}]]),tabs:new Map([['tab',{key:'tab',contentId:mediaId,ready:true}]]),command:async(key,name,payload)=>{calls.push({key,name,payload});if(name==='open')s.bridge.tabs.set('new',{key:'new',contentId:mediaId,ready:true});return {positionMs:payload?.positionMs};}};
 const recordingId=s.active.recordingId;await s.seekFlag(mediaId,flagId);assert.equal(calls[0].payload.pauseAfter,false);assert.equal(s.active.recordingId,recordingId);
 s.active=null;s.bridge.tabs.clear();calls.length=0;await s.seekFlag(mediaId,flagId);assert.equal(calls[0].name,'open');assert.equal(new URL(calls[0].payload.url).searchParams.get('action'),'play');assert.equal(calls[1].payload.pauseAfter,true);assert.equal(s.active,null);
 s.active={mediaId:'456',recordingId:'other'};let stopped=false;s.stop=async()=>{stopped=true;s.active=null;};await s.seekFlag(mediaId,flagId);assert.equal(stopped,true);assert.equal(s.active,null);
});

test('malformed optional driver annotations degrade to plain Chinese in the cache and display',async t=>{
 const {s}=await setup(t);const work={targetId:'a',members:[{id:'a'}]},value={...result('正常译文'),segments:[{cueId:'a',text:'正常译文',runs:[null]}]};
 const segment=s.segmentResult(work,value);assert.equal(segment.text,'正常译文');assert.deepEqual(segment.runs,[]);
 s.subtitles.put('a'.repeat(64),value);assert.deepEqual(s.subtitles.get('a'.repeat(64)).segments[0].runs,[]);
 assert.throws(()=>s.subtitles.put('b'.repeat(64),{...value,segments:{}}),/分段/);
 s.subtitles.put('c'.repeat(64),{...value,text:'正常 译文'});assert.equal(s.subtitles.get('c'.repeat(64)).text,'正常译文');
});

test('old sentence cache gains explicit driver annotations without an API request or early display',async t=>{
 const {s,pending}=await setup(t),profile=mediaProfile('2026 Mexico City Grand Prix');
 const work={targetId:'a',members:[{id:'a',en:'Russell leads.'}],input:{profile,cues:[{id:'a',en:'Russell leads.'}]}};
 const segment=s.segmentResult(work,{...result('拉塞尔领先'),profile,segments:[{cueId:'a',text:'拉塞尔领先',runs:[{text:'拉塞尔领先'}]}]},'a');
 assert.equal(segment.runs[0].driver.number,63);assert.equal(segment.annotationVersion,DRIVER_ANNOTATION_VERSION);
 assert.equal(pending.length,0);assert.equal(s.displayedZh,null);assert.equal(s.archive.cues('123').length,0);
});

test('repair old records with metadata-only events: unchanged Chinese, zero API calls, idempotent and cloud-readable',async t=>{
 const {s,pending}=await setup(t),profile=mediaProfile('2026 Mexico City Grand Prix'),e=event(s,'Russell Hadjar pinching together');
 // Persist a previously watched cue without scheduling new work.
 s.archive.emit('cue','123',e.data);
 const old=s.archive.emit('translation','123',{cueId:e.data.id,text:'拉塞尔和哈贾尔挤在一起',runs:[{text:'拉塞尔和哈贾尔挤在一起'}],profile,model:'gpt-6-luna',status:'complete',costMicrousd:20});
 const original=s.archive.db.prepare('SELECT body FROM events WHERE id=?').get(old.id).body;
 const before=s.archive.stats(),progress=s.archive.progressHeads('123');
 assert.equal(s.repairDriverAnnotations(),1);assert.equal(s.repairDriverAnnotations(),0);assert.equal(pending.length,0);
 const fixed=s.archive.cues('123')[0];assert.equal(fixed.zh,old.data.text);assert.deepEqual(fixed.runs.filter(r=>r.driver).map(r=>r.driver.number),[63,6]);
 assert.equal(s.archive.stats().captions,before.captions);assert.deepEqual(s.archive.progressHeads('123'),progress);
 assert.equal(s.archive.db.prepare('SELECT body FROM events WHERE id=?').get(old.id).body,original);
 const metadata=JSON.parse(s.archive.db.prepare("SELECT body FROM translations WHERE json_extract(body,'$.annotationOnly')=1").get().body);
 assert.equal(metadata.costMicrousd,0);assert.equal(metadata.annotatedFrom,old.id);
 assert.match(s.export('123','txt'),/拉塞尔\(63\)和哈贾尔\(6\)/);
 await s.sync.publish();const copy=new Archive(join(s.folder,'import.sqlite'));
 try{await new ArchiveSync(copy,s.sync.folder).scan();assert.deepEqual(copy.cues('123')[0].runs,fixed.runs);assert.equal(copy.cues('123')[0].zh,old.data.text);}finally{copy.close();}
});

test('repair survives out-of-order sync and a newer timestamp from another computer',async t=>{
 const {s}=await setup(t),profile=mediaProfile('2026 Mexico City Grand Prix'),e=event(s,'Hadjar easily.');
 const old={version:1,id:randomUUID(),deviceId:randomUUID(),mediaId:'123',type:'translation',createdAt:new Date(Date.now()+60000).toISOString(),data:{cueId:e.data.id,text:'哈贾尔轻松超过。',runs:[],profile,model:'gpt-6-luna',status:'complete'}};
 s.archive.ingest([old]);assert.equal(s.repairDriverAnnotations(),0);
 s.archive.emit('cue','123',e.data);assert.equal(s.repairDriverAnnotations(),1);assert.equal(s.repairDriverAnnotations(),0);
 assert.equal(s.archive.cues('123')[0].runs[0].driver.number,6);
});

test('paused playback creates no repeated progress events, while resume and real movement retain checkpoints',async t=>{
 const {s}=await setup(t);s.saveProgress();const first=s.active.progressId;
 for(let i=0;i<30;i++){s.lastProgress=0;s.onPlayer({key:'tab',contentId:'123',recordingId:s.active.recordingId,positionMs:10000,paused:true,epoch:0,trackId:'en'});}
 assert.equal(s.active.progressId,first);assert.equal(s.archive.db.prepare('SELECT count(*) AS n FROM checkpoints').get().n,1);
 s.lastProgress=0;s.onPlayer({key:'tab',contentId:'123',recordingId:s.active.recordingId,positionMs:11000,paused:false,epoch:0,trackId:'en'});assert.equal(s.archive.progressHeads('123')[0].positionMs,11000);assert.equal(s.archive.db.prepare('SELECT count(*) AS n FROM checkpoints').get().n,2);
});

test('cloud publishing batches ordinary writes but forced pause/handoff flushes immediately',async t=>{
 const {s}=await setup(t);assert.ok(s.pendingSyncBytes()>0);await s.publish({force:false});assert.ok(s.archive.stats().unpublished>0);
 s.lastCloudPublish=Date.now()-60001;await s.publish({force:false});assert.equal(s.archive.stats().unpublished,0);
 s.saveProgress();await s.publish();assert.equal(s.archive.stats().unpublished,0);
});

test('natural Chinese has its own clock, survives English changes, guards events, and archives only watched blocks',async t=>{
 const {s,pending}=await setup(t),cues=[{startMs:12000,endMs:13000,en:'Russell is closing in'},{startMs:13000,endMs:15000,en:'on Leclerc,'},{startMs:15000,endMs:18000,en:'a five second penalty for Leclerc.'}];
 await s.receiveWindow('tab',{state:'ready',mediaId:'123',recordingId:s.active.recordingId,epoch:0,trackId:'en',coverageEndMs:50000,cues});assert.equal(pending.length,1);assert.equal(pending[0].options.input.layout,'natural');
 const input=pending[0].options.input,ids=input.cues.map(c=>c.id),block=(sourceCueIds,text,criticalCueIds=[])=>({sourceCueIds,anchorCueId:sourceCueIds[0],criticalCueIds,parts:[{text,driverId:null,evidenceCueIds:[]}]});
 const translated={...result(''),...naturalResult({blocks:[block(ids.slice(0,2),'拉塞尔正逼近勒克莱尔，'),block([ids[2]],'勒克莱尔被罚五秒。',[ids[2]])]},input)};
 pending[0].resolve(translated);await settle();assert.equal(s.displayedZh,null);assert.equal(s.archive.stats().captions,0);
 s.active.positionMs=12000;s.advanceTimeline();assert.equal(s.displayedZh.text,'拉塞尔正逼近勒克莱尔，');assert.equal(s.archive.stats().captions,0);
 await s.receive('tab',event(s,cues[0].en,12000));assert.equal(s.transcript('123').length,1);assert.equal(s.transcript('123')[0].en,cues[0].en);assert.equal(s.transcript('123').some(c=>c.zh.includes('被罚')),false);
 const chineseId=s.displayedZh.cueId;s.active.positionMs=13000;s.advanceTimeline();await s.receive('tab',event(s,cues[1].en,13000));assert.equal(s.displayedEn.text,cues[1].en);assert.equal(s.displayedZh.cueId,chineseId);assert.equal(s.transcript('123').length,1);
 s.active.positionMs=14999;s.advanceTimeline();assert.equal(s.displayedZh.cueId,chineseId);
 // An interrupted subtitle fetch must not stop the known natural timeline.
 s.prefetch.state='unavailable';
 s.active.positionMs=15000;s.advanceTimeline();assert.equal(s.displayedZh.text,'勒克莱尔被罚五秒。');assert.equal(s.transcript('123').length,1);
 await s.receive('tab',event(s,cues[2].en,15000));assert.equal(s.transcript('123').length,2);assert.equal(s.transcript('123')[1].startMs,15000);
 const exported=JSON.parse(s.export('123','json'));assert.equal(exported.sourceCues.length,3);assert.equal(exported.cues.length,2);assert.match(s.export('123','srt-zh'),/00:00:15,000 --> 00:00:18,000/);
 s.active.paused=true;s.advanceTimeline();assert.equal(s.displayedZh.text,'勒克莱尔被罚五秒。');s.resetDisplay();assert.equal(s.displayedZh,null);assert.equal(s.naturalResults.size,0);
});

test('paused backfill cannot archive the unseen remainder of a long English cue',async t=>{
 const {s}=await setup(t),source=s.subtitles.putSources('123','en',[{startMs:1000,endMs:9000,en:'Russell is closing in, but stays behind.',verified:true}])[0];
 const e=event(s,source.en,1000);s.archive.emit('cue','123',e.data);s.archive.emit('cueEnd','123',{cueId:e.data.id,endMs:1800,revision:1,reason:'seek'});
 const work={...s.work({...e.data,mediaId:'123'},'backfill'),rawId:e.data.id};
 const part=text=>({sourceCueIds:[source.id],anchorCueId:source.id,criticalCueIds:[],parts:[{text,driverId:null,evidenceCueIds:[]}]});
 const translated={...result(''),...naturalResult({blocks:[part('拉塞尔已经逼近，'),part('但仍留在后方。')]},work.input)};
 s.applyResult(work,translated);const saved=s.archive.cues('123')[0];assert.equal(saved.naturalBlocks.length,1);assert.equal(saved.zh,'拉塞尔已经逼近，');assert.equal(s.displayedZh,null);
});

test('automatic retry clears a recovered translation error without hiding an unrelated sync error',async t=>{
 const {s,pending}=await setup(t);await s.receive('tab',event(s,'First.'));pending[0].reject(new Error('Incomplete natural subtitle coverage'));await settle();assert.match(s.error,/coverage/);
 for(const failure of s.failures.values())failure.retryAt=0;s.pump();assert.equal(pending.length,2);pending[1].resolve(result('第一句。'));await settle();assert.equal(s.error,'');assert.equal(s.current.status,'complete');
 s.active.positionMs=11000;await s.receive('tab',event(s,'Second.',11000));pending[2].reject(new Error('Temporary translation error'));await settle();for(const failure of s.failures.values())failure.retryAt=0;s.pump();s.error='同步目录暂不可用';pending[3].resolve(result('第二句。'));await settle();assert.equal(s.error,'同步目录暂不可用');assert.equal(s.displayedZh.text,'第二句。');
});

test('starting paused in a natural display gap reconstructs its held line without archiving old or future sources',async t=>{
 const {s,pending}=await setup(t);s.active.positionMs=2500;s.active.paused=true;
 await s.receiveWindow('tab',{state:'ready',mediaId:'123',recordingId:s.active.recordingId,epoch:0,trackId:'en',coverageEndMs:20000,cues:[{startMs:1000,endMs:2000,en:'First,'},{startMs:3000,endMs:9000,en:'and second.'}]});
 const input=pending[0].options.input,block=(id,text)=>({sourceCueIds:[id],anchorCueId:id,criticalCueIds:[],parts:[{text,driverId:null,evidenceCueIds:[]}]});
 pending[0].resolve({...result(''),...naturalResult({blocks:[block(input.cues[0].id,'第一段，'),block(input.cues[1].id,'接着是第二段。')]},input)});await settle();
 assert.equal(s.displayedZh.text,'第一段，');assert.equal(s.displayedZh.endMs,2000);assert.equal(s.displayedEn,null);assert.equal(s.archive.cues('123').length,0);
 const cached=[...s.naturalResults.values()][0];s.resetDisplay();s.active.positionMs=9500;s.prefetch={state:'ready',aheadMs:0,coverageEndMs:20000};s.naturalResults.set(cached.work.key,{...cached,work:{...cached.work,generation:s.generation}});s.advanceTimeline();assert.equal(s.displayedZh,null);
});


test('service switches invalidate pending requests without leaking credentials or replacing the saved OpenAI model',async t=>{
 const {s,pending}=await setup(t);await s.receive('tab',event(s,'First.'));const previousKey=[...s.inflight.keys()][0];
 const id=await s.saveProvider({name:'Fixture',baseUrl:'https://example.test/v1',model:'fixture-model',key:'fixture-secret',concurrency:1,rpm:1});assert.equal(pending.length,1);
 await s.selectProvider(id);await settle();assert.ok(pending[0].options.signal.aborted);assert.equal(pending.length,2);assert.equal(pending[1].options.apiKey,'fixture-secret');assert.equal(pending[1].options.provider.key,undefined);assert.equal(s.openaiModel,'gpt-6-luna');assert.notEqual([...s.inflight.keys()][0],previousKey);assert.ok(!JSON.stringify(s.snapshot()).includes('fixture-secret'));
 pending[1].resolve({...result('第一句。'),model:'fixture-model',providerId:id,estimatedUsd:null});await settle();assert.equal(s.displayedZh.text,'第一句。');assert.equal(s.snapshot().stats.unknownCostRequests,1);
 s.active.positionMs=11000;await s.receive('tab',event(s,'Second.',11000));assert.equal(pending.length,2);assert.equal(s.inflight.size,0);assert.ok(s.rateTimer);
 await s.selectProvider('openai');await settle();assert.equal(s.model,'gpt-6-luna');assert.equal(pending.length,3);assert.equal(pending[2].options.apiKey,'test-key');assert.equal(s.rateTimer,null);
});

test('OpenAI reasoning isolates cache, tier changes reuse valid content, and inactive settings make no request',async t=>{
 const {s,pending}=await setup(t);s.active=null;const cue={id:'test',mediaId:'123',trackId:'en',startMs:10000,endMs:11000,en:'Box.'};const first=s.work(cue,'current').key;
 s.setServiceTier('fast');assert.equal(s.work(cue,'current').key,first);s.setReasoningEffort('low');assert.notEqual(s.work(cue,'current').key,first);s.setModel('gpt-6.1-sol');s.setServiceTier('ultrafast');s.setModel('gpt-6-luna');assert.equal(s.serviceTier,'default');assert.equal(pending.length,0);
});


test('switching models remembers each model reasoning level instead of accidentally slowing Luna',async t=>{
 const {s,pending}=await setup(t);s.active=null;assert.equal(s.reasoningEffort,'none');s.setModel('gpt-6.1-sol');assert.equal(s.reasoningEffort,'low');s.setModel('gpt-6-luna');assert.equal(s.reasoningEffort,'none');s.setReasoningEffort('medium');s.setModel('gpt-6.1-sol');assert.equal(s.reasoningEffort,'low');s.setModel('gpt-6-luna');assert.equal(s.reasoningEffort,'medium');assert.equal(pending.length,0);
});
