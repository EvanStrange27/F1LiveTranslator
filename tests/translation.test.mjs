import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSSE,usageCost,validateInput,translate} from '../server/openai-translation.mjs';
import {estimateCost,validateModelOptions} from '../core/models.mjs';

test('official tiers and reasoning use supported combinations and bill the returned tier',async()=>{
 const original=globalThis.fetch;try{
  const usage={input_tokens:1000,output_tokens:100};let body;
  globalThis.fetch=async(_,options)=>{body=JSON.parse(options.body);return new Response([{type:'response.output_text.delta',delta:'进站。'},{type:'response.completed',response:{model:'gpt-6.1-sol',service_tier:'fast',usage}}].map(e=>`data: ${JSON.stringify(e)}\n\n`).join(''));};
  const result=await translate({apiKey:'fixture',input:{text:'Box.'},model:'gpt-6.1-sol',serviceTier:'auto',reasoningEffort:'low'});assert.equal(body.service_tier,'auto');assert.equal(body.reasoning.effort,'low');assert.equal(result.serviceTier,'fast');assert.equal(result.estimatedUsd,estimateCost(usage,'gpt-6.1-sol','fast'));
  assert.equal(estimateCost(usage,'gpt-6.1-sol','ultrafast'),estimateCost(usage,'gpt-6.1-sol')*6);
  assert.equal(estimateCost(usage,'gpt-6-luna','flex'),estimateCost(usage,'gpt-6-luna')*.5);assert.equal(estimateCost(usage,'gpt-6-luna','scale'),null);
  assert.throws(()=>validateModelOptions('gpt-6-luna','ultrafast','none'));assert.throws(()=>validateModelOptions('gpt-6.1-sol','default','none'));validateModelOptions('gpt-6-luna','priority','none');
 }finally{globalThis.fetch=original;}
});

test('SSE handles split Chinese UTF-8, CRLF, metadata and DONE',async()=>{
  const wire=Buffer.from('event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"进站"}\r\n\r\ndata: [DONE]\n\n');
  async function* chunks(){for(let index=0;index<wire.length;index++)yield wire.subarray(index,index+1);}
  const result=[];for await(const event of parseSSE(chunks()))result.push(event);
  assert.deepEqual(result,[{type:'response.output_text.delta',delta:'进站'}]);
});

test('a truncated SSE event is rejected instead of silently dropping a translation',async()=>{
  async function* chunks(){yield Buffer.from('data: {"type":"response.completed"}');}
  await assert.rejects(async()=>{for await(const event of parseSSE(chunks())){}},/Incomplete/);
});

test('usage distinguishes normal input, cache reads and both write durations',()=>{
  const cost=usageCost({input_tokens:1000,output_tokens:100,input_tokens_details:{cached_tokens:100,cache_write_tokens:200,cache_write_tokens_details:{ttl_12h_tokens:50}}});
  assert.ok(Math.abs(cost-0.00015225)<1e-12);
});

test('subtitle requests reject unbounded data and retain only two context fragments',()=>{
  assert.throws(()=>validateInput({text:'x'.repeat(1201)}));
  assert.throws(()=>validateInput({text:'hello',previous:[{}]}));
  assert.deepEqual(validateInput({text:' box ',previous:['one','two','three']}),{text:'box',previous:['two','three']});
});

test('translation streams text and does not accept a partial response as completed',async()=>{
  const originalFetch=globalThis.fetch;
  try{
    let request;
    globalThis.fetch=async(url,options)=>{
      request={url,body:JSON.parse(options.body)};
      const events=[{type:'response.output_text.delta',delta:'进站。'},{type:'response.completed',response:{model:'gpt-6-luna',usage:{input_tokens:200,output_tokens:5}}}];
      return new Response(events.map(event=>`data: ${JSON.stringify(event)}\n\n`).join(''));
    };
    const deltas=[];
    const result=await translate({apiKey:'test-only',input:{text:'Box.',previous:[]},signal:new AbortController().signal,onDelta:text=>deltas.push(text)});
    assert.equal(request.url,'https://api.openai.com/v1/responses');
    assert.equal(request.body.reasoning.effort,'none');
    assert.equal(request.body.store,false);
    assert.equal(result.text,'进站。');
    assert.deepEqual(deltas,['进站。']);
    globalThis.fetch=async()=>new Response('data: {"type":"response.output_text.delta","delta":"unfinished"}\n\n');
    await assert.rejects(()=>translate({apiKey:'test-only',input:{text:'Box.',previous:[]},signal:new AbortController().signal,onDelta:()=>{}}),/no complete translation/);
  }finally{globalThis.fetch=originalFetch;}
});

test('sentence API uses compact IDs and restores original IDs and driver evidence',async()=>{
  const originalFetch=globalThis.fetch;
  try {
    globalThis.fetch=async(url,options)=>{
      const request=JSON.parse(options.body),wire=JSON.parse(request.input);
      assert.equal(request.text.format.strict,true);assert.equal(wire.cues[0].id,'c0');assert.equal(wire.previous[0].id,'p0');
      const output=JSON.stringify({segments:[{cueId:'c0',parts:[{text:'他',driverId:'kimi-antonelli',evidenceCueIds:['p0']},{text:'又快了一些。',driverId:null,evidenceCueIds:[]}]}]});
      return new Response([{type:'response.output_text.delta',delta:output},{type:'response.completed',response:{model:'gpt-6-luna',usage:{input_tokens:1000,output_tokens:80}}}].map(e=>`data: ${JSON.stringify(e)}\n\n`).join(''));
    };
    const result=await translate({apiKey:'test-only',input:{cues:[{id:'original-current-id',en:'He goes quicker again.',startMs:1200,endMs:2200}],previous:[{id:'original-context-id',en:'Kimi Antonelli is on a flying lap.',startMs:0,endMs:1000}],profile:{season:2026,eventId:'united-states'},complete:true},signal:new AbortController().signal});
    assert.equal(result.segments[0].cueId,'original-current-id');assert.equal(result.segments[0].runs[0].driver.number,12);assert.equal(result.text,'他又快了一些。');
  }finally {globalThis.fetch=originalFetch;}
});
