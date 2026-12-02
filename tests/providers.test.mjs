import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {Providers,providerConfig,providerCacheConfig,RequestGate} from '../core/providers.mjs';
import {translationKey} from '../core/subtitle-cache.mjs';

const profile={name:'Example',baseUrl:'https://example.test/v1',model:'example-model',key:'fake-local-only-key'};
test('provider credentials remain encrypted and separate, retain keys only for the same endpoint, and survive restart',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'fltl-provider-'));t.after(()=>rm(folder,{recursive:true,force:true}));const secret=randomBytes(32);
 const protect=async text=>{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',secret,iv),out=Buffer.concat([c.update(text),c.final()]);return Buffer.concat([iv,c.getAuthTag(),out]);};
 const unprotect=async data=>{const c=createDecipheriv('aes-256-gcm',secret,data.subarray(0,12));c.setAuthTag(data.subarray(12,28));return Buffer.concat([c.update(data.subarray(28)),c.final()]).toString();};
 const p=new Providers({folder,protect,unprotect});await p.init();const id=await p.save(profile);assert.equal(p.selected,'openai');await p.select(id);
 assert.ok(!(await readFile(p.path,'utf8')).includes(profile.key));assert.ok(!JSON.stringify(p.public()).includes(profile.key));assert.equal(p.public().profiles[0].key,undefined);
 await p.save({...profile,id,key:'',rpm:2});assert.equal(p.active().key,profile.key);
 await assert.rejects(p.save({...profile,id,key:'',baseUrl:'https://elsewhere.test/v1'}),/重新填写/);assert.equal(p.active().baseUrl,profile.baseUrl);
 const restored=new Providers({folder,protect,unprotect});await restored.init();assert.equal(restored.active().key,profile.key);assert.equal(restored.active().rpm,2);
 await restored.remove(id);assert.equal(restored.selected,'openai');assert.equal(restored.active(),null);
});
test('rate gate waits without occupying a request slot; identities isolate non-default translation caches',()=>{
 const gate=new RequestGate();assert.equal(gate.waitMs('a',2,1000),0);gate.take('a',1000);gate.take('a',2000);assert.equal(gate.waitMs('a',2,3000),58000);assert.equal(gate.waitMs('b',2,3000),0);assert.equal(gate.waitMs('a',2,61000),0);
 const input={text:'Box.'},model='same-name',official=translationKey(input,model),a=providerCacheConfig({id:'a',...providerConfig(profile)}),b=providerCacheConfig({id:'b',...providerConfig(profile)});
 assert.notEqual(official,translationKey(input,model,a));assert.notEqual(translationKey(input,model,a),translationKey(input,model,b));assert.notEqual(official,translationKey(input,model,{reasoningEffort:'low'}));assert.equal(translationKey(input,model,undefined),official);
 assert.throws(()=>providerConfig({...profile,baseUrl:'http://remote.test'}),/HTTPS/);assert.throws(()=>providerConfig({...profile,baseUrl:'https://example.test?key=secret'}),/查询/);
 assert.equal(providerConfig({...profile,baseUrl:'http://localhost:8080/v1/chat/completions'}).baseUrl,'http://localhost:8080/v1');assert.throws(()=>providerConfig({...profile,concurrency:5}),/concurrency/);
});
