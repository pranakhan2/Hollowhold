// Building a world and moving the cut level.
import{spawnCrew}from'./crew.js';
import{W,cut,sel,set}from'./state.js';
import{resetCam}from'../render/camera.js';
import{dirtyAll,faces,flushDirty,initChunks}from'../render/chunks.js';
import{rebuildBushes,rebuildDes,rebuildSlots}from'../render/overlays.js';
import{initWorldState}from'../sim/jobs.js';
import{label}from'../sim/path.js';
import{renderCard}from'../ui/card.js';
import{$}from'../ui/dom.js';
import{setFollow,status}from'../ui/status.js';
import{clamp}from'../util/math.js';
import{H}from'../world/blocks.js';
import{computeShade,generate}from'../world/gen.js';
const params=()=>({mtn:$('mtn').value/100,sea:+$('sea').value,forest:$('forest').value/100,rivers:$('rivers').value/100});
function build(reset){
  $('busy').style.display='block';
  setTimeout(()=>{
    const N=+$('size').value,t0=performance.now();set.W(generate($('seed').value.trim()||'0',N,params()));initWorldState(W);computeShade(W);label(W);
    const cs=$('cut');cs.max=W.maxY;set.cut(W.maxY);cs.value=cut;cutLabel();set.sel(null);set.drag(null);set.follow(null);
    spawnCrew();initChunks();flushDirty();rebuildDes();rebuildSlots();rebuildBushes();if(reset)resetCam();
    $('stats').textContent=`${N}×${N}×${H} · ${W.trees.length.toLocaleString()} trees · ${faces.toLocaleString()} faces · ${Math.round(performance.now()-t0)} ms`;
    $('busy').style.display='none';setFollow(null);renderCard();status();
  },30);
}
function cutLabel(){$('v-cut').textContent=W&&cut>=W.maxY?'All':`Level ${cut}`+(W?` (${cut-W.sea>=0?'+':''}${cut-W.sea} vs water)`:'')}
function setCut(v){if(!W)return;v=clamp(v|0,1,W.maxY);if(v===cut)return;set.cut(v);$('cut').value=v;cutLabel();if(sel&&sel.type==='block'&&sel.y>cut){set.sel(null);renderCard()}dirtyAll();rebuildDes();rebuildSlots();rebuildBushes()}

export{params,build,cutLabel,setCut};
