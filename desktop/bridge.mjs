import http from 'node:http';
import {WebSocketServer} from 'ws';
import {EventEmitter} from 'node:events';
import {randomUUID,timingSafeEqual} from 'node:crypto';
export class BrowserBridge extends EventEmitter {
  constructor(token){super();this.token=token;this.clients=new Map();this.tabs=new Map();this.pending=new Map();}
  async listen(port=8765){
    this.server=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');if(req.method==='GET'&&req.url==='/health'){res.end(JSON.stringify({app:'VideoLiveTrans',version:1,ok:true}));}else{res.statusCode=404;res.end('{}');}});
    this.wss=new WebSocketServer({noServer:true,maxPayload:128*1024});
    this.server.on('upgrade',(req,socket,head)=>{const origin=req.headers.origin;if(req.url!=='/extension'||req.headers.host!==`127.0.0.1:${this.port}`||(origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(origin))){socket.destroy();return;}this.wss.handleUpgrade(req,socket,head,ws=>this.accept(ws));});
    await new Promise((resolve,reject)=>{this.server.once('error',reject);this.server.listen(port,'127.0.0.1',resolve);});
    this.port=this.server.address().port;
    this.timer=setInterval(()=>{for(const client of this.clients.values()){if(Date.now()-client.seen>30000){client.ws.close();continue;}this.send(client,{type:'ping'});}},3000);
  }
  send(client,value){if(client?.ws.readyState===1)client.ws.send(JSON.stringify({version:1,...value}));}
  accept(ws){const client={id:randomUUID(),ws,authenticated:false,seen:Date.now()};const timer=setTimeout(()=>{if(!client.authenticated)ws.close();},5000);
    ws.on('message',async raw=>{
      let m;try{m=JSON.parse(String(raw));}catch{ws.close();return;}
      if(!client.authenticated){const a=Buffer.from(String(m.token||'')),b=Buffer.from(this.token);if(m.type!=='hello'||m.version!==1||a.length!==b.length||!timingSafeEqual(a,b)){ws.close();return;}clearTimeout(timer);client.authenticated=true;this.clients.set(client.id,client);this.send(client,{type:'welcome'});this.emit('change');return;}
      client.seen=Date.now();const tabKey=`${client.id}:${m.tabId}`;
      if(m.type==='state'&&Number.isInteger(m.tabId)&&m.state&&typeof m.state==='object'){
        const s=m.state;if(s.contentId!==null&&!/^\d+$/.test(s.contentId))return;if(typeof s.title!=='string'||s.title.length>400)return;
        const tab={...s,key:tabKey,tabId:m.tabId,clientId:client.id,lastSeen:Date.now()};this.tabs.set(tabKey,tab);this.emit('state',tab);
      }else if(m.type==='clock'){
        const tab=this.tabs.get(tabKey);if(tab&&Number.isSafeInteger(m.state?.positionMs)){Object.assign(tab,m.state,{key:tabKey,tabId:m.tabId,clientId:client.id,lastSeen:Date.now()});this.emit('clock',tab);}
      }else if(m.type==='subtitleWindow'){try{await this.onWindow?.(tabKey,m.window);}catch(e){this.emit('issue',e);}}
      else if(m.type==='closed'){this.tabs.delete(tabKey);this.emit('closed',tabKey);}
      else if(m.type==='result'){const job=this.pending.get(m.requestId);if(!job||job.clientId!==client.id)return;this.pending.delete(m.requestId);clearTimeout(job.timer);m.error?job.reject(new Error(String(m.error).slice(0,300))):job.resolve(m.result);}
      else if(m.type==='event'){
        try{await this.onEvent?.(tabKey,m.event);this.send(client,{type:'ack',eventId:m.event?.eventId});}catch(error){this.emit('issue',error);}
      }
    });
    ws.on('close',()=>{clearTimeout(timer);this.clients.delete(client.id);for(const[key,tab]of this.tabs)if(tab.clientId===client.id){this.tabs.delete(key);this.emit('closed',key);}for(const[id,job]of this.pending)if(job.clientId===client.id){clearTimeout(job.timer);job.reject(new Error('浏览器连接已断开'));this.pending.delete(id);}this.emit('change');});
    ws.on('error',()=>{});
  }
  command(tabKey,command,payload={},timeout=12000){
    const tab=this.tabs.get(tabKey),client=this.clients.get(tab?.clientId)||(!tabKey?this.clients.values().next().value:null);
    if(!client)return Promise.reject(new Error('请先连接 F1 TV 浏览器扩展'));
    const requestId=randomUUID();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(requestId);reject(new Error('播放器响应超时'));},timeout);this.pending.set(requestId,{resolve,reject,timer,clientId:client.id});this.send(client,{type:'command',command,payload,tabId:tab?.tabId,requestId,expiresAt:Date.now()+timeout});});
  }
  async close(){clearInterval(this.timer);for(const client of this.clients.values())client.ws.close();this.wss?.close();await new Promise(resolve=>this.server?.close(resolve));}
}
