import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import '../extension/subtitle-source.js';
const source=await readFile(new URL('../extension/prefetch-reader.js',import.meta.url),'utf8');
function setup(){
  const state={recordingId:'recording',contentId:'123',epoch:0,trackId:JSON.stringify({trackId:0,feedId:0}),positionMs:10000,durationMs:120000,kind:'vod',seeking:false},messages=[];
  const manifest='#EXTM3U\n'+Array.from({length:24},(_,i)=>`#EXTINF:5,\n${i}.vtt\n`).join('')+'#EXT-X-ENDLIST';let offline=false;
  const document={querySelector:()=>({currentVideo:Promise.resolve({parentFeed:Promise.resolve({subtitleTracks:[{trackIdx:0,language:Promise.resolve('eng'),streams:[{url:Promise.resolve('https://subtitles.example/private-signed-path/index.m3u8')}]}]})})})};
  const fetch=async url=>{if(offline)return new Response('',{status:503});if(url.endsWith('.m3u8'))return new Response(manifest);const i=Number(new URL(url).pathname.match(/\/(\d+)\.vtt/)[1]);const stamp=ms=>new Date(ms).toISOString().slice(11,23);return new Response(`WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n\n${stamp(i*5000+100)} --> ${stamp(i*5000+3100)}\nCaption ${i}.\n\n`);};
  const context=vm.createContext({VLTSubtitles:globalThis.VLTSubtitles,document,fetch,URL,AbortSignal,console});vm.runInContext(source,context);
  const reader=context.createVLTPrefetchReader({context:()=>state,deliver:m=>messages.push(m)});return{reader,state,messages,setOffline:value=>{offline=value;}};
}
test('reader obtains future source times and upgrades calibration only after matching playback',async()=>{
  const {reader,state,messages}=setup();await reader.load(state);const window=messages.at(-1);assert.equal(window.state,'ready');assert.ok(window.coverageEndMs-state.positionMs>=30000);assert.ok(window.cues.some(c=>c.startMs>=state.positionMs+30000));assert.equal(window.verified,false);assert.ok(!JSON.stringify(messages).includes('private-signed-path'));
  reader.observe('Caption 2.',10120);assert.equal(messages.at(-1).verified,true);assert.equal(reader.diagnostics().matches,1);
});
test('network failure reports fallback; resetting for a seek can retry immediately',async()=>{
  const {reader,state,messages,setOffline}=setup();setOffline(true);await reader.load(state);assert.equal(messages.at(-1).state,'unavailable');assert.match(messages.at(-1).message,/503/);setOffline(false);state.epoch++;state.positionMs=30000;reader.reset();await reader.load(state);assert.equal(messages.at(-1).state,'ready');assert.equal(messages.at(-1).epoch,1);
});
test('live playback reports why future captions are unavailable',async()=>{
  const {reader,state,messages}=setup();state.kind='live';await reader.load(state);assert.equal(messages.at(-1).state,'unavailable');assert.match(messages.at(-1).message,/直播/);
});
