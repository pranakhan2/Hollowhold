// The orbit camera: keeps clear of rock and follows the ground.
import{W,cut,follow}from'../game/state.js';
import{setFollow}from'../ui/status.js';
import{clamp}from'../util/math.js';
import{H,OP}from'../world/blocks.js';
const FOV=50*Math.PI/180;
const cam={yaw:.75,pitch:.72,dist:170,tx:64,ty:30,tz:64};
// cam.dist is the zoom the player asked for; camD is where the camera actually sits after keeping clear of rock
let camD=null;
const camDir=()=>{const c=Math.cos(cam.pitch);return[c*Math.sin(cam.yaw),Math.sin(cam.pitch),c*Math.cos(cam.yaw)]};
const eyeOf=()=>{const d=camDir(),r=camD??cam.dist;return[cam.tx+d[0]*r,cam.ty+d[1]*r,cam.tz+d[2]*r]};
// distance from the focus point to the first visible solid block along the camera's line of sight (Infinity if clear).
// Solid blocks the ray starts inside (a focus point buried in a hillside) are skipped.
function camHit(maxD){
  if(!W)return Infinity;const N=W.N,top=Math.min(cut,H-1),d=camDir(),p=[cam.tx,cam.ty,cam.tz],c=p.map(Math.floor),st=d.map(Math.sign),tm=[0,0,0],td=[0,0,0];
  for(let i=0;i<3;i++){td[i]=st[i]?Math.abs(1/d[i]):Infinity;tm[i]=st[i]?((c[i]+(st[i]>0?1:0))-p[i])/d[i]:Infinity}
  let t=0,start=true;camFree=0;
  for(let n=0;n<4000&&t<maxD;n++){
    const out=c[0]<0||c[2]<0||c[0]>=N||c[2]>=N||c[1]<0||c[1]>top;
    if(out){if((c[0]<0&&st[0]<=0)||(c[0]>=N&&st[0]>=0)||(c[2]<0&&st[2]<=0)||(c[2]>=N&&st[2]>=0)||(c[1]>top&&st[1]>=0))break}
    else{const solid=OP[W.vox[c[0]+N*(c[2]+N*c[1])]];if(solid&&!start)return t;if(!solid&&start){start=false;camFree=t}}
    const k=tm[0]<tm[1]?(tm[0]<tm[2]?0:2):(tm[1]<tm[2]?1:2);t=tm[k];c[k]+=st[k];tm[k]+=td[k]}
  return Infinity}
// glide in fast when something gets in the way, ease back out to the chosen zoom when it clears, and never sit inside rock
let camFree=0;
// keeps a small bubble of air around the lens so the view never cuts into a cliff it is sliding along
function clearAt(r){if(!W||r<=camFree+.3)return true;const d=camDir(),N=W.N,top=Math.min(cut,H-1),e=[cam.tx+d[0]*r,cam.ty+d[1]*r,cam.tz+d[2]*r];
  for(const[a,b,c]of[[0,0,0],[.3,0,0],[-.3,0,0],[0,.3,0],[0,-.3,0],[0,0,.3],[0,0,-.3]]){const x=Math.floor(e[0]+a),y=Math.floor(e[1]+b),z=Math.floor(e[2]+c);
    if(x>=0&&z>=0&&x<N&&z<N&&y>=0&&y<=top&&OP[W.vox[x+N*(z+N*y)]])return false}return true}
function updateCamera(dt){
  const hit=camHit(cam.dist+1);let hard=Math.min(cam.dist,hit-.4);
  for(let i=0;i<120&&hard>.4&&!clearAt(hard);i++)hard-=.2;hard=Math.max(.4,hard);
  // peek a little either side so turning toward a wall starts the glide in before the wall arrives
  const y0=cam.yaw;let near=hit;for(const o of[-.2,.2]){cam.yaw=y0+o;near=Math.min(near,camHit(cam.dist+1))}cam.yaw=y0;
  const soft=Math.min(hard<cam.dist?Math.max(.4,hard-.4):cam.dist,Math.max(.4,near-.9));
  if(camD===null)camD=soft;
  camD+=(soft-camD)*(soft<camD?1-Math.exp(-dt*16):1-Math.exp(-dt*3));
  if(camD>hard)camD=hard;
}
function resetCam(){const N=W?W.N:128;Object.assign(cam,{yaw:.75,pitch:.72,dist:N*1.35,tx:N/2,ty:W?W.sea:30,tz:N/2});if(W)cam.ty=groundAt(cam.tx,cam.tz);camD=null}
// height the camera should look at: one block above the highest visible ground (or water) around the focus point.
// Keeps the orbit point out of the rock, which is what let the camera end up inside hills.
function groundAt(x,z){const N=W.N,top=Math.min(cut,H-1);let g=W.sea;
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const a=clamp(Math.floor(x)+dx,0,N-1),b=clamp(Math.floor(z)+dz,0,N-1);let y=top;while(y>0&&!OP[W.vox[a+N*(b+N*y)]])y--;if(y>g)g=y}
  return g+1.2}
const rotate=(dx,dy)=>{cam.yaw-=dx*.006;cam.pitch=clamp(cam.pitch+dy*.005,.12,1.48)};
const zoom=f=>{const base=f<1&&camD!==null?Math.min(cam.dist,camD):cam.dist;cam.dist=clamp(base*f,5,(W?W.N:128)*4)};
function pan(dx,dy){if(follow)setFollow(null);const k=cam.dist*.0018,s=Math.sin(cam.yaw),c=Math.cos(cam.yaw),N=W?W.N:128;
  cam.tx=clamp(cam.tx-c*dx*k-s*dy*k,0,N);cam.tz=clamp(cam.tz+s*dx*k-c*dy*k,0,N)}

export{FOV,cam,camD,camDir,eyeOf,camHit,clearAt,updateCamera,resetCam,groundAt,rotate,zoom,pan};
