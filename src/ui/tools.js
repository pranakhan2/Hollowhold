// Job and zone tools: drag across the world to define a region.
import{CREW,JOBS,abort}from'../game/crew.js';
import{K,W,cits,cut,depth,drag,set,tool}from'../game/state.js';
import{prevF,prevV}from'../render/gl.js';
import{boxFill,boxLines,rebuildDes,rebuildSlots}from'../render/overlays.js';
import{accepts,newSlot,placeAt}from'../sim/items.js';
import{setDes}from'../sim/jobs.js';
import{standable,treeAt}from'../sim/path.js';
import{renderCard}from'./card.js';
import{closeSheets}from'./sheets.js';
import{say,status}from'./status.js';
import{H,OP,WATER,minable}from'../world/blocks.js';
// ---- tools: drag across the world to define a region ----
const TOOLINFO={
  dig:{name:'Dig',verb:'dig',col:[1,.45,.12],hint:()=>`Drag across the ground to dig ${depth} layer${depth>1?'s':''} down from the surface (or from the cut level)`},
  flatten:{name:'Flatten',verb:'flatten',col:[1,.45,.12],hint:()=>'Start the drag on the level to keep; everything above it in the area gets dug out'},
  fell:{name:'Fell trees',verb:'mark trees',col:[.45,.85,.35],hint:()=>'Drag over trees to mark them for felling'},
  forage:{name:'Forage',verb:'mark bushes',col:[.85,.3,.45],hint:()=>'Drag over berry bushes; people keep picking them each time they regrow'},
  cancel:{name:'Cancel jobs',verb:'cancel',col:[.95,.3,.3],hint:()=>'Drag over marked blocks, trees or bushes to unmark them'},
  pile:{name:'Stockpile',verb:'lay tiles',col:[.95,.72,.35],hint:()=>"Drag across flat ground; tiles go on the level where you start"},
  unzone:{name:'Remove zone',verb:'remove tiles',col:[.95,.3,.3],hint:()=>'Drag over stockpile tiles to remove them'}};
function setTool(t){set.tool(t);set.drag(null);prevV.n=prevF.n=0;
  document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('on',b.dataset.tool===t));
  if(t!=='inspect'){set.sel(null);closeSheets()}renderCard()}
function rectOf(a,b){return{x0:Math.min(a.x,b.x),x1:Math.max(a.x,b.x),z0:Math.min(a.z,b.z),z1:Math.max(a.z,b.z)}}
function colTop(x,z){const N=W.N,top=Math.min(cut,H-1);let y=top;while(y>0&&!OP[W.vox[x+N*(z+N*y)]])y--;
  if(y<top&&W.vox[x+N*(z+N*(y+1))]===WATER)return-1;return y}
// a deep dig keeps a one-block-wide staircase along the edge nearest the crew, so nobody ends up stranded at the bottom
function stairPlan(r){const N=W.N,home=cits.length?cits.reduce((a,c)=>[a[0]+c.c[0]/cits.length,a[1]+c.c[2]/cits.length],[0,0]):[r.x0,r.z0];
  const w=r.x1-r.x0+1,d=r.z1-r.z0+1,steps=new Map();if(depth<2||w*d<4)return steps;
  const alongX=w>=d,len=alongX?w:d,n=Math.min(depth-1,len-1);if(n<1)return steps;
  const sideA=alongX?Math.abs(home[1]-r.z0)<=Math.abs(home[1]-r.z1):Math.abs(home[0]-r.x0)<=Math.abs(home[0]-r.x1);
  const fromStart=alongX?Math.abs(home[0]-r.x0)<=Math.abs(home[0]-r.x1):Math.abs(home[1]-r.z0)<=Math.abs(home[1]-r.z1);
  for(let k=1;k<=n;k++){const o=fromStart?k-1:len-k;const x=alongX?r.x0+o:(sideA?r.x0:r.x1),z=alongX?(sideA?r.z0:r.z1):r.z0+o;steps.set(x+N*z,k)}
  return steps}
function applyRegion(a,b){
  const r=rectOf(a,b),N=W.N,top=Math.min(cut,H-1),gid=++W.gid,area=(r.x1-r.x0+1)*(r.z1-r.z0+1),alongX=r.x1-r.x0>=r.z1-r.z0;
  const parts=Math.min(CREW,Math.max(1,Math.floor(area/JOBS.sectorArea))),len=alongX?r.x1-r.x0+1:r.z1-r.z0+1;let n=0,over=false;
  const mark=(x,y,z)=>{const i=x+N*(z+N*y),t=treeAt(W,x,z);if(!minable(W.vox[i])||W.des[i]||(t&&t.y===y+1))return;if(W.desSet.size>=JOBS.maxMarkedBlocks){over=true;return}
    setDes(W,i,true);if(parts>1)W.part.set(i,gid*8+Math.min(parts-1,Math.floor(((alongX?x-r.x0:z-r.z0)*parts)/len)));n++};
  const cols=f=>{for(let z=r.z0;z<=r.z1;z++)for(let x=r.x0;x<=r.x1;x++)f(x,z)};
  if(tool==='dig'){const st=stairPlan(r);W.stairs=st.size||W.stairs;cols((x,z)=>{const t=colTop(x,z);if(t<1)return;const dd=st.get(x+N*z)||depth;for(let y=t;y>t-dd&&y>0;y--)mark(x,y,z)});
    say(n?`Marked ${n} blocks to dig`+(st.size?`, keeping a ${st.size}-step staircase`:''):'Nothing diggable there')}
  else if(tool==='flatten'){const lv=Math.min(a.y,b.y);cols((x,z)=>{for(let y=lv+1;y<=top;y++)mark(x,y,z)});say(n?`Marked ${n} blocks to clear down to level ${lv}`:'Nothing above that level')}
  else if(tool==='fell'){for(const t of W.trees)if(!t.gone&&!t.state&&!t.mark&&t.x>=r.x0&&t.x<=r.x1&&t.z>=r.z0&&t.z<=r.z1){t.mark=true;n++}say(n?`Marked ${n} tree${n>1?'s':''} to fell`:'No trees there')}
  else if(tool==='forage'){for(const bu of W.bushes)if(!bu.gone&&!bu.mark&&bu.x>=r.x0&&bu.x<=r.x1&&bu.z>=r.z0&&bu.z<=r.z1){bu.mark=true;n++}W.bushDirty=true;say(n?`Marked ${n} berry bush${n>1?'es':''} for foraging`:'No berry bushes there')}
  else if(tool==='cancel'){for(const bu of W.bushes)if(bu.mark&&bu.x>=r.x0&&bu.x<=r.x1&&bu.z>=r.z0&&bu.z<=r.z1){bu.mark=false;bu.claim=null;n++;W.bushDirty=true}cols((x,z)=>{for(let y=0;y<H;y++)if(setDes(W,x+N*(z+N*y),false))n++});
    for(const t of W.trees)if(t.mark&&!t.state&&t.x>=r.x0&&t.x<=r.x1&&t.z>=r.z0&&t.z<=r.z1){t.mark=false;n++}say(`Cancelled ${n} job${n===1?'':'s'}`)}
  else if(tool==='pile'){const y=a.y+1;cols((x,z)=>{const k=K(x,y,z);if(!standable(W,x,y,z)||W.slots.has(k)||W.bushAt.has(k))return;
      const sl=newSlot();W.slots.set(k,sl);n++;const l=W.itemAt.get(k);if(l&&l.length){for(const it of l.slice()){if(!accepts(sl,it.type))continue;l.splice(l.indexOf(it),1);sl.items.push(it);it.pile=true}if(!l.length)W.itemAt.delete(k)}});
    say(n?`Stockpile: ${n} tiles at level ${y}`:'No open flat ground at that level')}
  else if(tool==='unzone'){for(const[k,sl]of[...W.slots]){const y=Math.floor(k/(N*N)),rr=k-y*N*N,z=Math.floor(rr/N),x=rr-z*N;
      if(x<r.x0||x>r.x1||z<r.z0||z>r.z1||sl.res)continue;W.slots.delete(k);for(const it of sl.items)placeAt(W,it);n++}say(`Removed ${n} stockpile tile${n===1?'':'s'}`)}
  if(over)say(`Job limit reached (${JOBS.maxMarkedBlocks.toLocaleString()} blocks)`);
  for(const c of cits)c.scan=c.miss=0;rebuildDes();rebuildSlots();status();
}
function preview(){if(!drag)return;const{a,b}=drag,r=rectOf(a,b),lo=Math.min(a.y,b.y),hi=Math.max(a.y,b.y);let y0,y1;
  if(tool==='dig'){y0=lo-depth+1;y1=hi+1}else if(tool==='flatten'){y0=lo+1;y1=Math.max(hi+1,lo+4)}
  else if(tool==='pile'||tool==='unzone'){y0=a.y+1;y1=a.y+1.1}else{y0=lo;y1=hi+(tool==='fell'?5:tool==='forage'?2:1)}
  const mn=[r.x0-.03,y0-.03,r.z0-.03],mx=[r.x1+1.03,y1+.03,r.z1+1.03];boxLines(prevV,mn,mx);boxFill(prevF,mn,mx);
  renderCard(`${r.x1-r.x0+1} × ${r.z1-r.z0+1} · lift your finger to ${TOOLINFO[tool].verb}`)}
function stopAll(){for(const i of[...W.desSet])setDes(W,i,false);W.owner.clear();for(const t of W.trees)if(!t.state){t.mark=false;t.claim=null}for(const bu of W.bushes){bu.mark=false;bu.claim=null}W.bushDirty=true;
  for(const c of cits){c.moves=[];if(c.mode!=='idle')abort(c)}rebuildDes();say('All jobs cleared');renderCard()}

export{TOOLINFO,setTool,rectOf,colTop,stairPlan,applyRegion,preview,stopAll};
