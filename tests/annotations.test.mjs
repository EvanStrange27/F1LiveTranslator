import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Archive,ArchiveSync,exportTranscript} from '../core/archive.mjs';
import {Annotations} from '../core/annotations.mjs';
import {resolveDriver} from '../core/drivers.mjs';
test('flags and profile sync independently, deduplicate and retain deletes across devices',async t=>{
 const root=await mkdtemp(join(tmpdir(),'fltl-flags-')),a=new Archive(join(root,'a.sqlite')),b=new Archive(join(root,'b.sqlite')),x=new Annotations(a),y=new Annotations(b),cloud=join(root,'cloud');t.after(async()=>{a.close();b.close();await rm(root,{recursive:true,force:true});});
 a.emit('media','123',{title:'2024 British GP',url:'https://f1tv.formula1.com/detail/123/test',kind:'vod'});await new ArchiveSync(a,cloud).publish();
 const f=x.emit('flag','123',{positionMs:123456,timebase:'f1tv-content-ms',recordingId:'recording',en:'',zh:''});x.emit('profile','123',{season:2024,eventId:'great-britain'});await x.publish(cloud);
 const oldReader=new ArchiveSync(b,cloud);await oldReader.scan();assert.equal(oldReader.status.error,'');assert.equal(b.mediaList().length,1);assert.equal(b.cues('123').length,0);assert.equal(b.progressHeads('123').length,0);
 await y.scan(cloud);await y.scan(cloud);assert.equal(y.flags('123').length,1);assert.equal(y.flags('123')[0].positionMs,123456);assert.equal(y.profile('123').season,2024);
 y.emit('deleteFlag','123',{flagId:f.id});await y.publish(cloud);await x.scan(cloud);x.ingest([f]);assert.equal(x.flags('123').length,0);assert.equal(y.flags('123').length,0);
 const before=x.events('123').length;assert.throws(()=>x.ingest([{...f,id:undefined}]),/格式/);assert.equal(x.events('123').length,before);
});
test('exports retain plain Chinese with driver numbers and portable semantic data',()=>{
 const driver=resolveDriver('charles-leclerc',{season:2026,eventId:'united-states'}),cues=[{id:'a',en:'Leclerc leads.',zh:'勒克莱尔领跑。',runs:[{text:'勒克莱尔',driver},{text:'领跑。'}],startMs:1234,endMs:2234,receivedAt:'2026-11-15T00:00:00Z',trackId:'en'}],flags=[{id:'f',positionMs:1500,en:'Leclerc leads.'}];
 const json=JSON.parse(exportTranscript({title:'Test'},cues,'json',flags));assert.equal(json.flags[0].positionMs,1500);assert.equal(json.cues[0].runs[0].driver.number,16);
 assert.match(exportTranscript({title:'Test'},cues,'srt-zh'),/勒克莱尔\(16\)领跑/);assert.match(exportTranscript({title:'Test'},cues,'txt',flags),/时刻标记/);assert.ok(!exportTranscript({title:'Test'},cues,'srt-zh').includes('color'));
});
