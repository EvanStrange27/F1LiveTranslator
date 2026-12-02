import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import WebSocket from 'ws';
import {BrowserBridge} from '../desktop/bridge.mjs';
const token='test-token-not-a-real-pairing-secret';
async function setup(t){const bridge=new BrowserBridge(token);await bridge.listen(0);t.after(()=>bridge.close());return bridge;}
async function connect(bridge,key=token){const ws=new WebSocket(`ws://127.0.0.1:${bridge.port}/extension`,{origin:'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'});await once(ws,'open');const result=once(ws,key===token?'message':'close');ws.send(JSON.stringify({type:'hello',version:1,token:key}));await result;return ws;}
test('browser bridge authenticates before accepting commands',async t=>{const bridge=await setup(t);const bad=await connect(bridge,'wrong');assert.equal(bad.readyState,WebSocket.CLOSED);assert.equal(bridge.clients.size,0);const ws=await connect(bridge);assert.equal(bridge.clients.size,1);ws.close();await once(ws,'close');});
test('page events are acknowledged only after persistence and commands target one tab',async t=>{const bridge=await setup(t),ws=await connect(bridge);let stored=false;bridge.onEvent=async()=>{await new Promise(r=>setTimeout(r,30));stored=true;};const state=once(bridge,'state');ws.send(JSON.stringify({type:'state',tabId:7,state:{contentId:'1000010406',title:'F1 TV Replay'}}));const [tab]=await state;const acknowledged=once(ws,'message');ws.send(JSON.stringify({type:'event',tabId:7,event:{eventId:'one'}}));const [raw]=await acknowledged;assert.equal(JSON.parse(String(raw)).type,'ack');assert.equal(stored,true);ws.once('message',raw=>{const command=JSON.parse(String(raw));assert.equal(command.tabId,7);ws.send(JSON.stringify({type:'result',requestId:command.requestId,result:{started:true}}));});assert.deepEqual(await bridge.command(tab.key,'start',{},1000),{started:true});ws.close();await once(ws,'close');});
