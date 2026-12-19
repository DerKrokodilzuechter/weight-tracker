// Extra features: backup reminder, quick weigh-in, calendar editing, forecast,
// monthly summary, streaks, BMI and body measurements.
// Loaded after the main script in index.html and uses its helpers.
const EXTRAS_VERSION='2.5.6'; // index.html compares this, so a mix of old and new files is noticed

// <logic>
const BACKUP_EVERY_DAYS=14,SNOOZE_DAYS=3,WEIGHT_STEP=0.05,FORECAST_WEEKS=8;
const MEASURES=[['waist','Waist (cm)',300],['chest','Chest (cm)',300],['hips','Hips (cm)',300],['fat','Body fat (%)',80]];
const daysBetween=(a,b)=>Math.round((new Date(b+'T00:00:00Z')-new Date(a+'T00:00:00Z'))/86400000);
const stepWeight=(value,delta)=>Math.min(1000,Math.max(1,Number((value+delta).toFixed(2))));
const FAT_STEP=0.05,stepFat=(value,delta)=>Math.min(80,Math.max(1,Number((value+delta).toFixed(2))));
function backupDue(lastBackup,snoozeUntil,today,hasData){
  if(!hasData||(snoozeUntil&&today<snoozeUntil))return false;
  return !lastBackup||addDays(lastBackup,BACKUP_EVERY_DAYS)<=today;
}
// A streak survives until a full day (or week) has passed without a weigh-in.
function streaks(dates,today){
  const count=(set,start,step)=>{let d=set.has(start)?start:addDays(start,-step),n=0;while(set.has(d)){n++;d=addDays(d,-step)}return n};
  return {days:count(new Set(dates),today,1),weeks:count(new Set(dates.map(mondayOf)),mondayOf(today),7)};
}
// Straight-line trend through the weekly averages of the last eight weeks.
function forecast(entries,goal,from,today){
  const oldest=addDays(mondayOf(today),-7*(FORECAST_WEEKS-1));
  const weeks=weeklyAverages(entries).filter(w=>w.start>=oldest&&w.start<=today);
  if(weeks.length<3)return {status:'few'};
  const xs=weeks.map(w=>daysBetween(weeks[0].start,w.start)/7),ys=weeks.map(w=>w.kg);
  const mean=v=>v.reduce((a,b)=>a+b,0)/v.length,mx=mean(xs),my=mean(ys);
  const perWeek=xs.reduce((a,x,i)=>a+(x-mx)*(ys[i]-my),0)/xs.reduce((a,x)=>a+(x-mx)**2,0);
  const current=ys[ys.length-1],gain=goal>from;
  if(gain?current>=goal:current<=goal)return {status:'reached',perWeek};
  const needed=(goal-current)/perWeek;
  if(Math.abs(perWeek)<0.02||needed<0)return {status:'away',perWeek};
  if(needed>104)return {status:'far',perWeek};
  return {status:'eta',perWeek,date:addDays(today,Math.round(needed*7))};
}
function monthlySummaries(entries){
  const months=new Map();
  for(const x of entries){const k=x.date.slice(0,7);months.set(k,[...(months.get(k)||[]),x.kg])}
  return [...months.keys()].sort().map(month=>{const v=months.get(month);
    return {month,avg:v.reduce((a,b)=>a+b,0)/v.length,lo:Math.min(...v),hi:Math.max(...v),count:v.length}});
}
const validHeight=cm=>typeof cm==='number'&&cm>=100&&cm<=250;
const bodyMassIndex=(kg,cm)=>validHeight(cm)?kg/(cm/100)**2:null;
function cleanMeasurement(m){
  if(!m||typeof m.date!=='string'||!isRealDate(m.date))return null;
  const values=MEASURES.map(([key,,max])=>{const v=parseFloat(m[key]);return [key,v>0&&v<=max?v:null]});
  return values.some(([,v])=>v!==null)?{date:m.date,...Object.fromEntries(values)}:null;
}
// Apple Health writes 15.9 % as 0.159.
function healthFat(value){
  const v=parseFloat(value),percent=v<=1?v*100:v;
  return percent>0&&percent<=80?Number(percent.toFixed(2)):null;
}
// Adds readings for days that have no body fat yet.
function addFat(measurements,fatByDate){
  const byDate=new Map(measurements.map(m=>[m.date,m]));let added=0;
  for(const [date,fat] of Object.entries(fatByDate)){
    const old=byDate.get(date);
    if(fat===null||old?.fat!=null)continue;
    byDate.set(date,{date,waist:null,chest:null,hips:null,...old,fat});added++;
  }
  return {added,list:[...byDate.values()].sort((a,b)=>a.date<b.date?-1:1)};
}
function latestFat(measurements){
  const readings=measurements.filter(m=>m.fat!=null),last=readings[readings.length-1];
  return last?{date:last.date,fat:last.fat,previous:readings[readings.length-2]?.fat??null}:null;
}
const validFat=v=>typeof v==='number'&&v>0&&v<=80;
// With only one of the two goals set, work out the other, assuming lean mass stays the same.
function goalEstimate(weightGoal,fatGoal,kg,fat){
  if(!kg||fat==null||(weightGoal==null)===(fatGoal==null))return null;
  const lean=kg*(1-fat/100);
  if(fatGoal!=null)return {type:'weight',kg:lean/(1-fatGoal/100)};
  return weightGoal>lean?{type:'fat',fat:(1-lean/weightGoal)*100}:{type:'impossible',lean};
}
// Weight on that date, else the last one before it, else the first one.
function weightOn(entries,date){
  const ordered=[...entries].sort((a,b)=>a.date<b.date?-1:1);
  return (ordered.filter(x=>x.date<=date).pop()??ordered[0])?.kg??null;
}
function restoreExtra(raw){
  let v={};
  try{v=JSON.parse(raw)||{}}catch(e){/* damaged settings: use the defaults */}
  const date=d=>typeof d==='string'&&isRealDate(d)?d:null;
  const list=Array.isArray(v.measurements)?v.measurements.map(cleanMeasurement).filter(Boolean):[];
  return {lastBackup:date(v.lastBackup),snoozeUntil:date(v.snoozeUntil),height:validHeight(v.height)?v.height:null,
    fatGoal:validFat(v.fatGoal)?v.fatGoal:null,fatGoalFrom:validFat(v.fatGoalFrom)?v.fatGoalFrom:null,measurements:list,
    scale:Array.isArray(v.scale)?v.scale.map(cleanScaleDay).filter(Boolean):[]};
}
const mergeByDate=(old,added)=>[...new Map([...old,...added].map(x=>[x.date,x])).values()].sort((a,b)=>a.date<b.date?-1:1);
// Adds a backup file to what is already here; for the same date the backup wins.
function mergeBackup(state,extra,text){
  let file;
  try{file=JSON.parse(text)}catch(e){return null}
  if(file?.app!=='weight-tracker'||!Array.isArray(file.state?.entries))return null;
  const entries=file.state.entries
    .filter(x=>x&&typeof x.date==='string'&&isRealDate(x.date)&&x.kg>=1&&x.kg<=1000)
    .map((x,i)=>({id:Date.now()+i+Math.random(),date:x.date,kg:Number(x.kg),note:String(x.note||''),time:String(x.time||'')}));
  const saved=restoreExtra(JSON.stringify(file.extra||{}));
  const takeGoal=state.goal==null&&file.state.goal>0;
  const fatGoal=extra.fatGoal==null&&saved.fatGoal!=null?{fatGoal:saved.fatGoal,fatGoalFrom:saved.fatGoalFrom}:{};
  return {count:entries.length,
    state:{...state,entries:mergeByDate(state.entries,entries),...(takeGoal?{goal:file.state.goal,goalFrom:file.state.goalFrom??null}:{})},
    extra:{...extra,...fatGoal,height:extra.height??saved.height,measurements:mergeByDate(extra.measurements,saved.measurements),
      scale:mergeByDate(extra.scale,saved.scale)}};
}
// Order of the stat cards. A card whose title changes keeps one key.
const cardKey=label=>({'Latest week average':'This week average','Estimated body fat at goal':'Estimated weight goal'})[label]||label;
// Saved cards swap among their own places; cards not saved yet stay where they normally are.
function orderCards(keys,saved){
  const known=saved.filter(k=>keys.includes(k));let next=0;
  return keys.map(k=>saved.includes(k)?known[next++]:k);
}
// Cards that are not shown right now stay behind the card they followed before.
function keepHidden(visible,saved){
  const result=[...visible];
  saved.forEach((key,i)=>{if(!result.includes(key))result.splice(result.indexOf(saved[i-1])+1,0,key)});
  return result;
}
function moveCard(list,from,to){
  const rest=list.filter(k=>k!==from),at=list.indexOf(to);
  return [...rest.slice(0,at),from,...rest.slice(at)];
}
// Everything that was tracked is removed; goals, height, unit and the backup date stay.
// The goals forget their starting values, so the next weigh-in sets them again.
const clearedData=(state,extra)=>({
  state:{...state,entries:[],goalFrom:null},
  extra:{...extra,measurements:[],scale:[],fatGoalFrom:null}});
// What the pen button lets the user change: order, cards switched off, number of columns (0 = automatic).
const COLUMN_CHOICES=[0,1,2,3];
function restoreLayout(raw){
  let v=null;
  try{v=JSON.parse(raw)}catch(e){/* damaged settings: use the normal layout */}
  if(Array.isArray(v))return {order:restoreOrder(raw),hidden:[],columns:0};
  const names=list=>Array.isArray(list)?[...new Set(list.filter(k=>typeof k==='string'))]:[];
  return {order:names(v?.order),hidden:names(v?.hidden),columns:COLUMN_CHOICES.includes(v?.columns)?v.columns:0};
}
const toggleHidden=(hidden,key)=>hidden.includes(key)?hidden.filter(k=>k!==key):[...hidden,key];
function restoreOrder(raw){
  let v=null;
  try{v=JSON.parse(raw)}catch(e){/* damaged settings: use the normal order */}
  return Array.isArray(v)?[...new Set(v.filter(k=>typeof k==='string'))]:[];
}
// </logic>

const EXTRA_KEY='weighttracker.extra.v1';
let extra=restoreExtra((()=>{try{return localStorage.getItem(EXTRA_KEY)}catch(e){return null}})());
let weightTouched=false,editingFromCalendar=false;

function updateExtra(changes){
  extra={...extra,...changes};
  try{localStorage.setItem(EXTRA_KEY,JSON.stringify(extra))}catch(e){say('Could not save (storage unavailable).')}
}
const monthName=month=>new Date(month+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
function element(tag,text,className){
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(className)n.className=className;
  return n;
}
function table(headings,rows){
  const t=element('table'),head=element('tr'),body=element('tbody'),thead=element('thead');
  head.append(...headings.map(h=>element('th',h)));thead.append(head);
  for(const cells of rows){const tr=element('tr');tr.append(...cells.map(c=>{
    const td=element('td',null,'n');td.append(c);return td}));body.append(tr)}
  t.append(thead,body);return t;
}
// First tap asks, second tap within a few seconds does it.
function confirmButton(label,action){
  const b=element('button',label,'del');b.type='button';
  b.onclick=()=>{if(b.dataset.armed){action();return}
    b.dataset.armed='1';b.textContent='Sure?';setTimeout(()=>{delete b.dataset.armed;b.textContent=label},2500)};
  return b;
}

/* ---- goal strip under the title: forecast and body fat goals, one line each ---- */
function addGoalRow(label,value,sub,cls){
  const strip=$('goalStrip'),row=element('div');
  row.className='goalrow';
  row.innerHTML='<div class="t"><div class="l"></div><div class="s"></div></div><div class="v"></div>';
  row.querySelector('.l').textContent=label;
  row.querySelector('.s').textContent=sub||'';
  row.querySelector('.v').textContent=value;
  if(cls)row.querySelector('.v').classList.add(cls);
  strip.appendChild(row);strip.hidden=false;
}

/* ---- body fat goal ---- */
function addFatGoalCards(add,entries,body,estimate){
  const goal=extra.fatGoal,percent=v=>v.toFixed(2)+' %';
  const basis=' · if lean mass stays the same';
  if(estimate?.type==='weight'){
    const now=entries[entries.length-1].kg;
    add('Estimated weight goal',toUnit(estimate.kg).toFixed(2)+' '+state.unit,
      Math.abs(diff(now,estimate.kg)).toFixed(2)+' '+state.unit+' from now, for '+percent(goal)+basis);
  }else if(estimate?.type==='fat')add('Estimated body fat at goal',percent(estimate.fat),'At '+toUnit(state.goal).toFixed(2)+' '+state.unit+basis);
  else if(estimate)add('Estimated body fat at goal','—','Your weight goal is below your lean mass of '+toUnit(estimate.lean).toFixed(2)+' '+state.unit);
  if(goal==null)return;
  if(!body)add('To body fat goal','—','Add one body fat reading');
  else{
    const from=extra.fatGoalFrom??extra.measurements.find(m=>m.fat!=null).fat,g=goalStatus(body.fat,goal,from);
    add('To body fat goal',percent(Math.abs(shownChange(body.fat,goal))),g.text+' · goal '+percent(goal),g.reached?'good':'');
  }
}
$('fatGoal').onchange=event=>{
  const v=parseFloat(event.target.value),goal=validFat(v)?v:null;
  updateExtra({fatGoal:goal,fatGoalFrom:goal===null?null:latestFat(extra.measurements)?.fat??null});
  render();
};
function showFatGoal(){if(document.activeElement!==$('fatGoal'))$('fatGoal').value=extra.fatGoal??''}

/* ---- stat cards: forecast, streak, BMI ---- */
function addExtraCards(add,entries){
  const now=today(),s=streaks(entries.map(x=>x.date),now),plural=(n,w)=>n+' '+w+(n===1?'':'s');
  add('Weigh-in streak',plural(s.days,'day'),plural(s.weeks,'week')+' in a row');
  const body=latestFat(extra.measurements),bodyKg=body?weightOn(entries,body.date):null;
  const estimate=body?goalEstimate(state.goal,extra.fatGoal,bodyKg,body.fat):null;
  // Without a weight goal the forecast aims at the one estimated from the body fat goal.
  const target=state.goal??(estimate?.type==='weight'?estimate.kg:null);
  if(target==null)addGoalRow('Goal forecast','—','Set a goal to see a forecast');
  else{
    const f=forecast(entries,target,state.goal==null?bodyKg:goalFrom(),now);
    const pace=f.perWeek==null?'':signed(toUnit(f.perWeek))+' '+state.unit+' per week';
    const text={few:['—','Needs weigh-ins in 3 of the last 8 weeks'],reached:['Reached','Your weekly average is at your goal'],
      away:['—','Not moving toward your goal right now ('+pace+')'],far:['2+ years','At '+pace]}[f.status]
      ||[monthName(f.date.slice(0,7)),'Around '+showDate(f.date)+' at '+pace];
    addGoalRow('Goal forecast',...text);
  }
  if(!body)add('Body fat','—','Add it when you weigh in');
  else{const d=body.previous===null?null:shownChange(body.fat,body.previous);
    add('Body fat',body.fat.toFixed(2)+' %',showDate(body.date)+(d===null?'':' · '+signed(d)+' % since the reading before'))}
  addFatGoalCards(addGoalRow,entries,body,estimate);
  const bmi=bodyMassIndex(entries[entries.length-1].kg,extra.height);
  if(bmi===null)add('BMI','—','Enter your height under Body');
  else add('BMI',bmi.toFixed(2),(bmi<18.5?'Underweight':bmi<25?'Normal range':bmi<30?'Overweight':'Obese')+' · rough guide, ignores muscle');
}

/* ---- backup reminder, full backup and restore ---- */
function renderBackup(){
  const due=backupDue(extra.lastBackup,extra.snoozeUntil,today(),state.entries.length>0);
  $('backupBar').hidden=!due;
  $('backupText').textContent=extra.lastBackup?'Your last backup was on '+showDate(extra.lastBackup)+'.':'You have not made a full backup yet.';
  $('backupInfo').textContent=extra.lastBackup?'Last backup: '+showDate(extra.lastBackup):'No backup yet.';
}
// The backup is a CSV file, the same one "Import CSV" reads.
function backUp(){
  const a=element('a');
  a.href=URL.createObjectURL(new Blob([toCsv(sorted(),extra.measurements)],{type:'text/csv'}));
  a.download='weight-backup-'+today()+'.csv';document.body.appendChild(a);a.click();a.remove();
  updateExtra({lastBackup:today(),snoozeUntil:null});renderBackup();
  say('Backup file downloaded. Keep a copy somewhere safe.');
}
$('fullBackup').onclick=backUp;
$('restore').onclick=()=>$('restoreFile').click();
$('restoreFile').onchange=async event=>{
  const f=event.target.files[0];if(!f)return;
  try{
    const text=await f.text();
    if(text.trimStart().startsWith('{')){ // a backup file from before the CSV change
      const merged=mergeBackup(state,extra,text);
      if(!merged)$('backupInfo').textContent='That is not a Weight Tracker backup file.';
      else{state=merged.state;save();updateExtra(merged.extra);render();$('backupInfo').textContent='Restored '+merged.count+' weigh-ins from the backup.'}
    }else{
      const r=importCsvText(text);
      $('backupInfo').textContent=r.weights+r.bodyDays===0?'That is not a Weight Tracker backup file.'
        :'Restored '+r.weights+' weigh-ins and body data for '+r.bodyDays+' days from the backup.';
    }
  }catch(err){$('backupInfo').textContent='Could not read that file: '+err.message}
  event.target.value='';
};

/* ---- round + button with its fan of actions, and the weigh-in window ---- */
function openWeigh(){
  setFab(false);
  $('weighModal').hidden=false;document.body.classList.add('modalOpen');
}
function closeWeigh(){$('weighModal').hidden=true;document.body.classList.remove('modalOpen')}
// Closing without saving also forgets a day picked from the calendar, so the next weigh-in is for today.
function dismissWeigh(){
  if($('weighModal').hidden)return;
  if(editingFromCalendar){editingFromCalendar=false;$('date').value=today();dateTouched=false}
  closeWeigh();
}
function setFab(open){
  $('fabWrap').classList.toggle('open',open);$('fabScrim').hidden=!open;
  $('fab').setAttribute('aria-expanded',String(open));$('fab').setAttribute('aria-label',open?'Close menu':'Add');
}
const FAB_ACTIONS={
  weigh(){editingFromCalendar=false;$('date').value=today();dateTouched=false;openWeigh()},
  measure(){showTab('settings');$('bodyHead').scrollIntoView({behavior:'smooth',block:'start'})},
  scale(){showTab('data');$('scaleHead').scrollIntoView({behavior:'smooth',block:'start'})}};
$('fab').onclick=()=>setFab(!$('fabWrap').classList.contains('open'));
$('fabScrim').onclick=()=>setFab(false);
$('fabWrap').addEventListener('click',event=>{
  const item=event.target.closest('[data-act]');
  if(!item)return;
  setFab(false);FAB_ACTIONS[item.dataset.act]();
});
$('weighClose').onclick=dismissWeigh;
$('weighModal').addEventListener('click',event=>{if(event.target===$('weighModal'))dismissWeigh()});
$('form').addEventListener('submit',closeWeigh);
document.addEventListener('keydown',event=>{if(event.key==='Escape'){dismissWeigh();setFab(false)}});

/* ---- a link that opens the weigh-in window (for a Shortcut, reminder or lock screen icon) ---- */
$('weighLink').value=location.origin+location.pathname+'?weigh=1';
$('copyLink').onclick=async()=>{
  try{await navigator.clipboard.writeText($('weighLink').value);say('Link copied.')}
  catch(err){$('weighLink').select();say('Press and hold the link to copy it.')}
};
if(new URLSearchParams(location.search).has('weigh'))openWeigh();

/* ---- quick weigh-in ---- */
function prefillWeight(){
  const latest=sorted().pop(),box=$('weight');
  if(!box.value)weightTouched=false;
  if(!weightTouched&&latest)box.value=fmt(latest.kg);
}
function nudge(delta){
  const box=$('weight'),v=parseFloat(box.value);
  if(!(v>0))return;
  box.value=stepWeight(v,delta).toFixed(2);weightTouched=true;
}
$('weight').addEventListener('input',()=>{weightTouched=true});
$('wMinus').onclick=()=>nudge(-WEIGHT_STEP);
$('wPlus').onclick=()=>nudge(WEIGHT_STEP);

/* ---- body fat line and the tapped day in the trend chart ---- */
// A function declaration, so the chart in index.html finds it on window.
function fatSeries(){return extra.measurements.filter(m=>m.fat!=null).map(m=>({date:m.date,fat:m.fat}))}
function dayFacts(date){
  const ordered=sorted(),i=ordered.findIndex(x=>x.date===date),entry=ordered[i],facts=[],u=' '+state.unit;
  if(entry){
    facts.push(['Weight',fmt(entry.kg)+u]);
    if(i>0)facts.push(['Since the weigh-in before',signed(diff(entry.kg,ordered[i-1].kg))+u]);
    facts.push(['Moving average',toUnit(averageAt(ordered,i)).toFixed(2)+u]);
    const week=weeklyAverages(ordered).find(w=>w.start===mondayOf(date));
    if(week)facts.push(['Weekly average',toUnit(week.kg).toFixed(2)+u]);
    if(entry.time)facts.push(['Time',entry.time]);
    if(entry.note)facts.push(['Note',entry.note]);
  }
  const body=extra.measurements.find(m=>m.date===date);
  if(body)MEASURES.forEach(([key,label])=>{if(body[key]!=null)facts.push([label,body[key].toFixed(2)])});
  const scale=extra.scale.find(d=>d.date===date);
  if(scale)facts.push(...scaleRows(scale).map(([label,value])=>[label,value]));
  if(scale?.values.type)facts.push(['Body type',scale.values.type]);
  return facts;
}
function chartDetail(box,date){
  const grid=element('div',null,'daygrid');
  grid.append(...dayFacts(date).map(([label,value])=>{const cell=element('div');cell.append(element('span',label),element('strong',value));return cell}));
  box.replaceChildren(element('strong',showDate(date)),grid);
}

/* ---- body fat with the weigh-in ---- */
const fatOn=date=>extra.measurements.find(m=>m.date===date)?.fat??null;
// An empty box starts from the latest reading, shown as its hint.
function nudgeFat(delta){
  const box=$('fat'),start=parseFloat(box.value)>0?parseFloat(box.value):latestFat(extra.measurements)?.fat;
  if(!(start>0))return;
  box.value=stepFat(start,delta).toFixed(2);
}
$('fMinus').onclick=()=>nudgeFat(-FAT_STEP);
$('fPlus').onclick=()=>nudgeFat(FAT_STEP);
function showFatHint(){const last=latestFat(extra.measurements);$('fat').placeholder=last?last.fat.toFixed(2):''}
// Runs after the main script has saved the weight.
$('form').addEventListener('submit',()=>{
  const date=$('date').value,fat=parseFloat($('fat').value);
  if(!date||!(fat>0&&fat<=80))return;
  const old=extra.measurements.find(m=>m.date===date);
  const reading=cleanMeasurement({...old,date,fat});
  updateExtra({measurements:mergeByDate(extra.measurements,[reading])});
  $('fat').value='';render();
});
// Body fat by day for the CSV export.
function fatByDate(){return Object.fromEntries(extra.measurements.filter(m=>m.fat!=null).map(m=>[m.date,m.fat]))}
// The measurements the CSV export writes next to the weights.
function measureRows(){return extra.measurements}
// Body fat and tape measures from a CSV file; a value that is already saved for a day is kept.
function importCsvMeasures(rows){
  const byDate=new Map(extra.measurements.map(m=>[m.date,m]));let days=0;
  for(const row of rows){
    const old=byDate.get(row.date)||{};
    const fill=Object.fromEntries(CSV_MEASURES.filter(([key])=>row[key]!=null&&old[key]==null).map(([key])=>[key,row[key]]));
    if(!Object.keys(fill).length)continue;
    byDate.set(row.date,{date:row.date,waist:null,chest:null,hips:null,fat:null,...old,...fill});days++;
  }
  if(days)updateExtra({measurements:[...byDate.values()].sort((a,b)=>a.date<b.date?-1:1)});
  return days;
}
function importFat(readings){
  const result=addFat(extra.measurements,Object.fromEntries(Object.entries(readings).map(([date,r])=>[date,healthFat(r.value)])));
  updateExtra({measurements:result.list});render();
  return result.added;
}

/* ---- add, correct or delete from the calendar ---- */
function fillForm(date){
  const x=state.entries.find(y=>y.date===date);
  $('date').value=date;dateTouched=date!==today();
  if(x){$('weight').value=fmt(x.kg);weightTouched=true}
  $('note').value=x?.note||'';
  $('fat').value=fatOn(date)??'';
  openWeigh();
  say((x?'Editing ':'Adding a weight for ')+showDate(date)+'. Press Save entry when done.');
  editingFromCalendar=true;
}
// After saving an edit, go back to today so the next quick save cannot hit the old date.
$('form').addEventListener('submit',()=>{
  if(!editingFromCalendar)return;
  editingFromCalendar=false;$('date').value=today();dateTouched=false;
});
function calendarActions(box,date,entry){
  if(!date||date>today())return;
  const edit=element('button',entry?'Edit':'Add weight','ghost');edit.type='button';edit.onclick=()=>fillForm(date);
  const row=element('div',null,'calactions');row.append(edit);
  if(entry)row.append(confirmButton('Delete',()=>{state={...state,entries:state.entries.filter(y=>y.date!==date)};save();render()}));
  const fat=fatOn(date);
  if(fat!==null)box.append(element('div','Body fat: '+fat.toFixed(2)+' %'));
  scaleDetail(box,date);
  box.append(row);
}

/* ---- monthly summary ---- */
function renderMonths(){
  const all=monthlySummaries(state.entries).reverse(),box=$('months');
  if(!all.length){box.replaceChildren(element('div','No entries yet.','empty'));return}
  box.replaceChildren(table(['Month','Average','Change','Lowest','Highest','Entries'],all.slice(0,12).map((m,i)=>{
    const prev=all[i+1],d=prev?diff(m.avg,prev.avg):null;
    return [monthName(m.month),fmt(m.avg),d===null?'—':element('span',signed(d),trendClass(d,isGain())),fmt(m.lo),fmt(m.hi),String(m.count)];
  })));
}

/* ---- height and body measurements ---- */
function renderBody(){
  if(document.activeElement!==$('height'))$('height').value=extra.height??'';
  const list=[...extra.measurements].reverse(),box=$('measures');
  if(!list.length){box.replaceChildren(element('div','No measurements yet.','empty'));return}
  box.replaceChildren(table(['Date',...MEASURES.map(m=>m[1]),''],list.slice(0,12).map((m,i)=>{
    const prev=list[i+1];
    const cells=MEASURES.map(([key])=>m[key]===null?'—':m[key].toFixed(2)+(prev&&prev[key]!==null?' ('+signed(shownChange(m[key],prev[key]))+')':''));
    return [showDate(m.date),...cells,confirmButton('✕',()=>{updateExtra({measurements:extra.measurements.filter(x=>x.date!==m.date)});render()})];
  })));
}
$('height').onchange=event=>{
  const cm=parseFloat(event.target.value);
  updateExtra({height:validHeight(cm)?cm:null});
  $('bodyMsg').textContent=event.target.value&&!validHeight(cm)?'Enter your height in cm, between 100 and 250.':'';
  renderStats();
};
$('bodyForm').onsubmit=event=>{
  event.preventDefault();
  const date=$('mDate').value;
  const entered=Object.fromEntries(MEASURES.map(([key])=>[key,$('m_'+key).value]));
  const existing=extra.measurements.find(x=>x.date===date);
  // Empty boxes keep what was already saved for that day.
  const filled=Object.fromEntries(Object.entries(entered).filter(([,v])=>v!==''));
  const m=cleanMeasurement({...existing,...filled,date});
  if(!m){$('bodyMsg').textContent='Enter a date and at least one measurement.';return}
  updateExtra({measurements:mergeByDate(extra.measurements,[m])});
  MEASURES.forEach(([key])=>{$('m_'+key).value=''});
  $('bodyMsg').textContent='Saved measurements for '+showDate(date)+'.';
  render();
};

/* ---- press and hold a stat card to move it ---- */
const ORDER_KEY='weighttracker.cards.v1',HOLD_MS=450,HOLD_SLACK=10;
let cardLayout=restoreLayout((()=>{try{return localStorage.getItem(ORDER_KEY)}catch(e){return null}})()),drag=null,editing=false;
const cardKeys=()=>[...$('stats').children].map(c=>c.dataset.key);
function placeCards(keys){
  const cards=new Map([...$('stats').children].map(c=>[c.dataset.key,c]));
  $('stats').append(...keys.map(k=>cards.get(k)));
}
function applyColumns(){
  $('stats').style.gridTemplateColumns=cardLayout.columns?'repeat('+cardLayout.columns+',minmax(0,1fr))':'';
}
// Called by the main script every time it has rebuilt the cards.
function arrangeCards(){
  for(const card of $('stats').children){
    card.dataset.key=cardKey(card.querySelector('.l').textContent);
    card.hidden=cardLayout.hidden.includes(card.dataset.key);
  }
  placeCards(orderCards(cardKeys(),cardLayout.order));
  $('stats').classList.toggle('editing',editing);
  if(editing){addRemoveBadges();renderSheet()}
}
function saveLayout(){
  try{localStorage.setItem(ORDER_KEY,JSON.stringify(cardLayout))}catch(e){say('Could not remember the card layout (storage unavailable).')}
}
function saveOrder(){
  cardLayout={...cardLayout,order:keepHidden(cardKeys(),cardLayout.order)};saveLayout();
}
function changeLayout(changes){
  cardLayout={...cardLayout,...changes};saveLayout();applyColumns();renderStats();
}
// A small minus on every card while editing, to switch it off.
function addRemoveBadges(){
  for(const card of $('stats').children){
    if(card.hidden)continue;
    const badge=element('button','−','rm');badge.type='button';badge.setAttribute('aria-label','Remove this card');
    badge.onclick=()=>changeLayout({hidden:toggleHidden(cardLayout.hidden,card.dataset.key)});
    card.prepend(badge);
  }
}
// The panel at the bottom: columns, and every card with a switch to show or hide it.
function renderSheet(){
  const sheet=$('gridSheet'),top=sheet.scrollTop;
  const done=element('button','Done','primary');done.type='button';done.onclick=()=>setEditing(false);
  const head=element('div',null,'sheethead');head.append(element('strong','Edit cards'),done);
  const columns=element('div',null,'seg');
  for(const n of COLUMN_CHOICES){
    const b=element('button',n?String(n):'Auto',n===cardLayout.columns?'on':'');b.type='button';
    b.onclick=()=>changeLayout({columns:n});columns.append(b);
  }
  const cards=element('div');
  for(const card of $('stats').children){
    const key=card.dataset.key,row=element('label',null,'switchrow'),box=element('input');
    box.type='checkbox';box.checked=!cardLayout.hidden.includes(key);
    box.onchange=()=>changeLayout({hidden:toggleHidden(cardLayout.hidden,key)});
    row.append(element('span',card.querySelector('.l').textContent),box);cards.append(row);
  }
  const reset=element('button','Reset to normal','ghost');reset.type='button';
  reset.onclick=()=>changeLayout({order:[],hidden:[],columns:0});
  sheet.replaceChildren(head,element('div','Columns','sheetlabel'),columns,element('div','Cards (hold a card to move it)','sheetlabel'),cards,reset);
  sheet.scrollTop=top;
}
function setEditing(on){
  if(on===editing)return;
  editing=on;
  $('gridSheet').classList.toggle('open',on);
  $('editGrid').classList.toggle('on',on);
  $('editGrid').setAttribute('aria-pressed',String(on));
  renderStats();
}
$('editGrid').onclick=()=>setEditing(!editing);
applyColumns();
// Keeps the held card under the finger, wherever its place in the grid is.
function followFinger(x,y){
  const area=$('stats').getBoundingClientRect(),card=drag.card;
  card.style.transform='translate('+(x-drag.grabX-area.left-card.offsetLeft)+'px,'+(y-drag.grabY-area.top-card.offsetTop)+'px)';
}
function pickUp(){
  const box=drag.card.getBoundingClientRect();
  Object.assign(drag,{active:true,grabX:drag.x-box.left,grabY:drag.y-box.top});
  drag.card.classList.add('dragging');navigator.vibrate?.(30);
}
function dropCard(){
  if(!drag)return;
  clearTimeout(drag.timer);
  if(drag.active){drag.card.classList.remove('dragging');drag.card.style.transform='';saveOrder()}
  drag=null;
}
$('stats').addEventListener('pointerdown',event=>{
  const card=event.target.closest('.stat');
  if(!card||drag||event.button>0||event.target.closest('.rm'))return;
  drag={card,id:event.pointerId,x:event.clientX,y:event.clientY,active:false,timer:setTimeout(pickUp,HOLD_MS)};
});
window.addEventListener('pointermove',event=>{
  if(!drag||event.pointerId!==drag.id)return;
  const {clientX:x,clientY:y}=event;
  // Moving before the card is picked up means the finger is scrolling.
  if(!drag.active){if(Math.hypot(x-drag.x,y-drag.y)>HOLD_SLACK)dropCard();return}
  if(!drag.card.isConnected){dropCard();return}
  const over=[...$('stats').children].find(c=>{const r=c.getBoundingClientRect();
    return c!==drag.card&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom});
  if(over)placeCards(moveCard(cardKeys(),drag.card.dataset.key,over.dataset.key));
  followFinger(x,y);
});
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,event=>{if(drag?.id===event.pointerId)dropCard()});
// While a card is held the page must not scroll, and no long-press menu may open.
$('stats').addEventListener('touchmove',event=>{if(drag?.active)event.preventDefault()},{passive:false});
$('stats').addEventListener('contextmenu',event=>event.preventDefault());

/* ---- delete everything that was tracked ---- */
const WIPE_WORD='DELETE';
function showWipe(open){
  $('wipeConfirm').hidden=!open;$('wipeStart').hidden=open;
  $('wipeWord').value='';$('wipeGo').disabled=true;
}
$('wipeStart').onclick=()=>{$('wipeMsg').textContent='';showWipe(true)};
$('wipeCancel').onclick=()=>showWipe(false);
$('wipeWord').oninput=event=>{$('wipeGo').disabled=event.target.value.trim().toUpperCase()!==WIPE_WORD};
$('wipeGo').onclick=()=>{
  if($('wipeWord').value.trim().toUpperCase()!==WIPE_WORD)return;
  const cleared=clearedData(state,extra);
  state=cleared.state;save();updateExtra(cleared.extra);
  calPicked=null;chartPicked=null;
  showWipe(false);render();
  $('wipeMsg').textContent='All tracked data was deleted.';
};

// Flame in the top right corner: days in a row with a weigh-in.
function renderStreak(){
  const days=streaks(state.entries.map(x=>x.date),today()).days;
  $('streakText').textContent=days+(days===1?' day':' days');
  $('streakPill').classList.toggle('zero',days===0);
}
function renderExtras(){renderStreak();renderBackup();prefillWeight();showFatHint();showFatGoal();renderMonths();renderScale();renderBody()}
$('mDate').value=today();
render();
