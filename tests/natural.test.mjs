import test from 'node:test';
import assert from 'node:assert/strict';
import {naturalResult,cleanNaturalBlocks,PHRASE_LEAD_MS,naturalTranscript} from '../core/natural-subtitles.mjs';
import {validateInput,parseNatural} from '../server/openai-translation.mjs';
import {mediaProfile} from '../core/drivers.mjs';
import {exportTranscript} from '../core/archive.mjs';
const cue=(id,en,startMs,endMs)=>({id,en,startMs,endMs});
const part=text=>({text,driverId:null,evidenceCueIds:[]});
const block=(ids,text,critical=[])=>({sourceCueIds:ids,anchorCueId:ids[0],criticalCueIds:critical,parts:[part(text)]});
const input=cues=>validateInput({layout:'natural',profile:mediaProfile('2026 Mexico City Grand Prix'),previous:[],cues,complete:true});

test('Chinese natural phrases span English boundaries with bounded anticipation and exact provenance',()=>{
 const i=input([cue('a','Russell is closing in',0,1000),cue('b','on Leclerc,',1000,3000),cue('c','but cannot make the move.',3000,5000)]);
 const r=naturalResult({blocks:[block(['a','b'],'拉塞尔正逼近勒克莱尔，'),block(['c'],'但还没能完成超车。',['c'])]},i);
 assert.equal(r.blocks.length,2);assert.equal(r.blocks[0].startMs,0);assert.equal(r.blocks[0].endMs,3000);assert.equal(r.blocks[1].startMs,3000);assert.deepEqual(r.blocks[0].runs.filter(r=>r.driver).map(r=>r.driver.number),[63,16]);assert.deepEqual(cleanNaturalBlocks(r.blocks),r.blocks);
 const long=input([cue('a','Russell is closing in',0,3000),cue('b','on Leclerc.',3000,5000)]),merged=naturalResult({blocks:[block(['a','b'],'拉塞尔正逼近勒克莱尔。')]},long);
 assert.equal(merged.blocks[0].startMs,3000-PHRASE_LEAD_MS);
});
test('critical event anchors cannot be anticipated even if the model omits the guard',()=>{
 const i=input([cue('a','And now',0,2000),cue('b','a five second penalty for Leclerc.',2000,5000)]),r=naturalResult({blocks:[block(['a','b'],'勒克莱尔被罚五秒。')]},i);
 assert.equal(r.blocks[0].startMs,2000);assert.deepEqual(r.blocks[0].criticalCueIds,['b']);
 for(const en of ['Hadjar spins.','He passes Hamilton.','He will be penalised.']){const guarded=input([cue('a','And now',0,2000),cue('b',en,2000,5000)]);assert.equal(naturalResult({blocks:[block(['a','b'],'现在发生了变化。')]},guarded).blocks[0].startMs,2000);}
});
test('one English cue can contain multiple naturally timed Chinese clauses',()=>{
 const i=input([cue('a','Russell is close, but he stays behind.',1000,6000)]),r=naturalResult({blocks:[block(['a'],'拉塞尔已经逼近，'),block(['a'],'但仍在后方。')]},i);
 assert.equal(r.blocks[0].startMs,1000);assert.equal(r.blocks[0].endMs,r.blocks[1].startMs);assert.equal(r.blocks[1].endMs,6000);
 assert.ok(r.blocks[1].startMs>1000&&r.blocks[1].startMs<6000);
 const rows=naturalTranscript([{id:'watched',sourceCueId:'a',en:i.cues[0].en,zh:r.text,trackId:'en',natural:true,naturalBlocks:r.blocks,startMs:1000,endMs:6000,receivedAt:'2026-01-01'}]);
 const srt=exportTranscript({title:'Test'},rows,'srt-zh');assert.equal((srt.match(/ --> /g)||[]).length,2);assert.match(srt,/拉塞尔\(63\)已经逼近/);assert.match(srt,/但仍在后方/);
});
test('a natural phrase may name its following cue but pronouns never use that future cue as evidence',()=>{
 const i=input([cue('a','He is closing in',0,1000),cue('b','George Russell.',1000,3000)]);
 const b=block(['a','b'],'他正逼近');b.parts=[{text:'他',driverId:'george-russell',evidenceCueIds:['b']},part('正逼近')];
 assert.equal(naturalResult({blocks:[b]},i).blocks[0].runs.some(r=>r.driver),false);
 i.previous=[cue('p','George Russell is on the straight.',0,1000)];i.cues=i.cues.map(c=>({...c,startMs:c.startMs+2000,endMs:c.endMs+2000}));b.parts[0].evidenceCueIds=['p'];
 assert.equal(naturalResult({blocks:[b]},i).blocks[0].runs[0].driver.number,63);
});
test('natural output validates coverage, source ordering, empty names and compact ID restoration',()=>{
 const i=input([cue('original-a','First',0,1000),cue('original-b','second.',1000,2000)]),b=block(['c0','c1'],'第一句和第二句。');
 const r=parseNatural(JSON.stringify({blocks:[b]}),i,new Map([['c0','original-a'],['c1','original-b']]));assert.deepEqual(r.blocks[0].sourceCueIds,['original-a','original-b']);
 assert.throws(()=>naturalResult({blocks:[block(['original-a'],'漏了。')]},i),/coverage/);
 assert.throws(()=>naturalResult({blocks:[block(['original-b','original-a'],'颠倒了。')]},i),/order/);
 assert.throws(()=>naturalResult({blocks:[block(['original-a','original-b'],'')]},i),/Empty/);
 assert.throws(()=>naturalResult({blocks:[block(['original-a','original-b'],'中'.repeat(43))]},i),/42/);
 const bad=structuredClone(r.blocks);bad[0].endMs=bad[0].startMs;assert.throws(()=>cleanNaturalBlocks(bad),/timing/);
});
test('history groups a natural Chinese block once, retaining only actually watched English in its source text',()=>{
 const i=input([cue('a','Russell is closing in',0,1000),cue('b','on Leclerc.',1000,3000)]),r=naturalResult({blocks:[block(['a','b'],'拉塞尔正逼近勒克莱尔。')]},i);
 const a={id:'watch-a',sourceCueId:'a',en:i.cues[0].en,zh:r.text,trackId:'en',natural:true,naturalBlocks:r.blocks,startMs:0,endMs:1000,receivedAt:'2026-01-01'};
 assert.equal(naturalTranscript([a])[0].en,'Russell is closing in');
 const rows=naturalTranscript([a,{...a,id:'watch-b',sourceCueId:'b',en:i.cues[1].en,zh:'',naturalBlocks:[],startMs:1000,endMs:3000}]);assert.equal(rows.length,1);assert.equal(rows[0].en,'Russell is closing in on Leclerc.');
});
