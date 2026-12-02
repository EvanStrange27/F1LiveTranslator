import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {syntheticScenario, desktopExpected, canonicalVectors, envelope, bundleID} from './ios-fixtures.mjs';

const destination = fileURLToPath(new URL('../ios/ReaderCore/Tests/Fixtures/', import.meta.url));
const scenario = syntheticScenario();
await mkdir(destination, {recursive: true});
await writeFile(join(destination, 'scenario.json'), JSON.stringify({packages: scenario.packages, expected: await desktopExpected(scenario)}, null, 2) + '\n');
await writeFile(join(destination, 'canonical.json'), JSON.stringify(canonicalVectors(), null, 2) + '\n');
const longRead = [];
for (let i = 0; i < 60; i++) {
  const cueID = `ui-cue-${i}`, startMs = 15000 + i * 5000;
  const event = (type, data) => ({version:1, id:`ui-${type}-${i}`, type, mediaId:scenario.mediaId, deviceId:'fixture-device', createdAt:'2026-11-01T02:00:00.000Z', data});
  longRead.push(event('cue',{id:cueID,recordingId:'watch-one',trackId:'en-live',en:`Lap ${i+1}. The gap is closing as the cars approach the next corner.`,startMs,timebase:'f1tv-content-ms',epoch:0,previous:[]}));
  longRead.push(event('cueEnd',{cueId:cueID,endMs:startMs+4500,revision:1,reason:'replace'}));
  longRead.push(event('translation',{cueId:cueID,text:`第 ${i+1} 圈。赛车接近下一个弯道，前后车之间的距离正在缩小。`,model:'synthetic-ui-fixture',status:'complete'}));
}
await writeFile(join(destination,'ui-scenario.json'),JSON.stringify({packages:[...scenario.packages,{namespace:'records',file:bundleID(5)+'.json',body:envelope('records',longRead,5)}]},null,2)+'\n');
console.log('Generated synthetic iOS fixtures and desktop-derived expectations.');
