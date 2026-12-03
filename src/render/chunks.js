import{W,cut}from'../game/state.js';
import{freeMesh,mkMesh,upload}from'./gl.js';
import{mesh}from'../world/mesh.js';
const CH=16;
let chunks=[],dirty=new Set(),faces=0;
// chunks: 16x16 columns each, remeshed only when something inside them changes
function initChunks(){for(const c of chunks){freeMesh(c.o);freeMesh(c.w);freeMesh(c.g)}chunks=[];const n=Math.ceil(W.N/CH);
  for(let cz=0;cz<n;cz++)for(let cx=0;cx<n;cx++)chunks.push({x0:cx*CH,z0:cz*CH,o:mkMesh(),w:mkMesh(),g:mkMesh(),faces:0});dirtyAll()}
function dirtyAll(){for(let i=0;i<chunks.length;i++)dirty.add(i)}
function markDirty(x,z,r=1){const n=Math.ceil(W.N/CH);for(let cz=Math.max(0,Math.floor((z-r)/CH));cz<=Math.min(n-1,Math.floor((z+r)/CH));cz++)for(let cx=Math.max(0,Math.floor((x-r)/CH));cx<=Math.min(n-1,Math.floor((x+r)/CH));cx++)dirty.add(cz*n+cx)}
function flushDirty(){if(!dirty.size)return;for(const i of dirty){const c=chunks[i],m=mesh(W,cut,c.x0,c.z0,Math.min(c.x0+CH,W.N),Math.min(c.z0+CH,W.N));upload(c.o,m.O);upload(c.w,m.Wt);c.faces=m.faces;
    if(cut<W.maxY)upload(c.g,mesh(W,cut,c.x0,c.z0,Math.min(c.x0+CH,W.N),Math.min(c.z0+CH,W.N),true).O);else c.g.count=0}
  dirty.clear();faces=chunks.reduce((s,c)=>s+c.faces,0)}

export{CH,chunks,dirty,faces,initChunks,dirtyAll,markDirty,flushDirty};
