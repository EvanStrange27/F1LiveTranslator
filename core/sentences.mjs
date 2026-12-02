import {driverGlossary} from './drivers.mjs';
const terminal=text=>/[.!?]["'”’)]*$/.test(text.trim())&&!/\b(?:Mr|Mrs|Ms|Dr|St|vs|e\.g|i\.e)\.$/i.test(text.trim());
export function groupSentences(cues){
 const groups=[];let group=[];
 const close=()=>{if(group.length){groups.push({cues:group,complete:terminal(group.at(-1).en)});group=[];}};
 for(const c of cues){const last=group.at(-1);if(last&&(c.startMs-last.endMs>=2000||c.endMs-group[0].startMs>20000||group.length>=12||group.reduce((n,x)=>n+x.en.length,0)+c.en.length>6000))close();group.push(c);if(terminal(c.en))close();}close();return groups;
}
export function sentenceInput(cue,sources,profile){
 return sentenceInputs(sources.length?sources:[cue],profile).find(p=>p.cues.some(c=>c.id===cue.id));
}
export function sentenceInputs(sources,profile){
 const groups=groupSentences(sources),drivers=driverGlossary(profile);return groups.map((group,index)=>{
 let previous=groups.slice(0,index).filter(g=>g.complete).slice(-2).flatMap(g=>g.cues).filter(c=>c.startMs>=group.cues[0].startMs-40000);
 while(previous.reduce((n,c)=>n+c.en.length,0)>4000)previous.shift();
 const select=c=>({id:c.id,en:c.en,startMs:c.startMs,endMs:c.endMs??c.startMs+1});
 return {cues:group.cues.map(select),previous:previous.map(select),profile,drivers,complete:group.complete};
 });
}
