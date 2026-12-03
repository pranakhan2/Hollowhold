// Where people can stand and how they get there.
import{CFG}from'../config.js';
import{AIR,H,OP,WATER}from'../world/blocks.js';
// pathfinding over surface columns: step up or down at most one block
function label(W){const N=W.N,lab=new Int32Array(N*N).fill(-1),st=[];let id=0,best=-1,bs=0;
  for(let i=0;i<N*N;i++){if(lab[i]>=0||!passable(W,i%N,i/N|0))continue;let n=0;st.push(i);lab[i]=id;
    while(st.length){const c=st.pop(),x=c%N,z=c/N|0;n++;
      for(const[dx,dz]of[[1,0],[-1,0],[0,1],[0,-1]]){const nx=x+dx,nz=z+dz;if(!passable(W,nx,nz))continue;const j=nx+N*nz;if(lab[j]>=0||Math.abs(W.hm[j]-W.hm[c])>1)continue;lab[j]=id;st.push(j)}}
    if(n>bs){bs=n;best=id}id++}
  W.lab=lab;W.big=best}
function passable(W,x,z){if(x<0||z<0||x>=W.N||z>=W.N)return false;const i=x+W.N*z;return W.hm[i]>=W.sea&&!W.tgrid[i]}
function treeAt(W,x,z){if(x<0||z<0||x>=W.N||z>=W.N)return null;const t=W.tgrid[x+W.N*z];return t?W.trees[t-1]:null}
function standable(W,x,y,z){const N=W.N;if(x<0||z<0||x>=N||z>=N||y<1||y>=H)return false;const i=x+N*(z+N*y);
  if(W.vox[i]!==AIR||!OP[W.vox[i-N*N]])return false;const t=treeAt(W,x,z);return!(t&&t.y===y)}
// the top layer of water: an air cell right above water. People swim across it (slower), but can't work from it.
// Swimming can be switched off (Debug sheet): then nothing is swimmable and every path stays on land.
let SWIM_ON=true;const setSwim=on=>{SWIM_ON=!!on},canSwim=()=>SWIM_ON;
function swimmable(W,x,y,z){const N=W.N;if(!SWIM_ON||x<0||z<0||x>=N||z>=N||y<1||y>=H)return false;const i=x+N*(z+N*y);return W.vox[i]===AIR&&W.vox[i-N*N]===WATER}
const walkable=(W,x,y,z)=>standable(W,x,y,z)||swimmable(W,x,y,z);
const SWIM_COST=CFG.crew.swimCost;
function settle(W,x,y,z){const N=W.N;while(y>1&&!OP[W.vox[x+N*(z+N*(y-1))]])y--;return y}
const D8=[[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]];
// A* (or Dijkstra when tgt is null) over walkable cells (ground or the water's surface); returns {path,end,res}
function search(W,s,isGoal,tgt,lim=90000){
  const N=W.N,NN=N*N,K=(x,y,z)=>x+N*(z+N*y),V=W.vox,g=new Map(),from=new Map(),closed=new Set(),hi=[],hk=[];
  const push=(i,k)=>{let n=hi.length;hi.push(i);hk.push(k);while(n>0){const p=(n-1)>>1;if(hk[p]<=hk[n])break;[hi[p],hi[n]]=[hi[n],hi[p]];[hk[p],hk[n]]=[hk[n],hk[p]];n=p}};
  const pop=()=>{const top=hi[0],li=hi.pop(),lk=hk.pop();if(hi.length){hi[0]=li;hk[0]=lk;let n=0;for(;;){const l=2*n+1,r=l+1;let m=n;if(l<hi.length&&hk[l]<hk[m])m=l;if(r<hi.length&&hk[r]<hk[m])m=r;if(m===n)break;[hi[m],hi[n]]=[hi[n],hi[m]];[hk[m],hk[n]]=[hk[n],hk[m]];n=m}}return top};
  const heur=tgt?(x,y,z)=>{const dx=Math.abs(x-tgt[0]),dz=Math.abs(z-tgt[2]);return dx+dz-.586*Math.min(dx,dz)+Math.abs(y-tgt[1])*.5}:()=>0;
  const dec=k=>{const y=Math.floor(k/NN),r=k-y*NN,z=Math.floor(r/N);return[r-z*N,y,z]};
  const s0=K(s[0],s[1],s[2]);g.set(s0,0);push(s0,heur(s[0],s[1],s[2]));let n=0;
  while(hi.length&&n++<lim){
    const c=pop();if(closed.has(c))continue;closed.add(c);const[x,y,z]=dec(c);
    const res=isGoal(x,y,z);
    if(res){const path=[];let k=c;while(k!==s0){path.push(dec(k));k=from.get(k)}return{path:path.reverse(),end:[x,y,z],res}}
    const gc=g.get(c);
    for(const[dx,dz,w]of D8){const nx=x+dx,nz=z+dz;
      for(const dy of[0,1,-1]){const ny=y+dy,sw=!standable(W,nx,ny,nz);if(sw&&!swimmable(W,nx,ny,nz))continue;
        if(dx&&dz&&(dy||!walkable(W,x+dx,y,z)||!walkable(W,x,y,z+dz)))continue;
        if(dy===1&&(y+1>=H||OP[V[K(x,y+1,z)]]))continue;
        if(dy===-1&&OP[V[K(nx,y,nz)]])continue;
        const ni=K(nx,ny,nz);if(closed.has(ni))continue;const ng=gc+(sw?w*SWIM_COST:w)+(dy>0?.6:dy<0?.2:0);
        if(!(g.get(ni)<=ng)){g.set(ni,ng);from.set(ni,c);push(ni,ng+heur(nx,ny,nz))}}}
  }
  return null;
}
// cells a worker standing at S can reach: neighbours within one block, never their own floor
const REACH=[],GRAB=[];
for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){GRAB.push([dx,dy,dz]);if(!(dx===0&&dz===0&&dy<=0))REACH.push([dx,dy,dz])}

export{label,passable,treeAt,standable,swimmable,walkable,setSwim,canSwim,settle,D8,search,REACH,GRAB};
