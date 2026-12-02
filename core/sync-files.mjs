import {watch} from 'node:fs';
import {readdir,readFile,stat} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';

export const SYNC_CHUNK_BYTES=256*1024;
const readers=new WeakMap();
export function closeBundleReaders(db){for(const reader of readers.get(db)||[])reader.close();readers.delete(db);}
export function firstChunk(items,{maxBytes=SYNC_CHUNK_BYTES,maxItems=10000}={}){
 const out=[];let bytes=0;
 for(const item of items){const size=Buffer.byteLength(JSON.stringify(item),'utf8');if(out.length&&(bytes+size>maxBytes||out.length>=maxItems))break;out.push(item);bytes+=size;}return out;
}

// Durable import receipts survive restarts. A file watcher reduces directory
// enumeration; periodic reconciliation covers missed notifications/cloud moves.
export class BundleReader{
 constructor(db,namespace){this.db=db;this.namespace=namespace;this.root='';this.watcher=null;this.dirty=true;this.lastScan=0;this.readCount=0;this.db.exec('CREATE TABLE IF NOT EXISTS sync_imports(path TEXT PRIMARY KEY,size INTEGER NOT NULL,mtime REAL NOT NULL)');if(!readers.has(db))readers.set(db,new Set());readers.get(db).add(this);}
 close(){this.watcher?.close();this.watcher=null;}
 invalidate(){this.dirty=true;}
 async scan(folder,consume,{force=false}={}){
  const root=resolve(folder,this.namespace);
  if(this.root!==root){this.close();this.root=root;this.dirty=true;this.lastScan=0;}
  if(!this.watcher){try{this.watcher=watch(root,{recursive:true,persistent:false},()=>{this.dirty=true;});this.watcher.unref();this.watcher.on('error',()=>{this.close();this.dirty=true;});}catch(e){if(e.code!=='ENOENT')this.dirty=true;}}
  if(!force&&!this.dirty&&Date.now()-this.lastScan<60000)return 0;
  this.dirty=false;this.lastScan=Date.now();let dirs;try{dirs=await readdir(root,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return 0;throw e;}
  let read=0;const errors=[];
  for(const dir of dirs.filter(d=>d.isDirectory()&&/^[A-Za-z0-9:_-]{1,150}$/.test(d.name))){
   for(const name of await readdir(join(root,dir.name))){
    if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;try{const path=join(root,dir.name,name),info=await stat(path),prior=this.db.prepare('SELECT size,mtime FROM sync_imports WHERE path=?').get(path);
    if(prior&&prior.size===info.size&&prior.mtime===info.mtimeMs)continue;
    if(info.size>32*1024*1024)throw new Error('同步包过大');
    const text=await readFile(path,'utf8');await consume(text,name);read++;this.readCount++;
    const after=await stat(path);if(after.size===info.size&&after.mtimeMs===info.mtimeMs)this.db.prepare('INSERT INTO sync_imports VALUES(?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size,mtime=excluded.mtime').run(path,info.size,info.mtimeMs);else this.dirty=true;
    }catch(e){this.dirty=true;if(e.code!=='ENOENT')errors.push(e);}
   }
  }if(errors.length)throw new AggregateError(errors,errors.slice(0,3).map(e=>e.message).join('；'));return read;
 }
}

export function pathWithin(root,path){const rel=relative(resolve(root),resolve(path));return !!rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..\\')&&!rel.startsWith('../');}
