// The crew's behaviour: spawning, claiming jobs, walking and working. No DOM or WebGL, so the tests run this real loop.
// One crew belongs to one world. createCrew(W, hooks) returns its people and the functions that move them.
// hooks (all optional): say(text) for messages to the player, dug([x,y,z], citizen) after a block is dug,
// felled(tree) after a tree lands, rand() in place of Math.random (tests pass a seeded one).
// people: saved people to load instead of spawning new ones.
import{CFG}from'../config.js';
import{HAIRS}from'../models.js';
import{emit,struck}from'./events.js';
import{addItem,placeAt,releaseSlot,reserveSlot,roomFor,unplace}from'./items.js';
import{dig,floodReach,itemGoal,safeDig,slotGoal,workGoal}from'./jobs.js';
import{D8,search,settle,standable,swimmable,treeAt,walkable}from'./path.js';
import{mulberry}from'../util/math.js';
import{DIG_T}from'../world/blocks.js';
import{computeShade}from'../world/gen.js';
const{size:CREW,walkSpeed:SPEED,swimSpeed:SWIM,work:WORK,jobs:JOBS,names:PNAMES,skins:SKINS,hairColours:HAIRC,shirts:SHIRTS,trousers:PANTS}=CFG.crew;
const REGROW=CFG.nature.bushes.regrowSeconds;
function createCrew(W,hooks={},people=null){
  const say=hooks.say||(()=>{}),dug=hooks.dug||(()=>{}),felled=hooks.felled||(()=>{}),rand=hooks.rand||Math.random;
  const K=(x,y,z)=>x+W.N*(z+W.N*y),cits=[];
  // saved people (from sim/save.js restore) load idle where they stood; otherwise four new people spawn near the middle
  if(people)for(const p of people)cits.push({id:p.id,name:p.name,look:p.look,parts:null,c:p.c.slice(),px:p.c[0]+.5,py:p.c[1],pz:p.c[2]+.5,sink:swimmable(W,...p.c)?1:0,face:p.face,
    path:null,pi:0,u:0,mode:'idle',job:null,phase:0,act:0,dur:1,idle:0,scan:p.id*300,carry:p.carry,moves:p.moves.map(m=>m.slice())});
  else{
    const N=W.N,c=N>>1;let sx=c,sz=c;
    outer:for(let r=0;r<N;r++)for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const x=c+dx,z=c+dz;if(W.lab[x+N*z]===W.big&&W.hm[x+N*z]>W.sea){sx=x;sz=z;break outer}}
    const home=[sx,W.hm[sx+N*sz]+1,sz],spots=[];
    search(W,home,(x,y,z)=>{spots.push([x,y,z]);return spots.length>=40},null,3000);
    const r=mulberry(W.seed+7),pk=a=>a[r()*a.length|0],used=new Set();
    for(let n=0;n<CREW;n++){let name;do name=pk(PNAMES);while(used.has(name));used.add(name);
      const look={skin:pk(SKINS),hair:pk(HAIRC),shirt:pk(SHIRTS),pants:pk(PANTS),style:pk(HAIRS)};
      const p=(spots[n*9]||spots[spots.length-1]||home).slice();
      cits.push({id:n,name,look,parts:null,c:p,px:p[0]+.5,py:p[1],pz:p[2]+.5,sink:0,face:r()*6.28,path:null,pi:0,u:0,mode:'idle',job:null,phase:0,act:0,dur:1,idle:r()*4,scan:n*300,carry:null,moves:[]})}
  }
  // jobs: claims stop two people taking the same block, tree, item or tile
  function release(c){const j=c.job;if(!j)return;
    if(j.type==='mine'&&W.claim.get(j.i)===c.id)W.claim.delete(j.i);
    if(j.type==='fell'&&j.t.claim===c.id)j.t.claim=null;
    if(j.type==='forage'&&j.b.claim===c.id)j.b.claim=null;
    if(j.type==='pick')j.it.res=false;if(j.type==='drop')releaseSlot(j.sl)}
  // finishing a job looks for work straight away; finishing a wander keeps the back-off from failed searches
  function done(c){if(c.job?.type!=='wander')c.scan=0;c.job=null;c.mode='idle';c.idle=0;c.path=null}
  function abort(c){release(c);if(c.job&&c.job.type==='fell'&&c.mode==='work')c.job.t.tilt=0;done(c)}
  function occFor(me){const s=new Set();for(const o of cits){if(o===me)continue;s.add(K(...o.c));if(o.path&&o.pi<o.path.length)s.add(K(...o.path[o.pi]))}return s}
  function go(c,job,r){c.job=job;
    if(job.type==='mine'){W.claim.set(job.i,c.id);const p=W.part.get(job.i);if(p!==undefined&&!W.owner.has(p))W.owner.set(p,c.id)}
    if(job.type==='fell')job.t.claim=c.id;if(job.type==='forage')job.b.claim=c.id;if(job.type==='pick')job.it.res=true;if(job.type==='drop')reserveSlot(job.sl,c.carry.type);
    c.path=r.path;c.pi=0;c.u=0;c.mode='walk';if(!r.path.length)arrive(c)}
  function dropCarry(c,skip,now){const it=c.carry;if(!it)return;c.carry=null;it.x=c.c[0];it.z=c.c[2];it.y=settle(W,it.x,c.c[1],it.z);it.skip=skip?now+20000:0;placeAt(W,it)}
  function think(c,now){
    if(W.des[K(c.c[0],c.c[1]-1,c.c[2])]&&!c.moves.length){stepAside(c);if(c.job)return true}
    if(c.moves.length){const m=c.moves.shift(),r=search(W,c.c,(x,y,z)=>x===m[0]&&y===m[1]&&z===m[2],m);if(!r){say(`${c.name} can't get there`);return true}go(c,{type:'move'},r);return true}
    if(c.carry){const t=c.carry.type,r=search(W,c.c,slotGoal(W,t,true),null,20000)||search(W,c.c,slotGoal(W,t,false));if(r){go(c,r.res,r);return true}dropCarry(c,true,now);say('No reachable stockpile space');return true}
    if(c.scan>now)return false;
    if(W.desSet.size||W.trees.some(t=>t.mark&&!t.gone&&!t.state&&t.claim==null)||W.bushes.some(b=>b.mark&&b.ripe&&!b.gone&&b.claim==null)){
      const occ=occFor(c),mine=p=>{const o=W.owner.get(p);return o===undefined||o===c.id};
      let r=W.part.size?search(W,c.c,workGoal(W,c.id,occ,i=>{const p=W.part.get(i);return p===undefined||mine(p)}),null,30000):null;
      if(!r){for(const[p,o]of[...W.owner])if(o===c.id)W.owner.delete(p);r=search(W,c.c,workGoal(W,c.id,occ,null))}
      if(r){c.miss=0;go(c,r.res,r);return true}}
    if(W.itemAt.size&&W.slots.size){const ok=roomFor(W);if(!ok||ok.size){const r=search(W,c.c,itemGoal(W,now,ok));if(r){c.miss=0;go(c,r.res,r);return true}}}
    // nothing reachable: each failed search floods everywhere this person can reach, so wait longer after each one
    // (player orders reset this through miss=0, scan=0)
    c.miss=(c.miss||0)+1;c.scan=now+Math.min(JOBS.rescanSeconds*2**(c.miss-1),JOBS.maxRescanSeconds)*1000+rand()*800;return false;
  }
  function stepAside(o){if(o.mode==='walk'&&o.job?.type==='aside')return;const N=W.N;
    for(const[dx,dz]of D8)for(const dy of[0,1,-1]){const x=o.c[0]+dx,y=o.c[1]+dy,z=o.c[2]+dz;if(!walkable(W,x,y,z)||W.des[x+N*(z+N*(y-1))])continue;
      const r=search(W,o.c,(a,b,e)=>a===x&&b===y&&e===z,[x,y,z],200);if(r){release(o);go(o,{type:'aside'},r);return}}}
  function faceTo(c,x,z){if(x!==c.c[0]||z!==c.c[2])c.face=Math.atan2(x-c.c[0],z-c.c[2])}
  function arrive(c){const j=c.job;c.path=null;
    if(j.type==='mine'){if(!W.des[j.i])return done(c);c.mode='work';c.act=0;c.dur=DIG_T[W.vox[j.i]]||WORK.digSecondsFallback;faceTo(c,j.b[0],j.b[2])}
    else if(j.type==='fell'){if(j.t.gone||!j.t.mark)return release(c),done(c);c.mode='work';c.act=0;c.dur=WORK.fellSeconds;faceTo(c,j.t.x,j.t.z)}
    else if(j.type==='forage'){if(j.b.gone||!j.b.ripe||!j.b.mark)return release(c),done(c);c.mode='work';c.act=0;c.dur=WORK.forageSeconds;faceTo(c,j.b.x,j.b.z)}
    else if(j.type==='pick'){j.it.res=false;unplace(W,j.it);c.carry=j.it;done(c)}
    else if(j.type==='drop'){const it=c.carry;c.carry=null;releaseSlot(j.sl);it.x=c.c[0];it.y=c.c[1];it.z=c.c[2];placeAt(W,it);emit('drop',it.x,it.y,it.z,it.type);done(c)}
    else done(c)}
  function fellDone(t){
    t.gone=true;t.mark=false;t.claim=null;W.tgrid[t.x+W.N*t.z]=0;emit('fall',t.x,t.y,t.z);
    let lx=Math.round(t.x+Math.sin(t.fd)*3*t.s),lz=Math.round(t.z+Math.cos(t.fd)*3*t.s);
    if(lx<0||lz<0||lx>=W.N||lz>=W.N||W.hm[lx+W.N*lz]<W.sea||treeAt(W,lx,lz)){lx=t.x;lz=t.z}
    const it=addItem(W,'logs',lx,W.hm[lx+W.N*lz]+1,lz);it.rot=t.fd+Math.PI/2;
    computeShade(W);felled(t);
  }
  function finishDig(j,c){const[x,y,z]=j.b;emit('break',x,y,z,W.vox[j.i]);dig(W,x,y,z);dug(j.b,c)}
  function step(c,dt,now){
    if(c.mode==='walk'){
      c.phase+=dt*9;const[nx,ny,nz]=c.path[c.pi],p=c.c;
      if(c.u===0&&!walkable(W,nx,ny,nz)){abort(c);return}
      const s0=swimmable(W,...p)?1:0,s1=swimmable(W,nx,ny,nz)?1:0,L=(nx!==p[0]&&nz!==p[2])?1.414:1;c.u+=dt*(s0||s1?SWIM:SPEED)/L;
      const want=Math.atan2(nx-p[0],nz-p[2]);let df=want-c.face;df=Math.atan2(Math.sin(df),Math.cos(df));c.face+=df*Math.min(1,dt*12);
      const u=Math.min(c.u,1);c.sink=s0+(s1-s0)*u;c.px=p[0]+.5+(nx-p[0])*u;c.pz=p[2]+.5+(nz-p[2])*u;c.py=p[1]+(ny-p[1])*u+(ny!==p[1]?Math.sin(Math.PI*u)*.35:0);
      if(c.u>=1){c.c=[nx,ny,nz];c.u=0;c.pi++;
        if(c.job.type==='wander'&&(c.moves.length||W.desSet.size&&c.scan<=now))done(c);
        else if(c.pi>=c.path.length)arrive(c)}
    }else if(c.mode==='work'){
      const j=c.job,p=(c.act%.85)/.85,a0=c.act;
      if(j.type==='mine'){if(!W.des[j.i])return done(c);
        const top=j.i+W.N*W.N,occ=cits.find(o=>o!==c&&K(...o.c)===top);c.act=occ?Math.min(c.act,c.dur*.95):c.act+dt;
        if(occ){c.wait=(c.wait||0)+dt;if(occ.mode==='idle'||occ.job?.type==='wander')stepAside(occ);if(c.wait>JOBS.giveUpSeconds){c.wait=0;release(c);c.scan=now+1500;return done(c)}}else c.wait=0;
        if(struck(a0,c.act))emit('dig',j.b[0],j.b[1],j.b[2],W.vox[j.i]);
        if(c.act>=c.dur){if(!(W.force&&W.force.has(j.i))&&!safeDig(W,c.c,j.b)){(W.bad||(W.bad=new Map())).set(j.i,now);release(c);return done(c)}finishDig(j,c);done(c)}}
      else if(j.type==='forage'){c.act+=dt;const b=j.b;if(b.gone||!b.ripe||!b.mark){release(c);return done(c)}
        if(c.act>=c.dur){b.ripe=false;b.regrow=W.time+REGROW;addItem(W,'berries',b.x,b.y,b.z);emit('forage',b.x,b.y,b.z);W.bushDirty=true;release(c);done(c)}}
      else{c.act+=dt;const t=j.t;if(!t.mark){t.tilt=0;release(c);return done(c)}
        if(struck(a0,c.act))emit('chop',t.x,t.y,t.z);t.fd=Math.atan2(t.x-c.c[0],t.z-c.c[2]);t.tilt=p>.72?.045*Math.sin((p-.72)/.28*Math.PI):0;
        if(c.act>=c.dur){t.state=1;t.ft=0;t.tilt=0;emit('creak',t.x,t.y,t.z);done(c)}}
    }else if(!think(c,now)){
      c.idle+=dt;if(c.idle>5){c.idle=rand()*2;const r=rand;for(let k=0;k<12;k++){const x=c.c[0]+(r()*13|0)-6,z=c.c[2]+(r()*13|0)-6;if(x<0||z<0||x>=W.N||z>=W.N)continue;const y=W.hm[x+W.N*z]+1;
        if(Math.abs(y-c.c[1])<5&&standable(W,x,y,z)){const res=search(W,c.c,(a,b,e)=>a===x&&b===y&&e===z,[x,y,z],3000);if(res){go(c,{type:'wander'},res);break}}}}
    }
  }
  function update(dt,now){
    W.now=now;W.time+=dt;
    for(const b of W.bushes)if(!b.ripe&&!b.gone&&W.time>=b.regrow){b.ripe=true;W.bushDirty=true}
    for(const t of W.trees)if(t.state===1){t.ft+=dt;const k=Math.min(1,t.ft/1.15);t.tilt=1.5*k*k+(t.ft>1.15?Math.sin((t.ft-1.15)*14)*.05*Math.max(0,1-(t.ft-1.15)*3):0);if(t.ft>1.9){t.state=2;fellDone(t)}}
    if(!W.reachT||now-W.reachT>3000){W.reachT=now;if(W.desSet.size)floodReach(W,cits.map(c=>c.c))}
    for(const c of cits)step(c,dt,now);
  }
  return{cits,update,think,step,go,done,abort,release,stepAside};
}

export{CREW,SPEED,JOBS,createCrew};
