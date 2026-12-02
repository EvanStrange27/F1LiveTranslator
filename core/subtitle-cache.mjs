import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {atomicJSON,digest} from './files.mjs';
import {PROMPT_VERSION} from './models.mjs';
import {cleanRuns} from './rich-text.mjs';
import {BundleReader,firstChunk} from './sync-files.mjs';
import {cleanNaturalBlocks} from './natural-subtitles.mjs';

export const sourceId=(mediaId,trackId,cue)=>digest({mediaId,trackId,startMs:cue.startMs,endMs:cue.endMs,en:cue.en});
export const translationKey=(input,model,config)=>digest({input,model,prompt:PROMPT_VERSION,...(config?{config}:{})});
// Early 0.4 responses could contain empty name parts. They passed segment-level
// validation but permanently cached translations with the driver names missing.
const emptyParts=result=>result.segments?.some(s=>s.runs?.some(r=>r?.text===''))===true;
export class SubtitleCache {
  constructor(archive){
    this.archive=archive;this.db=archive.db;this.seen=new Set();this.revision=0;this.reader=new BundleReader(this.db,'subtitles');
    this.db.exec(`CREATE TABLE IF NOT EXISTS subtitle_sources(id TEXT PRIMARY KEY,media_id TEXT NOT NULL,track_id TEXT NOT NULL,start_ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,en TEXT NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS subtitle_range ON subtitle_sources(media_id,track_id,start_ms);
      CREATE TABLE IF NOT EXISTS subtitle_results(key TEXT PRIMARY KEY,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS subtitle_outbox(id TEXT PRIMARY KEY,body TEXT NOT NULL);`);
  }
  putSources(mediaId,trackId,cues,imported=false){
    if(!/^\d+$/.test(mediaId)||typeof trackId!=='string'||trackId.length>300||!Array.isArray(cues)||cues.length>500)throw new Error('预读字幕格式无效');
    const rows=cues.map(c=>{if(!Number.isSafeInteger(c.startMs)||!Number.isSafeInteger(c.endMs)||c.startMs<0||c.endMs<=c.startMs||typeof c.en!=='string'||!c.en.trim()||c.en.length>1200)throw new Error('预读字幕时间或文本无效');return{id:sourceId(mediaId,trackId,c),mediaId,trackId,startMs:c.startMs,endMs:c.endMs,en:c.en,verified:c.verified===true};});
    this.transaction(()=>{for(const c of rows){const existing=this.db.prepare('SELECT body FROM subtitle_sources WHERE id=?').get(c.id);if(existing){if(!c.verified||JSON.parse(existing.body).verified)continue;this.db.prepare('UPDATE subtitle_sources SET body=? WHERE id=?').run(JSON.stringify(c),c.id);}else this.db.prepare('INSERT INTO subtitle_sources VALUES(?,?,?,?,?,?,?)').run(c.id,mediaId,trackId,c.startMs,c.endMs,c.en,JSON.stringify(c));if(!imported)this.enqueue({kind:'source',...c});}});
    this.revision++;return rows;
  }
  enqueue(record){this.db.prepare('INSERT INTO subtitle_outbox VALUES(?,?)').run(randomUUID(),JSON.stringify(record));}
  transaction(fn){this.db.exec('SAVEPOINT subtitle_cache');try{const result=fn();this.db.exec('RELEASE subtitle_cache');return result;}catch(e){this.db.exec('ROLLBACK TO subtitle_cache; RELEASE subtitle_cache');throw e;}}
  range(mediaId,trackId,start,end){return this.db.prepare('SELECT body FROM subtitle_sources WHERE media_id=? AND track_id=? AND end_ms>? AND start_ms<? ORDER BY start_ms,end_ms,id').all(mediaId,trackId,start,end).map(r=>JSON.parse(r.body));}
  input(cue){return{text:cue.en,previous:this.db.prepare('SELECT en FROM subtitle_sources WHERE media_id=? AND track_id=? AND start_ms<? ORDER BY start_ms DESC LIMIT 2').all(cue.mediaId,cue.trackId,cue.startMs).reverse().map(r=>r.en)};}
  get(key){const row=this.db.prepare('SELECT body FROM subtitle_results WHERE key=?').get(key);if(!row)return null;const result=JSON.parse(row.body);return emptyParts(result)?null:result;}
  put(key,result,imported=false){
    if(!/^[a-f0-9]{64}$/.test(key)||typeof result?.text!=='string'||!result.text.trim()||result.text.length>12000||typeof result.model!=='string')throw new Error('预译结果无效');
    if(result.layout==='natural'){const blocks=cleanNaturalBlocks(result.blocks);if(blocks.map(b=>b.text).join('')!==result.text)throw new Error('自然字幕全文不完整');result={...result,blocks};}
    if(result.segments!==undefined){if(!Array.isArray(result.segments)||!result.segments.length||result.segments.length>12||result.segments.some(s=>!s||typeof s.cueId!=='string'||!/^[A-Za-z0-9:_-]{1,150}$/.test(s.cueId)||typeof s.text!=='string'||!s.text.trim())||new Set(result.segments.map(s=>s.cueId)).size!==result.segments.length||result.segments.map(s=>s.text).join('').replace(/\s/g,'')!==result.text.replace(/\s/g,''))throw new Error('预译分段无效');result={...result,text:result.segments.map(s=>s.text).join(''),segments:result.segments.map(s=>({...s,runs:cleanRuns(s.text,s.runs)}))};}
    if(emptyParts(result)){if(imported)return;throw new Error('预译包含空文字片段');}
    // First valid translation wins. Only a known invalid legacy result may be
    // replaced; immutable sync bundles can arrive in either order.
    this.transaction(()=>{const row=this.db.prepare('SELECT body FROM subtitle_results WHERE key=?').get(key);if(row&&!emptyParts(JSON.parse(row.body)))return;this.db.prepare('INSERT INTO subtitle_results VALUES(?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body').run(key,JSON.stringify(result));if(!imported)this.enqueue({kind:'translation',key,result});});
  }
  match(mediaId,trackId,observed){return this.range(mediaId,trackId,observed.startMs-1500,observed.startMs+1500).filter(c=>c.en===observed.en).sort((a,b)=>Math.abs(a.startMs-observed.startMs)-Math.abs(b.startMs-observed.startMs))[0];}
  async publish(folder){if(!folder)return;if(this.publishing)return this.publishing;this.publishing=this.publishInner(folder).finally(()=>{this.publishing=null;});return this.publishing;}
  async publishInner(folder){let rows;while((rows=firstChunk(this.db.prepare('SELECT * FROM subtitle_outbox LIMIT 500').all())).length){const id=randomUUID(),body={format:'f1livetranslator-subtitles',version:1,id,records:rows.map(r=>JSON.parse(r.body))};await atomicJSON(join(folder,'subtitles',this.archive.deviceId,id+'.json'),{...body,sha256:digest(body)});this.db.exec('BEGIN');try{for(const r of rows)this.db.prepare('DELETE FROM subtitle_outbox WHERE id=?').run(r.id);this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}}}
  async scan(folder,options={}){if(!folder)return;if(this.scanning)return this.scanning;this.scanning=this.scanInner(folder,options).finally(()=>{this.scanning=null;});return this.scanning;}
  async scanInner(folder,options){
    await this.reader.scan(folder,raw=>{
      if(raw.length>8*1024*1024)throw new Error('预读缓存过大');const {sha256,...body}=JSON.parse(raw);
      if(body.format!=='f1livetranslator-subtitles'||body.version!==1||digest(body)!==sha256||!Array.isArray(body.records)||body.records.length>500)throw new Error('预读缓存校验失败');
      this.transaction(()=>{for(const r of body.records){if(r.kind==='source')this.putSources(r.mediaId,r.trackId,[r],true);else if(r.kind==='translation')this.put(r.key,r.result,true);else throw new Error('未知预读缓存记录');}});
    },options);
  }
  republishAll(){for(const r of this.db.prepare('SELECT body FROM subtitle_sources').all())this.enqueue({kind:'source',...JSON.parse(r.body)});for(const r of this.db.prepare('SELECT * FROM subtitle_results').all())this.enqueue({kind:'translation',key:r.key,result:JSON.parse(r.body)});this.seen.clear();}
}
