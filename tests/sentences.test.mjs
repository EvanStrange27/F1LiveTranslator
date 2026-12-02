import test from 'node:test';
import assert from 'node:assert/strict';
import {sentenceInputs,groupSentences} from '../core/sentences.mjs';
import {mediaProfile,resolveDriver,driverGlossary,annotateParts} from '../core/drivers.mjs';
import {validateInput,parseSentence} from '../server/openai-translation.mjs';
import {renderedText} from '../core/rich-text.mjs';
const cue=(id,en,startMs=0)=>({id,en,startMs,endMs:startMs+1000});
test('sentence input joins fragments and retains original cue times and context',()=>{
 const cues=[cue('before','Here is Charles Leclerc.'),cue('a','He has set a',1200),cue('b','new benchmark.',2400)];
 const units=sentenceInputs(cues,mediaProfile('2026 United States GP - Qualifying'));
 assert.equal(units.length,2);assert.deepEqual(units[1].cues,cues.slice(1));assert.deepEqual(units[1].previous,[cues[0]]);assert.equal(units[1].complete,true);
 assert.deepEqual(validateInput(units[1]).cues,cues.slice(1));
});
test('long speech and silence are bounded without inventing sentence endings',()=>{
 const cues=Array.from({length:30},(_,i)=>cue('c'+i,'more commentary',i*1000));const groups=groupSentences(cues);assert.ok(groups.every(g=>g.cues.length<=12&&g.cues.at(-1).endMs-g.cues[0].startMs<=20000&&!g.complete));
 assert.equal(groupSentences([cue('a','Continuing'),cue('b','Another topic.',5000)]).length,2);
});
test('season and race resolve transfers and substitute numbers, not latest standings',()=>{
 const p=(year,event)=>({season:year,eventId:event});
 assert.equal(resolveDriver('lewis-hamilton',p(2024,'united-states')).teamId,'mercedes');assert.equal(resolveDriver('lewis-hamilton',p(2025,'united-states')).teamId,'ferrari');
 assert.equal(resolveDriver('oliver-bearman',p(2024,'saudi-arabia')).number,38);assert.equal(resolveDriver('oliver-bearman',p(2024,'azerbaijan')).number,50);
 assert.equal(resolveDriver('yuki-tsunoda',p(2025,'china')).teamId,'racing-bulls');assert.equal(resolveDriver('yuki-tsunoda',p(2025,'japan')).teamId,'red-bull');
 assert.equal(resolveDriver('ryo-hirakawa',p(2026,'mexico')).number,50);assert.equal(resolveDriver('rafael-camara',p(2026,'brazil')).number,51);assert.equal(resolveDriver('ryo-hirakawa',p(2026,'united-states')),null);
 assert.equal(resolveDriver('oliver-bearman',p(2024,null)),null);assert.equal(resolveDriver('charles-leclerc',p(2023,null)),null);
 assert.equal(resolveDriver('oliver-bearman',p(2024,'bahrain')),null);
 assert.equal(mediaProfile('2024 British GP - Race').eventId,'great-britain');assert.equal(mediaProfile('2026 United States GP',{season:2024,eventId:null}).eventId,null);assert.equal(mediaProfile('2026 United States GP',{season:null,eventId:null}).manual,false);
});

test('sentence context excludes incomplete units separated by silence',()=>{
 const units=sentenceInputs([cue('a','A full sentence.'),cue('b','Unfinished speech',1200),cue('c','New topic.',5000)],{season:null,eventId:null});
 assert.deepEqual(units[2].previous.map(c=>c.id),['a']);
});
test('driver annotations require prior evidence, and ambiguity falls back to plain Chinese',()=>{
 const profile=mediaProfile('2026 United States GP');const input={profile,drivers:driverGlossary(profile),previous:[cue('p','Kimi Antonelli is on a flying lap.')],cues:[cue('a','He improves again.',1200),cue('b','Charles Leclerc is behind him.',2400)]};
 const part={text:'他',driverId:'kimi-antonelli',evidenceCueIds:['p']};const runs=annotateParts([part],0,input);assert.equal(runs[0].driver.number,12);assert.equal(renderedText('他',runs),'他(12)');
 assert.equal(annotateParts([{text:'他',driverId:'charles-leclerc',evidenceCueIds:['b']}],0,input)[0].driver,undefined);
 input.previous=[cue('p','Kimi Antonelli is chasing Charles Leclerc.')];assert.equal(annotateParts([part],0,input)[0].driver,undefined);
 assert.equal(annotateParts([{...part,text:'他们'}],0,input)[0].driver,undefined);
 input.previous=[cue('p','Jos Verstappen is talking.')];assert.equal(annotateParts([{text:'他',driverId:'max-verstappen',evidenceCueIds:['p']}],0,input)[0].driver,undefined);
});
test('structured output rejects missing, reordered or truncated segments; bad annotation preserves text',()=>{
 const input=validateInput(sentenceInputs([cue('a','Charles Leclerc sets'),cue('b','the benchmark.',1100)],mediaProfile('2026 United States GP'))[0]);
 const good={sentenceZh:'勒克莱尔创下标杆成绩。',segments:[{cueId:'a',parts:[{text:'勒克莱尔',driverId:'not-a-driver',evidenceCueIds:['a']},{text:'创下',driverId:null,evidenceCueIds:[]}]},{cueId:'b',parts:[{text:'标杆成绩。',driverId:null,evidenceCueIds:[]}]}]};
 const r=parseSentence(JSON.stringify(good),input);assert.equal(r.segments[0].text,'勒克莱尔创下');assert.equal(r.segments[0].runs[0].driver.id,'charles-leclerc');
 assert.throws(()=>parseSentence(JSON.stringify({...good,segments:good.segments.slice(1)}),input),/Incomplete/);
 assert.throws(()=>parseSentence(JSON.stringify({...good,segments:[...good.segments].reverse()}),input),/alignment/);
 assert.throws(()=>parseSentence(JSON.stringify({...good,sentenceZh:'漏了一段。'}),input),/alignment/);
 const empty=structuredClone(good);empty.segments[0].parts[0].text='';delete empty.sentenceZh;
 assert.throws(()=>parseSentence(JSON.stringify(empty),input),/alignment/);
});
