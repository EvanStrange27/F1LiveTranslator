// Reproducible public-source roster import. Never uses F1 TV credentials.
import {mkdir,writeFile} from 'node:fs/promises';
const origin='https://www.formula1.com';
const names={
 'Max Verstappen':['马克斯·维斯塔潘','维斯塔潘','Max'], 'Sergio Perez':['塞尔吉奥·佩雷兹','佩雷兹','Checo'],
 'Charles Leclerc':['夏尔·勒克莱尔','勒克莱尔','Charles'], 'Carlos Sainz':['卡洛斯·塞恩斯','塞恩斯','Carlos'],
 'Lewis Hamilton':['刘易斯·汉密尔顿','汉密尔顿','Lewis'], 'George Russell':['乔治·拉塞尔','拉塞尔','George'],
 'Lando Norris':['兰多·诺里斯','诺里斯','Lando'], 'Oscar Piastri':['奥斯卡·皮亚斯特里','皮亚斯特里','Oscar'],
 'Fernando Alonso':['费尔南多·阿隆索','阿隆索','Fernando'], 'Lance Stroll':['兰斯·斯特罗尔','斯特罗尔','Lance'],
 'Pierre Gasly':['皮埃尔·加斯利','加斯利','Pierre'], 'Esteban Ocon':['埃斯特班·奥康','奥康','Esteban'],
 'Alexander Albon':['亚历山大·阿尔本','阿尔本','Alex Albon','Alex'], 'Logan Sargeant':['洛根·萨金特','萨金特','Logan'],
 'Yuki Tsunoda':['角田裕毅','角田','Yuki'], 'Daniel Ricciardo':['丹尼尔·里卡多','里卡多','Daniel'],
 'Valtteri Bottas':['瓦尔特里·博塔斯','博塔斯','Valtteri'], 'Zhou Guanyu':['周冠宇','周冠宇','Guanyu Zhou','Zhou'],
 'Nico Hulkenberg':['尼科·霍肯伯格','霍肯伯格','Nico'], 'Kevin Magnussen':['凯文·马格努森','马格努森','Kevin'],
 'Oliver Bearman':['奥利弗·贝尔曼','贝尔曼','Ollie Bearman','Ollie'], 'Liam Lawson':['利亚姆·劳森','劳森','Liam'],
 'Franco Colapinto':['弗兰科·科拉平托','科拉平托','Franco'], 'Jack Doohan':['杰克·杜汉','杜汉','Jack'],
 'Kimi Antonelli':['基米·安东内利','安东内利','Andrea Kimi Antonelli','Kimi'],
 'Gabriel Bortoleto':['加布里埃尔·博托莱托','博托莱托','Gabriel'], 'Isack Hadjar':['伊萨克·哈贾尔','哈贾尔','Isack'],
 'Arvid Lindblad':['阿尔维德·林德布拉德','林德布拉德','Arvid'], 'Rafael Camara':['拉斐尔·卡马拉','卡马拉','Rafael'], 'Ryo Hirakawa':['平川亮','平川亮','Hirakawa']
};
const teams={mercedes:['梅赛德斯','#27F4D2'],ferrari:['法拉利','#E8002D'],'red-bull':['红牛','#3671C6'],mclaren:['迈凯伦','#FF8000'],'racing-bulls':['Racing Bulls','#6692FF'],alpine:['Alpine','#00A1E8'],haas:['哈斯','#DEE1E2'],sauber:['索伯','#52E252'],williams:['威廉姆斯','#64C4FF'],'aston-martin':['阿斯顿·马丁','#229971'],audi:['奥迪','#FF2D00'],cadillac:['凯迪拉克','#AAAAAD']};
const plain=s=>s.replace(/<svg\b[\s\S]*?<\/svg>/g,'').replace(/<span\b[^>]*class="md:hidden"[^>]*>[\s\S]*?<\/span>/g,'').replace(/<[^>]*>/g,'').replace(/&nbsp;|&#160;|\u00a0/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const ascii=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const id=s=>ascii(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
function teamId(s){if(/Red Bull Racing/i.test(s))return 'red-bull';if(/Racing Bulls|^RB |AlphaTauri/i.test(s))return 'racing-bulls';return Object.keys(teams).find(k=>new RegExp(k.replace(/-/g,' '),'i').test(s));}
async function html(path){const r=await fetch(new URL(path,origin),{signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error(`${path}: HTTP ${r.status}`);return r.text();}
function rows(s){return [...(s.match(/<tbody[\s\S]*?<\/tbody>/)?.[0]||'').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(m=>[...m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(c=>c[1]));}
const data={format:'f1livetranslator-drivers',version:1,revision:'2026-11-15.1',verifiedAt:'2026-11-15',colorSource:origin+'/en/teams',teams:Object.fromEntries(Object.entries(teams).map(([id,[nameZh,color]])=>[id,{id,nameZh,color}])),drivers:{},seasons:[]};
for(const year of [2024,2025,2026]){
 const source=`${origin}/en/results/${year}/races`,index=await html(source);
 const events=rows(index).map(c=>{const url=c[0]?.match(/href="([^" ]+\/race-result)"/)?.[1];return url?{id:url.split('/').at(-2),name:plain(c[0]),date:plain(c[1]),source:origin+url,entries:[]}:null;}).filter(Boolean);
 const season={year,source,events};let next=0;
 await Promise.all(Array.from({length:4},async()=>{for(;;){const n=next++;if(n>=events.length)return;const event=events[n];event.round=n+1;const result=await html(event.source);
  for(const c of rows(result)){if(c.length<4||!/^\d+$/.test(plain(c[1])))continue;const en=plain(c[2]),key=ascii(en),driverId=id(en),team=teamId(plain(c[3]));if(!names[key]||!team)throw new Error('Review new driver/team: '+en+' / '+plain(c[3]));const [nameZh,shortZh,...aliases]=names[key];data.drivers[driverId]={id:driverId,nameEn:en,nameZh,shortZh,aliases:[...new Set([en,key,nameZh,shortZh,en.split(' ').at(-1),...aliases])]};event.entries.push({driverId,number:Number(plain(c[1])),teamId:team});}
  if(event.entries.length&&event.entries.length<18)throw new Error(`Incomplete result ${event.source}`);
 }}));
 data.seasons.push(season);console.log(JSON.stringify({year,events:events.length,entries:events.reduce((n,e)=>n+e.entries.length,0)}));
}
await mkdir('core/data',{recursive:true});await writeFile('core/data/drivers.json',JSON.stringify(data,null,2)+'\n');
console.log(JSON.stringify({drivers:Object.keys(data.drivers).length,revision:data.revision}));
