(() => {
  if(window.__vltContentV1)return;window.__vltContentV1=true;
  let port;
  const deliver=message=>document.dispatchEvent(new CustomEvent('vlt-to-page-v1',{detail:JSON.stringify(message)}));
  function connect(){
    try{port=chrome.runtime.connect({name:'vlt-page-v1'});port.onMessage.addListener(deliver);port.onDisconnect.addListener(()=>{port=null;deliver({type:'connection',connected:false});});}catch{port=null;}
  }
  document.addEventListener('vlt-from-page-v1',event=>{
    if(typeof event.detail!=='string'||event.detail.length>120000)return;
    let data;try{data=JSON.parse(event.detail);}catch{return;}
    if(!['state','event','result','clock','subtitleWindow'].includes(data.type))return;
    if(!port)connect();try{port?.postMessage(data);}catch{port=null;}
  });
  connect();
})();
