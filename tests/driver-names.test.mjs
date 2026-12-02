import test from 'node:test';
import assert from 'node:assert/strict';
import {annotateDriverNames,annotateParts,driverGlossary,mediaProfile,resolveDriver} from '../core/drivers.mjs';
import {renderedText} from '../core/rich-text.mjs';
const profile=mediaProfile('2026 Mexico City Grand Prix');
const mark=(en,text,runs=[{text}],p=profile)=>annotateDriverNames(en,text,runs,p);
const names=runs=>runs.filter(r=>r.driver).map(r=>[r.text,r.driver.id,r.driver.number,r.driver.color]);

test('Mexico replay: recover explicit Russell and Hadjar names when model omits all metadata',()=>{
 const text='拉塞尔和哈贾尔挤在一起',runs=mark('Russell Hadjar pinching together',text);
 assert.deepEqual(names(runs),[['拉塞尔','george-russell',63,'#27F4D2'],['哈贾尔','isack-hadjar',6,'#3671C6']]);
 assert.equal(runs.map(r=>r.text).join(''),text);assert.equal(renderedText(text,runs),'拉塞尔(63)和哈贾尔(6)挤在一起');
 assert.equal(renderedText('拉塞尔从相当远的后方探出了车头。',mark("Russell's from a from a fairway back dangling a nose.",'拉塞尔从相当远的后方探出了车头。')),'拉塞尔(63)从相当远的后方探出了车头。');
});

test('recover name only from an invalid whole-clause model annotation, preserving the action as plain text',()=>{
 const input={profile,drivers:driverGlossary(profile),previous:[],cues:[{id:'a',en:'Hadjar was spun.'}]};
 const runs=annotateParts([{text:'哈贾尔被撞得原地打转',driverId:'isack-hadjar',evidenceCueIds:['a']}],0,input);
 assert.deepEqual(names(runs),[['哈贾尔','isack-hadjar',6,'#3671C6']]);assert.equal(runs[1].text,'被撞得原地打转');assert.equal(runs[1].driver,undefined);
});

test('full names and model-split plain text produce one annotation per name without changing Chinese',()=>{
 const text='乔治·拉塞尔紧追夏尔·勒克莱尔。',runs=mark('George Russell follows Charles Leclerc.',text,[{text:'乔治·拉'},{text:'塞尔紧追夏尔·勒克莱尔。'}]);
 assert.equal(runs.map(r=>r.text).join(''),text);assert.deepEqual(names(runs).map(n=>n[0]),['乔治·拉塞尔','夏尔·勒克莱尔']);
 assert.equal(renderedText(text,runs),'乔治·拉塞尔(63)紧追夏尔·勒克莱尔(16)。');
 assert.deepEqual(mark('George Russell follows Charles Leclerc.',text,runs),runs);
});

test('name fallback never guesses pronouns, future-only names, relatives or first-name-only identities',()=>{
 for(const [en,text] of [['He is fast.','他很快。'],['He is fast.','拉塞尔很快。'],['Jos Verstappen speaks.','约斯·维斯塔潘在说话。'],['Arthur Leclerc speaks.','阿图尔·勒克莱尔在说话。'],['Anthony Hamilton speaks.','安东尼·汉密尔顿在说话。'],['Kimi Raikkonen speaks.','基米在说话。'],['George is here.','乔治来了。']])assert.deepEqual(names(mark(en,text)),[],en);
 const input={profile,drivers:driverGlossary(profile),previous:[],cues:[{id:'a',en:'He is fast.'},{id:'b',en:'George Russell leads.'}]};
 assert.deepEqual(names(annotateParts([{text:'他',driverId:'george-russell',evidenceCueIds:['b']}],0,input)),[]);
 assert.deepEqual(names(mark('Russell leads.','拉塞尔领先。',[],{season:2023,eventId:'mexico'})),[]);
 assert.deepEqual(names(mark('Tsunoda leads.','角田裕毅领先。',[],profile)),[]);
});

test('valid model pronouns survive name fallback; unknown and malformed annotations do not corrupt Chinese',()=>{
 const input={profile,drivers:driverGlossary(profile),previous:[{id:'p',en:'George Russell leads.'}],cues:[{id:'a',en:'He improves.'}]};
 assert.equal(annotateParts([{text:'他',driverId:'george-russell',evidenceCueIds:['p']}],0,input)[0].driver.number,63);
 input.previous[0].en='George Russell follows Charles Leclerc.';
 assert.deepEqual(names(annotateParts([{text:'他',driverId:'george-russell',evidenceCueIds:['p']}],0,input)),[]);
 const text='他追上了拉塞尔',runs=[{text:'他',driver:resolveDriver('charles-leclerc',profile)},{text:'追上了拉塞尔'}];
 assert.deepEqual(names(mark('He catches Russell.',text,runs)).map(n=>n[1]),['charles-leclerc','george-russell']);
 assert.equal(renderedText('拉塞尔领先',mark('Russell leads.','拉塞尔领先',[null])),'拉塞尔(63)领先');
});
