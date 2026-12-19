// Import of the Excel export from the body scale (Fit Profile) and the card showing its values.
// Loaded before extras.js; the UI functions use helpers from index.html and extras.js.
const SCALE_VERSION='2026-12-19d'; // index.html compares this, so a mix of old and new files is noticed

// <logic>
// key, column heading in the export, label shown, unit, decimals
const SCALE_METRICS=[
  ['bmi','BMI','BMI','',2],
  ['skeletal','Skelettmuskeln(%)','Skeletal muscle','%',2],
  ['muscle','Muskelmasse(kg)','Muscle mass','kg',2],
  ['protein','Protein(%)','Protein','%',2],
  ['bmr','Grundumsatz(kcal)','Basal metabolic rate','kcal',0],
  ['lean','Fettfreie Masse(kg)','Fat-free mass','kg',2],
  ['subfat','Subkutanes Fett(%)','Subcutaneous fat','%',2],
  ['visceral','Viszerales Fett','Visceral fat','',0],
  ['water','Körperwasser(%)','Body water','%',2],
  ['bone','Knochenmasse(kg)','Bone mass','kg',2],
  ['age','STOFFWECHSELALTER','Metabolic age','years',0],
];
const SCALE_COLUMNS={time:'Zeitpunkt der Messung',kg:'Gewicht(kg)',fat:'Körperfett(%)',type:'Körpertyp'};

const xmlText=s=>s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g,(all,name)=>{
  if(name[0]!=='#')return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[name];
  return String.fromCodePoint(name[1]==='x'?parseInt(name.slice(2),16):Number(name.slice(1)));
});
const textRuns=xml=>[...xml.matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map(m=>xmlText(m[1])).join('');

// Rows of a worksheet as {columnLetters: text}.
function sheetRows(sheetXml,sharedXml){
  const shared=[...(sharedXml||'').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m=>textRuns(m[1]));
  return [...sheetXml.matchAll(/<row\b[^>]*?>([\s\S]*?)<\/row>/g)].map(row=>{
    const cells={};
    for(const [,attributes,body=''] of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
      const column=/\br="([A-Z]+)/.exec(attributes)?.[1],type=/\bt="(\w+)"/.exec(attributes)?.[1];
      const value=/<v(?: [^>]*)?>([^<]*)<\/v>/.exec(body)?.[1];
      if(!column)continue;
      cells[column]=type==='s'?shared[Number(value)]??'':type==='inlineStr'?textRuns(body):xmlText(value??'');
    }
    return cells;
  });
}

// "05/12/2026 08:43:03" (day first), or the day number Excel uses after re-saving.
function scaleTime(text){
  const s=String(text??'').trim(),m=/^([0-9]{1,2})[/.]([0-9]{1,2})[/.]([0-9]{4})(?: +([0-9]{1,2}):([0-9]{2}))?/.exec(s);
  const two=n=>String(n??0).padStart(2,'0');
  let date,time;
  if(m){date=m[3]+'-'+two(m[2])+'-'+two(m[1]);time=two(m[4])+':'+two(m[5])}
  else if(/^[0-9]{5}(\.[0-9]+)?$/.test(s)){
    const iso=new Date(Math.round((Number(s)-25569)*1440)*60000).toISOString();
    date=iso.slice(0,10);time=iso.slice(11,16);
  }else return null;
  return isRealDate(date)?{date,time}:null;
}
const scaleNumber=text=>{const v=parseFloat(String(text??'').replace(',','.'));return v>0?v:null};

function cleanScaleDay(day){
  if(!day||typeof day.date!=='string'||!isRealDate(day.date))return null;
  const values={};
  for(const [key] of SCALE_METRICS){const v=scaleNumber(day.values?.[key]);if(v!==null)values[key]=v}
  if(typeof day.values?.type==='string'&&day.values.type)values.type=day.values.type.slice(0,40);
  return Object.keys(values).length?{date:day.date,time:String(day.time||''),values}:null;
}

// One reading per day (the latest one). Returns null when this is not a scale export.
function parseScale(rows){
  const headings=Object.entries(rows[0]??{});
  const column=title=>headings.find(([,text])=>text.trim().toLowerCase()===title.toLowerCase())?.[0];
  const timeColumn=column(SCALE_COLUMNS.time),kgColumn=column(SCALE_COLUMNS.kg);
  if(!timeColumn||!kgColumn)return null;
  const byDate=new Map();
  for(const row of rows.slice(1)){
    const when=scaleTime(row[timeColumn]),kg=scaleNumber(row[kgColumn]);
    if(!when||kg===null||kg>1000)continue;
    if(byDate.has(when.date)&&byDate.get(when.date).time>=when.time)continue;
    const fat=scaleNumber(row[column(SCALE_COLUMNS.fat)]);
    const values=Object.fromEntries(SCALE_METRICS.map(([key,title])=>[key,row[column(title)]]));
    const day=cleanScaleDay({...when,values:{...values,type:row[column(SCALE_COLUMNS.type)]}});
    byDate.set(when.date,{...when,kg,fat:fat!==null&&fat<=80?fat:null,values:day?.values??{}});
  }
  return [...byDate.values()].sort((a,b)=>a.date<b.date?-1:1);
}

// Adds only what is missing: nothing already stored is changed or doubled.
function mergeScale(entries,measurements,scale,readings){
  const weighed=new Set(entries.map(x=>x.date));
  const weights=readings.filter(r=>!weighed.has(r.date))
    .map(r=>({id:Date.now()+Math.random(),date:r.date,kg:r.kg,note:'Scale',time:r.time}));
  const body=addFat(measurements,Object.fromEntries(readings.map(r=>[r.date,r.fat])));
  const days=new Map(scale.map(d=>[d.date,d]));let detailDays=0;
  for(const r of readings){
    const old=days.get(r.date),values={...r.values,...old?.values};
    if(Object.keys(values).length===Object.keys(old?.values??{}).length)continue;
    days.set(r.date,{date:r.date,time:old?.time||r.time,values});detailDays++;
  }
  const byDate=(a,b)=>a.date<b.date?-1:1;
  return {entries:[...entries,...weights].sort(byDate),measurements:body.list,scale:[...days.values()].sort(byDate),
    added:{weights:weights.length,fat:body.added,details:detailDays}};
}

// An .xlsx file is a zip archive; returns the requested files in it as text.
async function readZip(buffer,names){
  const view=new DataView(buffer),decoder=new TextDecoder();
  let end=buffer.byteLength-22;
  while(end>=0&&view.getUint32(end,true)!==0x06054b50)end--;
  if(end<0)throw new Error('not an Excel (.xlsx) file');
  const files={};
  let at=view.getUint32(end+16,true);
  for(let i=0;i<view.getUint16(end+10,true);i++){
    const method=view.getUint16(at+10,true),size=view.getUint32(at+20,true),nameLength=view.getUint16(at+28,true);
    const local=view.getUint32(at+42,true),name=decoder.decode(new Uint8Array(buffer,at+46,nameLength));
    at+=46+nameLength+view.getUint16(at+30,true)+view.getUint16(at+32,true);
    if(!names.includes(name))continue;
    const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true);
    const data=new Uint8Array(buffer,start,size);
    if(method===0)files[name]=decoder.decode(data);
    else if(method===8)files[name]=await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    else throw new Error('unsupported compression in this file');
  }
  return files;
}
async function readScaleFile(buffer){
  const sheet='xl/worksheets/sheet1.xml',shared='xl/sharedStrings.xml';
  const files=await readZip(buffer,[sheet,shared]);
  return files[sheet]?parseScale(sheetRows(files[sheet],files[shared])):null;
}
// </logic>

function scaleValue(key,value){
  const [,,,unit,decimals]=SCALE_METRICS.find(m=>m[0]===key);
  if(unit==='kg')return toUnit(value).toFixed(decimals)+' '+state.unit;
  return value.toFixed(decimals)+(unit?' '+unit:'');
}
function scaleChange(key,value,before){
  if(before==null)return '—';
  const [,,,unit,decimals]=SCALE_METRICS.find(m=>m[0]===key);
  const change=unit==='kg'?diff(value,before):shownChange(value,before);
  return (change>0?'+':'')+change.toFixed(decimals);
}
const scaleRows=(day,before)=>SCALE_METRICS.filter(([key])=>day.values[key]!=null)
  .map(([key,,label])=>[label,scaleValue(key,day.values[key]),scaleChange(key,day.values[key],before?.values[key])]);

function renderScale(){
  const box=$('scaleData'),day=extra.scale[extra.scale.length-1];
  if(!day){box.replaceChildren(element('div','Nothing imported yet.','empty'));return}
  const before=extra.scale[extra.scale.length-2];
  const title='Latest reading: '+showDate(day.date)+(day.values.type?' · body type: '+day.values.type:'')+' · '+extra.scale.length+' days stored';
  box.replaceChildren(element('p',title),table(['Value','Latest','Change'],scaleRows(day,before)));
}
// Extra lines under the calendar for the picked day.
function scaleDetail(box,date){
  const day=extra.scale.find(d=>d.date===date);
  if(day)box.append(element('div',scaleRows(day).map(([label,value])=>label+': '+value).join(' · ')));
}

$('impScale').onclick=()=>$('scaleFile').click();
$('scaleFile').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  const message=text=>{$('scaleMsg').textContent=text};
  try{
    const readings=await readScaleFile(await file.arrayBuffer());
    if(!readings?.length)message('No scale readings found. Pick the Excel export from your scale app.');
    else{
      const merged=mergeScale(state.entries,extra.measurements,extra.scale,readings),{weights,fat,details}=merged.added;
      state={...state,entries:merged.entries};save();
      updateExtra({measurements:merged.measurements,scale:merged.scale});render();
      message(weights+fat+details===0?'Nothing new: all '+readings.length+' days in this file are already in the app.'
        :'Added '+weights+' new weigh-ins, '+fat+' body fat readings and scale details for '+details+' days. Existing data was kept.');
    }
  }catch(err){message('Could not read that file: '+err.message)}
  event.target.value='';
};
