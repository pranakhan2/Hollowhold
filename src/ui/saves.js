// The Saves list in the World sheet: Autosave plus three slots, each with Save and Load.
import{SLOTS,loadFrom,saveTo,slotInfo}from'../game/saves.js';
import{$}from'./dom.js';
import{closeSheets}from'./sheets.js';
import{say}from'./status.js';
const NAME={auto:'Autosave',1:'Slot 1',2:'Slot 2',3:'Slot 3'};
const when=t=>new Date(t).toLocaleString([],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

async function renderSaves(){
  const infos=await slotInfo(),L=$('saves');L.replaceChildren();
  SLOTS.forEach((slot,k)=>{const info=infos[k],row=document.createElement('div');row.className='slot';
    const t=document.createElement('div'),b=document.createElement('b'),sp=document.createElement('span');
    b.textContent=NAME[slot];sp.textContent=info?`${when(info.when)} · size ${info.size} · seed ${info.seed}`:'Empty';t.append(b,sp);row.append(t);
    const btn=(label,fn)=>{const e=document.createElement('button');e.textContent=label;e.onclick=fn;row.append(e);return e};
    if(slot!=='auto'){let armed=false;const s=btn('Save',async()=>{
      // overwriting a slot takes a second tap
      if(info&&!armed){armed=true;s.textContent='Overwrite?';s.classList.add('pri');setTimeout(()=>{armed=false;s.textContent='Save';s.classList.remove('pri')},3000);return}
      if(await saveTo(slot)){say(`Saved to ${NAME[slot]}`);renderSaves()}})}
    if(info)btn('Load',async()=>{
      // loading another slot keeps the current colony in Autosave, so nothing is lost by accident
      if(slot!=='auto')await saveTo('auto');
      closeSheets();if(await loadFrom(slot))say(`Loaded ${NAME[slot]}`)});
    L.append(row)});
}
function initSaveList(){$('d-world').addEventListener('click',()=>{if($('s-world').classList.contains('open'))renderSaves()})}
export{renderSaves,initSaveList};
