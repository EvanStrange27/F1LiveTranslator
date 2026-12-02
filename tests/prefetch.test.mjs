import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {digest} from '../core/files.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import '../extension/subtitle-source.js';
import {Archive} from '../core/archive.mjs';
import {SubtitleCache,translationKey} from '../core/subtitle-cache.mjs';
const P=globalThis.VLTSubtitles;
test('HLS segment positions and WebVTT global cue times do not double-add segment offsets',()=>{
  const list=P.playlist('#EXTM3U\n#EXTINF:5.760,\none.vtt\n#EXTINF:5.760,\ntwo.vtt\n#EXT-X-ENDLIST');assert.equal(list.durationMs,11520);assert.equal(list.segments[1].startMs,5760);
  const cues=P.vtt('WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n\n1\n00:00:05.200 --> 00:00:07.900 align:center\n>> Box &amp; stay out.\n\n',{segmentStartMs:5760});assert.deepEqual(cues,[{startMs:5200,endMs:7900,en:'Box & stay out.'}]);
});

test('a malformed synced cache bundle is rejected atomically; verified timing never downgrades',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'fltl-import-')),archive=new Archive(join(folder,'a.sqlite')),cache=new SubtitleCache(archive);t.after(async()=>{archive.close();await rm(folder,{recursive:true,force:true});});
  const source={startMs:1000,endMs:2000,en:'Box.',verified:true};cache.putSources('123','en',[source]);cache.putSources('123','en',[{...source,verified:false}],true);assert.equal(cache.range('123','en',0,3000)[0].verified,true);
  const device=randomUUID(),id=randomUUID(),path=join(folder,'cloud','subtitles',device);await mkdir(path,{recursive:true});
  const body={format:'f1livetranslator-subtitles',version:1,id,records:[{kind:'source',mediaId:'123',trackId:'en',startMs:3000,endMs:4000,en:'New.'},{kind:'translation',key:'invalid',result:{text:'坏记录'}}]};await writeFile(join(path,id+'.json'),JSON.stringify({...body,sha256:digest(body)}));
  await assert.rejects(cache.scan(join(folder,'cloud')));assert.equal(cache.range('123','en',2500,4500).length,0);
});
test('timestamp mappings support a known origin and reject unsafe HLS discontinuities',()=>{
  const text='WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n00:00:01.000 --> 00:00:02.000\nHello\n';assert.equal(P.vtt(text,{originMs:10000})[0].startMs,1000);
  assert.throws(()=>P.playlist('#EXTM3U\n#EXT-X-DISCONTINUITY\n#EXTINF:6,\na.vtt'));assert.throws(()=>P.vtt('not subtitles'));
});
test('source/translation cache survives restart and sync without creating watched events',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'fltl-cache-'));let a=new Archive(join(folder,'a.sqlite'));const b=new Archive(join(folder,'b.sqlite'));t.after(async()=>{a.close();b.close();await rm(folder,{recursive:true,force:true});});
  let cache=new SubtitleCache(a);const cues=cache.putSources('123','en',[{startMs:1000,endMs:2000,en:'Box.'}]);const key=translationKey(cache.input(cues[0]),'gpt-6-luna');cache.put(key,{text:'进站。',model:'gpt-6-luna',estimatedUsd:.00001});assert.equal(a.stats().captions,0);await cache.publish(join(folder,'cloud'));
  const other=new SubtitleCache(b);await other.scan(join(folder,'cloud'));await other.scan(join(folder,'cloud'));assert.equal(other.range('123','en',0,3000).length,1);assert.equal(other.get(key).text,'进站。');assert.equal(b.stats().captions,0);
  a.close();a=new Archive(join(folder,'a.sqlite'));cache=new SubtitleCache(a);assert.equal(cache.get(key).text,'进站。');assert.equal(cache.range('123','en',0,3000).length,1);
});

test('legacy empty name parts never display; valid correction wins in either sync order without invalidating good caches',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'fltl-empty-parts-')),a=new Archive(join(folder,'a.sqlite')),b=new Archive(join(folder,'b.sqlite'));
 t.after(async()=>{a.close();b.close();await rm(folder,{recursive:true,force:true});});
 const cache=new SubtitleCache(a),other=new SubtitleCache(b),key='e'.repeat(64);
 const bad={text:'和挤到了一起',model:'gpt-6-luna',segments:[{cueId:'a',text:'和挤到了一起',runs:[{text:''},{text:'和'},{text:''},{text:'挤到了一起'}]}]},good={text:'拉塞尔和哈贾尔挤到了一起',model:'gpt-6-luna',segments:[{cueId:'a',text:'拉塞尔和哈贾尔挤到了一起',runs:[{text:'拉塞尔和哈贾尔挤到了一起'}]}]};
 a.db.prepare('INSERT INTO subtitle_results VALUES(?,?)').run(key,JSON.stringify(bad));assert.equal(cache.get(key),null);
 cache.put(key,good);assert.equal(cache.get(key).text,good.text);cache.put(key,bad,true);assert.equal(cache.get(key).text,good.text);
 other.put(key,bad,true);assert.equal(other.get(key),null);await cache.publish(join(folder,'cloud'));await other.scan(join(folder,'cloud'));assert.equal(other.get(key).text,good.text);
 cache.put(key,{text:'另一个正确译文',model:'gpt-6-luna'});assert.equal(cache.get(key).text,good.text);
 assert.throws(()=>cache.put('d'.repeat(64),bad),/空文字/);assert.equal(a.stats().captions,0);
});
