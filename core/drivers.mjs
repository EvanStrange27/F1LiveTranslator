import {readFileSync} from 'node:fs';
import {cleanRuns} from './rich-text.mjs';
export const DRIVER_CATALOG=JSON.parse(readFileSync(new URL('./data/drivers.json',import.meta.url),'utf8'));
export const DRIVER_ANNOTATION_VERSION='explicit-driver-names-v2';
const normalize=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g,' ').trim();
const aliases={'great-britain':['british','silverstone'],'united-states':['united states','united states gp','austin','美国'],'brazil':['brazilian','sao paulo','巴西'],'mexico':['mexican','mexico city','墨西哥'],'emilia-romagna':['imola','伊莫拉'],'abu-dhabi':['abu dhabi','阿布扎比'],'saudi-arabia':['saudi arabian','jeddah','沙特'],'australia':['australian','澳大利亚'],'china':['chinese','中国'],'japan':['japanese','日本'],'spain':['spanish','西班牙'],'austria':['austrian','奥地利'],'hungary':['hungarian','匈牙利'],'belgium':['belgian','比利时'],'netherlands':['dutch','荷兰'],'italy':['italian','monza','意大利'],'singapore':['新加坡'],'bahrain':['巴林'],'canada':['canadian','加拿大'],'monaco':['摩纳哥'],'azerbaijan':['baku','阿塞拜疆'],'las-vegas':['las vegas','拉斯维加斯'],'qatar':['卡塔尔'],'miami':['迈阿密']};
export function mediaProfile(title='',override=null){
 const match=String(title).match(/\b(20\d{2})\b/),candidate=override?.season??(match?Number(match[1]):null),year=DRIVER_CATALOG.seasons.find(y=>y.year===candidate),season=year?.year??null,text=normalize(title);
 const eventId=override?.season?override.eventId:year?.events.find(e=>[e.name,e.id.replace(/-/g,' '),...(aliases[e.id]||[])].some(a=>text.includes(normalize(a))))?.id??null;
 return {season,eventId:year?.events.some(e=>e.id===eventId)?eventId:null,catalogRevision:DRIVER_CATALOG.revision,manual:!!override?.season};
}
export function resolveDriver(driverId,profile){
 const driver=DRIVER_CATALOG.drivers[driverId],season=DRIVER_CATALOG.seasons.find(y=>y.year===profile?.season);if(!driver||!season)return null;
 const event=season.events.find(e=>e.id===profile.eventId),exact=event?.entries.find(e=>e.driverId===driverId);
 const variants=new Map(season.events.flatMap(e=>e.entries).filter(e=>e.driverId===driverId).map(e=>[e.teamId+':'+e.number,e]));
 const entry=event?exact:(variants.size===1?[...variants.values()][0]:null);if(!entry)return null;
 const team=DRIVER_CATALOG.teams[entry.teamId];return {id:driverId,nameZh:driver.nameZh,shortZh:driver.shortZh,number:entry.number,teamId:team.id,teamName:team.nameZh,color:team.color,season:profile.season,eventId:profile.eventId,catalogRevision:DRIVER_CATALOG.revision};
}
const glossaryCache=new Map();
export function driverGlossary(profile){const key=JSON.stringify([profile.season,profile.eventId]);if(!glossaryCache.has(key))glossaryCache.set(key,Object.values(DRIVER_CATALOG.drivers).sort((a,b)=>a.id.localeCompare(b.id)).filter(d=>resolveDriver(d.id,profile)).map(d=>({id:d.id,nameEn:d.nameEn,nameZh:d.nameZh,shortZh:d.shortZh,aliases:[...new Set([...d.aliases,d.nameZh.split('·')[0]])]})));return glossaryCache.get(key);}
function mentioned(text,drivers){const normalized=' '+normalize(text)+' ';return drivers.filter(d=>{
 // A relative's full name is not evidence for the driver sharing that surname.
 if(d.id==='max-verstappen'&&/\bjos\s+verstappen\b/i.test(text))return false;
 if(d.id==='charles-leclerc'&&/\barthur\s+leclerc\b/i.test(text))return false;
 if(d.id==='lewis-hamilton'&&/\b(anthony|nicolas)\s+hamilton\b/i.test(text))return false;
 if(d.id==='kimi-antonelli'&&/\braikkonen\b/i.test(normalize(text)))return false;
 return d.aliases.some(a=>{const n=normalize(a);return n.length>=3&&(normalized.includes(' '+n+' ')||/[\u3400-\u9fff]/.test(n)&&normalized.includes(n));});
}).map(d=>d.id);}
const pronoun=/^(?:他|她|我|你|您)(?:的|自己|自己(?:的)?)?$/;
const explicitNameCache=new Map(),escapePattern=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// Names can be recovered without a model decision when BOTH the current source
// and the translated name identify the same driver. Never infer pronouns here.
export function annotateDriverNames(en,text,runs,profile){
 const original=cleanRuns(text,runs);if(typeof en!=='string'||!en||typeof text!=='string'||!text||!profile?.season)return original;
 const key=JSON.stringify([en,text,original,profile.season,profile.eventId]);if(explicitNameCache.has(key))return explicitNameCache.get(key);
 const drivers=driverGlossary(profile),named=new Set(mentioned(en,drivers));
 const source=' '+normalize(en)+' ',candidates=[];
 for(const d of drivers){
  if(!named.has(d.id))continue;
  const surname=d.id==='zhou-guanyu'?'Zhou':d.nameEn.split(' ').at(-1);
  const strong=[d.nameEn,surname,...d.aliases.filter(a=>/[a-z]/i.test(a)&&normalize(a).includes(' '))];
  if(!strong.some(a=>source.includes(' '+normalize(a)+' ')))continue;
  const firstName=d.nameZh.includes('·')?d.nameZh.split('·')[0]:null;
  const names=[...new Set([d.nameZh,d.shortZh,...d.aliases.filter(a=>/[\u3400-\u9fff]/.test(a)&&a!==firstName)])];
  const driver=resolveDriver(d.id,profile);if(!driver)continue;
  for(const name of names)candidates.push({driver,pattern:new RegExp(escapePattern(name).replace(/[·・•]/g,'[·・•\\s]*'),'gu')});
 }
 const merged=[];for(const r of original.length?original:[{text}]){if(!r.driver&&!merged.at(-1)?.driver&&merged.length)merged.at(-1).text+=r.text;else merged.push({...r});}
 const output=merged.flatMap(r=>{
  if(r.driver||!candidates.length)return [r];const matches=[];
  for(const c of candidates)for(const m of r.text.matchAll(c.pattern)){
   // A surname inside an unrecognized full name (e.g. 约斯·维斯塔潘)
   // is not the active driver, even if that driver also appears in the source.
   if(m.index>0&&/[·・•]/.test(r.text[m.index-1]))continue;
   matches.push({start:m.index,end:m.index+m[0].length,text:m[0],driver:c.driver});
  }
  matches.sort((a,b)=>a.start-b.start||b.end-a.end);const out=[];let at=0;
  for(const m of matches){if(m.start<at)continue;if(new Set(matches.filter(x=>x.start===m.start&&x.end===m.end).map(x=>x.driver.id)).size!==1)continue;if(m.start>at)out.push({text:r.text.slice(at,m.start)});out.push({text:m.text,driver:m.driver});at=m.end;}
  if(at<r.text.length)out.push({text:r.text.slice(at)});return out.length?out:[r];
 });
 explicitNameCache.set(key,output);if(explicitNameCache.size>2000)explicitNameCache.delete(explicitNameCache.keys().next().value);return output;
}
export function annotateParts(parts,cueIndex,input){
 const eligible=[...(input.previous||[]),...input.cues.slice(0,cueIndex+1)];
 return annotateEvidence(parts,eligible,input.cues[cueIndex].en,eligible,input);
}
export function annotateNaturalParts(parts,block,input){
 const named=input.cues.filter(c=>block.sourceCueIds.includes(c.id)),eligible=[...(input.previous||[]),...input.cues.filter(c=>c.startMs<=block.startMs)];
 return annotateEvidence(parts,eligible,named.map(c=>c.en).join(' '),[...eligible,...named],input);
}
function annotateEvidence(parts,eligible,nameText,nameEvidence,input){
 const runs=parts.map(p=>{
  const plain={text:p.text};if(!p.driverId)return plain;
  const driver=resolveDriver(p.driverId,input.profile),glossary=input.drivers||[];if(!driver||!glossary.some(d=>d.id===p.driverId)||!Array.isArray(p.evidenceCueIds)||!p.evidenceCueIds.length)return plain;
  const byId=new Map((pronoun.test(p.text)?eligible:nameEvidence).map(c=>[c.id,c]));
  if(p.evidenceCueIds.some(id=>!byId.has(id)))return plain;
  const references=p.evidenceCueIds.map(id=>byId.get(id));if(!references.some(c=>mentioned(c.en,glossary).includes(p.driverId)))return plain;
  if(pronoun.test(p.text)){
   const latest=[...eligible].reverse().find(c=>mentioned(c.en,glossary).length);if(!latest)return plain;const candidates=mentioned(latest.en,glossary);
   if(candidates.length!==1||candidates[0]!==p.driverId||!p.evidenceCueIds.includes(latest.id))return plain;
  }else{
   const d=glossary.find(d=>d.id===p.driverId);if(!d.aliases.some(a=>normalize(a)===normalize(p.text)))return plain;
   if(!mentioned(nameText,glossary).includes(p.driverId))return plain;
  }
  return {...plain,driver};
 });
 return annotateDriverNames(nameText,parts.map(p=>p.text).join(''),runs,input.profile);
}
export {renderedText} from './rich-text.mjs';
