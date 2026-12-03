// Chunk meshing: visible faces only, per-vertex ambient occlusion, flat colours. The normal's 4th byte carries the
// face's material (block id; grass and snow sides count as dirt and stone) for the shader's surface detail.
// Water has no AO, so on a water surface the colour's alpha byte says which sides and corners touch the shore
// (bits: +x -x +z -z, then corners +x+z -x+z +x-z -x-z) for the shader's foam, and the normal's 4th byte says how
// open the water is (0 to 100: the share of water in the 5x5 around it), so foam stays thin on narrow rivers.
import{clamp,hash3}from'../util/math.js';
import{AIR,BEDROCK,COL,DIRT,GRASS,H,OP,SIDE,SNOW,STONE,WATER}from'./blocks.js';
import{skyLight}from'./light.js';
const FACES=[];
for(let a=0;a<3;a++)for(const s of[1,-1]){const u=(a+1)%3,v=(a+2)%3,n=[0,0,0];n[a]=s;
  FACES.push({k:FACES.length,a,s,u,v,n,cs:s>0?[[0,0],[1,0],[1,1],[0,1]]:[[0,0],[0,1],[1,1],[1,0]]})}
class Buf{constructor(){this.cap=1<<12;this.nv=0;this.ni=0;this.p=new Float32Array(this.cap*3);this.c=new Uint8Array(this.cap*4);this.n=new Int8Array(this.cap*4);this.i=new Uint32Array(this.cap*1.5)}
  ensure(){if(this.nv+4<=this.cap)return;const c=this.cap*2,g=(A,k)=>{const r=new A.constructor(c*k);r.set(A);return r};
    this.p=g(this.p,3);this.c=g(this.c,4);this.n=g(this.n,4);this.i=g(this.i,1.5);this.cap=c}}
// ghost=true meshes only the solid blocks above the cut level (as the full world sees them), for the see-through overlay
// one corner cache reused by every mesh call; a stamp per entry says which call filled it, so it never needs clearing
let skVal=new Float32Array(0),skStamp=new Uint32Array(0),skGen=0;
function skyCache(n){if(skVal.length<n){skVal=new Float32Array(n);skStamp=new Uint32Array(n)}return skVal}
function mesh(W,cut,x0,z0,x1,z1,ghost){
  const{vox,N,hm,shade}=W,top=ghost?H-1:Math.min(cut,H-1);
  const at=(x,y,z)=>(x<0||z<0||x>=N||z>=N||y>top)?AIR:y<0?BEDROCK:vox[x+N*(z+N*y)];
  const O=new Buf(),Wt=new Buf(),P=[0,0,0],Q=[0,0,0],T=[0,0,0],aos=[0,0,0,0];
  const occ=a=>OP[at(a[0],a[1],a[2])];
  // sky visibility (world/light.js), cached per corner and face direction: neighbouring coplanar faces share corners
  const sw=x1-x0+1,sd=z1-z0+1,skc=ghost?null:skyCache(sw*sd*(H+1)*6),gen=++skGen;
  const sky=(X,Y,Z,a,s,f)=>{const k=f+6*((X-x0)+sw*((Z-z0)+sd*Y));if(skStamp[k]===gen)return skVal[k];skStamp[k]=gen;return skVal[k]=skyLight(W,X,Y,Z,a,s)};
  // a neighbour at the water's own level that isn't water is shore; the map edge isn't
  const SH=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]];
  function openness(x,y,z){let w=0;for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){const X=x+dx,Z=z+dz;if(X<0||Z<0||X>=N||Z>=N||vox[X+N*(Z+N*y)]===WATER)w++}return w*4}
  function shoreMask(x,y,z){let m=0;for(let k=0;k<8;k++){const X=x+SH[k][0],Z=z+SH[k][1];if(X>=0&&Z>=0&&X<N&&Z<N&&vox[X+N*(Z+N*y)]!==WATER)m|=1<<k}return m}
  function emit(B,F,x,y,z,b,isW,low){
    B.ensure();const{a,s,u,v,n,cs}=F,v0=B.nv,col=COL[b],sc=SIDE[b],mt=a===1&&s>0?b:b===GRASS?DIRT:b===SNOW?STONE:b,top=isW&&a===1&&s>0,shore=top?shoreMask(x,y,z):-1,mat=top?openness(x,y,z):mt;
    // a slight per-block tint; kept small so the shader's world-space detail runs across blocks without seams
    let j=1+((hash3(x,y,z,0)&255)/255-.5)*.05;if(shade&&a===1&&s>0&&y===hm[x+N*z])j*=shade[x+N*z];
    for(let k=0;k<4;k++){const cu=cs[k][0],cv=cs[k][1];
      P[0]=x;P[1]=y;P[2]=z;P[a]+=s>0?1:0;P[u]+=cu;P[v]+=cv;
      let ao=3;
      if(!isW){Q[0]=x+n[0];Q[1]=y+n[1];Q[2]=z+n[2];const du=cu?1:-1,dv=cv?1:-1;
        T[0]=Q[0];T[1]=Q[1];T[2]=Q[2];T[u]+=du;const s1=occ(T);
        T[0]=Q[0];T[1]=Q[1];T[2]=Q[2];T[v]+=dv;const s2=occ(T);
        T[u]+=du;const c=occ(T);ao=s1&&s2?0:3-s1-s2-c}
      aos[k]=ao;const sk=skc&&!isW?sky(P[0],P[1],P[2],a,s,F.k):1;
      const cc=(a===1?(s>0?col:sc):(P[1]>y?col:sc)),o=B.nv;
      B.p[o*3]=P[0];B.p[o*3+1]=isW&&low&&P[1]>y?y+.88:P[1];B.p[o*3+2]=P[2];
      B.c[o*4]=clamp(cc[0]*j*sk,0,255);B.c[o*4+1]=clamp(cc[1]*j*sk,0,255);B.c[o*4+2]=clamp(cc[2]*j*sk,0,255);B.c[o*4+3]=shore>=0?shore:ao*85;
      B.n[o*4]=n[0]*127;B.n[o*4+1]=n[1]*127;B.n[o*4+2]=n[2]*127;B.n[o*4+3]=mat;B.nv++}
    const I=B.i,q=B.ni;
    if(aos[0]+aos[2]<aos[1]+aos[3]){I[q]=v0+1;I[q+1]=v0+2;I[q+2]=v0+3;I[q+3]=v0+1;I[q+4]=v0+3;I[q+5]=v0}
    else{I[q]=v0;I[q+1]=v0+1;I[q+2]=v0+2;I[q+3]=v0;I[q+4]=v0+2;I[q+5]=v0+3}
    B.ni+=6}
  for(let y=ghost?Math.min(cut,H-1)+1:0;y<=top;y++)for(let z=z0;z<z1;z++)for(let x=x0;x<x1;x++){
    const b=vox[x+N*(z+N*y)];if(!b||(ghost&&b===WATER))continue;const isW=b===WATER;
    for(let f=0;f<6;f++){const F=FACES[f],nb=at(x+F.n[0],y+F.n[1],z+F.n[2]);
      if(isW?nb!==AIR:OP[nb])continue;
      emit(isW?Wt:O,F,x,y,z,b,isW,isW&&at(x,y+1,z)!==WATER)}}
  return{O,Wt,faces:(O.nv+Wt.nv)/4};
}

export{mesh};
