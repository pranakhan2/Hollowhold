// Save slots on the device in IndexedDB, which works the same in the browser, the installed app and app wrappers.
// "auto" is written every minute and whenever the page is hidden; slots 1 to 3 are the player's own.
import{W,cits,cut}from'./state.js';
import{loadWorld}from'./world.js';
import{cam}from'../render/camera.js';
import{pack,snapshot,unpack}from'../sim/save.js';
import{say}from'../ui/status.js';
const SLOTS=['auto','1','2','3'],AUTOSAVE_MS=60000;
let dbp=null,saving=false,asked=false;

function db(){return dbp||(dbp=new Promise((ok,no)=>{const r=indexedDB.open('hollowhold',1);
  r.onupgradeneeded=()=>{r.result.createObjectStore('saves');r.result.createObjectStore('info')};
  r.onsuccess=()=>ok(r.result);r.onerror=()=>{dbp=null;no(r.error)}}))}
// run f on the given stores in one transaction; resolves with the last request's result once it commits
async function tx(stores,mode,f){const d=await db();return new Promise((ok,no)=>{const t=d.transaction(stores,mode);
  const r=f(...stores.map(s=>t.objectStore(s)));t.oncomplete=()=>ok(r&&r.result);t.onerror=t.onabort=()=>no(t.error)})}

async function saveTo(slot){
  if(!W||saving)return false;saving=true;
  try{
    const when=Date.now(),meta={...W.meta,view:{cam:{...cam},cut},when};
    const data=await pack(snapshot(W,cits,meta)),info={when,size:W.N,seed:meta.seed,names:cits.map(c=>c.name)};
    await tx(['saves','info'],'readwrite',(s,i)=>{s.put(data,slot);return i.put(info,slot)});
    // ask the browser not to clear saves when space runs low (installed apps usually get this anyway)
    if(!asked){asked=true;navigator.storage?.persist?.().catch(()=>{})}
    return true;
  }catch(e){console.error(e);say('Could not save: '+e.message);return false}
  finally{saving=false}
}
async function loadFrom(slot){
  try{const d=await tx(['saves'],'readonly',s=>s.get(slot));if(!d)return false;await loadWorld(await unpack(d));return true}
  catch(e){console.error(e);say('Could not load that save: '+e.message);return false}
}
const slotInfo=()=>Promise.all(SLOTS.map(s=>tx(['info'],'readonly',i=>i.get(s)).catch(()=>null)));

function initSaves(){
  setInterval(()=>{if(!document.hidden)saveTo('auto')},AUTOSAVE_MS);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)saveTo('auto')});
  addEventListener('pagehide',()=>saveTo('auto'));
}
export{SLOTS,saveTo,loadFrom,slotInfo,initSaves};
