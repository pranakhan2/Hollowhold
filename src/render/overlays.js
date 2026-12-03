// Bushes and flat overlays: dig marks, stockpile tiles, selection and drag boxes.
import{W,cut,vis}from'../game/state.js';
import{Geo}from'../models.js';
import{bushBare,bushRipe,desV,fillModel,gl,slotV}from'./gl.js';
import{clamp}from'../util/math.js';
import{H,OP}from'../world/blocks.js';
function rebuildBushes(){if(!W)return;W.bushDirty=false;const gr=new Geo(),gb=new Geo();
  for(const b of W.bushes){if(b.gone||!vis(b.y))continue;const g=b.ripe?gr:gb,t=Math.min(255,255*b.tint*(b.mark?1.18:1)),c=[t,t,t];
    g.leaf=1;g.ao=y=>.5+.5*clamp((y-b.y)/.8,0,1);g.box(b.x+.05,b.y,b.z+.05,b.x+.95,b.y+.84,b.z+.95,c);g.box(b.x+.22,b.y,b.z+.22,b.x+.78,b.y+.62,b.z+.78,c)}
  fillModel(bushRipe,gr);fillModel(bushBare,gb)}
// overlays
function rebuildDes(){if(!W)return;const N=W.N,NN=N*N,L=[],top=Math.min(cut,H-1),e=.02;
  const open=(x,y,z)=>x<0||z<0||x>=N||z>=N||y>top||!OP[W.vox[x+N*(z+N*y)]];
  for(const i of W.desSet){const y=Math.floor(i/NN);if(y>top)continue;const r=i-y*NN,z=Math.floor(r/N),x=r-z*N;
    const a=[x-e,y-e,z-e],b=[x+1+e,y+1+e,z+1+e],C=j=>[j&1?b[0]:a[0],j&2?b[1]:a[1],j&4?b[2]:a[2]];
    const F=[[open(x+1,y,z),[1,3,7,5]],[open(x-1,y,z),[0,4,6,2]],[open(x,y+1,z),[2,6,7,3]],[open(x,y-1,z),[0,1,5,4]],[open(x,y,z+1),[4,5,7,6]],[open(x,y,z-1),[0,2,3,1]]];
    for(const[o,q]of F)if(o)L.push(...C(q[0]),...C(q[1]),...C(q[2]),...C(q[0]),...C(q[2]),...C(q[3]))}
  setFlat(desV,L)}
function rebuildSlots(){if(!W)return;const N=W.N,NN=N*N,L=[],d=.07;
  for(const k of W.slots.keys()){const y=Math.floor(k/NN);if(!vis(y))continue;const r=k-y*NN,z=Math.floor(r/N),x=r-z*N,h=y+.035;
    L.push(x+d,h,z+d,x+d,h,z+1-d,x+1-d,h,z+1-d,x+d,h,z+d,x+1-d,h,z+1-d,x+1-d,h,z+d)}
  setFlat(slotV,L)}
function setFlat(v,L){gl.bindBuffer(gl.ARRAY_BUFFER,v.b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(L),gl.DYNAMIC_DRAW);v.n=L.length/3}
function boxLines(v,mn,mx){const L=[],C=[0,1,2,3,4,5,6,7].map(i=>[i&1?mx[0]:mn[0],i&2?mx[1]:mn[1],i&4?mx[2]:mn[2]]);
  for(const[a,c]of[[0,1],[1,3],[3,2],[2,0],[4,5],[5,7],[7,6],[6,4],[0,4],[1,5],[2,6],[3,7]])L.push(...C[a],...C[c]);setFlat(v,L)}
function boxFill(v,a,b){const C=j=>[j&1?b[0]:a[0],j&2?b[1]:a[1],j&4?b[2]:a[2]],L=[];
  for(const q of[[1,3,7,5],[0,4,6,2],[2,6,7,3],[0,1,5,4],[4,5,7,6],[0,2,3,1]])L.push(...C(q[0]),...C(q[1]),...C(q[2]),...C(q[0]),...C(q[2]),...C(q[3]));setFlat(v,L)}

export{rebuildBushes,rebuildDes,rebuildSlots,setFlat,boxLines,boxFill};
