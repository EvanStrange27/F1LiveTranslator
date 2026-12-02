import {createWrap,seal,header} from '../core/vault.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
const passphrase='VideoLiveTrans-test-口令-é';
const masterKey=Buffer.alloc(32,0x42),salt=Buffer.alloc(32,0x24);
const {envelope}=await createWrap(passphrase,{vaultId:'11111111-1111-4111-8111-111111111111',masterKeyId:'22222222-2222-4222-8222-222222222222',masterKey,salt});
const meta=header(envelope),payload={provider:'openai',key:'sk-test-vector-not-a-real-api-key',updatedAt:'2026-11-15T00:00:00.000Z',deviceId:'test-device'};
const credential=seal(masterKey,Buffer.from(JSON.stringify(payload),'utf8'),{kind:'credential-revision',vaultId:meta.vaultId,masterKeyId:meta.masterKeyId,revisionId:'33333333-3333-4333-8333-333333333333',parents:[]},Buffer.alloc(12,0x12));
await mkdir('docs/fixtures',{recursive:true});await writeFile('docs/fixtures/vault-v1.json',JSON.stringify({warning:'TEST VECTOR ONLY. Never use these keys or nonces for real credentials.',passphrase,expectedMasterKey:masterKey.toString('base64'),expectedCredential:payload,wrap:envelope,credential},null,2));console.log('Wrote docs/fixtures/vault-v1.json (test-only credentials).');
