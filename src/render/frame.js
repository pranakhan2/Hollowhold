// The render loop.
import{audioFrame}from'../audio/audio.js';
import{CFG}from'../config.js';
import{SCALE,update}from'../game/crew.js';
import{W,cits,cut,drag,follow,sel,speed,tool,vis}from'../game/state.js';
import{FOV,cam,camD,eyeOf,groundAt,pan,updateCamera,zoom}from'./camera.js';
import{chunks,flushDirty}from'./chunks.js';
import{ID4,U,bushBare,bushRipe,cv,dVao,desV,gl,lineV,models,pg,prevF,prevV,slotV,texBare,texCanopy,texRipe}from'./gl.js';
import{RX4,RY4,S4,T4,lookAt,mul,persp}from'./mat.js';
import{rebuildBushes}from'./overlays.js';
import{drawSky,sky,updateSky}from'./sky.js';
import{ITEMS}from'../sim/items.js';
import{keys}from'../ui/input.js';
import{TOOLINFO}from'../ui/tools.js';
import{clamp}from'../util/math.js';
import{H,OP}from'../world/blocks.js';
const SINK=CFG.crew.swimSink,GHOST=CFG.view.ghostOpacity;
// render
const inst=models.map(()=>[]);
function drawModel(m,M){gl.uniformMatrix4fv(U.uModel,false,M);gl.bindVertexArray(m.vao);gl.drawArrays(gl.TRIANGLES,0,m.count)}
function drawFlat(v,mode,c,a){if(!v.n)return;gl.uniform3f(U.uFlatC,c[0],c[1],c[2]);gl.uniform1f(U.uAlpha,a);gl.bindVertexArray(v.vao);gl.drawArrays(mode,0,v.n)}
// a swimmer (c.sink 0..1, eased in and out by the crew step) floats with the water line about chest-high and bobs
const sunk=(c,t)=>{const k=c.sink||0;return k?-SINK*k+.04*k*Math.sin(t*2.2+c.id*1.7):0};
function drawCitizen(c,t){const P=c.parts,swim=(c.sink||0)>.5&&c.mode!=='work',walk=c.mode==='walk'&&!swim,sw=walk?Math.sin(c.phase)*.6:swim?Math.sin(c.phase*1.4)*.25:0,bob=walk?Math.abs(Math.sin(c.phase))*.04:0,work=c.mode==='work';
  const B=mul(mul(T4(c.px,c.py+sunk(c,t),c.pz),RY4(c.face)),S4(SCALE)),Bb=mul(B,T4(0,bob,0));
  let ar=walk?-sw*.8:0,al=walk?sw*.8:0;
  if(swim){const a=c.phase*.7;ar=-1.6+1.2*Math.sin(a);al=-1.6+1.2*Math.sin(a+Math.PI)}
  if(work&&c.job.type==='forage'){ar=-1.3+.35*Math.sin(c.act*9);al=-1.3+.35*Math.sin(c.act*9+2)}
  else if(work){const p=(c.act%.85)/.85;ar=p<.72?-1-1.8*(p/.72):-2.8+1.8*((p-.72)/.28);al=ar*.35}
  if(c.carry){ar=al=-1.25}
  const armR=work&&c.job.type==='mine'?P.armP:work&&c.job.type==='fell'?P.armR:P.armE;
  drawModel(P.body,Bb);drawModel(P.legL,mul(B,mul(T4(-.09,.36,0),RX4(sw))));drawModel(P.legR,mul(B,mul(T4(.09,.36,0),RX4(-sw))));
  drawModel(P.armL,mul(Bb,mul(T4(-.255,.7,0),RX4(al))));drawModel(armR,mul(Bb,mul(T4(.255,.7,0),RX4(ar))))}
const fadePos=new Float32Array(12);
let last=0;
function frame(nowMs){
  const t=nowMs/1000,dt=Math.min(.05,last?t-last:0);last=t;
  if(keys.size){const s=8;if(keys.has('w')||keys.has('arrowup'))pan(0,s);if(keys.has('s')||keys.has('arrowdown'))pan(0,-s);if(keys.has('a')||keys.has('arrowleft'))pan(s,0);if(keys.has('d')||keys.has('arrowright'))pan(-s,0);
    if(keys.has('q'))cam.yaw+=.03;if(keys.has('e'))cam.yaw-=.03;if(keys.has('=')||keys.has('+'))zoom(.97);if(keys.has('-'))zoom(1.03)}
  for(let i=0;i<speed;i++)update(dt,nowMs);
  audioFrame(dt);
  if(follow){const k=Math.min(1,dt*4);cam.tx+=(follow.px-cam.tx)*k;cam.tz+=(follow.pz-cam.tz)*k;cam.ty+=(follow.py+.8-cam.ty)*k}
  else if(W){const g=groundAt(cam.tx,cam.tz);cam.ty+=(g-cam.ty)*Math.min(1,dt*(g>cam.ty?10:5));
    const N=W.N,x=clamp(Math.floor(cam.tx),0,N-1),z=clamp(Math.floor(cam.tz),0,N-1);let y=Math.min(cut,H-1);while(y>0&&!OP[W.vox[x+N*(z+N*y)]])y--;if(cam.ty<y+1.05)cam.ty=y+1.05}
  updateCamera(dt);
  if(W){flushDirty();if(W.bushDirty)rebuildBushes()}
  const dpr=Math.min(devicePixelRatio||1,CFG.view.maxPixelRatio),w=Math.round(cv.clientWidth*dpr),h=Math.round(cv.clientHeight*dpr);
  if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}
  updateSky(t);const SKY=sky.horizon;
  gl.viewport(0,0,w,h);gl.clearColor(SKY[0],SKY[1],SKY[2],1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  if(W){
    const e=eyeOf(),M=mul(persp(FOV,w/h,clamp(camD*.2,.04,.3),5000),lookAt(e,[cam.tx,cam.ty,cam.tz])),N=W.N;
    drawSky(e,w/h,t);
    gl.useProgram(pg);gl.uniformMatrix4fv(U.uM,false,M);gl.uniformMatrix4fv(U.uModel,false,ID4);gl.uniform1f(U.uT,t);gl.uniform3fv(U.uEye,e);gl.uniform3fv(U.uSun,sky.sun);gl.uniform3fv(U.uFog,SKY);
    gl.uniform1f(U.uFogN,camD+N*.35);gl.uniform1f(U.uFogF,camD+N*1.7);
    gl.enable(gl.DEPTH_TEST);gl.enable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.depthMask(true);
    gl.uniform1f(U.uWater,0);gl.uniform1f(U.uAlpha,1);gl.uniform1f(U.uFlat,0);gl.uniform1f(U.uFade,0);
    gl.uniform1f(U.uTer,1);for(const c of chunks)if(c.o.count){gl.bindVertexArray(c.o.vao);gl.drawElements(gl.TRIANGLES,c.o.count,gl.UNSIGNED_INT,0)}gl.uniform1f(U.uTer,0);
    for(const a of inst)a.length=0;
    for(const tr of W.trees)if(!tr.gone&&vis(tr.y))inst[tr.kind].push(tr.x+.5,tr.y,tr.z+.5,tr.s,tr.rot,tr.tilt,tr.fd,tr.tint*(tr.mark?1.28:1));
    for(const[k,a]of W.itemAt){if(!vis(a[0].y))continue;a.forEach((it,j)=>inst[ITEMS[it.type].m].push(it.x+.5+(j%2)*.25-.12,it.y+Math.floor(j/2)*.3,it.z+.5+((j>>1)%2)*.2-.1,it.type==='logs'?.7:1,it.rot,0,0,1))}
    const ORE=[[-.2,-.2],[.2,-.2],[-.2,.2],[.2,.2],[0,0]];
    for(const sl of W.slots.values()){const n=sl.items.length;if(!n)continue;const f=sl.items[0];if(!vis(f.y))continue;const x=f.x+.5,y=f.y+.03,z=f.z+.5;
      if(f.type==='stone')for(let k=0;k<n;k++)inst[8].push(x,y+k*.145,z,1,(k%2)*Math.PI/2,0,0,1);
      else if(f.type==='logs')for(let k=0;k<n;k++)inst[3].push(x,y+k*.37,z,.42,(k%2)*Math.PI/2,0,0,1);
      else for(let k=0;k<n;k++){const p=ORE[k];inst[ITEMS[f.type].m].push(x+p[0],y+(k===4?.16:0),z+p[1],f.type==='berries'?.78:.6,k*1.3,0,0,1)}}
    const shown=cits.filter(c=>vis(c.c[1]));
    for(const c of shown)if(c.carry)inst[ITEMS[c.carry.type].m].push(c.px+Math.sin(c.face)*.45,c.py+.62+sunk(c,t),c.pz+Math.cos(c.face)*.45,.42,c.face+Math.PI/2,0,0,1);
    // leaves turn see-through only along the line from the camera to each visible citizen
    let nc=0;for(const c of shown){if(nc>=4)break;fadePos[nc*3]=c.px;fadePos[nc*3+1]=c.py+.7+sunk(c,t);fadePos[nc*3+2]=c.pz;nc++}
    gl.uniform3fv(U.uChar,fadePos);gl.uniform1i(U.uNC,nc);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texCanopy);gl.uniform1i(U.uS,0);gl.uniform1f(U.uTexK,1.7);
    for(let k=0;k<models.length;k++){const m=models[k],n=inst[k].length/8;if(!n)continue;gl.uniform1f(U.uFade,k<3&&nc?2.2+camD*.025:0);gl.uniform1f(U.uTex,k<3?1:0);
      gl.bindVertexArray(m.vao);gl.bindBuffer(gl.ARRAY_BUFFER,m.ib);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(inst[k]),gl.DYNAMIC_DRAW);gl.drawArraysInstanced(gl.TRIANGLES,0,m.count,n)}
    gl.uniform1f(U.uFade,0);gl.uniform1f(U.uTex,0);
    if(bushRipe.count||bushBare.count){gl.disable(gl.CULL_FACE);gl.uniform1f(U.uTex,1);gl.uniform1f(U.uTexK,1);gl.activeTexture(gl.TEXTURE0);gl.uniform1i(U.uS,0);
      for(const[m,tx]of[[bushRipe,texRipe],[bushBare,texBare]])if(m.count){gl.bindTexture(gl.TEXTURE_2D,tx);gl.bindVertexArray(m.vao);gl.drawArrays(gl.TRIANGLES,0,m.count)}
      gl.uniform1f(U.uTex,0);gl.enable(gl.CULL_FACE)}
    for(const c of shown)drawCitizen(c,t);
    gl.uniformMatrix4fv(U.uModel,false,ID4);gl.bindVertexArray(null);
    // overlays
    gl.uniform1f(U.uFlat,1);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
    gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(-2,-2);
    drawFlat(slotV,gl.TRIANGLES,[.95,.72,.35],.5);
    gl.disable(gl.CULL_FACE);drawFlat(desV,gl.TRIANGLES,[1,.45,.12],.42);
    gl.uniform3f(U.uFlatC,0,0,0);gl.uniform1f(U.uAlpha,.3);gl.bindVertexArray(dVao);
    for(const c of shown){if(c.sink>.5)continue;gl.uniformMatrix4fv(U.uModel,false,new Float32Array(T4(c.px,Math.round(c.py),c.pz)));gl.drawArrays(gl.TRIANGLE_FAN,0,16)}
    if(follow&&vis(follow.c[1])){gl.uniform3f(U.uFlatC,1,.55,.2);gl.uniform1f(U.uAlpha,.55);gl.uniformMatrix4fv(U.uModel,false,new Float32Array(mul(T4(follow.px,Math.round(follow.py)+.01,follow.pz),S4(1.35))));gl.drawArrays(gl.TRIANGLE_FAN,0,16)}
    gl.uniformMatrix4fv(U.uModel,false,ID4);gl.disable(gl.POLYGON_OFFSET_FILL);gl.enable(gl.CULL_FACE);
    if(sel&&tool==='inspect'&&sel.type!=='cit')drawFlat(lineV,gl.LINES,[1,.55,.2],1);
    if(drag){gl.disable(gl.CULL_FACE);drawFlat(prevF,gl.TRIANGLES,TOOLINFO[tool].col,.2);gl.enable(gl.CULL_FACE);drawFlat(prevV,gl.LINES,[1,1,1],1)}
    gl.uniform1f(U.uFlat,0);gl.uniform1f(U.uWater,1);gl.uniform1f(U.uAlpha,.8);
    for(const c of chunks)if(c.w.count){gl.bindVertexArray(c.w.vao);gl.drawElements(gl.TRIANGLES,c.w.count,gl.UNSIGNED_INT,0)}
    if(cut<W.maxY){gl.uniform1f(U.uWater,0);gl.enable(gl.CULL_FACE);
      const ghosts=()=>{for(const c of chunks)if(c.g.count){gl.bindVertexArray(c.g.vao);gl.drawElements(gl.TRIANGLES,c.g.count,gl.UNSIGNED_INT,0)}};
      gl.disable(gl.BLEND);gl.colorMask(false,false,false,false);gl.depthMask(true);ghosts();
      gl.colorMask(true,true,true,true);gl.depthMask(false);gl.depthFunc(gl.EQUAL);gl.enable(gl.BLEND);
      gl.uniform1f(U.uGhost,1);gl.uniform1f(U.uCut,cut);gl.uniform1f(U.uAlpha,GHOST);ghosts();
      gl.uniform1f(U.uGhost,0);gl.depthFunc(gl.LESS)}
    gl.depthMask(true);gl.disable(gl.BLEND);gl.bindVertexArray(null);
  }
  requestAnimationFrame(frame);
}

export{frame,drawModel,drawFlat,drawCitizen};
