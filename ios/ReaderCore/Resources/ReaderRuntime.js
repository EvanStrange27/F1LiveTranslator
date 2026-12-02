/* Trusted, bundled code. Archive text is passed as data, never evaluated.
 * The only native bridge is a pure UTF-8 SHA-256 function, __sha256.
 * Compatibility reference: core/files, archive, subtitle-cache, annotations,
 * rich-text, natural-subtitles and desktop/service.sourceTranscript.
 */
(function (global) {
  'use strict';
  const ID = /^[A-Za-z0-9:_-]{1,150}$/;
  const HEX = /^[a-f0-9]{64}$/;
  const formats = {
    records: 'videolivetrans-archive',
    annotations: 'f1livetranslator-annotations',
    subtitles: 'f1livetranslator-subtitles'
  };
  const validID = x => typeof x === 'string' && ID.test(x);
  const integer = x => Number.isSafeInteger(x) && x >= 0;
  const binary = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const chronological = (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  const requireValue = (condition, message) => { if (!condition) throw new Error(message); };

  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Invalid number');
    return JSON.stringify(value);
  }
  const digest = value => global.__sha256(canonical(value));

  function cleanRuns(text, runs) {
    if (!Array.isArray(runs) || runs.length > 100 || runs.some(r => typeof r?.text !== 'string') || runs.map(r => r.text).join('') !== text) return [];
    return runs.map(r => {
      const d = r.driver;
      return {text: r.text, ...(d && typeof d.id === 'string' && /^[a-z0-9-]{1,80}$/.test(d.id) && Number.isInteger(d.number) && d.number > 0 && d.number < 100 && typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color) && typeof d.nameZh === 'string' && d.nameZh.length < 100 && typeof d.teamName === 'string' && d.teamName.length < 100 ? {driver: d} : {})};
    });
  }

  function cleanNaturalBlocks(blocks) {
    requireValue(Array.isArray(blocks) && blocks.length > 0 && blocks.length <= 24, '自然字幕片段无效');
    let end = -1;
    return blocks.map(b => {
      requireValue(b && HEX.test(b.id) && HEX.test(b.unitId) && typeof b.text === 'string' && b.text.trim() && b.text.length <= 1200 && integer(b.startMs) && integer(b.endMs) && b.endMs > b.startMs && b.startMs >= end && Array.isArray(b.sourceCueIds) && b.sourceCueIds.length && b.sourceCueIds.every(validID), '自然字幕时间或来源无效');
      end = b.endMs;
      return {...b, runs: cleanRuns(b.text, b.runs)};
    });
  }

  function validMediaURL(text) {
    // Foundation and browser URL implementations aren't needed inside JSC.
    // The writer only emits canonical F1 TV detail URLs.
    return typeof text === 'string' && /^https:\/\/f1tv\.formula1\.com\/detail\/\d+\//.test(text) && !/[\u0000-\u0020\\]/.test(text);
  }

  function validateArchive(e) {
    requireValue(e?.version === 1 && ['media', 'rename', 'recording', 'cue', 'cueEnd', 'translation', 'progress'].includes(e.type) && validID(e.id) && validID(e.mediaId) && validID(e.deviceId) && e.data && typeof e.createdAt === 'string' && Number.isFinite(Date.parse(e.createdAt)), '不支持或损坏的记录格式');
    const d = e.data;
    switch (e.type) {
    case 'media': requireValue(validMediaURL(d.url) && typeof d.title === 'string' && d.title.length <= 400 && ['vod', 'live', 'unknown'].includes(d.kind), '场次资料无效'); break;
    case 'rename': requireValue(typeof d.title === 'string' && d.title.trim() && d.title.length <= 400, '场次名称无效'); break;
    case 'recording': requireValue(validID(d.id) && typeof d.startedAt === 'string', '观看记录无效'); break;
    case 'cue': requireValue(validID(d.id) && validID(d.recordingId) && typeof d.trackId === 'string' && typeof d.en === 'string' && d.en.trim() && d.en.length <= 4000 && integer(d.startMs) && d.timebase === 'f1tv-content-ms' && Array.isArray(d.previous) && d.previous.every(t => typeof t === 'string' && t.length <= 4000), '字幕记录无效'); break;
    case 'cueEnd': requireValue(validID(d.cueId) && integer(d.endMs) && integer(d.revision) && typeof d.reason === 'string', '字幕结束时间无效'); break;
    case 'progress': requireValue(integer(d.positionMs) && d.timebase === 'f1tv-content-ms' && Array.isArray(d.parents) && d.parents.every(validID), '进度无效'); break;
    case 'translation':
      requireValue(validID(d.cueId) && typeof d.text === 'string' && d.text.length <= 12000 && typeof d.model === 'string' && ['complete', 'failed'].includes(d.status), '翻译记录无效');
      if (d.natural) {
        requireValue(Array.isArray(d.naturalBlocks), '自然字幕档案无效');
        if (d.naturalBlocks.length) requireValue(cleanNaturalBlocks(d.naturalBlocks).map(b => b.text).join('') === d.text, '自然字幕档案全文不完整');
        else requireValue(!d.text, '自然字幕片段缺失');
      }
      break;
    }
  }

  function validateAnnotation(e) {
    requireValue(e?.version === 1 && validID(e.id) && validID(e.mediaId) && validID(e.deviceId) && typeof e.createdAt === 'string' && Number.isFinite(Date.parse(e.createdAt)) && ['flag', 'deleteFlag', 'profile'].includes(e.kind) && e.data, '标记资料格式无效');
    const d = e.data;
    if (e.kind === 'flag') requireValue(integer(d.positionMs) && d.timebase === 'f1tv-content-ms' && validID(d.recordingId) && typeof d.en === 'string' && d.en.length <= 4000 && typeof d.zh === 'string' && d.zh.length <= 12000, '标记时刻或字幕无效');
    if (e.kind === 'deleteFlag') requireValue(validID(d.flagId), '标记 ID 无效');
    if (e.kind === 'profile') requireValue((d.season === null || Number.isInteger(d.season) && d.season >= 1950 && d.season <= 2100) && (d.eventId === null || typeof d.eventId === 'string' && /^[a-z0-9-]{1,80}$/.test(d.eventId)), '赛季或场次无效');
  }

  function validateCachedTranslation(r) {
    const value = r.result;
    requireValue(HEX.test(r.key) && typeof value?.text === 'string' && value.text.trim() && value.text.length <= 12000 && typeof value.model === 'string', '预译结果无效');
    if (value.layout === 'natural') requireValue(cleanNaturalBlocks(value.blocks).map(b => b.text).join('') === value.text, '自然字幕全文不完整');
    if (value.segments !== undefined) {
      const s = value.segments;
      requireValue(Array.isArray(s) && s.length > 0 && s.length <= 12 && s.every(x => x && validID(x.cueId) && typeof x.text === 'string' && x.text.trim()) && new Set(s.map(x => x.cueId)).size === s.length && s.map(x => x.text).join('').replace(/\s/g, '') === value.text.replace(/\s/g, ''), '预译分段无效');
    }
    // Validation is required for atomic mixed packages. Results are never stored
    // or used as watched captions, including invalid old empty-name caches.
  }

  function prepared(domain, id, value, verified = false) {
    const body = canonical(value);
    return {domain, id, body, digest: global.__sha256(body), verified};
  }

  function decode(raw, namespace) {
    requireValue(Object.prototype.hasOwnProperty.call(formats, namespace), '不支持的记录目录');
    requireValue(typeof raw === 'string' && raw.length <= 32 * 1024 * 1024, '同步包过大');
    if (namespace !== 'records') requireValue(raw.length <= 8 * 1024 * 1024, '字幕或标记包过大');
    const value = JSON.parse(raw);
    requireValue(value && !Array.isArray(value) && typeof value === 'object', '记录包格式无效');
    const sha256 = value.sha256;
    delete value.sha256;
    requireValue(value.format === formats[namespace] && value.version === 1, '不支持的记录包版本');
    requireValue(typeof sha256 === 'string' && digest(value) === sha256, '记录包校验失败');
    const items = [];
    if (namespace === 'records' || namespace === 'annotations') {
      requireValue(Array.isArray(value.events) && value.events.length <= (namespace === 'records' ? 30000 : 500), '记录包大小无效');
      for (const e of value.events) {
        (namespace === 'records' ? validateArchive : validateAnnotation)(e);
        items.push(prepared(namespace, e.id, e));
      }
    } else {
      requireValue(Array.isArray(value.records) && value.records.length <= 500, '预读缓存大小无效');
      for (const r of value.records) {
        requireValue(r && typeof r === 'object', '预读缓存记录无效');
        if (r.kind === 'translation') { validateCachedTranslation(r); continue; }
        requireValue(r.kind === 'source', '未知预读缓存记录');
        requireValue(typeof r.mediaId === 'string' && /^\d+$/.test(r.mediaId) && typeof r.trackId === 'string' && r.trackId.length <= 300 && integer(r.startMs) && integer(r.endMs) && r.endMs > r.startMs && typeof r.en === 'string' && r.en.trim() && r.en.length <= 1200, '预读字幕时间或文本无效');
        // Match the writer: derive identity, don't trust the supplied id.
        const id = digest({mediaId: r.mediaId, trackId: r.trackId, startMs: r.startMs, endMs: r.endMs, en: r.en});
        const source = {id, mediaId: r.mediaId, trackId: r.trackId, startMs: r.startMs, endMs: r.endMs, en: r.en, verified: r.verified === true};
        items.push(prepared('sources', id, source, source.verified));
      }
    }
    return JSON.stringify({items});
  }

  function naturalTranscript(cues) {
    const natural = cues.filter(c => c.natural), legacy = cues.filter(c => !c.natural), blocks = new Map();
    for (const c of natural) for (const b of c.naturalBlocks || []) {
      const prior = blocks.get(b.id);
      if (!prior || prior.receivedAt < c.receivedAt) blocks.set(b.id, {...b, trackId: c.trackId, receivedAt: c.receivedAt, model: c.model, profile: c.profile, mediaId: c.mediaId});
    }
    const covered = new Set(), coveredSources = new Set(), rows = [];
    for (const b of blocks.values()) {
      const sources = natural.filter(c => c.trackId === b.trackId && b.sourceCueIds.includes(c.sourceCueId));
      for (const c of sources) { covered.add(c.id); coveredSources.add(c.trackId + ':' + c.sourceCueId); }
      const unique = [...new Map(sources.map(c => [c.sourceCueId, c])).values()].sort((a, b) => a.startMs - b.startMs);
      rows.push({...b, zh: b.text, en: unique.map(c => c.en).join(' '), status: 'complete', natural: true, timingSource: 'semantic', sources: unique.map(c => ({id: c.id, sourceCueId: c.sourceCueId, en: c.en, startMs: c.startMs, endMs: c.endMs}))});
    }
    return [...legacy.filter(c => !coveredSources.has(c.trackId + ':' + c.sourceCueId)), ...natural.filter(c => !covered.has(c.id)).map(c => ({...c, status: c.zh ? 'complete' : 'source-only'})), ...rows].sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));
  }

  function project(raw) {
    const {records = [], annotations = [], sources = []} = JSON.parse(raw);
    const media = new Map(), cues = new Map(), recordings = new Map(), ends = new Map(), translations = new Map(), renames = new Map();
    const checkpointEvents = [], sourcesByTrack = new Map();
    for (const s of sources) {
      const key = JSON.stringify([s.mediaId, s.trackId]);
      if (!sourcesByTrack.has(key)) sourcesByTrack.set(key, []);
      sourcesByTrack.get(key).push(s);
    }
    for (const list of sourcesByTrack.values()) list.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || binary(a.id, b.id));
    for (const e of records) {
      const d = e.data;
      switch (e.type) {
      case 'media': {
        const m = media.get(e.mediaId);
        if (m) { m.url = d.url; m.kind = d.kind; m.updatedAt = m.updatedAt > e.createdAt ? m.updatedAt : e.createdAt; }
        else media.set(e.mediaId, {id: e.mediaId, title: d.title, url: d.url, kind: d.kind, updatedAt: e.createdAt});
        break;
      }
      case 'rename': if (!renames.has(e.mediaId) || chronological(renames.get(e.mediaId), e) < 0) renames.set(e.mediaId, e); break;
      case 'recording': if (!recordings.has(d.id)) recordings.set(d.id, e); break;
      case 'cue':
        if (!cues.has(d.id)) cues.set(d.id, {data: d, mediaId: e.mediaId, receivedAt: e.createdAt});
        if (media.has(e.mediaId)) { const m = media.get(e.mediaId); m.updatedAt = m.updatedAt > e.createdAt ? m.updatedAt : e.createdAt; }
        break;
      case 'cueEnd': if (!ends.has(d.cueId) || d.revision > ends.get(d.cueId).revision) ends.set(d.cueId, d); break;
      case 'translation': {
        const old = translations.get(d.cueId);
        const order = old ? Number(d.status === 'complete') - Number(old.data.status === 'complete') || binary(e.createdAt, old.createdAt) || binary(e.id, old.id) : 1;
        if (order > 0) translations.set(d.cueId, e);
        break;
      }
      case 'progress': checkpointEvents.push(e); break;
      }
    }
    for (const [id, e] of renames) if (media.has(id)) { const m = media.get(id); m.title = e.data.title; m.updatedAt = m.updatedAt > e.createdAt ? m.updatedAt : e.createdAt; }

    const result = [];
    for (const m of media.values()) {
      const observed = [...cues.values()].filter(c => c.mediaId === m.id).sort((a, b) => a.data.startMs - b.data.startMs || binary(a.receivedAt, b.receivedAt) || binary(a.data.id, b.data.id));
      const watched = observed.map(c => {
        const t = translations.get(c.data.id)?.data || {};
        const row = {...c.data, mediaId: m.id, endMs: ends.get(c.data.id)?.endMs ?? null, zh: t.text || '', runs: cleanRuns(t.text || '', t.runs), profile: t.profile || null, model: t.model, status: t.status || 'pending', receivedAt: c.receivedAt, sourceCueId: t.sourceCueId, ...(t.natural ? {natural: true, naturalBlocks: t.naturalBlocks || []} : {})};
        const matches = (sourcesByTrack.get(JSON.stringify([m.id, row.trackId])) || []).filter(s => s.endMs > row.startMs - 1500 && s.startMs < row.startMs + 1500 && s.en === row.en).sort((a, b) => Math.abs(a.startMs - row.startMs) - Math.abs(b.startMs - row.startMs));
        const source = matches[0];
        return source?.verified ? {...row, observedStartMs: row.startMs, observedEndMs: row.endMs, startMs: source.startMs, endMs: source.endMs, timingSource: 'source', sourceCueId: source.id} : {...row, timingSource: 'observed', sourceCueId: row.sourceCueId || source?.id};
      });
      const events = annotations.filter(e => e.mediaId === m.id).sort((a, b) => binary(a.id, b.id));
      const deleted = new Set(events.filter(e => e.kind === 'deleteFlag').map(e => e.data.flagId));
      const flags = events.filter(e => e.kind === 'flag' && !deleted.has(e.id)).map(e => ({id: e.id, deviceId: e.deviceId, createdAt: e.createdAt, ...e.data})).sort((a, b) => a.positionMs - b.positionMs || a.id.localeCompare(b.id));
      const checkpoints = checkpointEvents.filter(e => e.mediaId === m.id), parents = new Set(checkpoints.flatMap(e => e.data.parents));
      const progress = checkpoints.filter(e => !parents.has(e.id)).map(e => ({id: e.id, deviceId: e.deviceId, createdAt: e.createdAt, ...e.data}));
      const rows = naturalTranscript(watched).map(r => ({...r, runs: cleanRuns(r.zh || '', r.runs), natural: !!r.natural, sources: r.sources || []}));
      result.push({...m, total: observed.length, translated: observed.filter(c => translations.get(c.data.id)?.data.status === 'complete').length, visits: [...recordings.values()].filter(e => e.mediaId === m.id).length, progress, flags, rows});
    }
    result.sort((a, b) => binary(b.updatedAt, a.updatedAt));
    return JSON.stringify({media: result});
  }

  global.ReaderRuntime = Object.freeze({canonicalJSON: raw => canonical(JSON.parse(raw)), decode, project});
})(globalThis);
