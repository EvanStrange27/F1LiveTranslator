import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {syntheticScenario, desktopExpected, normalizeLibrary, envelope, canonicalVectors} from '../tools/ios-fixtures.mjs';

const script = await readFile(new URL('../ios/ReaderCore/Resources/ReaderRuntime.js', import.meta.url), 'utf8');
function runtime() {
  const context = vm.createContext({__sha256: text => createHash('sha256').update(text, 'utf8').digest('hex')});
  vm.runInContext(script, context);
  return context.ReaderRuntime;
}
function collect(reader, packages) {
  const items = new Map();
  for (const p of packages) for (const item of JSON.parse(reader.decode(JSON.stringify(p.body), p.namespace)).items) {
    const key = item.domain + '/' + item.id, prior = items.get(key);
    if (!prior || item.domain === 'sources' && item.verified && !prior.verified) items.set(key, item);
    else if (item.domain !== 'sources') assert.equal(item.digest, prior.digest);
  }
  return Object.fromEntries(['records', 'annotations', 'sources'].map(domain => [domain, [...items.values()].filter(i => i.domain === domain).map(i => JSON.parse(i.body))]));
}

test('iOS trusted runtime checksum vectors match the existing Node canonicalizer', () => {
  const r = runtime();
  for (const vector of canonicalVectors()) {
    assert.equal(r.canonicalJSON(vector.raw), vector.canonical);
    assert.equal(createHash('sha256').update(r.canonicalJSON(vector.raw)).digest('hex'), vector.sha256);
  }
  assert.throws(() => r.canonicalJSON('1e400'), /Invalid number/);
});

test('iOS watched projection agrees with the real desktop archive pipeline', async () => {
  const scenario = syntheticScenario(), r = runtime();
  const actual = JSON.parse(r.project(JSON.stringify(collect(r, scenario.packages))));
  assert.deepEqual(normalizeLibrary(actual), await desktopExpected(scenario));
  const race = actual.media[0];
  assert.equal(race.total, 3);
  assert.equal(race.rows.length, 4);
  assert.equal(race.flags.length, 1);
  assert.deepEqual(race.progress.map(p => p.positionMs), [11000, 6000]);
  assert.ok(race.rows.filter(r => r.natural && r.zh).every(r => r.en === 'Leclerc is closing'));
  assert.equal(race.rows.find(r => r.id === 'source-only-cue').status, 'source-only');
  assert.ok(!JSON.stringify(actual).includes('未来的缓存内容'));
  assert.equal(race.rows.find(r => r.id === 'legacy-cue').zh, '进站，进站。');
});

test('reverse and duplicate deliveries retain annotations, verified timings and progress branches', async () => {
  const scenario = syntheticScenario(), r = runtime();
  const reverse = scenario.packages.map(p => p.namespace === 'records' ? {...p, body: envelope('records', [...scenario.initial].reverse())} : p).reverse();
  const input = collect(r, [...reverse, ...reverse]);
  assert.equal(input.sources.find(s => s.id === scenario.source.id).verified, true);
  assert.deepEqual(normalizeLibrary(JSON.parse(r.project(JSON.stringify(input)))), await desktopExpected(scenario, true));
  input.records.push(scenario.backward);
  assert.deepEqual(JSON.parse(r.project(JSON.stringify(input))).media[0].progress.map(p => p.positionMs).sort((a,b)=>a-b), [2000, 6000]);
});

test('corruption, unsupported versions and malformed mixed subtitle packets fail before import', () => {
  const scenario = syntheticScenario(), r = runtime();
  const corrupt = structuredClone(scenario.packages[0].body); corrupt.events[0].data.title = 'tampered';
  assert.throws(() => r.decode(JSON.stringify(corrupt), 'records'), /校验/);
  const newer = envelope('records', scenario.initial, 1, {version: 2});
  assert.throws(() => r.decode(JSON.stringify(newer), 'records'), /版本/);
  const mixed = envelope('subtitles', [{kind:'source', ...scenario.source}, {kind:'translation', key:'f'.repeat(64), result:{text:'', model:'bad'}}]);
  assert.throws(() => r.decode(JSON.stringify(mixed), 'subtitles'), /结果/);
  assert.throws(() => r.decode('{"incomplete":', 'records'));
  assert.throws(() => r.decode('{}', 'secrets'), /目录/);
});

test('unknown properties are authenticated, input stays inert, and valid packages may exceed 256 KiB', () => {
  const scenario = syntheticScenario(), r = runtime();
  const event = structuredClone(scenario.initial[0]);
  event.extra = {metadata: 'x'.repeat(300000), script: 'globalThis.compromised = true', 'é':1, 'e\u0301':2};
  const body = envelope('records', [event]);
  const item = JSON.parse(r.decode(JSON.stringify(body), 'records')).items[0];
  assert.ok(item.body.length > 256 * 1024);
  assert.deepEqual(JSON.parse(item.body).extra, event.extra);
  const changed = structuredClone(body); changed.events[0].extra.metadata += 'x';
  assert.throws(() => r.decode(JSON.stringify(changed), 'records'), /校验/);
});

test('source matching uses overlapping intervals and invalid driver styling falls back to text', () => {
  const scenario = syntheticScenario(), r = runtime(), input = collect(r, scenario.packages);
  input.sources = [{...scenario.verified, startMs: 100, endMs: 8000}];
  const natural = input.records.find(e=>e.type==='translation' && e.data.naturalBlocks?.length);
  natural.data.naturalBlocks[0].runs[0].driver.color = 'url(https://example.invalid)';
  const projected = JSON.parse(r.project(JSON.stringify(input))).media[0];
  assert.equal(projected.rows.find(row=>row.id===scenario.blocks[0].id).sources[0].startMs, 100);
  assert.equal(projected.rows.find(row=>row.id===scenario.blocks[0].id).runs[0].driver, undefined);
});
