// Synthetic interoperability fixtures. Never reads the user's archive or keys.
import {digest, canonical} from '../core/files.mjs';
import {sourceId} from '../core/subtitle-cache.mjs';
import {Archive} from '../core/archive.mjs';
import {SubtitleCache} from '../core/subtitle-cache.mjs';
import {Annotations} from '../core/annotations.mjs';
import {naturalTranscript} from '../core/natural-subtitles.mjs';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

export const bundleID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export function envelope(namespace, records, number = 1, extra = {}) {
  const formats = {records: 'videolivetrans-archive', annotations: 'f1livetranslator-annotations', subtitles: 'f1livetranslator-subtitles'};
  const body = {format: formats[namespace], version: 1, id: bundleID(number), [namespace === 'subtitles' ? 'records' : 'events']: records, ...extra};
  return {...body, sha256: digest(body)};
}
export function syntheticScenario() {
  const mediaId = '1000000001', trackId = 'en-live', recordingId = 'watch-one';
  let sequence = 0;
  const event = (type, data, options = {}) => {
    const number = ++sequence;
    return {version: 1, id: `event-${String(number).padStart(3, '0')}`, type, mediaId, deviceId: 'device-one', createdAt: `2026-11-01T00:00:${String(number).padStart(2, '0')}.000Z`, data, ...options};
  };
  const source = {mediaId, trackId, startMs: 5000, endMs: 7000, en: 'Leclerc is closing', verified: false};
  source.id = sourceId(mediaId, trackId, source);
  const future = {mediaId, trackId, startMs: 7000, endMs: 9000, en: 'on the leader.', verified: true};
  future.id = sourceId(mediaId, trackId, future);
  const driver = {id: 'charles-leclerc', number: 16, color: '#E8002D', nameZh: '勒克莱尔', teamName: '法拉利'};
  const unitId = 'a'.repeat(64);
  const blocks = [
    {id: 'b'.repeat(64), unitId, index: 0, text: '勒克莱尔', startMs: 5000, endMs: 6000, sourceCueIds: [source.id], runs: [{text: '勒克莱尔', driver}]},
    {id: 'c'.repeat(64), unitId, index: 1, text: '正在逼近。', startMs: 6000, endMs: 7000, sourceCueIds: [source.id, future.id], runs: [{text: '正在逼近。'}]}
  ];
  const cue = (id, en, startMs) => event('cue', {id, recordingId, trackId, en, startMs, timebase: 'f1tv-content-ms', epoch: 0, previous: []});
  const initial = [
    event('rename', {title: '2026 测试大奖赛 · 正赛'}),
    event('media', {title: 'Synthetic Grand Prix', url: `https://f1tv.formula1.com/detail/${mediaId}/synthetic?action=play`, kind: 'vod'}),
    event('recording', {id: recordingId, startedAt: '2026-11-01T00:00:00.000Z'}),
    cue('legacy-cue', 'Box, box.', 1000),
    event('cueEnd', {cueId: 'legacy-cue', endMs: 3000, revision: 1, reason: 'replace'}),
    event('translation', {cueId: 'legacy-cue', text: '进站，进站。', model: 'fixture', status: 'complete'}),
    event('translation', {cueId: 'legacy-cue', text: '', model: 'fixture', status: 'failed'}),
    cue('natural-cue', source.en, 5200),
    event('cueEnd', {cueId: 'natural-cue', endMs: 7100, revision: 1, reason: 'replace'}),
    event('translation', {cueId: 'natural-cue', text: blocks.map(b => b.text).join(''), model: 'fixture', status: 'complete', natural: true, naturalBlocks: blocks}),
    cue('source-only-cue', 'Track clear.', 11000),
    event('cueEnd', {cueId: 'source-only-cue', endMs: 13000, revision: 2, reason: 'pause'}),
    event('cueEnd', {cueId: 'source-only-cue', endMs: 12000, revision: 1, reason: 'replace'}),
    event('translation', {cueId: 'source-only-cue', text: '', model: 'fixture', status: 'complete', natural: true, naturalBlocks: []})
  ];
  const root = event('progress', {positionMs: 14000, recordingId, timebase: 'f1tv-content-ms', parents: []});
  const left = event('progress', {positionMs: 11000, recordingId, timebase: 'f1tv-content-ms', parents: [root.id]});
  const right = event('progress', {positionMs: 6000, recordingId, timebase: 'f1tv-content-ms', parents: [root.id]}, {deviceId: 'device-two'});
  initial.push(root, left, right);
  const annotation = (id, kind, data) => ({version: 1, id, kind, mediaId, deviceId: 'device-one', createdAt: '2026-11-01T01:00:00.000Z', data});
  const flag = {positionMs: 5900, timebase: 'f1tv-content-ms', recordingId, en: source.en, zh: '勒克莱尔', enCueId: 'natural-cue', zhCueId: blocks[0].id};
  const annotations = [annotation('delete-first', 'deleteFlag', {flagId: 'deleted-flag'}), annotation('kept-flag', 'flag', flag), annotation('deleted-flag', 'flag', {...flag, positionMs: 4000}), annotation('profile', 'profile', {season: 2026, eventId: 'test'})];
  const cacheOnly = {kind: 'translation', key: 'f'.repeat(64), result: {text: '未来的缓存内容，不属于观看记录。', model: 'fixture'}};
  const verified = {...source, verified: true};
  const packages = [
    {namespace: 'records', file: bundleID(1) + '.json', body: envelope('records', initial)},
    {namespace: 'subtitles', file: bundleID(2) + '.json', body: envelope('subtitles', [{kind: 'source', ...source}, {kind: 'source', ...future}, cacheOnly], 2)},
    {namespace: 'annotations', file: bundleID(3) + '.json', body: envelope('annotations', annotations, 3)},
    {namespace: 'subtitles', file: bundleID(4) + '.json', body: envelope('subtitles', [{kind: 'source', ...verified}], 4)}
  ];
  const backward = event('progress', {positionMs: 2000, recordingId, timebase: 'f1tv-content-ms', parents: [left.id]});
  return {mediaId, initial, annotations, source, future, verified, blocks, packages, backward};
}

export function normalizeLibrary(library) {
  return {media: library.media.map(m => ({id: m.id, title: m.title, updatedAt: m.updatedAt, total: m.total, translated: m.translated, visits: m.visits,
    progress: m.progress.map(p => ({id: p.id, deviceId: p.deviceId, createdAt: p.createdAt, positionMs: p.positionMs})),
    flags: m.flags.map(f => ({id: f.id, positionMs: f.positionMs, en: f.en, zh: f.zh, enCueId: f.enCueId ?? null, zhCueId: f.zhCueId ?? null})),
    rows: m.rows.map(r => ({id: r.id, en: r.en, zh: r.zh, startMs: r.startMs, endMs: r.endMs ?? null, status: r.status, natural: !!r.natural, runs: r.runs || [], sources: r.sources || [], timingSource: r.timingSource}))
  }))};
}

export async function desktopExpected(scenario, reverse = false) {
  const directory = await mkdtemp(join(tmpdir(), 'f1-reader-golden-'));
  const archive = new Archive(join(directory, 'fixture.sqlite'), 'fixture-device');
  try {
    const subtitles = new SubtitleCache(archive), annotations = new Annotations(archive);
    archive.ingest(reverse ? [...scenario.initial].reverse() : scenario.initial);
    annotations.ingest(scenario.annotations, true);
    subtitles.putSources(scenario.mediaId, scenario.source.trackId, [scenario.source, scenario.future, scenario.verified], true);
    const media = archive.mediaList().map(m => {
      const sourceCues = archive.cues(m.id).map(c => {
        const source = subtitles.match(m.id, c.trackId, c);
        return source?.verified ? {...c, observedStartMs: c.startMs, observedEndMs: c.endMs, startMs: source.startMs, endMs: source.endMs, timingSource: 'source', sourceCueId: source.id} : {...c, timingSource: 'observed', sourceCueId: c.sourceCueId || source?.id};
      });
      return {...m, updatedAt: m.updated_at, flags: annotations.flags(m.id), rows: naturalTranscript(sourceCues)};
    });
    return normalizeLibrary({media});
  } finally { archive.close(); await rm(directory, {recursive: true, force: true}); }
}

export function canonicalVectors() {
  return [
    '[-0,1.0,1e-6,1e-7,1e20,1e21,9007199254740993,0.00001]',
    '{"2":2,"10":10,"unknown":{"中文":"a/b\\n\\t"},"array":[3,1,2]}',
    '{"é":1,"e\\u0301":2,"😀":3,"\\ue000":4}',
    '{"lone":"\\ud800","backslash":"\\\\","quote":"\\\""}',
    '{"duplicate":1,"duplicate":2,"__proto__":{"source":"data"}}'
  ].map(raw => ({raw, canonical: canonical(JSON.parse(raw)), sha256: digest(JSON.parse(raw))}));
}
