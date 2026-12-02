import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm,utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Archive,ArchiveSync} from '../core/archive.mjs';
import {Annotations} from '../core/annotations.mjs';
import {SubtitleCache} from '../core/subtitle-cache.mjs';
import {compactSyncFolder} from '../core/sync-maintenance.mjs';
import {firstChunk,pathWithin} from '../core/sync-files.mjs';
import {digest,atomicJSON} from '../core/files.mjs';

async function fixture(t){const root=await mkdtemp(join(tmpdir(),'fltl-compact-')),a=new Archive(join(root,'a.sqlite'),'device-a'),b=new Archive(join(root,'b.sqlite'),'device-b'),cloud=join(root,'cloud');await mkdir(cloud);t.after(async()=>{a.close();b.close();assert.ok(pathWithin(tmpdir(),root));await rm(root,{recursive:true,force:true});});return {a,b,root,cloud};}
async function bundle(cloud,namespace,device,items){const id=randomUUID(),format={records:'videolivetrans-archive',subtitles:'f1livetranslator-subtitles',annotations:'f1livetranslator-annotations'}[namespace],field=namespace==='subtitles'?'records':'events',body={format,version:1,id,[field]:items},path=join(cloud,namespace,device,id+'.json');await atomicJSON(path,{...body,sha256:digest(body)});return path;}
const rows=(db,table)=>db.prepare(`SELECT body FROM ${table} ORDER BY body`).all().map(r=>JSON.parse(r.body));

test('compaction backs up exact originals, removes fragments and invalid cache, and preserves every record and tombstone',async t=>{
 const {a,b,root,cloud}=await fixture(t),x=new Annotations(a),cache=new SubtitleCache(a),recordingId=randomUUID(),cueId=randomUUID();
 a.emit('media','123',{title:'Mexico',url:'https://f1tv.formula1.com/detail/123/race',kind:'vod'});a.emit('recording','123',{id:recordingId,startedAt:new Date().toISOString()});a.emit('cue','123',{id:cueId,recordingId,trackId:'en',startMs:1000,en:'Box.',timebase:'f1tv-content-ms',previous:[],epoch:0});a.emit('cueEnd','123',{cueId,endMs:2000,revision:1,reason:'replace'});a.emit('translation','123',{cueId,text:'进站。',model:'gpt-6-luna',status:'complete'});
 const parent=a.saveProgress('123',1500,recordingId);a.saveProgress('123',2000,recordingId,parent.id);a.saveProgress('123',1800,'offline',parent.id);
 const flag=x.emit('flag','123',{positionMs:1500,timebase:'f1tv-content-ms',recordingId,en:'Box.',zh:'进站。'});x.emit('deleteFlag','123',{flagId:flag.id});x.emit('profile','123',{season:2026,eventId:'mexico'});
 const sources=cache.putSources('123','en',[{en:'Box.',startMs:1000,endMs:2000,verified:true},{en:'Later.',startMs:3000,endMs:4000,verified:true}]);
 const key='c'.repeat(64),good={text:'进站。',model:'gpt-6-luna'},bad={text:'领跑',model:'gpt-6-luna',segments:[{cueId:'a',text:'领跑',runs:[{text:''},{text:'领跑'}]}]};cache.put(key,good);
 const originals=[];for(const event of rows(a.db,'events'))originals.push(await bundle(cloud,'records','device-a',[event]));
 for(const event of x.events('123'))originals.push(await bundle(cloud,'annotations','device-a',[event]));
 for(const source of sources)originals.push(await bundle(cloud,'subtitles','device-a',[{kind:'source',...source}]));
 originals.push(await bundle(cloud,'subtitles','device-a',[{kind:'translation',key,result:good}]));originals.push(await bundle(cloud,'subtitles','device-a',[{kind:'translation',key:'b'.repeat(64),result:bad}]));
 const other=await bundle(cloud,'records','other-device',[rows(a.db,'events')[0]]),backup=join(root,'backup'),report=await compactSyncFolder({folder:cloud,backupFolder:backup,deviceId:'device-a',minFiles:2,minAgeMs:0});
 assert.equal(report.oldFiles,originals.length);assert.equal(report.removedFiles,originals.length);assert.equal(report.newFiles,3);assert.equal(report.invalidCacheEntries,1);
 for(const path of originals)await assert.rejects(readFile(path),{code:'ENOENT'});assert.ok((await readFile(other)).length);
 for(const namespace of ['records','subtitles','annotations']){assert.equal((await readdir(join(cloud,namespace,'device-a'))).length,1);assert.ok((await readdir(join(backup,namespace,'device-a'))).length>=2);}
 await new ArchiveSync(b,cloud).scan();const bc=new SubtitleCache(b),bx=new Annotations(b);await bc.scan(cloud);await bx.scan(cloud);
 assert.deepEqual(rows(a.db,'events'),rows(b.db,'events'));assert.deepEqual(a.cues('123'),b.cues('123'));assert.deepEqual(a.progressHeads('123').sort((x,y)=>x.id.localeCompare(y.id)),b.progressHeads('123').sort((x,y)=>x.id.localeCompare(y.id)));assert.deepEqual(x.events('123'),bx.events('123'));assert.deepEqual(bx.flags('123'),[]);assert.equal(bc.get(key).text,good.text);assert.equal(bc.get('b'.repeat(64)),null);assert.equal(bc.range('123','en',0,5000).length,2);
 const noOp=await compactSyncFolder({folder:cloud,backupFolder:join(root,'second'),deviceId:'device-a',minFiles:2,minAgeMs:0});assert.equal(noOp.removedFiles,0);
});

test('unknown/corrupt packages and unsafe backup locations never delete originals',async t=>{
 const {root,cloud}=await fixture(t);const path=await bundle(cloud,'records','device-a',[]);await writeFile(path,'{broken');
 await assert.rejects(compactSyncFolder({folder:cloud,backupFolder:join(cloud,'backup'),deviceId:'device-a',minFiles:1,minAgeMs:0}),/同步目录以外/);
 await assert.rejects(compactSyncFolder({folder:cloud,backupFolder:join(root,'backup'),deviceId:'device-a',minFiles:1,minAgeMs:0}));assert.equal(await readFile(path,'utf8'),'{broken');
});

test('import receipts survive restart and process only new or changed files, even alongside a damaged package',async t=>{
 const {a,b,root,cloud}=await fixture(t);a.emit('media','123',{title:'Race',url:'https://f1tv.formula1.com/detail/123/race',kind:'vod'});const event=rows(a.db,'events')[0],path=await bundle(cloud,'records','device-a',[event]);
 let sync=new ArchiveSync(b,cloud);await sync.scan();assert.equal(sync.reader.readCount,1);
 const restarted=new Archive(join(root,'b.sqlite'),'device-b');try{
  sync=new ArchiveSync(restarted,cloud);await sync.scan({force:true});assert.equal(sync.reader.readCount,0);
  a.emit('rename','123',{title:'Renamed'});const renamed=rows(a.db,'events').find(e=>e.type==='rename');await bundle(cloud,'records','device-a',[renamed]);const broken=await bundle(cloud,'records','device-a',[]);await writeFile(broken,'{');
  await assert.rejects(sync.scan({force:true}));assert.equal(restarted.mediaList()[0].title,'Renamed');assert.equal(sync.reader.readCount,1);
  await rm(broken);await utimes(path,new Date(),new Date(Date.now()+5000));await sync.scan({force:true});assert.equal(sync.reader.readCount,2);assert.equal(restarted.db.prepare('SELECT COUNT(*) n FROM events').get().n,2);
 }finally{restarted.close();}
});

test('batch byte cap keeps complete JSON items and accepts one indivisible large item',()=>{const items=Array.from({length:6},(_,i)=>({i,text:'中'.repeat(10)}));const first=firstChunk(items,{maxBytes:100});assert.equal(first.length,2);assert.deepEqual(firstChunk(items,{maxBytes:1}),[items[0]]);assert.equal(firstChunk(items,{maxItems:3}).length,3);assert.equal(pathWithin('C:/cloud','C:/cloud-other/file'),false);});
