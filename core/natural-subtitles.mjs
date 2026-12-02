import {digest} from './files.mjs';
import {annotateNaturalParts,DRIVER_ANNOTATION_VERSION} from './drivers.mjs';
import {cleanRuns} from './rich-text.mjs';

export const NATURAL_VERSION='natural-zh-v2';
export const PHRASE_LEAD_MS=1200;
// A conservative local guard backs up the model's event anchors. These are
// subtitle-level anchors, not word/audio timestamps.
const eventPattern=/\b(?:crash(?:es|ed)?|collision|contact|spins?|spinning|spun|into the (?:wall|barrier)|puncture|penalt(?:y|ies)|penali[sz]\w*|disqualif\w*|(?:red|yellow|green|chequered) flag|safety car|virtual safety car|overtak\w*|overtook|pass(?:es|ed)|gets? (?:past|ahead)|has (?:passed|won)|takes? (?:the )?lead|out of the race|retir(?:es|ed|ement)|eliminat\w*|wins? the race|race winner|five.second|ten.second)\b/i;
const weight=text=>Math.max(1,[...text].reduce((n,c)=>n+(/[\u3400-\u9fff]/.test(c)?1:.5),0));

export function naturalResult(value,input){
 if(!Array.isArray(value.blocks)||!value.blocks.length||value.blocks.length>24)throw new Error('Invalid natural subtitle blocks');
 const byId=new Map(input.cues.map((c,i)=>[c.id,{...c,index:i}])),covered=new Set();let lastFirst=-1,lastLast=-1;
 const drafts=value.blocks.map((b,index)=>{
  if(!Array.isArray(b.sourceCueIds)||!b.sourceCueIds.length||new Set(b.sourceCueIds).size!==b.sourceCueIds.length||b.sourceCueIds.some(id=>!byId.has(id)))throw new Error('Natural subtitle source mismatch');
  const sources=b.sourceCueIds.map(id=>byId.get(id)),indices=sources.map(c=>c.index);
  if(indices.some((n,i)=>i&&n!==indices[i-1]+1)||indices[0]<lastFirst||indices.at(-1)<lastLast)throw new Error('Natural subtitle order mismatch');
  lastFirst=indices[0];lastLast=indices.at(-1);for(const id of b.sourceCueIds)covered.add(id);
  if(!b.sourceCueIds.includes(b.anchorCueId)||!Array.isArray(b.criticalCueIds)||b.criticalCueIds.some(id=>!b.sourceCueIds.includes(id)))throw new Error('Natural subtitle anchor mismatch');
  if(!Array.isArray(b.parts)||!b.parts.length||b.parts.length>100||b.parts.some(p=>typeof p?.text!=='string'||!p.text.trim()||p.text.length>4000))throw new Error('Empty natural subtitle part');
  const text=b.parts.map(p=>p.text).join('');if([...text].length>42)throw new Error('Natural subtitle exceeds 42 characters');
  const criticalCueIds=[...new Set([...b.criticalCueIds,...sources.filter(c=>eventPattern.test(c.en)).map(c=>c.id)])];
  const earliestMs=Math.max(byId.get(b.anchorCueId).startMs,sources.at(-1).startMs-PHRASE_LEAD_MS,...criticalCueIds.map(id=>byId.get(id).startMs));
  return {index,sourceCueIds:b.sourceCueIds,anchorCueId:b.anchorCueId,criticalCueIds,parts:b.parts,text,earliestMs,sourceStartMs:sources[0].startMs,sourceEndMs:sources.at(-1).endMs};
 });
 if(covered.size!==input.cues.length)throw new Error('Incomplete natural subtitle coverage');
 // Preserve discourse order even when an earlier block contains an event guard.
 for(let i=1;i<drafts.length;i++)drafts[i].earliestMs=Math.max(drafts[i].earliestMs,drafts[i-1].earliestMs);
 for(let i=0;i<drafts.length;){let end=i+1;while(end<drafts.length&&drafts[end].earliestMs===drafts[i].earliestMs)end++;
  const group=drafts.slice(i,end),start=group[0].earliestMs,stop=Math.min(Math.max(...group.map(b=>b.sourceEndMs)),drafts[end]?.earliestMs??Infinity),total=group.reduce((n,b)=>n+weight(b.text),0);let used=0;
  if(stop-start<group.length)throw new Error('Natural subtitle has no display interval');
  for(const b of group){b.startMs=Math.round(start+(stop-start)*used/total);used+=weight(b.text);}i=end;
 }
 const unitId=digest({version:NATURAL_VERSION,cues:input.cues,profile:input.profile,text:drafts.map(b=>b.text)});
 const blocks=drafts.map((b,i)=>{
  const endMs=Math.min(b.sourceEndMs,drafts[i+1]?.startMs??Infinity);if(endMs<=b.startMs)throw new Error('Natural subtitle timings overlap');
  const block={id:digest({unitId,index:i}),unitId,index:i,text:b.text,startMs:b.startMs,endMs,sourceStartMs:b.sourceStartMs,sourceEndMs:b.sourceEndMs,sourceCueIds:b.sourceCueIds,anchorCueId:b.anchorCueId,criticalCueIds:b.criticalCueIds,timingVersion:NATURAL_VERSION};
  return {...block,runs:annotateNaturalParts(b.parts,block,input)};
 });
 return {layout:'natural',timingVersion:NATURAL_VERSION,unitId,text:blocks.map(b=>b.text).join(''),blocks,profile:input.profile,annotationVersion:DRIVER_ANNOTATION_VERSION};
}

export function cleanNaturalBlocks(blocks){
 if(!Array.isArray(blocks)||!blocks.length||blocks.length>24)throw new Error('Invalid natural subtitle cache');
 let end=-1;return blocks.map(b=>{
  if(!b||!/^[a-f0-9]{64}$/.test(b.id)||!/^[a-f0-9]{64}$/.test(b.unitId)||typeof b.text!=='string'||!b.text.trim()||b.text.length>1200||!Number.isSafeInteger(b.startMs)||!Number.isSafeInteger(b.endMs)||b.startMs<0||b.endMs<=b.startMs||b.startMs<end||!Array.isArray(b.sourceCueIds)||!b.sourceCueIds.length||b.sourceCueIds.some(id=>typeof id!=='string'||!/^[A-Za-z0-9:_-]{1,150}$/.test(id)))throw new Error('Invalid natural subtitle timing or source');
  end=b.endMs;return {...b,runs:cleanRuns(b.text,b.runs)};
 });
}

export function naturalTranscript(cues){
 const natural=cues.filter(c=>c.natural),legacy=cues.filter(c=>!c.natural),blocks=new Map();
 for(const c of natural)for(const b of c.naturalBlocks||[]){const prior=blocks.get(b.id);if(!prior||prior.receivedAt<c.receivedAt)blocks.set(b.id,{...b,trackId:c.trackId,receivedAt:c.receivedAt,model:c.model,profile:c.profile,mediaId:c.mediaId});}
 const covered=new Set(),coveredSources=new Set(),rows=[];
 for(const b of blocks.values()){
  const sources=natural.filter(c=>c.trackId===b.trackId&&b.sourceCueIds.includes(c.sourceCueId));for(const c of sources){covered.add(c.id);coveredSources.add(c.trackId+':'+c.sourceCueId);}
  const unique=[...new Map(sources.map(c=>[c.sourceCueId,c])).values()].sort((a,b)=>a.startMs-b.startMs);
  rows.push({...b,zh:b.text,en:unique.map(c=>c.en).join(' '),status:'complete',natural:true,timingSource:'semantic',sources:unique.map(c=>({id:c.id,sourceCueId:c.sourceCueId,en:c.en,startMs:c.startMs,endMs:c.endMs}))});
 }
 return [...legacy.filter(c=>!coveredSources.has(c.trackId+':'+c.sourceCueId)),...natural.filter(c=>!covered.has(c.id)).map(c=>({...c,status:c.zh?'complete':'source-only'})),...rows].sort((a,b)=>a.startMs-b.startMs||a.id.localeCompare(b.id));
}
