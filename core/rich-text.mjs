export function cleanRuns(text,runs){
 if(!Array.isArray(runs)||runs.length>100||runs.some(r=>typeof r?.text!=='string')||runs.map(r=>r.text).join('')!==text)return [];
 return runs.map(r=>{const d=r.driver;return {text:r.text,...(d&&typeof d.id==='string'&&/^[a-z0-9-]{1,80}$/.test(d.id)&&Number.isInteger(d.number)&&d.number>0&&d.number<100&&typeof d.color==='string'&&/^#[0-9a-f]{6}$/i.test(d.color)&&typeof d.nameZh==='string'&&d.nameZh.length<100&&typeof d.teamName==='string'&&d.teamName.length<100?{driver:d}:{})};});
}
export function renderedText(text,runs){const valid=cleanRuns(text,runs);if(!valid.length)return text;return valid.map((r,i)=>r.text+(r.driver&&!new RegExp(`^[（(]${r.driver.number}[）)]`).test(valid[i+1]?.text||'')?`(${r.driver.number})`:'')).join('');}
