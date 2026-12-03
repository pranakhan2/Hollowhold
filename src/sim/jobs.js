// Job state, digging, the dig safety rules and the goal tests people search for.
import{accepts,addItem,placeAt,slotType}from'./items.js';
import{D8,GRAB,REACH,search,settle,standable,swimmable,treeAt,walkable}from'./path.js';
import{rnd3}from'../util/math.js';
import{AIR,DROP,H,OP,minable}from'../world/blocks.js';
import{skyDug}from'../world/light.js';
function initWorldState(W){const{N}=W;W.des=new Uint8Array(N*N*H);W.desSet=new Set();W.desTop=new Int16Array(N*N).fill(-1);W.claim=new Map();W.part=new Map();W.owner=new Map();W.gid=0;
  W.items=[];W.itemAt=new Map();W.slots=new Map();W.time=0;W.bushAt=new Map();for(const b of W.bushes||[])W.bushAt.set(b.x+N*(b.z+N*b.y),b)}
// designations keep a per-column top so work can go strictly top-down
function setDes(W,i,on){const N=W.N,NN=N*N,y=Math.floor(i/NN),c=i-y*NN;
  if(on){if(W.des[i])return false;W.des[i]=1;W.desSet.add(i);if(y>W.desTop[c])W.desTop[c]=y;return true}
  if(!W.des[i])return false;W.des[i]=0;W.desSet.delete(i);W.claim.delete(i);W.part.delete(i);
  if(y===W.desTop[c]){let t=y-1;while(t>=0&&!W.des[c+NN*t])t--;W.desTop[c]=t}return true}
// marked blocks nobody can stand next to (sheer pinnacles) don't hold up the work beneath them
function workable(W,x,y,z){const N=W.N,R=W.reach;for(const[dx,dy,dz]of REACH){const a=x-dx,b=y-dy,c=z-dz;if(standable(W,a,b,c)&&(!R||R.has(a+N*(c+N*b))))return true}return false}
// every cell the crew can currently walk to; refreshed every few seconds
function floodReach(W,starts){const N=W.N,set=new Set();for(const s of starts){if(set.has(s[0]+N*(s[2]+N*s[1])))continue;
  search(W,s,(x,y,z)=>{set.add(x+N*(z+N*y));return false},null,250000)}W.reach=set}
function topFirst(W,x,y,z){const N=W.N,NN=N*N;for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const a=x+dx,b=z+dz;if(a<0||b<0||a>=N||b>=N)continue;
  const c=a+N*b;for(let t=W.desTop[c];t>y;t--){const j=c+NN*t;if(W.des[j]&&!isBad(W,j)&&workable(W,a,t,b))return false}}return true}
function dig(W,x,y,z){
  const N=W.N,i=x+N*(z+N*y),b=W.vox[i];if(!minable(b))return 0;W.vox[i]=AIR;if(OP[b])skyDug(W,x,y,z);if(W.bad)W.bad.delete(i);
  setDes(W,i,false);
  const c=x+N*z;if(y>=W.hm[c]){let t=y;while(t>0&&!OP[W.vox[x+N*(z+N*t)]])t--;W.hm[c]=t}
  const above=i+N*N,sl=W.slots.get(above),fall=[],bush=W.bushAt&&W.bushAt.get(above);if(bush){bush.gone=true;W.bushAt.delete(above);W.bushDirty=true}
  if(sl){W.slots.delete(above);for(const it of sl.items){it.pile=false;fall.push(it)}}
  const a=W.itemAt.get(above);if(a){W.itemAt.delete(above);fall.push(...a)}
  for(const it of fall){it.y=settle(W,it.x,it.y,it.z);placeAt(W,it)}
  const d=DROP[b];if(d&&(d.chance>=1||rnd3(x,y,z,W.seed)>=1-d.chance))addItem(W,d.item,x,y,z);
  return b;
}
// Digging B can only remove the walkable cell on top of B, and every path through that cell enters and leaves through its
// neighbours, which sit from B's level up to two above. So if every neighbouring cell reachable before is still reachable afterwards, nothing anywhere gets cut off.
function localCells(W,b){const N=W.N,t=[];for(let dy=-1;dy<=2;dy++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const x=b[0]+dx,y=b[1]+dy,z=b[2]+dz;if(walkable(W,x,y,z))t.push(x+N*(z+N*y))}return t}
function reachable(W,S,keys,lim){const N=W.N,need=new Set(keys),got=new Set();if(!need.size)return got;
  search(W,S,(x,y,z)=>{const k=x+N*(z+N*y);if(need.has(k)){got.add(k);if(got.size===need.size)return true}return false},null,lim);return got}
function safeDig(W,S,b){const N=W.N,i=b[0]+N*(b[2]+N*b[1]),old=W.vox[i],before=reachable(W,S,localCells(W,b),5000);
  W.vox[i]=AIR;const after=localCells(W,b).filter(k=>before.has(k)||k===i);
  const ok=reachable(W,S,after,5000).size===after.length;W.vox[i]=old;return ok}
// a block is workable when nobody else claimed it, nobody stands on it, nothing marked above it nearby, and digging it strands no one
const isBad=(W,i)=>{const t=W.bad&&W.bad.get(i);return t!==undefined&&(W.now||0)-t<4000};
function workGoal(W,me,occ,pref){const N=W.N,NN=N*N,bad=W.bad||(W.bad=new Map());let checks=0;return(x,y,z)=>{if(swimmable(W,x,y,z))return null;
  const fl=x+N*(z+N*(y-1)),fc=W.claim.get(fl);if(fc!==undefined&&fc!==me)return null;
  for(const[dx,dy,dz]of REACH){const bx=x+dx,by=y+dy,bz=z+dz;if(bx<0||bz<0||bx>=N||bz>=N||by<0||by>=H)continue;const i=bx+N*(bz+N*by);
    if(!W.des[i]||isBad(W,i))continue;const cl=W.claim.get(i);if(cl!==undefined&&cl!==me)continue;
    if(pref&&!pref(i))continue;if(occ.has(i+NN))continue;if(!topFirst(W,bx,by,bz))continue;
    if(!(W.force&&W.force.has(i))){if(checks>=16)continue;checks++;if(!safeDig(W,[x,y,z],[bx,by,bz])){bad.set(i,W.now||0);continue}}
    return{type:'mine',i,b:[bx,by,bz]}}
  if(!pref)for(const[dx,dz]of D8){const t=treeAt(W,x+dx,z+dz);if(t&&t.mark&&!t.state&&(t.claim==null||t.claim===me)&&Math.abs(t.y-y)<=1)return{type:'fell',t}}
  if(!pref&&W.bushAt.size)for(const[dx,dy,dz]of GRAB){const b=W.bushAt.get((x+dx)+N*((z+dz)+N*(y+dy)));if(b&&b.mark&&b.ripe&&(b.claim==null||b.claim===me))return{type:'forage',b}}
  return null}}
function itemGoal(W,now,ok){const N=W.N;return(x,y,z)=>{if(swimmable(W,x,y,z))return null;
  for(const[dx,dy,dz]of GRAB){const bx=x+dx,by=y+dy,bz=z+dz;if(bx<0||bz<0||bx>=N||bz>=N||by<0||by>=H)continue;const a=W.itemAt.get(bx+N*(bz+N*by));
    if(a)for(const it of a)if(!it.res&&it.skip<=now&&(!ok||ok.has(it.type)))return{type:'pick',it}}
  return null}}
function slotGoal(W,type,same){const N=W.N;return(x,y,z)=>{const k=x+N*(z+N*y),sl=W.slots.get(k);return sl&&accepts(sl,type)&&(!same||slotType(sl)===type)?{type:'drop',k,sl}:null}}

export{initWorldState,setDes,workable,floodReach,topFirst,dig,localCells,reachable,safeDig,isBad,workGoal,itemGoal,slotGoal};
