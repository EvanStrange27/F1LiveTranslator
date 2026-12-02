(async function startF1Translation(configuration) {
  'use strict';
  configuration ||= window.__F1_TRANSLATION_CONFIG__;
  delete window.__F1_TRANSLATION_CONFIG__;
  if (location.hostname !== 'f1tv.formula1.com') throw new Error('Open the F1 TV replay first.');
  if (configuration?.transport !== 'extension') throw new Error('Start this through the F1 TV translation extension.');
  await window.__f1LiveTranslation?.destroy();
  const view = document.querySelector('tiledmedia-view');
  const player = view?.associatedPlayer;
  const video = document.querySelector('video');
  if (!player || !video || !window.Tiledmedia) throw new Error('F1 TV player not ready.');
  const settings = {...configuration, durationMs:configuration.durationMs || 120000};
  const records = [], history = [], controllers = new Set();
  let running = true, pending = null, inFlight = 0, listenerID, epoch = 0, nextId = 0;
  let lastText = '', lastTextTime = -Infinity, displayedId = 0, displayedSourceTime = 0;
  let startedAt = new Date().toISOString(), startedClock = performance.now(), stoppedAt = null, stopTimer, timer;
  let lastError = '', sourceEvents = 0, dropped = 0, stale = 0;

  function callBridge(kind, payload = {}, onDelta = () => {}, signal) {
    return new Promise((resolve,reject) => {
      const id=crypto.randomUUID();
      const send=(kind,payload)=>document.dispatchEvent(new CustomEvent('f1-translation-request-v2',{detail:JSON.stringify({id,kind,payload})}));
      const cleanup=()=>{document.removeEventListener('f1-translation-reply-v2',receive);signal?.removeEventListener('abort',abort);clearTimeout(timeout);};
      const abort=()=>{cleanup();send('cancel');reject(new DOMException('Cancelled','AbortError'));};
      const receive=event=>{
        let data;try{data=JSON.parse(event.detail);}catch{return;}
        if(data.id!==id)return;
        const message=data.event;
        if(message.type==='delta')onDelta(message.text);
        else if(message.type==='done'){cleanup();resolve(message);}
        else if(message.type==='error'){cleanup();reject(new Error(message.message));}
      };
      const timeout=setTimeout(()=>{cleanup();send('cancel');reject(new Error('本地翻译服务响应超时'));},22000);
      document.addEventListener('f1-translation-reply-v2',receive);signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted){abort();return;}
      send(kind,payload);
    });
  }

  const root = document.querySelector('.tmw-player-container') || view.parentElement;
  const host = document.createElement('div');
  host.id = 'f1-live-translation';
  host.style.cssText = 'position:absolute;inset:0;z-index:2147483000;pointer-events:none;';
  const shadow = host.attachShadow({mode:'open'});
  shadow.innerHTML = `<style>
    :host { all:initial; }
    #captions {position:absolute;left:8%;right:8%;bottom:9%;text-align:center;display:none;}
    .box {display:inline-block;max-width:100%;background:rgba(0,0,0,.78);padding:8px 16px;border-radius:6px;}
    #zh {font:600 clamp(21px,2.1vw,34px)/1.35 "Microsoft YaHei",system-ui,sans-serif;color:#fff2b1;text-shadow:0 1px 3px #000;white-space:pre-wrap;}
    #en {font:400 clamp(13px,1.1vw,20px)/1.4 Arial,sans-serif;color:#eee;margin-top:4px;}
    #controls {position:absolute;top:14px;left:14px;background:#151922df;color:#eee;border-radius:6px;padding:6px 10px;font:12px/1.5 system-ui;pointer-events:auto;}
    button {font:inherit;margin-left:9px;cursor:pointer;border:1px solid #777;border-radius:4px;color:#eee;background:#282e3b;}
  </style><div id="controls"><span id="status"></span><button id="toggle">停止</button><button id="close">关闭</button></div>
  <div id="captions"><div class="box"><div id="zh"></div><div id="en"></div></div></div>`;
  root.appendChild(host);
  // Restore the player's original English overlay on stop/destroy.
  const nativeStyle = document.createElement('style');
  nativeStyle.textContent = '.tm-ui-subtitle-overlay { visibility:hidden !important; }';
  document.head.appendChild(nativeStyle);
  const captions = shadow.getElementById('captions');
  const chinese = shadow.getElementById('zh');
  const english = shadow.getElementById('en');
  const status = shadow.getElementById('status');
  const toggle = shadow.getElementById('toggle');

  function summary() {
    const complete = records.filter(record => record.completeMs !== undefined);
    const visible = records.filter(record => record.firstDisplayedAfterMs !== undefined);
    const median = values => { values.sort((a,b)=>a-b); return values.length ? values[Math.floor(values.length/2)] : null; };
    return {model:settings.model, running, startedAt, stoppedAt, sourceEvents,
      sourceTexts:records.length, completed:complete.length, displayed:visible.length,
      dropped, stale, inFlight, error:lastError,
      medianApiFirstTokenMs:median(complete.map(record=>record.firstTokenMs)),
      medianApiCompleteMs:median(complete.map(record=>record.completeMs)),
      medianFirstDisplayedMs:median(visible.map(record=>record.firstDisplayedAfterMs)),
      estimatedUsd:complete.reduce((sum,record)=>sum+(record.estimatedUsd||0),0)};
  }

  function renderStatus() {
    const state = summary();
    status.textContent = `${running ? '中文翻译' : '测试结束'} · GPT-6 Luna · ${state.displayed} 条` +
      (lastError ? ` · ${lastError}` : '');
  }

  function display(record) {
    if (!running || record.epoch !== epoch || record.id < displayedId || video.currentTime - record.sourceTime > 8) return false;
    if (!record.translation.trim()) return false;
    displayedId = record.id;
    displayedSourceTime = record.sourceTime;
    record.firstDisplayedAfterMs ??= Math.round(performance.now() - record.receivedClock);
    record.displayedAtVideoTime = video.currentTime;
    chinese.textContent = record.translation;
    english.textContent = record.text;
    captions.style.display = 'block';
    return true;
  }

  async function requestTranslation(record) {
    inFlight++;
    const controller = new AbortController();
    controllers.add(controller);
    record.requestedAt = new Date().toISOString();
    try {
      const result=await callBridge('translate',{text:record.text,previous:record.previous},text=>{
        record.translation+=text;display(record);
      },controller.signal);
      Object.assign(record,{translation:result.text,firstTokenMs:result.firstTokenMs,completeMs:result.completeMs,
        estimatedUsd:result.estimatedUsd,usage:result.usage,cached:result.cached});
      if(!display(record) && record.firstDisplayedAfterMs===undefined){record.discarded='expired-or-superseded';stale++;}
      lastError='';
    } catch (error) {
      record.error=error.name==='AbortError' ? 'cancelled' : error.message;
      if (running && error.name!=='AbortError') lastError=error.message;
    } finally {
      controllers.delete(controller); inFlight--;
      if (running) { pump(); renderStatus(); }
    }
  }

  function pump() {
    if (!running || !pending || inFlight>=2 || video.paused) return;
    const record=pending; pending=null;
    if (record.epoch!==epoch || video.currentTime-record.sourceTime>6) {record.discarded='expired-before-request';dropped++;return;}
    void requestTranslation(record);
  }

  function onSubtitle(...args) {
    if (!running || video.seeking || video.paused) return;
    const event=args.find(value=>value && typeof value.text==='string' && 'track' in value);
    if (!event) return;
    sourceEvents++;
    const text=event.text.replace(/^\s*>>\s*/,'').replace(/\s+/g,' ').trim();
    if (!text || (text===lastText && video.currentTime-lastTextTime<8)) return;
    lastText=text; lastTextTime=video.currentTime;
    const record={id:++nextId,epoch,text,sourceTime:video.currentTime,receivedAt:new Date().toISOString(),
      receivedClock:performance.now(),previous:history.slice(-2),translation:''};
    records.push(record);
    history.push(text); if(history.length>2) history.shift();
    if (pending) {pending.discarded='queue-replaced';dropped++;}
    pending=record; pump();
  }

  function resetAfterSeek() {
    epoch++;pending=null;history.length=0;lastText='';lastTextTime=-Infinity;displayedId=0;
    captions.style.display='none';
    for(const controller of controllers)controller.abort();
  }
  const onPlay=()=>pump();
  video.addEventListener('seeking',resetAfterSeek);
  video.addEventListener('play',onPlay);

  async function stop() {
    if(!running)return;
    running=false;stoppedAt=new Date().toISOString();pending=null;
    clearTimeout(stopTimer);clearInterval(timer);
    video.removeEventListener('seeking',resetAfterSeek);video.removeEventListener('play',onPlay);
    for(const controller of controllers)controller.abort();
    if(listenerID!==undefined)await player.unregisterListener(listenerID).catch(()=>{});
    nativeStyle.remove();captions.style.display='none';toggle.textContent='再测 2 分钟';renderStatus();
  }

  function report() {
    return {f1TranslationReport:1,summary:summary(),records:records.map(({receivedClock,...record})=>record),
      timing:'sourceTime is playback time observed at the subtitle event; it is not the original cue timestamp.'};
  }
  window.__f1LiveTranslation={summary,report,stop,restart:()=>startF1Translation(settings),
    async destroy(){await stop();host.remove();}};
  toggle.addEventListener('click',()=>running?stop():startF1Translation(settings));
  shadow.getElementById('close').addEventListener('click',()=>window.__f1LiveTranslation.destroy());

  try {
    const health=await callBridge('health');
    if(!health.ok)throw new Error('本地翻译服务未就绪');
    listenerID=await player.addSubtitleEventListener(new Tiledmedia.SubtitleEventListenerConfig(onSubtitle));
    const selected=document.querySelector('select.tm-ui-subtitleselectbox');
    const englishOption=Array.from(selected?.options||[]).find(option=>/English/i.test(option.text));
    if(englishOption && selected.value!==englishOption.value){selected.value=englishOption.value;selected.dispatchEvent(new Event('change',{bubbles:true}));}
    timer=setInterval(()=>{pump();renderStatus();if(video.currentTime-displayedSourceTime>8)captions.style.display='none';},250);
    stopTimer=setTimeout(stop,settings.durationMs);
    if(video.paused)await player.unpause();
    renderStatus();
  } catch(error){lastError=error.message;await stop();throw error;}
})();
