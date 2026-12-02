// Shared, dependency-free parser. URLs remain inside the F1 TV page.
(()=>{
  const normalize=text=>String(text).replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/^\s*>>\s*/,'').replace(/\s+/g,' ').trim();
  function timestamp(value){const parts=value.trim().split(':').map(Number);if(parts.length<2||parts.length>3||parts.some(n=>!Number.isFinite(n)))throw new Error('Invalid WebVTT timestamp');return Math.round((parts.length===3?parts[0]*3600+parts[1]*60+parts[2]:parts[0]*60+parts[1])*1000);}
  function playlist(text){
    if(!text.trimStart().startsWith('#EXTM3U'))throw new Error('不是 HLS 字幕清单');
    if(/#EXT-X-STREAM-INF|#EXT-X-KEY:(?!METHOD=NONE)/.test(text))throw new Error('暂不支持该字幕清单类型');
    if(/#EXT-X-DISCONTINUITY(?:\r?\n|$)|#EXT-X-BYTERANGE/.test(text))throw new Error('字幕时间轴存在不连续区间');
    let startMs=0,duration=0;const segments=[];
    for(const line of text.split(/\r?\n/).map(s=>s.trim())){
      if(line.startsWith('#EXTINF:'))duration=Math.round(Number(line.slice(8).split(',')[0])*1000);
      else if(line&&!line.startsWith('#')){if(!(duration>0))throw new Error('字幕分段缺少时长');segments.push({startMs,endMs:startMs+duration,uri:line});startMs+=duration;duration=0;}
    }
    return {segments,durationMs:startMs,vod:/#EXT-X-ENDLIST/.test(text)};
  }
  function mapping(text){const local=text.match(/LOCAL:([\d:.]+)/),mpeg=text.match(/MPEGTS:(\d+)/);return local&&mpeg?Number(mpeg[1])/90-timestamp(local[1]):0;}
  function vtt(text,{originMs=0,segmentStartMs=0}={}){
    if(!text.trimStart().startsWith('WEBVTT'))throw new Error('字幕段不是 WebVTT');
    let offset=mapping(text)-originMs;const rollover=2**33/90;
    offset+=Math.round((segmentStartMs-offset)/rollover)*rollover;
    const cues=[];
    for(const block of text.replace(/^\uFEFF/,'').split(/\r?\n\s*\r?\n/)){
      const lines=block.split(/\r?\n/),i=lines.findIndex(s=>s.includes('-->'));if(i<0)continue;
      const match=lines[i].match(/([\d:.]+)\s+-->\s+([\d:.]+)/);if(!match)throw new Error('字幕时间格式无效');
      const startMs=Math.round(timestamp(match[1])+offset),endMs=Math.round(timestamp(match[2])+offset),en=normalize(lines.slice(i+1).join(' '));
      if(en&&startMs>=0&&endMs>startMs)cues.push({startMs,endMs,en});
    }
    return cues;
  }
  globalThis.VLTSubtitles={normalize,timestamp,playlist,mapping,vtt};
})();
