import{done}from'../game/crew.js';
import{K,W,cits,follow,sel,set,tool}from'../game/state.js';
import{lineV}from'../render/gl.js';
import{boxLines,rebuildDes}from'../render/overlays.js';
import{treeBox}from'../render/pick.js';
import{CAP,ITEMS,slotType}from'../sim/items.js';
import{isBad,setDes}from'../sim/jobs.js';
import{walkable}from'../sim/path.js';
import{$}from'./dom.js';
import{activity,setFollow,status}from'./status.js';
import{TOOLINFO,setTool}from'./tools.js';
import{NAMES,minable}from'../world/blocks.js';
import{TK}from'../world/gen.js';
// the top card: tool banner while a tool is active, otherwise the inspector
const X_SVG='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
function nearest(x,z){let b=null,bd=1e9;for(const c of cits){const d=Math.hypot(c.c[0]-x,c.c[2]-z)+(c.job&&c.job.type!=='wander'?20:0);if(d<bd){bd=d;b=c}}return b}
function renderCard(extra){
  const el=$('card');el.replaceChildren();
  const head=document.createElement('div');head.className='chead';const txt=document.createElement('div'),b=document.createElement('b'),sp=document.createElement('span');txt.append(b,sp);
  const x=document.createElement('button');x.className='x';x.setAttribute('aria-label','Close');x.innerHTML=X_SVG;head.append(txt,x);el.append(head);
  let row=null;const act=(label,fn,pri=true)=>{if(!row){row=document.createElement('div');row.className='acts';el.append(row)}
    const bt=document.createElement('button');if(pri)bt.className='pri';bt.textContent=label;bt.onclick=fn;row.append(bt)};
  if(tool!=='inspect'){const T=TOOLINFO[tool];el.classList.add('banner');b.textContent=T.name;sp.textContent=extra||T.hint()+'. Two fingers move the camera.';
    x.onclick=()=>setTool('inspect');el.hidden=false;return}
  el.classList.remove('banner');x.onclick=()=>{set.sel(null);renderCard()};
  const s=sel;if(!s){el.hidden=true;return}el.hidden=false;
  if(s.type==='cit'){const c=s.c;b.textContent=c.name;sp.textContent=activity(c)+(c.carry?` · carrying ${ITEMS[c.carry.type].name.toLowerCase()}`:'');lineV.n=0;
    act(follow===c?'Stop following':'Follow',()=>{setFollow(follow===c?null:c);renderCard()});return}
  if(s.type==='bush'){const bu=s.b;b.textContent='Berry bush';sp.textContent=(bu.ripe?'Ripe, ready to pick':`Regrowing, ripe in about ${Math.max(1,Math.ceil(bu.regrow-W.time))} s`)+(bu.mark?' · in a forage area':'')+' · yields berries';
    boxLines(lineV,[bu.x,bu.y,bu.z],[bu.x+1,bu.y+.86,bu.z+1]);
    act(bu.mark?'Stop foraging':'Forage',()=>{bu.mark=!bu.mark;if(!bu.mark)bu.claim=null;W.bushDirty=true;for(const c of cits)c.scan=c.miss=0;status();renderCard()});return}
  if(s.type==='tree'){const t=s.t,k=TK[t.kind];b.textContent=k.name+' tree';sp.textContent=`x ${t.x} · z ${t.z} · yields logs`;
    const[mn,mx]=treeBox(t);boxLines(lineV,mn,mx);
    act(t.mark?'Cancel felling':'Fell tree',()=>{t.mark=!t.mark;if(!t.mark)t.claim=null;for(const c of cits)c.scan=c.miss=0;status();renderCard()});return}
  const rel=s.y-W.sea,k=K(s.x,s.y+1,s.z),sl=W.slots.get(k),loose=W.itemAt.get(k),i=K(s.x,s.y,s.z);
  b.textContent=NAMES[s.b]+(W.des[i]?' · marked to dig':'');
  sp.textContent=`x ${s.x} · z ${s.z} · level ${s.y} (${rel>=0?'+':''}${rel} vs water)`+(sl?` · stockpile: ${sl.items.length?`${sl.items.length} of ${CAP[slotType(sl)]} ${ITEMS[slotType(sl)].name.toLowerCase()} piles`:'empty'}`:'')+(loose?` · ${loose.length} loose item${loose.length>1?'s':''}`:'');
  boxLines(lineV,[s.x-.02,s.y-.02,s.z-.02],[s.x+1.02,s.y+1.02,s.z+1.02]);
  if(walkable(W,s.x,s.y+1,s.z)){const who=follow||nearest(s.x,s.z);if(who)act(`Send ${who.name}`,()=>{who.moves.push([s.x,s.y+1,s.z]);if(who.job&&who.job.type==='wander')done(who);who.scan=0;status()})}
  if(W.des[i]&&isBad(W,i)&&!(W.force&&W.force.has(i))){b.textContent=NAMES[s.b]+' · kept as a step';act('Dig anyway',()=>{(W.force||(W.force=new Set())).add(i);W.bad.delete(i);for(const c of cits)c.scan=c.miss=0;status();renderCard()})}
  if(minable(s.b))act(W.des[i]?'Cancel dig':'Dig block',()=>{setDes(W,i,!W.des[i]);for(const c of cits)c.scan=c.miss=0;rebuildDes();status();renderCard()},!W.des[i]);
}

export{nearest,renderCard};
