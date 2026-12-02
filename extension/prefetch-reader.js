(()=>{
  const P=globalThis.VLTSubtitles;
  globalThis.createVLTPrefetchReader=({context,deliver})=>{
    let scope='',manifest=null,streamUrl='',originMs=0,busy=false,retryAt=0,coverage=0,verified=false,lastWindow=null;
    const cache=new Map(),diagnostics={requests:0,matches:0,mismatches:0,lastMatch:null};
    const fetchText=async url=>{const u=new URL(url);if(u.protocol!=='https:')throw new Error('字幕地址无效');diagnostics.requests++;const response=await fetch(u.href,{signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error(`字幕读取 HTTP ${response.status}`);const text=await response.text();if(text.length>2*1024*1024)throw new Error('字幕文件过大');return text;};
    async function load(state){
      if(!state.recordingId||state.seeking||busy||Date.now()<retryAt)return;
      if(state.kind!=='vod'){retryAt=Date.now()+10000;deliver({state:'unavailable',mediaId:state.contentId,recordingId:state.recordingId,epoch:state.epoch,message:state.kind==='live'?'直播未来字幕尚未产生，使用即时翻译':'播放器时间轴尚未就绪，使用即时翻译'});return;}
      const currentScope=JSON.stringify([state.contentId,state.trackId,state.epoch,state.recordingId]);
      if(scope!==currentScope){scope=currentScope;manifest=null;coverage=0;cache.clear();verified=false;lastWindow=null;}
      if(coverage>=state.positionMs+30000&&lastWindow){return;}
      busy=true;
      try{
        if(!manifest){
          const view=document.querySelector('tiledmedia-view'),feed=await (await view.currentVideo).parentFeed,selected=JSON.parse(state.trackId);
          const track=feed?.subtitleTracks?.find(t=>t.trackIdx===selected.trackId);if(!track||!/^en(g)?$/.test(await track.language))throw new Error('当前轨道不是可预读的英文字幕');
          const stream=track.streams?.[0];streamUrl=await stream?.url;if(!streamUrl)throw new Error('播放器未提供字幕地址');
          const raw=await fetchText(streamUrl);
          if(raw.trimStart().startsWith('WEBVTT')){manifest={direct:P.vtt(raw),durationMs:state.durationMs,segments:[],vod:true};}
          else{manifest=P.playlist(raw);if(!manifest.vod||Math.abs(manifest.durationMs-state.durationMs)>1500)throw new Error('字幕清单与回放时间轴尚未对齐');const first=manifest.segments[0];const text=await fetchText(new URL(first.uri,streamUrl));originMs=P.mapping(text);cache.set(first.startMs,P.vtt(text,{originMs,segmentStartMs:0}));}
        }
        let cues,coverageEndMs;
        if(manifest.direct){cues=manifest.direct.filter(c=>c.endMs>state.positionMs-40000&&c.startMs<state.positionMs+50000);coverageEndMs=Math.min(manifest.durationMs,state.positionMs+50000);}
        else{
          const segments=manifest.segments.filter(s=>s.endMs>state.positionMs-40000&&s.startMs<state.positionMs+50000);
          for(let i=0;i<segments.length;i+=4)await Promise.all(segments.slice(i,i+4).map(async s=>{if(cache.has(s.startMs))return;const raw=await fetchText(new URL(s.uri,streamUrl));const parsed=P.vtt(raw,{originMs,segmentStartMs:s.startMs});if(parsed.some(c=>c.endMs<s.startMs-10000||c.startMs>s.endMs+10000))throw new Error('字幕源时间戳与分段位置不一致');cache.set(s.startMs,parsed);}));
          cues=[...new Map(segments.flatMap(s=>cache.get(s.startMs)||[]).map(c=>[JSON.stringify(c),c])).values()].sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs);coverageEndMs=segments.at(-1)?.endMs||state.positionMs;
          while(cache.size>80)cache.delete(cache.keys().next().value);
        }
        const now=context();if(scope!==currentScope||now.recordingId!==state.recordingId||now.epoch!==state.epoch||now.trackId!==state.trackId)return;
        coverage=coverageEndMs;lastWindow={state:'ready',mediaId:state.contentId,recordingId:state.recordingId,epoch:state.epoch,trackId:state.trackId,cues,coverageEndMs,verified};deliver(lastWindow);
      }catch(error){if(scope===currentScope){manifest=null;retryAt=Date.now()+10000;deliver({state:'unavailable',mediaId:state.contentId,recordingId:state.recordingId,epoch:state.epoch,message:String(error.message).replace(/https?:\S+/g,'[字幕地址]').slice(0,160)});}}finally{busy=false;}
    }
    return {load,reset(){scope='';coverage=0;retryAt=0;lastWindow=null;},observe(text,positionMs){if(!text||!lastWindow)return;const match=lastWindow.cues.find(c=>c.en===P.normalize(text)&&c.startMs<=positionMs+500&&c.endMs>=positionMs-500);if(match){diagnostics.matches++;if(!verified){verified=true;lastWindow={...lastWindow,verified:true};deliver(lastWindow);}diagnostics.lastMatch={startMs:match.startMs,endMs:match.endMs,observedMs:positionMs};}else diagnostics.mismatches++;},diagnostics:()=>({...diagnostics,coverageEndMs:coverage,verified,cueCount:lastWindow?.cues.length||0})};
  };
})();
