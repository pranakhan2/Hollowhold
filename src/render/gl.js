// WebGL setup: program, buffers, models and textures.
import{basketGeo,brickGeo,itemGeo,treeGeo}from'../models.js';
import{FS,VS}from'./shaders.js';
import{$}from'../ui/dom.js';
import{mulberry,smooth}from'../util/math.js';
import{noiseVolume}from'../world/noise.js';
const cv=$('c'),gl=cv.getContext('webgl2',{antialias:true});
function sh(t,s){const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw gl.getShaderInfoLog(x);return x}
const pg=gl.createProgram();gl.attachShader(pg,sh(gl.VERTEX_SHADER,VS));gl.attachShader(pg,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(pg);
const U={};for(const k of['uM','uModel','uT','uWater','uEye','uSun','uFog','uFlatC','uAlpha','uFlat','uFogN','uFogF','uFade','uChar','uNC','uTex','uS','uTexK','uGhost','uCut','uNz','uTer'])U[k]=gl.getUniformLocation(pg,k);
gl.vertexAttrib4f(3,0,0,0,1);gl.vertexAttrib4f(4,0,0,0,1);
// texture unit 1 holds a tileable 3D noise cube for the whole session: terrain surface detail and the sky's clouds
const NZ=32,texNoise=gl.createTexture();gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_3D,texNoise);
gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,NZ,NZ,NZ,0,gl.RED,gl.UNSIGNED_BYTE,noiseVolume(NZ,mulberry(7)));
for(const[p,v]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.REPEAT],[gl.TEXTURE_WRAP_T,gl.REPEAT],[gl.TEXTURE_WRAP_R,gl.REPEAT]])gl.texParameteri(gl.TEXTURE_3D,p,v);
gl.generateMipmap(gl.TEXTURE_3D);gl.activeTexture(gl.TEXTURE0);gl.useProgram(pg);gl.uniform1i(U.uNz,1);
const ID4=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
function vbuf(loc,data,size,type,norm,stride){const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);if(data)gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,type,norm,stride,0);return b}
function mkMesh(){const vao=gl.createVertexArray();gl.bindVertexArray(vao);
  const b=[vbuf(0,null,3,gl.FLOAT,false,0),vbuf(1,null,4,gl.UNSIGNED_BYTE,true,0),vbuf(2,null,4,gl.BYTE,true,4)];
  const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bindVertexArray(null);return{vao,b,ib,count:0}}
function upload(M,B){gl.bindVertexArray(M.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,M.b[0]);gl.bufferData(gl.ARRAY_BUFFER,B.p.subarray(0,B.nv*3),gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,M.b[1]);gl.bufferData(gl.ARRAY_BUFFER,B.c.subarray(0,B.nv*4),gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,M.b[2]);gl.bufferData(gl.ARRAY_BUFFER,B.n.subarray(0,B.nv*4),gl.STATIC_DRAW);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,B.i.subarray(0,B.ni),gl.STATIC_DRAW);M.count=B.ni;gl.bindVertexArray(null)}
function mkModel(g,inst){const vao=gl.createVertexArray();gl.bindVertexArray(vao);
  vbuf(0,new Float32Array(g.p),3,gl.FLOAT,false,0);vbuf(1,new Uint8Array(g.c),4,gl.UNSIGNED_BYTE,true,0);vbuf(2,new Int8Array(g.n),4,gl.BYTE,true,4);
  let ib=null;if(inst){ib=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,ib);
    gl.enableVertexAttribArray(3);gl.vertexAttribPointer(3,4,gl.FLOAT,false,32,0);gl.vertexAttribDivisor(3,1);
    gl.enableVertexAttribArray(4);gl.vertexAttribPointer(4,4,gl.FLOAT,false,32,16);gl.vertexAttribDivisor(4,1)}
  gl.bindVertexArray(null);return{vao,count:g.p.length/3,ib,n:0}}
const models=[0,1,2,3].map(k=>mkModel(treeGeo(k),true));
for(const t of['stone','coal','iron','gold'])models.push(mkModel(itemGeo(t),true));
models.push(mkModel(brickGeo(),true));models.push(mkModel(basketGeo(),true));
// berry bushes: a leafy cut-out texture on two nested cubes, one texture with berries and one picked bare
function leafTex(ripe){const S=16,d=new Uint8Array(S*S*4),r=mulberry(ripe?11:12),G=[[40,92,38],[56,118,46],[78,144,58],[66,132,52]];
  for(let i=0;i<S*S;i++){const c=G[r()*4|0],e=Math.max(Math.abs((i%S+.5)/S-.5),Math.abs(((i/S|0)+.5)/S-.5)),hole=.2+.75*smooth(.3,.47,e);d.set([c[0],c[1],c[2],r()<hole?0:255],i*4)}
  if(ripe)for(let k=0;k<9;k++){const x=3+(r()*10|0),y=3+(r()*10|0),i=(x+S*y)*4;d.set([196,28,52,255],i);if(r()<.6)d.set([228,96,112,255],i+4);if(r()<.5)d.set([140,20,60,255],i+S*4)}
  const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,S,S,0,gl.RGBA,gl.UNSIGNED_BYTE,d);
  for(const[p,v]of[[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.REPEAT],[gl.TEXTURE_WRAP_T,gl.REPEAT]])gl.texParameteri(gl.TEXTURE_2D,p,v);return t}
const texRipe=leafTex(true),texBare=leafTex(false);
const texCanopy=(()=>{const S=16,d=new Uint8Array(S*S*4),r=mulberry(21),V=[[255,255,248],[226,240,214],[200,214,186],[244,250,224]];
  for(let i=0;i<S*S;i++){const c=V[r()*4|0];d.set([c[0],c[1],c[2],r()<.38?0:255],i*4)}
  const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,S,S,0,gl.RGBA,gl.UNSIGNED_BYTE,d);
  for(const[p,v]of[[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.REPEAT],[gl.TEXTURE_WRAP_T,gl.REPEAT]])gl.texParameteri(gl.TEXTURE_2D,p,v);return t})();
function dynModel(){const vao=gl.createVertexArray();gl.bindVertexArray(vao);const b=[vbuf(0,null,3,gl.FLOAT,false,0),vbuf(1,null,4,gl.UNSIGNED_BYTE,true,0),vbuf(2,null,4,gl.BYTE,true,4)];gl.bindVertexArray(null);return{vao,b,count:0}}
function fillModel(m,g){gl.bindBuffer(gl.ARRAY_BUFFER,m.b[0]);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(g.p),gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,m.b[1]);gl.bufferData(gl.ARRAY_BUFFER,new Uint8Array(g.c),gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,m.b[2]);gl.bufferData(gl.ARRAY_BUFFER,new Int8Array(g.n),gl.DYNAMIC_DRAW);m.count=g.p.length/3}
const bushRipe=dynModel(),bushBare=dynModel();
function flatVao(){const vao=gl.createVertexArray();gl.bindVertexArray(vao);const b=vbuf(0,null,3,gl.FLOAT,false,0);gl.bindVertexArray(null);return{vao,b,n:0}}
const lineV=flatVao(),prevV=flatVao(),prevF=flatVao(),desV=flatVao(),slotV=flatVao();
const dVao=gl.createVertexArray();gl.bindVertexArray(dVao);{const d=[0,.03,0];for(let i=0;i<=14;i++){const a=i/14*6.2832;d.push(Math.cos(a)*.42,.03,Math.sin(a)*.42)}vbuf(0,new Float32Array(d),3,gl.FLOAT,false,0)}gl.bindVertexArray(null);
function freeMesh(m){gl.deleteVertexArray(m.vao);for(const b of m.b)gl.deleteBuffer(b);gl.deleteBuffer(m.ib)}

export{cv,gl,pg,U,ID4,vbuf,mkMesh,upload,mkModel,models,leafTex,texRipe,texBare,texCanopy,dynModel,fillModel,bushRipe,bushBare,flatVao,lineV,prevV,prevF,desV,slotV,dVao,freeMesh};
