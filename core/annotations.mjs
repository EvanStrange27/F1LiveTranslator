import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFile,readdir} from 'node:fs/promises';
import {atomicJSON,digest} from './files.mjs';
import {BundleReader,firstChunk} from './sync-files.mjs';
const ID=/^[A-Za-z0-9:_-]{1,150}$/;
const validId=v=>typeof v==='string'&&ID.test(v);
const integer=n=>Number.isSafeInteger(n)&&n>=0;
// Independent event namespace: v0.3 archives reject unknown record types.
export class Annotations {
 constructor(archive){this.archive=archive;this.db=archive.db;this.seen=new Set();this.reader=new BundleReader(this.db,'annotations');this.db.exec('CREATE TABLE IF NOT EXISTS annotation_events(id TEXT PRIMARY KEY,media_id TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL,exported INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS annotation_media ON annotation_events(media_id);');}
 validate(e){
  if(e?.version!==1||!validId(e.id)||!validId(e.mediaId)||!validId(e.deviceId)||typeof e.createdAt!=='string'||!Number.isFinite(Date.parse(e.createdAt))||!['flag','deleteFlag','profile'].includes(e.kind)||!e.data)throw new Error('标记资料格式无效');
  const d=e.data;
  if(e.kind==='flag'&&(!integer(d.positionMs)||d.timebase!=='f1tv-content-ms'||!validId(d.recordingId)||typeof d.en!=='string'||d.en.length>4000||typeof d.zh!=='string'||d.zh.length>12000))throw new Error('标记时刻或字幕无效');
  if(e.kind==='deleteFlag'&&!validId(d.flagId))throw new Error('标记 ID 无效');
  if(e.kind==='profile'&&(d.season!==null&&(!Number.isInteger(d.season)||d.season<1950||d.season>2100)||d.eventId!==null&&(typeof d.eventId!=='string'||!/^[a-z0-9-]{1,80}$/.test(d.eventId))))throw new Error('赛季或场次无效');
 }
 ingest(events,imported=false){
  if(!Array.isArray(events)||events.length>500)throw new Error('标记包过大');this.db.exec('SAVEPOINT annotations');let count=0;
  try{for(const e of events){this.validate(e);const old=this.db.prepare('SELECT body FROM annotation_events WHERE id=?').get(e.id);if(old){if(digest(JSON.parse(old.body))!==digest(e))throw new Error('标记 ID 冲突');continue;}this.db.prepare('INSERT INTO annotation_events VALUES(?,?,?,?,?)').run(e.id,e.mediaId,e.kind,JSON.stringify(e),Number(imported));count++;}this.db.exec('RELEASE annotations');return count;}catch(e){this.db.exec('ROLLBACK TO annotations; RELEASE annotations');throw e;}
 }
 emit(kind,mediaId,data,id=randomUUID(),createdAt=new Date().toISOString()){const e={version:1,id,kind,mediaId,deviceId:this.archive.deviceId,createdAt,data};this.ingest([e]);return e;}
 events(mediaId){return this.db.prepare('SELECT body FROM annotation_events WHERE media_id=? ORDER BY id').all(mediaId).map(r=>JSON.parse(r.body));}
 flags(mediaId){const events=this.events(mediaId),deleted=new Set(events.filter(e=>e.kind==='deleteFlag').map(e=>e.data.flagId));return events.filter(e=>e.kind==='flag'&&!deleted.has(e.id)).map(e=>({id:e.id,mediaId:e.mediaId,deviceId:e.deviceId,createdAt:e.createdAt,...e.data})).sort((a,b)=>a.positionMs-b.positionMs||a.id.localeCompare(b.id));}
 profile(mediaId){return this.events(mediaId).filter(e=>e.kind==='profile').sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id)).at(-1)?.data||null;}
 async publish(folder){if(!folder)return;if(this.publishing)return this.publishing;this.publishing=this.publishInner(folder).finally(()=>{this.publishing=null;});return this.publishing;}
 async publishInner(folder){let rows;while((rows=firstChunk(this.db.prepare('SELECT id,body FROM annotation_events WHERE exported=0 LIMIT 500').all())).length){const id=randomUUID(),body={format:'f1livetranslator-annotations',version:1,id,events:rows.map(r=>JSON.parse(r.body))};await atomicJSON(join(folder,'annotations',this.archive.deviceId,id+'.json'),{...body,sha256:digest(body)});const mark=this.db.prepare('UPDATE annotation_events SET exported=1 WHERE id=?');for(const r of rows)mark.run(r.id);}}
 async scan(folder,options={}){if(!folder)return;if(this.scanning)return this.scanning;this.scanning=this.scanInner(folder,options).finally(()=>{this.scanning=null;});return this.scanning;}
 async scanInner(folder,options){await this.reader.scan(folder,raw=>{if(Buffer.byteLength(raw)>8*1024*1024)throw new Error('标记文件过大');const {sha256,...body}=JSON.parse(raw);if(body.format!=='f1livetranslator-annotations'||body.version!==1||digest(body)!==sha256)throw new Error('标记文件校验失败');this.ingest(body.events,true);},options);}
 republishAll(){this.db.exec('UPDATE annotation_events SET exported=0');this.seen.clear();}
}
