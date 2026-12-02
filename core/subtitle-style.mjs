export function subtitleStyle(value={}){
 const clamp=(v,f,min,max)=>Number.isFinite(Number(v))?Math.min(max,Math.max(min,Number(v))):f;
 const fontSize=clamp(value.fontSize,30,18,72);
 return {fontSize,englishFontSize:clamp(value.englishFontSize,Math.max(14,Math.round(fontSize*.57)),12,64),opacity:clamp(value.opacity,.84,.15,1)};
}
