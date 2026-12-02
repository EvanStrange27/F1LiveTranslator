import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const source=await readFile(new URL('../extension/page-adapter.js',import.meta.url),'utf8');
test('replay adapter passes a TimingConfig in content milliseconds and verifies resume',async()=>{
  const document=new EventTarget(),window=new EventTarget(),video=new EventTarget(),time={eventType:'vod',currentPosition:10000,seekLowerBound:0,seekUpperBound:120000,contentDuration:120000};
  video.paused=true;video.seeking=false;document.title='F1 TV | Test';
  class TimingConfig{constructor(){this.target=0;this.timingType=0;this.targetPositionStrategy=0;}}
  let received;
  const player={pause:async()=>{video.paused=true;},unpause:async()=>{video.paused=false;time.currentPosition+=500;},seek:async config=>{assert.ok(config instanceof TimingConfig);received=config;time.currentPosition=config.target;}};
  const view={associatedPlayer:player,currentContentTime:time};document.querySelector=selector=>selector==='tiledmedia-view'?view:selector==='video'?video:null;
  const Tiledmedia={TimingConfig};window.Tiledmedia=Tiledmedia;
  const replies=[];document.addEventListener('vlt-from-page-v1',e=>replies.push(JSON.parse(e.detail)));
  const context={window,document,Tiledmedia,location:{pathname:'/detail/123/test',origin:'https://f1tv.formula1.com'},performance:{getEntriesByType:()=>[]},crypto:webcrypto,CustomEvent,Event,console,setInterval:()=>1,clearInterval:()=>{},setTimeout:callback=>setTimeout(callback,0)};
  await vm.runInNewContext(source,context);
  window.dispatchEvent(new CustomEvent('vlt-to-page-v1',{detail:JSON.stringify({type:'command',command:'resume',requestId:'resume-test',expiresAt:Date.now()+5000,payload:{contentId:'123',positionMs:30000}})}));
  for(let i=0;i<50&&!replies.some(r=>r.type==='result');i++)await new Promise(r=>setTimeout(r,5));
  const result=replies.find(r=>r.type==='result');assert.equal(result.error,undefined);assert.equal(received.target,30000);assert.equal(received.timingType,1);assert.equal(received.targetPositionStrategy,1);assert.equal(result.result.positionMs,30000);assert.equal(result.result.playing,true);
  await window.__vltPageV1.destroy();
});

test('concurrent injection installs one adapter; start uses the fast clock and never pauses playback',async()=>{
  const document=new EventTarget(),window=new EventTarget(),video=new EventTarget();
  const time={eventType:'vod',currentPosition:10000,seekLowerBound:0,seekUpperBound:120000,contentDuration:120000};
  video.paused=false;video.seeking=false;document.title='F1 TV | Test';
  const select=new EventTarget();select.value='off';select.options=[{value:'en',text:'English F1 Live'}];select.selectedOptions=[select.options[0]];
  let timing,adds=0,removed=0,destroyed=0;
  window.__vltPageV1={version:'old',destroy:async()=>{destroyed++;await new Promise(r=>setTimeout(r,5));}};
  const player={addSubtitleEventListener:async()=>{adds++;return 1;},unregisterListener:async()=>{},pause:()=>assert.fail('start must not pause'),unpause:()=>assert.fail('start must not change playback')};
  const view={associatedPlayer:player,currentContentTime:time,addTimingListener:async config=>{timing=config;return 2;},unregisterListener:async()=>{removed++;}};
  document.querySelector=selector=>({'tiledmedia-view':view,video,'select.tm-ui-subtitleselectbox':select}[selector]||null);
  const Tiledmedia={SubtitleEventListenerConfig:class{constructor(callback){this.callback=callback;}},TimingListenerConfig:class{constructor(callback){this.callback=callback;}}};window.Tiledmedia=Tiledmedia;
  const replies=[];document.addEventListener('vlt-from-page-v1',e=>replies.push(JSON.parse(e.detail)));
  const context=vm.createContext({window,document,Tiledmedia,location:{pathname:'/detail/123/test',origin:'https://f1tv.formula1.com'},performance:{now:()=>100,getEntriesByType:()=>[]},crypto:webcrypto,CustomEvent,Event,console,setInterval:()=>1,clearInterval:()=>{},setTimeout});
  await Promise.all([vm.runInContext(source,context),vm.runInContext(source,context)]);assert.equal(destroyed,1);
  window.dispatchEvent(new CustomEvent('vlt-to-page-v1',{detail:JSON.stringify({type:'command',command:'start',requestId:'start',expiresAt:Date.now()+5000,payload:{contentId:'123',recordingId:'recording',overlay:false}})}));
  for(let i=0;i<30&&!replies.some(r=>r.type==='result');i++)await new Promise(r=>setTimeout(r,2));
  assert.equal(replies.find(r=>r.type==='result').error,undefined);assert.equal(adds,1);assert.equal(select.value,'en');assert.equal(timing.interval,20);
  timing.callback({contentTime:{...time,currentPosition:10021}});assert.equal(replies.at(-1).type,'clock');assert.equal(replies.at(-1).state.positionMs,10021);
  await window.__vltPageV1.destroy();assert.equal(removed,1);
});

test('F marks player time only while recording and seeking a flag restores playback state',async()=>{
 const document=new EventTarget(),window=new EventTarget(),video=new EventTarget(),messages=[];
 const time={eventType:'vod',currentPosition:12345,seekLowerBound:1000,seekUpperBound:120000,contentDuration:120000};video.paused=false;video.seeking=false;document.title='F1 TV | 2026 United States GP';document.hasFocus=()=>true;
 const select=new EventTarget();select.value='en';select.options=[{value:'en',text:'English'}];select.selectedOptions=select.options;
 let unpauses=0;const player={addSubtitleEventListener:async()=>1,unregisterListener:async()=>{},pause:async()=>{video.paused=true;},unpause:async()=>{unpauses++;video.paused=false;},seek:async c=>{time.currentPosition=c.target;video.paused=true;}};
 const view={associatedPlayer:player,currentContentTime:time};document.querySelector=s=>({'tiledmedia-view':view,video,'select.tm-ui-subtitleselectbox':select}[s]||null);
 const Tiledmedia={TimingConfig:class{},SubtitleEventListenerConfig:class{constructor(callback){this.callback=callback;}}};window.Tiledmedia=Tiledmedia;
 document.addEventListener('vlt-from-page-v1',e=>messages.push(JSON.parse(e.detail)));
 await vm.runInNewContext(source,{window,document,Tiledmedia,location:{pathname:'/detail/123/test',origin:'https://f1tv.formula1.com'},performance:{now:()=>0,getEntriesByType:()=>[]},crypto:webcrypto,CustomEvent,Event,console,setInterval:()=>1,clearInterval:()=>{},setTimeout});
 const key=props=>{const e=new Event('keydown',{cancelable:true});Object.assign(e,{key:'f',code:'KeyF',...props});window.dispatchEvent(e);return e;};
 const command=async(command,payload)=>{const requestId=webcrypto.randomUUID();window.dispatchEvent(new CustomEvent('vlt-to-page-v1',{detail:JSON.stringify({type:'command',command,payload,requestId,expiresAt:Date.now()+5000})}));for(let i=0;i<100;i++){const r=messages.find(m=>m.requestId===requestId);if(r)return r;await new Promise(r=>setTimeout(r,1));}throw new Error('No reply');};
 key({});assert.equal(messages.filter(m=>m.event?.kind==='flag').length,0);
 assert.equal((await command('start',{contentId:'123',recordingId:'recording'})).error,undefined);
 assert.equal(key({}).defaultPrevented,true);assert.equal(messages.find(m=>m.event?.kind==='flag').event.data.positionMs,12345);
 key({repeat:true});key({isComposing:true});key({keyCode:229});key({ctrlKey:true});key({composedPath:()=>[{tagName:'INPUT'}]});document.hasFocus=()=>false;key({});assert.equal(messages.filter(m=>m.event?.kind==='flag').length,1);document.hasFocus=()=>true;
 video.paused=true;time.currentPosition=13001;key({});assert.equal(messages.filter(m=>m.event?.kind==='flag').at(-1).event.data.positionMs,13001);
 const paused=await command('seekFlag',{contentId:'123',positionMs:30000});assert.equal(paused.error,undefined);assert.equal(paused.result.paused,true);assert.equal(unpauses,0);
 video.paused=false;const playing=await command('seekFlag',{contentId:'123',positionMs:45000});assert.equal(playing.result.paused,false);assert.equal(unpauses,1);
 assert.match((await command('seekFlag',{contentId:'123',positionMs:0})).error,/范围/);assert.match((await command('seekFlag',{contentId:'456',positionMs:45000})).error,/场次/);
 await command('stop',{});const count=messages.filter(m=>m.event?.kind==='flag').length;assert.equal(key({}).defaultPrevented,false);assert.equal(messages.filter(m=>m.event?.kind==='flag').length,count);await window.__vltPageV1.destroy();
});
