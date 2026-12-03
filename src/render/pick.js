import{SCALE}from'../game/crew.js';
import{W,cits,cut,vis}from'../game/state.js';
import{FOV,cam,eyeOf}from'./camera.js';
import{cv}from'./gl.js';
import{clamp,cross,nrm}from'../util/math.js';
import{H}from'../world/blocks.js';
import{TK}from'../world/gen.js';
// picking
function rayAABB(e,d,mn,mx){let t0=0,t1=1e9;for(let i=0;i<3;i++){if(Math.abs(d[i])<1e-9){if(e[i]<mn[i]||e[i]>mx[i])return null;continue}
  let a=(mn[i]-e[i])/d[i],b=(mx[i]-e[i])/d[i];if(a>b){const t=a;a=b;b=t}t0=Math.max(t0,a);t1=Math.min(t1,b)}return t0<=t1?t0:null}
function treeBox(t){const r=TK[t.kind].r*t.s*.75,h=TK[t.kind].h*t.s;return[[t.x+.5-r,t.y-.1,t.z+.5-r],[t.x+.5+r,t.y+h,t.z+.5+r]]}
const citBox=c=>[[c.px-.35,c.py,c.pz-.35],[c.px+.35,c.py+1.3*SCALE,c.pz+.35]];
function pick(cx,cy,things){
  if(!W)return null;const r=cv.getBoundingClientRect(),e=eyeOf(),f=nrm([cam.tx-e[0],cam.ty-e[1],cam.tz-e[2]]),rt=nrm(cross(f,[0,1,0])),up=cross(rt,f);
  const th=Math.tan(FOV/2),asp=r.width/r.height,nx=((cx-r.left)/r.width*2-1)*th*asp,ny=(1-(cy-r.top)/r.height*2)*th;
  const d=nrm([f[0]+rt[0]*nx+up[0]*ny,f[1]+rt[1]*nx+up[1]*ny,f[2]+rt[2]*nx+up[2]*ny]),N=W.N,top=Math.min(cut,H-1)+1,hi=[N,top,N];
  let best=null,bt=Infinity;
  if(things){for(const c of cits){if(!vis(c.c[1]))continue;const[mn,mx]=citBox(c),tt=rayAABB(e,d,mn,mx);if(tt!==null&&tt-1.5<bt){bt=tt-1.5;best={type:'cit',c}}}
    for(const t of W.trees){if(t.gone||t.state||!vis(t.y))continue;const[mn,mx]=treeBox(t),tt=rayAABB(e,d,mn,mx);if(tt!==null&&tt<bt){bt=tt;best={type:'tree',t}}}
    for(const bu of W.bushes){if(bu.gone||!vis(bu.y))continue;const tt=rayAABB(e,d,[bu.x,bu.y,bu.z],[bu.x+1,bu.y+.85,bu.z+1]);if(tt!==null&&tt<bt){bt=tt;best={type:'bush',b:bu}}}}
  const t0=rayAABB(e,d,[0,0,0],hi);
  if(t0!==null){
    const p=[e[0]+d[0]*(t0+1e-4),e[1]+d[1]*(t0+1e-4),e[2]+d[2]*(t0+1e-4)],c=p.map(Math.floor),st=d.map(Math.sign),tm=[0,0,0],td=[0,0,0];let tc=0;
    for(let i=0;i<3;i++){c[i]=clamp(c[i],0,hi[i]-1);td[i]=st[i]?Math.abs(1/d[i]):Infinity;tm[i]=st[i]?((c[i]+(st[i]>0?1:0))-p[i])/d[i]:Infinity}
    for(let n=0;n<1200;n++){
      if(c[0]<0||c[1]<0||c[2]<0||c[0]>=N||c[1]>=top||c[2]>=N)break;
      if(t0+tc>bt)break;
      const b=W.vox[c[0]+N*(c[2]+N*c[1])];if(b){best={type:'block',x:c[0],y:c[1],z:c[2],b};break}
      const k=tm[0]<tm[1]?(tm[0]<tm[2]?0:2):(tm[1]<tm[2]?1:2);tc=tm[k];c[k]+=st[k];tm[k]+=td[k]}
  }
  return best;
}

export{rayAABB,treeBox,citBox,pick};
