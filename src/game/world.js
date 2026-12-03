// Building a world and moving the cut level.
import{spawnCrew}from'./crew.js';
import{W,cut,sel,set}from'./state.js';
import{cam,resetCam}from'../render/camera.js';
import{dirtyAll,faces,flushDirty,initChunks}from'../render/chunks.js';
import{rebuildBushes,rebuildDes,rebuildSlots}from'../render/overlays.js';
import{initWorldState}from'../sim/jobs.js';
import{label}from'../sim/path.js';
import{restore}from'../sim/save.js';
import{renderCard}from'../ui/card.js';
import{$}from'../ui/dom.js';
import{setFollow,status}from'../ui/status.js';
import{clamp}from'../util/math.js';
import{H}from'../world/blocks.js';
import{computeShade,generate}from'../world/gen.js';
const params=()=>({mtn:$('mtn').value/100,sea:+$('sea').value,forest:$('forest').value/100,rivers:$('rivers').value/100});
const SLIDERS=['mtn','sea','forest','rivers'];
function busy(text){const b=$('busy');b.textContent=text;b.style.display='block'}
// a new world from the seed and sliders in the World sheet
function build(reset){
  busy('Surveying the valley…');
  setTimeout(()=>{
    const N=+$('size').value,t0=performance.now(),seed=$('seed').value.trim()||'0',w=generate(seed,N,params());initWorldState(w);computeShade(w);label(w);
    w.meta={seed,size:N,sliders:Object.fromEntries(SLIDERS.map(id=>[id,+$(id).value]))};
    begin(w,null,reset?'reset':null,t0);
  },30);
}
// a saved world (sim/save.js data, already unpacked): the World sheet shows the seed and sliders it was made with
function loadWorld(d){
  busy('Loading your colony…');
  // errors are passed on (not thrown inside the timer), so a bad save falls back to a new world instead of hanging
  return new Promise((ok,no)=>setTimeout(()=>{try{
    const t0=performance.now(),{W:w,people}=restore(d),m=w.meta=d.meta||{};
    if(m.seed)$('seed').value=m.seed;if(m.size)$('size').value=m.size;
    for(const id of SLIDERS)if(m.sliders&&m.sliders[id]!==undefined){$(id).value=m.sliders[id];$('v-'+id).textContent=m.sliders[id]}
    begin(w,people,m.view||'reset',t0);ok();
  }catch(e){$('busy').style.display='none';no(e)}},30));
}
// view: 'reset' for the default camera, a saved {cam, cut}, or null to keep the camera where it is
function begin(w,people,view,t0){
  set.W(w);
  const cs=$('cut');cs.max=W.maxY;set.cut(view&&view.cut?clamp(view.cut,1,W.maxY):W.maxY);cs.value=cut;cutLabel();set.sel(null);set.drag(null);set.follow(null);
  spawnCrew(people);initChunks();flushDirty();rebuildDes();rebuildSlots();rebuildBushes();
  if(view==='reset')resetCam();else if(view&&view.cam)Object.assign(cam,view.cam);
  $('stats').textContent=`${W.N}×${W.N}×${H} · ${W.trees.length.toLocaleString()} trees · ${faces.toLocaleString()} faces · ${Math.round(performance.now()-t0)} ms`;
  $('busy').style.display='none';setFollow(null);renderCard();status();
}
function cutLabel(){$('v-cut').textContent=W&&cut>=W.maxY?'All':`Level ${cut}`+(W?` (${cut-W.sea>=0?'+':''}${cut-W.sea} vs water)`:'')}
function setCut(v){if(!W)return;v=clamp(v|0,1,W.maxY);if(v===cut)return;set.cut(v);$('cut').value=v;cutLabel();if(sel&&sel.type==='block'&&sel.y>cut){set.sel(null);renderCard()}dirtyAll();rebuildDes();rebuildSlots();rebuildBushes()}

export{params,build,loadWorld,cutLabel,setCut};
