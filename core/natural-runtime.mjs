export function rememberNatural(service,work,result){
 if(work.kind==='backfill'||!service.active||work.generation!==service.generation||work.recordingId!==service.active.recordingId||work.model!==service.model)return;
 service.naturalResults.set(work.key,{work,result});
 if(service.naturalResults.size>60)for(const [key,entry] of service.naturalResults)if(entry.result.blocks.at(-1).endMs<service.active.positionMs-40000)service.naturalResults.delete(key);
}

export function archiveNatural(service,work,result,cached=true){
 const bindings=service.bound(work).filter(b=>work.kind==='backfill'||b.cue?.recordingId===work.recordingId&&b.cue?.epoch===service.active?.epoch);
 if(work.rawId&&!bindings.some(b=>b.cueId===work.rawId))bindings.push({cueId:work.rawId,mediaId:work.source.mediaId,source:work.members.find(c=>c.id===work.targetId),cue:work.source});
 if(!bindings.length)return;
 const live=work.kind!=='backfill'&&service.active&&work.generation===service.generation;
 const selected=new Map(bindings.map(b=>[b.cueId,[]]));
 for(const block of result.blocks){
  const candidates=bindings.filter(b=>{
   const source=b.source||work.members.find(m=>m.id===b.cueId);if(!source||!block.sourceCueIds.includes(source.id))return false;
   // Backfill cannot turn an unwatched remainder of a long source cue into
   // watched Chinese. Use the recorded observation boundary, not its full VTT end.
   const observedEnd=live?null:service.archive.db.prepare('SELECT end_ms FROM cue_ends WHERE cue_id=?').get(b.cueId)?.end_ms;
   const through=live?service.active.positionMs:observedEnd??b.cue?.startMs??source.startMs;
   const floor=live?service.generationStartMs??source.startMs:b.cue?.startMs??source.startMs;
   return block.startMs<=through&&block.endMs>floor&&source.endMs>block.startMs&&source.startMs<block.endMs;
  }).sort((a,b)=>(a.source?.startMs??a.cue?.startMs??0)-(b.source?.startMs??b.cue?.startMs??0));
  if(!candidates.length)continue;
  const key=work.recordingId+':'+work.generation+':'+block.id,prior=service.naturalAnchors.get(key),anchor=candidates.find(b=>b.cueId===prior)||candidates[0];service.naturalAnchors.set(key,anchor.cueId);selected.get(anchor.cueId).push(block);
 }
 let attributed=cached;
 for(const binding of bindings){const naturalBlocks=selected.get(binding.cueId);service.saveTranslation(binding,{...result,natural:true,naturalBlocks,text:naturalBlocks.map(b=>b.text).join(''),runs:naturalBlocks.flatMap(b=>b.runs)},attributed);attributed=true;}
}

export function advanceNatural(service){
 if(!service.active)return;const position=service.active.positionMs,floor=service.generationStartMs??position;
 let chosen;
 for(const entry of service.naturalResults.values()){
  if(entry.work.generation!==service.generation||entry.work.model!==service.model||entry.work.recordingId!==service.active.recordingId)continue;
  for(const [i,block] of entry.result.blocks.entries()){
   // On a seek/start inside this unit's display gap, reconstruct the line that
   // would still be held there. This never extends its archived source interval.
   const displayedThrough=entry.result.blocks[i+1]?.startMs??block.endMs;
   if(block.startMs<=position&&displayedThrough>floor&&(!chosen||block.startMs>chosen.block.startMs))chosen={...entry,block};
  }
 }
 if(!chosen)return;const {block,work,result}=chosen,old=service.displayedZh;
 if(old&&(old.cueId===block.id||old.startMs>block.startMs||old.startMs===block.startMs&&old.layout==='natural'))return;
 service.displayedZh={cueId:block.id,unitId:block.unitId,sourceCueIds:block.sourceCueIds,text:block.text,runs:block.runs,startMs:block.startMs,endMs:block.endMs,generation:service.generation,order:block.startMs,layout:'natural',completedAt:Date.now()};
 archiveNatural(service,work,result,true);service.notifyCaption();
}
