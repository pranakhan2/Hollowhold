// Saving and loading. A save is a full snapshot (blocks, trees, bushes, items, stockpiles, marked jobs, people), so
// it doesn't depend on world generation staying the same between versions. People load idle: work in progress is
// dropped and picked up again, while marks, stockpiles, carried items and move orders are kept.
// No DOM: snapshot/restore are plain data, and pack/unpack gzip the block grid with the standard CompressionStream.
import{H,OP}from'../world/blocks.js';
import{computeShade}from'../world/gen.js';
import{newSlot,placeAt}from'./items.js';
import{initWorldState,setDes}from'./jobs.js';
import{label}from'./path.js';
const SAVE_VERSION=1;

// meta is the game shell's own data (seed text, sliders, camera); it is stored as is
function snapshot(W,cits,meta={}){
  const idx=new Map(W.items.map((it,i)=>[it,i]));
  return{v:SAVE_VERSION,meta,N:W.N,sea:W.sea,maxY:W.maxY,seed:W.seed,time:W.time,gid:W.gid,stairs:W.stairs||0,
    vox:W.vox.slice(),
    trees:W.trees.map(({x,z,y,kind,s,rot,tint,tilt,fd,mark,state,ft,gone})=>({x,z,y,kind,s,rot,tint,tilt,fd,mark,state,ft,gone})),
    bushes:W.bushes.map(({x,y,z,ripe,regrow,mark,gone,tint})=>({x,y,z,ripe,regrow,mark,gone,tint})),
    items:W.items.map(it=>[it.type,it.x,it.y,it.z,it.rot]),
    slots:[...W.slots.keys()],des:[...W.desSet],part:[...W.part],force:[...(W.force||[])],
    people:cits.map(c=>({id:c.id,name:c.name,look:c.look,c:c.c.slice(),face:c.face,moves:c.moves.map(m=>m.slice()),
      carry:c.carry?idx.get(c.carry):-1}))};
}

// returns the world and the saved people, ready for createCrew(W, hooks, people)
function restore(d){
  if(!d||d.v!==SAVE_VERSION)throw new Error(`this save is format ${d&&d.v}, but this version of the game reads format ${SAVE_VERSION}`);
  const N=d.N,vox=d.vox instanceof Uint8Array?d.vox:new Uint8Array(d.vox),hm=new Int16Array(N*N),tgrid=new Int32Array(N*N);
  // the surface height is the highest solid block in each column, which is what digging keeps it as
  for(let z=0;z<N;z++)for(let x=0;x<N;x++){let y=H-1;while(y>0&&!OP[vox[x+N*(z+N*y)]])y--;hm[x+N*z]=y}
  const trees=d.trees.map(t=>({...t,tilt:t.state?t.tilt:0,claim:null}));trees.forEach((t,i)=>{if(!t.gone)tgrid[t.x+N*t.z]=i+1});
  const bushes=d.bushes.map(b=>({...b,claim:null}));
  const W={vox,hm,N,sea:d.sea,trees,tgrid,bushes,logs:[],maxY:d.maxY,seed:d.seed};
  initWorldState(W);computeShade(W);label(W);
  W.time=d.time;W.gid=d.gid;if(d.stairs)W.stairs=d.stairs;W.bushDirty=true;
  for(const i of d.des)setDes(W,i,true);for(const[i,p]of d.part)W.part.set(i,p);if(d.force.length)W.force=new Set(d.force);
  for(const k of d.slots)W.slots.set(k,newSlot());
  const carried=new Set(d.people.map(p=>p.carry).filter(i=>i>=0));
  W.items=d.items.map(([type,x,y,z,rot],i)=>{const it={type,x,y,z,rot,pile:false,res:false,skip:0};if(!carried.has(i))placeAt(W,it);return it});
  return{W,people:d.people.map(p=>({...p,carry:p.carry>=0?W.items[p.carry]:null}))};
}

// for storage: the block grid is most of a save (3.5 MB at size 192) and compresses to a small fraction of that
const pipe=async(u8,T)=>new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new T('gzip'))).arrayBuffer());
async function pack(d){return typeof CompressionStream==='function'?{...d,vox:await pipe(d.vox,CompressionStream),gz:true}:d}
async function unpack(d){return d&&d.gz?{...d,vox:await pipe(d.vox,DecompressionStream),gz:false}:d}

export{SAVE_VERSION,snapshot,restore,pack,unpack};
