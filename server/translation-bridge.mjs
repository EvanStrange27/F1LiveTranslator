import http from 'node:http';
import {readFile, writeFile, mkdir, appendFile} from 'node:fs/promises';
import {randomBytes, createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {MODEL, validateInput, translate} from './openai-translation.mjs';

const root = new URL('../', import.meta.url);
const raw = await readFile(new URL('api-key.txt', root), 'utf8');
const apiKey = raw.match(/sk-[A-Za-z0-9_-]+/)?.[0];
if (!apiKey) throw new Error('No OpenAI API key found in api-key.txt');
const port = Number(process.env.F1_BRIDGE_PORT || 8765);
const token = randomBytes(24).toString('hex');
const origin = 'https://f1tv.formula1.com';
const startedAt = new Date().toISOString();
const logFile = new URL(`reports/translation-requests-${startedAt.replace(/[:.]/g,'-')}.jsonl`, root);
await mkdir(new URL('reports/', root), {recursive:true});
let active = 0, calls = 0, cacheHits = 0, failures = 0, estimatedUsd = 0;
let usage = {input_tokens:0, output_tokens:0};
const cache = new Map();
const controllers = new Set();

function json(response, status, value) {
  response.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'});
  response.end(JSON.stringify(value));
}

const server = http.createServer(async (request, response) => {
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host)) return json(response,403,{error:'Host not allowed'});
  const requestOrigin=request.headers.origin;
  if (requestOrigin && requestOrigin !== origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(requestOrigin)) return json(response,403,{error:'Origin not allowed'});
  response.setHeader('Access-Control-Allow-Origin', requestOrigin || origin);
  response.setHeader('Vary','Origin');
  response.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers','Content-Type, X-F1-Token');
  response.setHeader('Access-Control-Allow-Private-Network','true');
  if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
  if (request.method === 'GET' && request.url === '/health') return json(response,200,{ok:true,model:MODEL,active,calls,cacheHits,failures,usage,estimatedUsd});
  if (request.headers['x-f1-token'] !== token) return json(response,401,{error:'Invalid local session token'});
  if (request.method !== 'POST' || request.url !== '/translate') return json(response,404,{error:'Not found'});
  if (active >= 3 || calls >= 300) return json(response,429,{error:'Test request limit reached'});
  let body = '';
  try {
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 10000) return json(response,413,{error:'Request too large'});
    }
    const input = validateInput(JSON.parse(body));
    const cacheKey = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    response.writeHead(200, {'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    const send = value => { if (!response.destroyed) response.write(JSON.stringify(value) + '\n'); };
    if (cache.has(cacheKey)) {
      cacheHits++;
      const result = cache.get(cacheKey);
      send({type:'delta',text:result.text});
      send({type:'done',...result,cached:true,estimatedUsd:0,firstTokenMs:0,completeMs:0});
      return response.end();
    }
    active++; calls++;
    const controller = new AbortController();
    controllers.add(controller);
    response.on('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const result = await translate({apiKey,input,signal:controller.signal,onDelta:text => send({type:'delta',text})});
      estimatedUsd += result.estimatedUsd;
      usage.input_tokens += result.usage?.input_tokens || 0;
      usage.output_tokens += result.usage?.output_tokens || 0;
      cache.set(cacheKey,result);
      if (cache.size > 500) cache.delete(cache.keys().next().value);
      await appendFile(logFile,JSON.stringify({at:new Date().toISOString(),source:input.text,...result})+'\n','utf8');
      send({type:'done',...result,cached:false});
    } catch (error) {
      failures++;
      const message = error.name === 'AbortError' ? 'Request cancelled' : error.message.replace(/sk-[A-Za-z0-9_-]+/g,'[redacted]');
      send({type:'error',message});
      await appendFile(logFile,JSON.stringify({at:new Date().toISOString(),source:input.text,error:message})+'\n','utf8');
    } finally {
      controllers.delete(controller);
      active--;
      response.end();
    }
  } catch (error) {
    if (!response.headersSent) json(response,400,{error:'Invalid translation request'});
    else response.end();
  }
});

server.listen(port,'127.0.0.1',async () => {
  const session = {baseUrl:`http://127.0.0.1:${port}`,token,model:MODEL,startedAt,logFile:fileURLToPath(logFile)};
  await writeFile(new URL('reports/bridge-session.json',root),JSON.stringify(session,null,2));
  console.log(JSON.stringify({ready:true,baseUrl:session.baseUrl,model:MODEL,logFile:session.logFile}));
});
server.on('error',error => { console.error(`Bridge error: ${error.code}`); process.exitCode=1; });
process.on('SIGINT',() => { for (const controller of controllers) controller.abort(); server.close(); });
