// World generation: terrain, water, caves, ore, trees and berry bushes, all deterministic per seed.
import{CFG}from'../config.js';
import{clamp,hash3,hashStr,mulberry,rnd3,smooth}from'../util/math.js';
import{AIR,BASE,BEDROCK,CLAY,COAL,DIRT,GOLD,GRASS,GRAVEL,H,IRON,SAND,SNOW,STONE,WATER}from'./blocks.js';
import{fbm,perlin}from'./noise.js';
// trees are drawn shorter and narrower than their raw model, so people stay visible in dense forest (config/nature.json)
const TREE_KY=CFG.nature.trees.heightScale,TREE_KX=CFG.nature.trees.canopyScale;
const TK=CFG.nature.trees.kinds.map(k=>({name:k.name,h:k.height*TREE_KY,r:k.radius*TREE_KX}));

function generate(seedStr,N,P){
  const seed=hashStr(seedStr),rng=mulberry(seed);
  const nC=perlin(rng),nH=perlin(rng),nM=perlin(rng),nR=perlin(rng),nW=perlin(rng),nF=perlin(rng),nK1=perlin(rng),nK2=perlin(rng),nO=perlin(rng),nS=perlin(rng);
  const vox=new Uint8Array(N*N*H),hm=new Int16Array(N*N),sl=new Uint8Array(N*N),moist=new Float32Array(N*N);
  const sea=P.sea,I=(x,y,z)=>x+N*(z+N*y);
  for(let z=0;z<N;z++)for(let x=0;x<N;x++){
    const wx=x+fbm(nW,x*.012,7.5,z*.012,2)*22,wz=z+fbm(nW,x*.012,9.5,z*.012,2)*22;
    const cont=clamp(fbm(nC,wx*.006,.5,wz*.006,4)*2.4,-1,1);
    let h=BASE+2+cont*12+fbm(nH,x*.035,1.5,z*.035,4)*9;
    const m=smooth(-.04,.22,fbm(nM,wx*.01,2.5,wz*.01,3))*P.mtn;
    if(m>0){let r=0,a=1,f=.022,ns=0;for(let o=0;o<4;o++){let v=1-Math.abs(nM(wx*f,13.5+o*3.1,wz*f))*1.5;if(v<0)v=0;r+=v*v*a;ns+=a;a*=.5;f*=2.1}h+=m*(10+r/ns*52)}
    if(P.rivers>0){const rv=Math.abs(fbm(nR,wx*.0075,4.5,wz*.0075,3)),w=.016*P.rivers;
      if(rv<w*3){const t=1-rv/(w*3),k=t*t*(3-2*t),fl=sea-1-2*Math.max(0,1-rv/w),s=k*(1-.8*Math.min(1,m*1.4));if(h>fl)h+=(fl-h)*s}}
    hm[x+N*z]=Math.round(clamp(h,4,H-14));moist[x+N*z]=fbm(nF,x*.02,11.5,z*.02,3);
  }
  const tops=new Uint8Array(N*N);let maxY=sea;
  for(let z=0;z<N;z++)for(let x=0;x<N;x++){
    const i=x+N*z,h=hm[i];let s=0;
    for(const[dx,dz]of[[1,0],[-1,0],[0,1],[0,-1]]){const xx=clamp(x+dx,0,N-1),zz=clamp(z+dz,0,N-1);s=Math.max(s,Math.abs(h-hm[xx+N*zz]))}
    sl[i]=s;
    const sn=BASE+34+fbm(nS,x*.05,1.5,z*.05,2)*10,tl=BASE+24+fbm(nS,x*.04,3.5,z*.04,2)*8;
    let top;
    if(h<sea)top=sea-h<=2?SAND:(nS(x*.08,5.5,z*.08)>0?CLAY:GRAVEL);
    else if(h<=sea+1)top=s>=3?STONE:SAND;
    else if(h>=sn)top=s>=5?STONE:SNOW;
    else if(s>=3)top=STONE;
    else if(h>tl)top=nS(x*.12,7.5,z*.12)>.12?GRAVEL:STONE;
    else top=GRASS;
    tops[i]=top;
    for(let y=0;y<=h;y++){const d=h-y;let b;
      if(y===0||(y<3&&hash3(x,y,z,seed)%3===0))b=BEDROCK;
      else if(d===0)b=top;
      else if(d<4)b=top===GRASS?DIRT:top===SAND?(d<3?SAND:STONE):(top===CLAY||top===GRAVEL)?(d<2?top:STONE):STONE;
      else{b=STONE;
        if(y>3&&y<h-5){const a=nK1(x*.055,y*.075,z*.055),c=nK2(x*.055,y*.075,z*.055);if(a*a+c*c<.0028)b=AIR}
        if(b===STONE){if(nO(x*.17,y*.17,z*.17)>.56)b=COAL;else if(y<BASE-2&&nO(x*.21+40,y*.21,z*.21)>.6)b=IRON;else if(y<BASE-14&&nO(x*.25+90,y*.25,z*.25)>.67)b=GOLD}}
      vox[I(x,y,z)]=b}
    for(let y=h+1;y<=sea;y++)vox[I(x,y,z)]=WATER;
    if(h>maxY)maxY=h;
  }
  const trees=[],tgrid=new Int32Array(N*N);
  for(let z=2;z<N-2;z++)for(let x=2;x<N-2;x++){
    const i=x+N*z,h=hm[i];if(tops[i]!==GRASS||sl[i]>2)continue;
    const chance=smooth(-.12,.22,moist[i])*P.forest*.42+.012*P.forest;
    if(rnd3(x,7,z,seed)>=chance)continue;
    let near=false;for(let dz=-2;dz<=2&&!near;dz++)for(let dx=-2;dx<=2;dx++)if(tgrid[x+dx+N*(z+dz)]){near=true;break}
    if(near)continue;
    const r1=rnd3(x,11,z,seed),kind=h>BASE+15||(moist[i]>.2&&r1<.35)?0:(r1>.78?2:1);
    trees.push({x,z,y:h+1,kind,s:.8+rnd3(x,13,z,seed)*.38,rot:rnd3(x,19,z,seed)*6.2832,tint:.9+rnd3(x,17,z,seed)*.2,tilt:0,fd:0,mark:false,state:0,ft:0,gone:false});
    tgrid[i]=trees.length;
  }
  const bushes=[],bgrid=new Uint8Array(N*N);
  for(let z=1;z<N-1;z++)for(let x=1;x<N-1;x++){
    const i=x+N*z;if(tops[i]!==GRASS||tgrid[i]||sl[i]>2)continue;
    const chance=smooth(-.05,.3,moist[i])*P.forest*.07;if(rnd3(x,23,z,seed)>=chance)continue;
    let near=false;for(let dz=-1;dz<=1&&!near;dz++)for(let dx=-1;dx<=1;dx++)if(bgrid[x+dx+N*(z+dz)]){near=true;break}
    if(near)continue;bgrid[i]=1;
    bushes.push({x,y:hm[i]+1,z,ripe:rnd3(x,29,z,seed)<.85,regrow:0,mark:false,claim:null,gone:false,tint:.85+rnd3(x,31,z,seed)*.3});
  }
  return{vox,hm,N,sea,trees,tgrid,bushes,logs:[],maxY:Math.min(maxY+1,H-1),seed};
}
// tree shade on the ground: a soft patch cast away from the sun (config view.sky.sunDirection), from a canopy about
// 2.3 blocks up. Baked, so a moving sun (day and night) would need this redone, or real shadow maps.
const SUN=CFG.view.sky.sunDirection,SUN_DX=SUN[0]/SUN[1]*2.3,SUN_DZ=SUN[2]/SUN[1]*2.3;
function computeShade(W){
  const{N}=W,sh=new Float32Array(N*N).fill(1);
  for(const t of W.trees){if(t.gone)continue;const R=TK[t.kind].r*t.s*1.15,cx=t.x+.5-SUN_DX,cz=t.z+.5-SUN_DZ;
    for(let z=Math.floor(cz-R);z<=cz+R;z++)for(let x=Math.floor(cx-R);x<=cx+R;x++){if(x<0||z<0||x>=N||z>=N)continue;
      const d=Math.hypot(x+.5-cx,z+.5-cz)/R;if(d<1)sh[x+N*z]*=1-.3*(1-d*d)}}
  for(let i=0;i<sh.length;i++)if(sh[i]<.58)sh[i]=.58;W.shade=sh;
}

export{TREE_KY,TREE_KX,TK,generate,computeShade};
