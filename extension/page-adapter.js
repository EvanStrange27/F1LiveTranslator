(async () => {
  const VERSION='0.4.2';
  if(window.__vltPageV1?.version===VERSION)return;
  if(window.__fltlInstalling)return;
  window.__fltlInstalling=true;
  try {
  await window.__vltPageV1?.destroy?.();
  const send=message=>document.dispatchEvent(new CustomEvent('vlt-from-page-v1',{detail:JSON.stringify({...message,adapterVersion:VERSION})}));
  let view,player,video,listener,recording=null,cue=null,previous=[],epoch=0,lastPosition=0,lastHeartbeat=0,connected=false,resuming=false,oldLanguage=null;
  let nativeStyle=null,overlay=false,lastPaused=true,lastPath='',boundVideo=null,hookCleanup=()=>{},lastError='',heldEnglish='',heldCueId=null;
  let timingListener,lastTiming=null,lastTimingAt=0,lastClockSent=0;
  const commands=new Map();
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const contentId=()=>location.pathname.match(/\/detail\/(\d+)/)?.[1]||null;
  const reader=window.createVLTPrefetchReader?.({context:()=>info(),deliver:window=>send({type:'subtitleWindow',window})});
  function info(){
    const v=document.querySelector('tiledmedia-view'),p=v?.associatedPlayer,media=document.querySelector('video'),t=lastTiming&&performance.now()-lastTimingAt<250?lastTiming:v?.currentContentTime;
    const position=Number(t?.currentPosition);return {adapterVersion:VERSION,capabilities:{flags:1},contentId:contentId(),title:document.title.replace(/^F1 TV\s*\|\s*/,'').trim(),url:location.origin+location.pathname+'?action=play',ready:!!(p&&media&&Number.isFinite(position)&&t?.seekUpperBound>0),positionMs:Number.isFinite(position)?Math.round(position):null,lowerMs:Math.round(t?.seekLowerBound||0),upperMs:Math.round(t?.seekUpperBound||0),durationMs:Math.round(t?.contentDuration||0),kind:['vod','live'].includes(t?.eventType)?t.eventType:'unknown',paused:media?.paused??true,seeking:media?.seeking??false,recordingId:recording?.id||null,epoch,trackId:document.querySelector('select.tm-ui-subtitleselectbox')?.value||'',track:document.querySelector('select.tm-ui-subtitleselectbox')?.selectedOptions[0]?.text||'',error:lastError,resuming};
  }
  function emit(kind,data){if(recording)send({type:'event',event:{eventId:crypto.randomUUID(),mediaId:recording.contentId,recordingId:recording.id,createdAt:new Date().toISOString(),kind,data}});}
  function closeCue(reason,position=lastPosition){if(!cue)return;emit('cueEnd',{cueId:cue.id,endMs:Math.max(cue.startMs,Math.round(position)),revision:1,reason});cue=null;}
  function textOf(event){return String(event.text||'').replace(/<[^>]*>/g,'').replace(/^\s*>>\s*/,'').replace(/\s+/g,' ').trim();}
  function subtitle(event){
    if(!recording||resuming||video?.seeking||contentId()!==recording.contentId)return;
    const state=info();if(!state.ready)return;lastPosition=state.positionMs;
    const text=textOf(event);reader?.observe(text,state.positionMs);if(cue?.en===text)return;closeCue(text?'replace':'clear',state.positionMs);if(!text)return;
    const trackId=state.trackId;
    cue={id:crypto.randomUUID(),recordingId:recording.id,trackId,en:text,startMs:state.positionMs,timebase:'f1tv-content-ms',epoch,previous:previous.slice(-2)};heldEnglish=text;heldCueId=cue.id;
    emit('cue',cue);previous.push(text);previous=previous.slice(-2);
  }
  function visibility(){
    const hide=overlay&&!!recording&&connected&&Date.now()-lastHeartbeat<10000;
    if(hide&&!nativeStyle){nativeStyle=document.createElement('style');nativeStyle.dataset.vlt='native-captions';nativeStyle.textContent='.tm-ui-subtitle-overlay{visibility:hidden!important}';document.head.append(nativeStyle);}
    if(!hide&&nativeStyle){nativeStyle.remove();nativeStyle=null;}
  }
  async function stop(reason='stop'){
    const stopping=info();closeCue(reason,stopping.contentId===recording?.contentId&&!stopping.seeking?stopping.positionMs??lastPosition:lastPosition);recording=null;previous=[];heldEnglish='';heldCueId=null;overlay=false;reader?.reset();visibility();
    const old=listener;listener=undefined;if(old!==undefined&&player)await player.unregisterListener(old).catch(()=>{});
    const oldTiming=timingListener;timingListener=undefined;if(oldTiming!==undefined&&view)await view.unregisterListener(oldTiming).catch(()=>{});lastTiming=null;
    const select=document.querySelector('select.tm-ui-subtitleselectbox');if(select&&oldLanguage!==null&&Array.from(select.options).some(o=>o.value===oldLanguage)){select.value=oldLanguage;select.dispatchEvent(new Event('change',{bubbles:true}));}oldLanguage=null;
    send({type:'state',state:info()});return {stopped:true};
  }
  async function start(payload){
    if(recording?.id===payload.recordingId)return {started:true};
    const state=info();if(!state.ready||state.contentId!==payload.contentId)throw new Error('播放器未就绪或场次不匹配');
    await stop();lastError='';view=document.querySelector('tiledmedia-view');player=view.associatedPlayer;video=document.querySelector('video');
    await window.__f1LiveTranslation?.destroy?.();
    const select=document.querySelector('select.tm-ui-subtitleselectbox');const english=Array.from(select?.options||[]).find(o=>/english/i.test(o.text));if(!english)throw new Error('该回放暂未提供可用的英文字幕轨道');
    oldLanguage=select.value;recording={id:payload.recordingId,contentId:payload.contentId};epoch++;previous=[];lastPosition=state.positionMs;
    listener=await player.addSubtitleEventListener(new Tiledmedia.SubtitleEventListenerConfig((_,event)=>subtitle(event)));
    if(Tiledmedia.TimingListenerConfig&&view.addTimingListener){
      const config=new Tiledmedia.TimingListenerConfig(event=>{if(!recording)return;lastTiming=event.contentTime;lastTimingAt=performance.now();lastClockSent=performance.now();send({type:'clock',state:info()});});config.interval=20;config.onlySendOnChangedCurrentPosition=true;timingListener=await view.addTimingListener(config);
    }
    if(select.value!==english.value){select.value=english.value;select.dispatchEvent(new Event('change',{bubbles:true}));}
    overlay=!!payload.overlay;visibility();send({type:'state',state:info()});void reader?.load(info());const text=document.querySelector('.tm-ui-subtitle-overlay')?.textContent;if(text?.trim())subtitle({text});return {started:true,positionMs:state.positionMs};
  }
  async function seekContentMs(target){
    // F1 TV's published SDK bundle (2026-11-15): CONTENT_TIME=1, PRECISE=1.
    // seek requires a TimingConfig instance, not a number. See docs/PLAYBACK.md.
    const timing=new Tiledmedia.TimingConfig();
    timing.target=Math.round(target);timing.timingType=1;timing.targetPositionStrategy=1;timing.scrubType='none';
    await player.seek(timing);
  }
  function flag(payload={}){
    const state=info();if(!recording||!connected||resuming||state.seeking||!state.ready||!Number.isSafeInteger(state.positionMs)||state.contentId!==recording.contentId||payload.contentId&&payload.contentId!==state.contentId||payload.recordingId&&payload.recordingId!==recording.id)throw new Error('当前无法标记，请等待播放器定位完成并开启记录');
    const event={eventId:crypto.randomUUID(),kind:'flag',mediaId:recording.contentId,recordingId:recording.id,createdAt:new Date().toISOString(),data:{positionMs:state.positionMs,epoch,en:heldEnglish,cueId:heldCueId}};send({type:'event',event});return {id:event.eventId,positionMs:state.positionMs};
  }
  const onFlagKey=event=>{
    if((event.code!=='KeyF'&&event.key?.toLowerCase()!=='f')||event.repeat||event.isComposing||event.keyCode===229||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey||!recording||!connected||document.hasFocus?.()===false)return;
    if(event.composedPath().some(n=>n?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(n?.tagName)||n?.getAttribute?.('role')==='textbox'))return;
    event.preventDefault();event.stopImmediatePropagation();try{flag();}catch(e){lastError=e.message;send({type:'state',state:info()});}
  };
  window.addEventListener('keydown',onFlagKey,true);
  async function seekFlag(payload){
    const initial=info();if(!initial.ready||initial.contentId!==payload.contentId)throw new Error('目标场次尚未就绪');
    if(!Number.isSafeInteger(payload.positionMs)||payload.positionMs<initial.lowerMs||payload.positionMs>initial.upperMs)throw new Error('标记已超出播放器当前可回看范围');
    const stayPaused=payload.pauseAfter===true||initial.paused;view=document.querySelector('tiledmedia-view');player=view.associatedPlayer;video=document.querySelector('video');
    closeCue('seek',initial.positionMs);epoch++;previous=[];heldEnglish='';heldCueId=null;lastTiming=null;reader?.reset();send({type:'state',state:{...info(),seeking:true}});
    await seekContentMs(payload.positionMs);
    const until=Date.now()+18000;let actual=null;
    while(Date.now()<until){if(contentId()!==payload.contentId)throw new Error('播放页面已改变，已取消跳转');lastTiming=null;const state=info();if(!state.seeking&&Math.abs(state.positionMs-payload.positionMs)<=2000){actual=state.positionMs;break;}await delay(50);}
    if(actual===null)throw new Error('播放器未能定位到标记点');
    if(stayPaused&&!info().paused)await player.pause();else if(!stayPaused&&info().paused)try{await player.unpause();}catch(e){if(!/unable to unpause from current state: running/.test(e.message))throw e;}
    send({type:'state',state:info()});return {positionMs:actual,paused:info().paused,contentId:contentId()};
  }
  async function resume(payload){
    await stop();const deadline=Date.now()+30000;
    while(Date.now()<deadline&&(!info().ready||contentId()!==payload.contentId))await delay(300);
    const initial=info();if(!initial.ready||initial.contentId!==payload.contentId)throw new Error('回放未就绪，请检查 F1 TV 登录状态');
    if(initial.kind!=='vod')throw new Error('首版仅支持回放自动续播');
    if(payload.positionMs<initial.lowerMs||payload.positionMs>initial.upperMs)throw new Error('保存的位置不在当前可跳转范围内');
    view=document.querySelector('tiledmedia-view');player=view.associatedPlayer;video=document.querySelector('video');resuming=true;
    try {
      await player.pause();await seekContentMs(payload.positionMs);
      const until=Date.now()+18000;let settled=0;
      while(Date.now()<until){if(contentId()!==payload.contentId||document.querySelector('tiledmedia-view')?.associatedPlayer!==player)throw new Error('播放页面已改变，已取消续播');const current=info();if(!current.seeking&&Math.abs(current.positionMs-payload.positionMs)<=2000){if(++settled>=3)break;}else settled=0;await delay(200);}
      if(settled<3)throw new Error('播放器未能恢复到保存的位置');
      const actual=info().positionMs;await player.unpause();await delay(1000);
      return {positionMs:actual,playing:!video.paused&&info().positionMs>actual,contentId:contentId()};
    }finally{resuming=false;}
  }
  function inspect(){const v=document.querySelector('tiledmedia-view'),p=v?.associatedPlayer;return {state:info(),fullscreen:!!document.fullscreenElement,viewport:{width:innerWidth,height:innerHeight},methods:Object.fromEntries(['seek','pause','unpause','applyDesiredState'].map(k=>[k,String(p?.[k]).slice(0,6000)])),configs:Object.fromEntries(['TimingConfig','DesiredStateConfig'].map(k=>[k,String(window.Tiledmedia?.[k]).slice(0,5000)])),viewKeys:Object.getOwnPropertyNames(v||{}),resources:performance.getEntriesByType('resource').filter(r=>/\.vtt|\.ttml|\.m3u8|\.mpd|subtitle/i.test(r.name)).map(r=>{const u=new URL(r.name);return {origin:u.origin,format:u.pathname.match(/\.(vtt|ttml|m3u8|mpd)$/)?.[1]||'resource'};}).slice(-30),nativeHidden:!!nativeStyle};}
  const onCommand=async event=>{
    event.stopImmediatePropagation();
    let message;try{message=JSON.parse(event.detail);}catch{return;}
    if(message.type==='connection'||message.type==='heartbeat'){connected=message.type==='heartbeat'||message.connected;if(connected)lastHeartbeat=Date.now();else if(recording)void stop('disconnect');visibility();return;}
    if(message.type!=='command'||typeof message.requestId!=='string')return;
    connected=true;lastHeartbeat=Date.now();
    if(commands.has(message.requestId)){send(commands.get(message.requestId));return;}
    const reply={type:'result',requestId:message.requestId};
    try {
      if(Date.now()>message.expiresAt)throw new Error('命令已过期');
      if(message.command==='start')reply.result=await start(message.payload);
      else if(message.command==='stop')reply.result=await stop();
      else if(message.command==='overlay'){overlay=!!message.payload.visible;visibility();reply.result={visible:overlay};}
      else if(message.command==='resume')reply.result=await resume(message.payload);
      else if(message.command==='flag')reply.result=flag(message.payload);
      else if(message.command==='seekFlag')reply.result=await seekFlag(message.payload);
      else if(message.command==='inspect')reply.result={...inspect(),prefetch:reader?.diagnostics()};
      else if(message.command==='testPlayer'){
        player=document.querySelector('tiledmedia-view')?.associatedPlayer;
        if(message.payload.operation==='play'&&info().paused)await player.unpause();
        else if(message.payload.operation==='pause'&&!info().paused)await player.pause();
        else if(message.payload.operation==='seek'){const wasPlaying=!info().paused;await seekContentMs(message.payload.positionMs);if(wasPlaying&&info().paused)try{await player.unpause();}catch(e){if(!/unable to unpause from current state: running/.test(e.message))throw e;}}
        else if(message.payload.operation==='rate')await player.changePlaybackRate(message.payload.rate);
        else if(message.payload.operation==='track'){const select=document.querySelector('select.tm-ui-subtitleselectbox');const option=Array.from(select?.options||[]).find(o=>message.payload.english?/English/i.test(o.text):/None|Off/i.test(o.text));if(!option)throw new Error('测试轨道不可用');select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));}
        reply.result=info();
      }
      else throw new Error('不支持的播放器命令');
    }catch(error){lastError=String(error.message).slice(0,300);reply.error=lastError;}
    commands.set(message.requestId,reply);if(commands.size>100)commands.delete(commands.keys().next().value);send(reply);
  };
  window.addEventListener('vlt-to-page-v1',onCommand,true);
  const timer=setInterval(()=>{
    const state=info(),currentVideo=document.querySelector('video');
    if(boundVideo!==currentVideo){hookCleanup();boundVideo=currentVideo;if(currentVideo){
      const onSeeking=()=>{closeCue('seek',lastPosition);epoch++;previous=[];heldEnglish='';heldCueId=null;lastTiming=null;reader?.reset();send({type:'state',state:info()});};
      const onPause=()=>{closeCue('pause',info().positionMs??lastPosition);send({type:'state',state:{...info(),reason:'pause'}});};
      const onEnded=()=>{closeCue('ended',info().positionMs??lastPosition);send({type:'state',state:{...info(),reason:'ended'}});};
      currentVideo.addEventListener('seeking',onSeeking);currentVideo.addEventListener('pause',onPause);currentVideo.addEventListener('ended',onEnded);hookCleanup=()=>{currentVideo.removeEventListener('seeking',onSeeking);currentVideo.removeEventListener('pause',onPause);currentVideo.removeEventListener('ended',onEnded);};
    }}
    if(recording&&(state.contentId!==recording.contentId||document.querySelector('tiledmedia-view')?.associatedPlayer!==player)){void stop('navigation');lastError='播放内容已改变，请重新开始记录';}
    if(recording&&Date.now()-lastHeartbeat>=10000){void stop('disconnect');lastError='桌面 App 已断开，记录已停止';}
    if(!state.seeking&&state.positionMs!==null)lastPosition=state.positionMs;
    if(recording&&lastPaused&&!state.paused){const text=document.querySelector('.tm-ui-subtitle-overlay')?.textContent;if(text?.trim())subtitle({text});}
    lastPaused=state.paused;visibility();send({type:'state',state});if(recording)void reader?.load(state);lastPath=location.pathname;
  },1000);
  let clockTrack='',clockEpoch=-1;
  const clockTimer=setInterval(()=>{if(!recording)return;const state=info();if(clockTrack&&clockTrack!==state.trackId){closeCue('track',lastPosition);epoch++;previous=[];heldEnglish='';heldCueId=null;reader?.reset();}clockTrack=state.trackId;clockEpoch=epoch;if(performance.now()-lastClockSent>50)send({type:'clock',state:{...state,epoch}});},40);
  const onPageHide=()=>{closeCue('navigation');nativeStyle?.remove();};
  window.addEventListener('pagehide',onPageHide);
  window.__vltPageV1={version:VERSION,info,inspect,stop,destroy:async()=>{clearInterval(timer);clearInterval(clockTimer);hookCleanup();window.removeEventListener('keydown',onFlagKey,true);window.removeEventListener('vlt-to-page-v1',onCommand,true);window.removeEventListener('pagehide',onPageHide);await stop();}};
  } finally {window.__fltlInstalling=false;}
})();
