import * as sqlite from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {readdir,readFile} from 'node:fs/promises';
import {atomicJSON,digest,f1URL} from './files.mjs';
import {cleanRuns,renderedText} from './rich-text.mjs';
import {BundleReader,firstChunk,closeBundleReaders} from './sync-files.mjs';
import {cleanNaturalBlocks} from './natural-subtitles.mjs';
const Database=sqlite.DatabaseSync||sqlite.Database;
const TYPES=new Set(['media','rename','recording','cue','cueEnd','translation','progress']);
const ID=/^[A-Za-z0-9:_-]{1,150}$/;
export class Archive {
  constructor(path,deviceId=randomUUID()) {
    mkdirSync(dirname(path),{recursive:true});this.db=new Database(path);this.deviceId=deviceId;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,media_id TEXT NOT NULL,device_id TEXT NOT NULL,type TEXT NOT NULL,body TEXT NOT NULL,exported INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,kind TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS recordings(id TEXT PRIMARY KEY,media_id TEXT NOT NULL,device_id TEXT NOT NULL,started_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cues(id TEXT PRIMARY KEY,media_id TEXT NOT NULL,recording_id TEXT NOT NULL,track_id TEXT NOT NULL,start_ms INTEGER NOT NULL,en TEXT NOT NULL,body TEXT NOT NULL,received_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cue_ends(cue_id TEXT PRIMARY KEY,end_ms INTEGER NOT NULL,revision INTEGER NOT NULL,reason TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS translations(id TEXT PRIMARY KEY,cue_id TEXT NOT NULL,text TEXT NOT NULL,model TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS checkpoints(id TEXT PRIMARY KEY,media_id TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(cue_id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '');
      CREATE INDEX IF NOT EXISTS cue_media_time ON cues(media_id,start_ms);
      CREATE INDEX IF NOT EXISTS translation_cue ON translations(cue_id,status,created_at);
      CREATE INDEX IF NOT EXISTS checkpoint_media ON checkpoints(media_id);
      CREATE INDEX IF NOT EXISTS events_outbox ON events(exported);`);
    this.db.exec("UPDATE jobs SET status='pending' WHERE status='active'");
  }
  setting(key,fallback) {const row=this.db.prepare('SELECT value FROM settings WHERE key=?').get(key);return row?JSON.parse(row.value):fallback;}
  setSetting(key,value) {this.db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value));}
  emit(type,mediaId,data) {const event={version:1,id:randomUUID(),type,mediaId,deviceId:this.deviceId,createdAt:new Date().toISOString(),data};this.ingest([event],false);return event;}
  ingest(events,imported=true) {
    if(!Array.isArray(events)||events.length>30000)throw new Error('记录包大小无效');
    this.db.exec('BEGIN IMMEDIATE');let count=0;
    try {
      for(const e of events) {
        this.validate(e);
        const previous=this.db.prepare('SELECT body FROM events WHERE id=?').get(e.id);
        if(previous){if(digest(JSON.parse(previous.body))!==digest(e))throw new Error('记录 ID 冲突，已保留原记录');continue;}
        this.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?)').run(e.id,e.mediaId,e.deviceId,e.type,JSON.stringify(e),Number(imported));
        this.project(e);count++;
      }
      this.db.exec('COMMIT');return count;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  validate(e) {
    if(e?.version!==1||!TYPES.has(e.type)||!ID.test(e.id)||!ID.test(e.mediaId)||!ID.test(e.deviceId)||!e.data||typeof e.createdAt!=='string'||!Number.isFinite(Date.parse(e.createdAt)))throw new Error('不支持或损坏的记录格式');
    const d=e.data, number=v=>Number.isSafeInteger(v)&&v>=0;
    if(e.type==='media'&&(!f1URL(d.url)||typeof d.title!=='string'||d.title.length>400||!['vod','live','unknown'].includes(d.kind)))throw new Error('场次资料无效');
    if(e.type==='cue'&&(!ID.test(d.id)||!ID.test(d.recordingId)||typeof d.trackId!=='string'||typeof d.en!=='string'||!d.en.trim()||d.en.length>4000||!number(d.startMs)||d.timebase!=='f1tv-content-ms'||!Array.isArray(d.previous)||d.previous.some(t=>typeof t!=='string'||t.length>4000)))throw new Error('字幕记录无效');
    if(e.type==='cueEnd'&&(!ID.test(d.cueId)||!number(d.endMs)||!number(d.revision)||typeof d.reason!=='string'))throw new Error('字幕结束时间无效');
    if(e.type==='translation'&&(!ID.test(d.cueId)||typeof d.text!=='string'||d.text.length>12000||typeof d.model!=='string'||!['complete','failed'].includes(d.status)))throw new Error('翻译记录无效');
    if(e.type==='translation'&&d.natural){if(!Array.isArray(d.naturalBlocks))throw new Error('自然字幕档案无效');if(d.naturalBlocks.length){const blocks=cleanNaturalBlocks(d.naturalBlocks);if(blocks.map(b=>b.text).join('')!==d.text)throw new Error('自然字幕档案全文不完整');}else if(d.text)throw new Error('自然字幕片段缺失');}
    if(e.type==='progress'&&(!number(d.positionMs)||d.timebase!=='f1tv-content-ms'||!Array.isArray(d.parents)||d.parents.some(id=>!ID.test(id))))throw new Error('进度无效');
    if(e.type==='recording'&&(!ID.test(d.id)||typeof d.startedAt!=='string'))throw new Error('观看记录无效');
    if(e.type==='rename'&&(typeof d.title!=='string'||!d.title.trim()||d.title.length>400))throw new Error('场次名称无效');
  }
  project(e) {
    const d=e.data;
    if(e.type==='media')this.db.prepare('INSERT INTO media VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url,kind=excluded.kind,updated_at=MAX(media.updated_at,excluded.updated_at)').run(e.mediaId,d.title,d.url,d.kind,e.createdAt);
    if(e.type==='rename'||e.type==='media'){
      const renames=this.db.prepare("SELECT body FROM events WHERE media_id=? AND type='rename'").all(e.mediaId).map(r=>JSON.parse(r.body)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
      if(renames.length)this.db.prepare('UPDATE media SET title=?,updated_at=MAX(updated_at,?) WHERE id=?').run(renames.at(-1).data.title,renames.at(-1).createdAt,e.mediaId);
    }
    if(e.type==='recording')this.db.prepare('INSERT OR IGNORE INTO recordings VALUES(?,?,?,?)').run(d.id,e.mediaId,e.deviceId,d.startedAt);
    if(e.type==='cue') {
      this.db.prepare('INSERT OR IGNORE INTO cues VALUES(?,?,?,?,?,?,?,?)').run(d.id,e.mediaId,d.recordingId,d.trackId,d.startMs,d.en,JSON.stringify(d),e.createdAt);
      this.db.prepare('INSERT OR IGNORE INTO jobs(cue_id) VALUES(?)').run(d.id);
      this.db.prepare('UPDATE media SET updated_at=MAX(updated_at,?) WHERE id=?').run(e.createdAt,e.mediaId);
    }
    if(e.type==='cueEnd')this.db.prepare('INSERT INTO cue_ends VALUES(?,?,?,?) ON CONFLICT(cue_id) DO UPDATE SET end_ms=excluded.end_ms,revision=excluded.revision,reason=excluded.reason WHERE excluded.revision>cue_ends.revision').run(d.cueId,d.endMs,d.revision,d.reason);
    if(e.type==='translation') {
      this.db.prepare('INSERT INTO translations VALUES(?,?,?,?,?,?,?)').run(e.id,d.cueId,d.text,d.model,d.status,JSON.stringify(d),e.createdAt);
      if(d.status==='complete')this.db.prepare("UPDATE jobs SET status='complete',error='' WHERE cue_id=?").run(d.cueId);
    }
    if(e.type==='progress')this.db.prepare('INSERT INTO checkpoints VALUES(?,?,?)').run(e.id,e.mediaId,JSON.stringify(e));
  }
  mediaList(query='') {
    const rows=this.db.prepare(`SELECT m.*,(SELECT count(*) FROM cues c WHERE c.media_id=m.id) AS total,
      (SELECT count(*) FROM cues c WHERE c.media_id=m.id AND EXISTS(SELECT 1 FROM translations t WHERE t.cue_id=c.id AND t.status='complete')) AS translated,
      (SELECT count(*) FROM recordings r WHERE r.media_id=m.id) AS visits FROM media m ORDER BY updated_at DESC`).all();
    return rows.filter(m=>!query||m.title.toLowerCase().includes(query.toLowerCase())||this.cues(m.id,query,1).length>0).map(m=>({...m,progress:this.progressHeads(m.id)}));
  }
  cues(mediaId,query='',limit=0) {
    const rows=this.db.prepare(`SELECT c.*,ce.end_ms,t.text AS zh,t.model,t.status,t.body AS translation_body FROM cues c
      LEFT JOIN cue_ends ce ON ce.cue_id=c.id LEFT JOIN translations t ON t.id=(SELECT id FROM translations WHERE cue_id=c.id ORDER BY (status='complete') DESC,created_at DESC,id DESC LIMIT 1)
      WHERE c.media_id=? ORDER BY c.start_ms,c.received_at,c.id`).all(mediaId);
    const out=rows.filter(r=>!query||(r.en+' '+(r.zh||'')).toLowerCase().includes(query.toLowerCase())).map(r=>{const translation=r.translation_body?JSON.parse(r.translation_body):{};return {...JSON.parse(r.body),mediaId:r.media_id,endMs:r.end_ms,zh:r.zh||'',runs:cleanRuns(r.zh||'',translation.runs),profile:translation.profile||null,model:r.model,status:r.status||'pending',receivedAt:r.received_at,sourceCueId:translation.sourceCueId,...(translation.natural?{natural:true,naturalBlocks:translation.naturalBlocks||[]}: {})};});
    return limit?out.slice(-limit):out;
  }
  progressHeads(mediaId) {
    const events=this.db.prepare('SELECT body FROM checkpoints WHERE media_id=?').all(mediaId).map(r=>JSON.parse(r.body));
    const parents=new Set(events.flatMap(e=>e.data.parents));return events.filter(e=>!parents.has(e.id)).map(e=>({id:e.id,deviceId:e.deviceId,createdAt:e.createdAt,...e.data}));
  }
  saveProgress(mediaId,positionMs,recordingId,parentId) {
    const heads=parentId?[]:this.progressHeads(mediaId),parents=parentId?[parentId]:heads.length===1?[heads[0].id]:[];
    const previous=parents.length===1?this.db.prepare('SELECT body FROM checkpoints WHERE id=? AND media_id=?').get(parents[0],mediaId):null;
    if(previous){const e=JSON.parse(previous.body);if(e.deviceId===this.deviceId&&e.data.recordingId===recordingId&&e.data.positionMs===Math.max(0,Math.round(positionMs)))return e;}
    return this.emit('progress',mediaId,{positionMs:Math.max(0,Math.round(positionMs)),recordingId,timebase:'f1tv-content-ms',parents});
  }
  pending({realtime=false,mediaId,recordingId}={}) {
    return this.db.prepare(`SELECT c.*,j.attempts FROM jobs j JOIN cues c ON c.id=j.cue_id WHERE j.status='pending' AND j.retry_at<=? AND j.attempts<3
      AND NOT EXISTS(SELECT 1 FROM translations t WHERE t.cue_id=c.id AND t.status='complete')
      ${realtime?'AND c.media_id=? AND c.recording_id=? AND c.received_at>=?':mediaId?'AND c.media_id=?':''} ORDER BY c.received_at ${realtime?'DESC':'ASC'} LIMIT 1`).get(...(realtime?[Date.now(),mediaId,recordingId,new Date(Date.now()-8000).toISOString()]:mediaId?[Date.now(),mediaId]:[Date.now()]));
  }
  jobStart(id){this.db.prepare("UPDATE jobs SET status='active',attempts=attempts+1 WHERE cue_id=?").run(id);}
  jobFailure(id,error,retryAt){this.db.prepare("UPDATE jobs SET status='pending',error=?,retry_at=? WHERE cue_id=?").run(error,retryAt,id);}
  retry(){this.db.exec("UPDATE jobs SET attempts=0,retry_at=0,status='pending',error='' WHERE status!='complete'");}
  stats(){return {...this.db.prepare('SELECT count(*) AS events,SUM(exported=0) AS unpublished FROM events').get(),...this.db.prepare("SELECT count(*) AS captions, SUM(EXISTS(SELECT 1 FROM translations t WHERE t.cue_id=c.id AND t.status='complete')) AS translated FROM cues c").get()};}
  outbox(){return firstChunk(this.db.prepare('SELECT body FROM events WHERE exported=0 ORDER BY rowid LIMIT 10000').all().map(r=>JSON.parse(r.body)));}
  markPublished(events){this.db.exec('BEGIN');try{const q=this.db.prepare('UPDATE events SET exported=1 WHERE id=?');for(const e of events)q.run(e.id);this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}}
  close(){closeBundleReaders(this.db);this.db.close();}
}
export class ArchiveSync {
  constructor(archive,folder){this.archive=archive;this.folder=folder;this.seen=new Set();this.reader=new BundleReader(archive.db,'records');this.publishing=null;this.scanning=null;this.status={state:folder?'local':'unconfigured',publishedAt:null,error:'',imported:0};}
  async publish(){if(this.publishing)return this.publishing;this.publishing=this.publishInner().finally(()=>{this.publishing=null;});return this.publishing;}
  async publishInner(){
    if(!this.folder)return;
    try {
      let events,wrote=false;while((events=this.archive.outbox()).length){const id=randomUUID(),body={format:'videolivetrans-archive',version:1,id,events};await atomicJSON(join(this.folder,'records',this.archive.deviceId,id+'.json'),{...body,sha256:digest(body)});this.archive.markPublished(events);wrote=true;}
      if(wrote)this.status={...this.status,state:'published',publishedAt:new Date().toISOString(),error:''};
    }catch(error){this.status={...this.status,state:'error',error:error.message};throw error;}
  }
  async scan(options={}){if(this.scanning)return this.scanning;this.scanning=this.scanInner(options).finally(()=>{this.scanning=null;});return this.scanning;}
  async scanInner(options){
    if(!this.folder)return 0;let imported=0;const errors=[];
    try {
      await this.reader.scan(this.folder,text=>{const {sha256,...body}=JSON.parse(text);if(body.format!=='videolivetrans-archive'||body.version!==1||digest(body)!==sha256)throw new Error('记录包版本或校验失败');imported+=this.archive.ingest(body.events);},options);
      this.status={...this.status,imported:this.status.imported+imported,error:errors.slice(0,3).join('；')};return imported;
    }catch(e){this.status={...this.status,state:'error',error:e.message};throw e;}
  }
}
const time=ms=>{const n=Math.max(0,Math.round(ms));return [Math.floor(n/3600000),Math.floor(n/60000)%60,Math.floor(n/1000)%60].map(v=>String(v).padStart(2,'0')).join(':')+','+String(n%1000).padStart(3,'0');};
export function readingCues(cues){
  const sorted=cues.filter(c=>Number.isFinite(c.endMs)&&c.endMs>c.startMs).sort((a,b)=>a.startMs-b.startMs||a.receivedAt.localeCompare(b.receivedAt));const out=[];
  for(const c of sorted){const same=out.findLast(p=>p.trackId===c.trackId&&(c.natural||p.natural?p.id===c.id:p.en===c.en)&&p.endMs>=c.startMs&&p.startMs<=c.endMs);if(same){same.endMs=Math.max(same.endMs,c.endMs);if(!same.zh&&c.zh){same.zh=c.zh;same.model=c.model;same.runs=c.runs;same.profile=c.profile;}}else out.push({...c});}return out;
}
export function exportTranscript(media,cues,format,flags=[],sourceCues=null){
  if(format==='json')return JSON.stringify({format:'videolivetrans-transcript',version:1,media,cues,flags,...(sourceCues?{sourceCues}:{}),timing:'F1 TV content milliseconds; semantic timings belong to independently timed Chinese blocks; sourceCues retain original English observations.'},null,2);
  if(format==='txt')return `${media.title}\n播放时间 · 英文 / 中文（优先源字幕时间）\n\n`+cues.map(c=>`[${time(c.startMs)}]\n${c.en}\n${c.zh?renderedText(c.zh,c.runs):'（待翻译）'}`).join('\n\n')+(flags.length?'\n\n时刻标记\n'+flags.map(f=>`[${time(f.positionMs)}] ${f.en}`).join('\n'):'');
  if(!['srt-zh','srt-bilingual'].includes(format))throw new Error('不支持的导出格式');
  return readingCues(cues).map((c,i)=>`${i+1}\n${time(c.startMs)} --> ${time(c.endMs)}\n${c.zh?renderedText(c.zh,c.runs):'（待翻译）'}${format==='srt-bilingual'?'\n'+c.en:''}\n`).join('\n');
}
