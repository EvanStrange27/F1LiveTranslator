const pages=new Map();let socket=null,authenticated=false,connecting=false;
let pending={},ready=chrome.storage.local.get('pending').then(value=>{pending=value.pending||{};});
const send=message=>{if(authenticated&&socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({version:1,...message}));};
const pageSend=(port,message)=>{try{port.postMessage(message);}catch{}};
const savePending=()=>chrome.storage.local.set({pending});
async function connect(){
  if(connecting||socket?.readyState===WebSocket.OPEN||socket?.readyState===WebSocket.CONNECTING)return;
  connecting=true;
  try {
    const config=await fetch(chrome.runtime.getURL('connection.json')).then(r=>r.json());
    if(config.baseUrl!=='http://127.0.0.1:8765'||typeof config.token!=='string')throw new Error('Local configuration invalid');
    const ws=new WebSocket('ws://127.0.0.1:8765/extension');socket=ws;
    ws.onopen=()=>ws.send(JSON.stringify({type:'hello',version:1,token:config.token}));
    ws.onmessage=async event=>{
      let message;try{message=JSON.parse(event.data);}catch{return;}
      if(message.type==='welcome'){
        authenticated=true;await ready;for(const item of Object.values(pending))send(item);
        for(const [tabId,{port,state}] of pages){pageSend(port,{type:'connection',connected:true});if(state)send({type:'state',tabId,state});}
      }else if(message.type==='ping'){
        send({type:'pong'});for(const {port} of pages.values())pageSend(port,{type:'heartbeat'});
      }else if(message.type==='ack'){
        delete pending[message.eventId];await savePending();
      }else if(message.type==='command'){
        if(message.command==='open'){
          try{const u=new URL(message.payload.url);if(u.origin!=='https://f1tv.formula1.com'||!/^\/detail\/\d+\//.test(u.pathname))throw new Error('Invalid F1 URL');const tab=await chrome.tabs.create({url:u.href,active:true});send({type:'result',requestId:message.requestId,result:{tabId:tab.id}});}catch(e){send({type:'result',requestId:message.requestId,error:e.message});}
        }else {
          const page=pages.get(message.tabId);if(!page){send({type:'result',requestId:message.requestId,error:'F1 TV 标签页已断开'});return;}
          if(Date.now()>message.expiresAt){send({type:'result',requestId:message.requestId,error:'命令已过期'});return;}
          pageSend(page.port,message);
        }
      }
    };
    ws.onclose=()=>{if(socket!==ws)return;authenticated=false;socket=null;for(const {port}of pages.values())pageSend(port,{type:'connection',connected:false});};
    ws.onerror=()=>ws.close();
  }catch{}finally{connecting=false;}
}
chrome.runtime.onConnect.addListener(port=>{
  if(port.name!=='vlt-page-v1'||!port.sender?.tab?.id||!port.sender.url?.startsWith('https://f1tv.formula1.com/')){port.disconnect();return;}
  const tabId=port.sender.tab.id;pages.set(tabId,{port,state:null});
  port.onMessage.addListener(async message=>{
    if(message.adapterVersion!=='0.4.2')return;
    if(message.type==='state'){
      const page=pages.get(tabId);if(page?.port!==port)return;page.state=message.state;send({type:'state',tabId,state:message.state});if(!authenticated)void connect();
    }else if(message.type==='clock'){
      send({type:'clock',tabId,state:message.state});
    }else if(message.type==='subtitleWindow'){
      if(JSON.stringify(message.window).length<100000)send({type:'subtitleWindow',tabId,window:message.window});
    }else if(message.type==='event'){
      await ready;const data=message.event;
      if(!data?.eventId||typeof data.eventId!=='string'||JSON.stringify(data).length>18000)return;
      if(Object.keys(pending).length>=3000){pageSend(port,{type:'connection',connected:false});return;}
      const item={type:'event',tabId,event:data};pending[data.eventId]=item;await savePending();send(item);
    }else if(message.type==='result')send({type:'result',tabId,requestId:message.requestId,result:message.result,error:message.error});
  });
  port.onDisconnect.addListener(()=>{if(pages.get(tabId)?.port===port){pages.delete(tabId);send({type:'closed',tabId});}});
  pageSend(port,{type:'connection',connected:authenticated});void connect();
});
async function injectExisting(){
  for(const tab of await chrome.tabs.query({url:'https://f1tv.formula1.com/*'}))try{
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content-bridge.js']});
    await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',files:['subtitle-source.js','prefetch-reader.js','page-adapter.js']});
  }catch{}
  await connect();
}
chrome.action.onClicked.addListener(()=>void injectExisting());
chrome.runtime.onInstalled.addListener(()=>void injectExisting());
chrome.runtime.onStartup.addListener(()=>void injectExisting());
chrome.alarms.create('vlt-connect',{periodInMinutes:0.5});
chrome.alarms.onAlarm.addListener(()=>void connect());
void injectExisting();
