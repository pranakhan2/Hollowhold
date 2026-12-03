// The crew in the game: 3D models, redraws after digs and falling trees, and the status pill, around sim/crew.js.
import{CFG}from'../config.js';
import{W,cits,msgT,sel,set}from'./state.js';
import{humanGeo}from'../models.js';
import{markDirty}from'../render/chunks.js';
import{gl,mkModel}from'../render/gl.js';
import{rebuildDes,rebuildSlots}from'../render/overlays.js';
import{CREW,JOBS,createCrew}from'../sim/crew.js';
import{renderCard}from'../ui/card.js';
import{buildPeople,say,status}from'../ui/status.js';
const SCALE=CFG.crew.drawScale;
let crew=null,statusT=0;
function spawnCrew(people){
  for(const c of cits)for(const k in c.parts)gl.deleteVertexArray(c.parts[k].vao);
  crew=createCrew(W,{say,dug,felled},people);
  for(const c of crew.cits){const parts=humanGeo(c.look);for(const k in parts)parts[k]=mkModel(parts[k],false);c.parts=parts}
  set.cits(crew.cits);buildPeople();
}
function dug([x,y,z]){markDirty(x,z,1);rebuildDes();rebuildSlots();
  if(sel&&sel.type==='block'&&sel.x===x&&sel.y===y&&sel.z===z){set.sel(null);renderCard()}}
function felled(t){markDirty(t.x,t.z,6);if(sel&&sel.t===t){set.sel(null);renderCard()}}
function update(dt,now){
  if(!W||!cits.length)return;crew.update(dt,now);
  if(msgT>0){set.msgT(msgT-dt);if(msgT<=0)status()}
  if((statusT-=dt)<0){statusT=.3;status()}
}
const done=c=>crew.done(c),abort=c=>crew.abort(c);

export{CREW,JOBS,SCALE,spawnCrew,update,done,abort};
