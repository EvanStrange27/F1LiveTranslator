import {readdir,readFile,stat,realpath,mkdir,copyFile,unlink} from 'node:fs/promises';
import {join,resolve,relative,dirname,basename} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {atomicJSON,digest} from './files.mjs';
import {firstChunk,pathWithin} from './sync-files.mjs';
import {Archive} from './archive.mjs';
import {SubtitleCache} from './subtitle-cache.mjs';
import {Annotations} from './annotations.mjs';

const formats={records:['videolivetrans-archive','events',10000],subtitles:['f1livetranslator-subtitles','records',500],annotations:['f1livetranslator-annotations','events',500]};
const hash=text=>createHash('sha256').update(text).digest('hex');
const invalidEmptyCache=r=>r.kind==='translation'&&r.result?.segments?.some(s=>s.runs?.some(p=>p?.text===''));

// A new backup directory may sit below an existing Windows short-path alias.
async function resolveBackupPath(path) {
  try {
    return await realpath(path);
  } catch (error) {
    const parent = dirname(path);
    if (error.code !== 'ENOENT' || parent === path) throw error;
    return join(await resolveBackupPath(parent), basename(path));
  }
}

// Compaction keeps the v1 protocols and event identities, including deletion
// tombstones and progress parents. No shared mutable database enters iCloud.
export async function compactSyncFolder({folder,backupFolder,deviceId,minFiles=64,minAgeMs=120000,maxSourceBytes=64*1024}){
 if(!folder||!/^[A-Za-z0-9:_-]{1,150}$/.test(deviceId))throw new Error('同步整理路径或设备无效');
 const root=await realpath(folder),backup=await resolveBackupPath(resolve(backupFolder));
 if(!relative(root,backup)||pathWithin(root,backup))throw new Error('整理备份必须位于同步目录以外');
 const report={version:1,startedAt:new Date().toISOString(),root,backup,oldFiles:0,newFiles:0,removedFiles:0,invalidCacheEntries:0,namespaces:[],errors:[]};
 await mkdir(backup,{recursive:true});const scratch=new Archive(':memory:'),cache=new SubtitleCache(scratch),annotations=new Annotations(scratch);
 try{
  for(const [namespace,[format,field,maxItems]] of Object.entries(formats)){
   const directory=join(root,namespace,deviceId);let names;try{names=await readdir(directory);}catch(e){if(e.code==='ENOENT')continue;throw e;}
   const files=[];
   for(const name of names.sort()){
    if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;const path=join(directory,name),info=await stat(path);
    if(info.size>maxSourceBytes||(minAgeMs>0&&Date.now()-info.mtimeMs<minAgeMs))continue;
    const resolved=await realpath(path);if(!pathWithin(root,resolved))throw new Error('同步整理文件越过目录边界');
    const raw=await readFile(path,'utf8'),{sha256,...body}=JSON.parse(raw);
    if(body.format!==format||body.version!==1||digest(body)!==sha256||!Array.isArray(body[field]))throw new Error('同步整理遇到损坏或未知格式，原文件保留');
    files.push({path,raw,hash:hash(raw),records:body[field]});
   }
   if(files.length<minFiles)continue;
   const records=new Map();let invalid=0;
   for(const file of files)for(const record of file.records){
    if(namespace==='subtitles'){
     if(invalidEmptyCache(record)){invalid++;continue;}
     if(record.kind==='source'){const [source]=cache.putSources(record.mediaId,record.trackId,[record],true),key='source:'+source.id,prior=records.get(key);if(!prior||record.verified&&!prior.verified)records.set(key,record);}
     else if(record.kind==='translation'){cache.put(record.key,record.result,true);const key='translation:'+record.key;if(!records.has(key))records.set(key,record);}
     else throw new Error('未知预读缓存记录，保留原文件');
    }else{
     if(namespace==='records')scratch.validate(record);else annotations.validate(record);
     const prior=records.get(record.id);if(prior&&digest(prior)!==digest(record))throw new Error('记录冲突，保留原文件');records.set(record.id,record);
    }
   }
   const expected=[...records.values()],pending=[...expected],packs=[];
   while(pending.length){const items=firstChunk(pending,{maxItems}),id=randomUUID(),body={format,version:1,id,[field]:items};packs.push({path:join(directory,id+'.json'),value:{...body,sha256:digest(body)}});pending.splice(0,items.length);}
   if(packs.length>=files.length&&!invalid)continue;
   // Backup every original byte before publishing or removing anything.
   for(const file of files){const dest=join(backup,relative(root,file.path));await mkdir(dirname(dest),{recursive:true});await copyFile(file.path,dest);if(hash(await readFile(dest,'utf8'))!==file.hash)throw new Error('同步整理备份校验失败');}
   for(const pack of packs)await atomicJSON(pack.path,pack.value);
   const readBack=[];
   for(const pack of packs){const {sha256,...body}=JSON.parse(await readFile(pack.path,'utf8'));if(digest(body)!==sha256)throw new Error('同步整理新包校验失败');readBack.push(...body[field]);}
   if(digest(readBack)!==digest(expected))throw new Error('同步整理内容校验失败');
   // Check the complete original set again before the first deletion. Another
   // client changing a file aborts cleanup, leaving both copies safely present.
   for(const file of files)if(hash(await readFile(file.path,'utf8'))!==file.hash)throw new Error('整理期间同步文件发生变化，已保留原文件');
   const entry={namespace,oldFiles:files.length,newFiles:packs.length,records:expected.length,invalidCacheEntries:invalid,removed:[]};report.namespaces.push(entry);report.oldFiles+=files.length;report.newFiles+=packs.length;report.invalidCacheEntries+=invalid;
   await atomicJSON(join(backup,'manifest.json'),report);
   for(const file of files){if(!pathWithin(root,await realpath(file.path)))throw new Error('清理路径越过同步目录');if(hash(await readFile(file.path,'utf8'))!==file.hash)throw new Error('清理前同步文件发生变化，保留原文件');await unlink(file.path);entry.removed.push(relative(root,file.path));report.removedFiles++;}
   await atomicJSON(join(backup,'manifest.json'),report);
  }
  report.finishedAt=new Date().toISOString();await atomicJSON(join(backup,'manifest.json'),report);return report;
 }finally{scratch.close();}
}
