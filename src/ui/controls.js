// Wiring for the sheets' buttons and sliders.
import{CFG}from'../config.js';
import{W,cits,cut,set,tool}from'../game/state.js';
import{build,setCut}from'../game/world.js';
import{resetCam}from'../render/camera.js';
import{canSwim,setSwim}from'../sim/path.js';
import{renderCard}from'./card.js';
import{$}from'./dom.js';
import{SHEETS,closeSheets,toggleSheet}from'./sheets.js';
import{setFollow,status}from'./status.js';
import{setTool,stopAll}from'./tools.js';
const randSeed=()=>String(Math.floor(Math.random()*1e9));
function initControls(){
  const D=CFG.world.defaults,sz=$('size');
  for(const n of CFG.world.sizes){const o=document.createElement('option');o.textContent=n;o.selected=n===D.size;sz.append(o)}
  $('mtn').value=D.mountains;$('sea').value=D.waterLevel;$('forest').value=D.forest;$('rivers').value=D.rivers;
for(const id of['mtn','sea','forest','rivers']){const r=$(id),l=()=>{$('v-'+id).textContent=r.value};l();r.addEventListener('input',l);r.addEventListener('change',()=>build(false))}
$('size').addEventListener('change',()=>build(true));
$('cut').addEventListener('input',e=>setCut(+e.target.value));
$('cut-dn').addEventListener('click',()=>setCut(cut-1));$('cut-up').addEventListener('click',()=>setCut(cut+1));
$('rand').addEventListener('click',()=>{$('seed').value=randSeed();build(true)});
$('go').addEventListener('click',()=>build(true));
$('seed').addEventListener('keydown',e=>{if(e.key==='Enter')build(true)});
$('reset').addEventListener('click',()=>{setFollow(null);resetCam()});
$('stop').addEventListener('click',()=>W&&stopAll());
document.querySelectorAll('[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(tool===b.dataset.tool?'inspect':b.dataset.tool)));
document.querySelectorAll('[data-depth]').forEach(b=>b.addEventListener('click',()=>{set.depth(+b.dataset.depth);document.querySelectorAll('[data-depth]').forEach(c=>c.classList.toggle('on',c===b))}));
document.querySelectorAll('[data-speed]').forEach(b=>b.addEventListener('click',()=>{set.speed(+b.dataset.speed);document.querySelectorAll('[data-speed]').forEach(c=>c.classList.toggle('on',c===b));status()}));
for(const n of SHEETS){$('d-'+n).addEventListener('click',()=>toggleSheet(n));$('s-'+n).querySelector('.x').addEventListener('click',closeSheets)}
$('pill').addEventListener('click',()=>toggleSheet('people'));
// Debug sheet: only with ?debug in the address. Its settings are kept across reloads but only apply in debug mode,
// so a normal launch always plays with the defaults.
const DBG='hollowhold-debug';let dbg={};try{dbg=JSON.parse(localStorage.getItem(DBG)||'{}')}catch{}
if(new URLSearchParams(location.search).has('debug')){$('d-debug').hidden=false;$('dock').classList.add('dbg');if(dbg.swim===false)setSwim(false)}$('dbg-swim').checked=canSwim();
$('dbg-swim').addEventListener('change',e=>{setSwim(e.target.checked);dbg.swim=e.target.checked;try{localStorage.setItem(DBG,JSON.stringify(dbg))}catch{}
  for(const c of cits)c.scan=c.miss=0;renderCard();status()});
}

export{randSeed,initControls};
