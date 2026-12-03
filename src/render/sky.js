// The sky: a gradient dome, a sun with a soft glow, and drifting clouds, drawn as one full-screen triangle behind
// everything. `sky` is the single source of the light: the terrain shader takes its sun direction and fogs to its
// horizon colour, so the far terrain melts into the sky.
// Future day/night and weather go in updateSky: move sky.sun and blend the colours over the day, raise sky.cover
// for overcast or rain. Everything that draws reads these values every frame.
import{CFG}from'../config.js';
import{FOV,cam}from'./camera.js';
import{gl}from'./gl.js';
import{cross,nrm}from'../util/math.js';
const C=CFG.view.sky;
const sky={sun:nrm(C.sunDirection),zenith:C.zenith.slice(),horizon:C.horizon.slice(),sunColour:C.sunColour.slice(),cover:C.cloudCover,wind:C.cloudSpeed};
function updateSky(t){}

const VS=`#version 300 es
uniform vec3 uF,uR,uU;uniform vec2 uK;out vec3 vD;
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;vD=uF+p.x*uK.x*uR+p.y*uK.y*uU;gl_Position=vec4(p,1.,1.);}`;
const FS=`#version 300 es
precision highp float;precision highp sampler3D;in vec3 vD;
uniform vec3 uSun,uZen,uHor,uSunC;uniform float uT,uCover,uWind;uniform sampler3D uNz;out vec4 o;
float nz(vec3 p){return texture(uNz,p).r;}
float fbm(vec3 p){return nz(p*.73)*.5+nz(p*2.03+.31)*.25+nz(p*4.07+.67)*.15+nz(p*8.13+.13)*.1;}
void main(){vec3 d=normalize(vD);float h=d.y,s=max(dot(d,uSun),0.);
vec3 c=mix(uHor,uZen,pow(clamp(h,0.,1.),.5));c=mix(c,uHor*.9,1.-smoothstep(-.3,0.,h));
c+=uSunC*(pow(s,6.)*.1+pow(s,90.)*.35);
float disc=smoothstep(.99935,.9997,s);
// no texture() inside a branch on h (see the terrain shader); below the horizon the clouds just fade to nothing
{vec2 dr=vec2(1.,.4)*uT*uWind*.0025;vec2 uv=d.xz/max(h+.1,.05)*.3+dr;
  // random cloud shapes: fractal noise, slowly changing as it drifts; uCover sets how much of the sky they fill
  float f=fbm(vec3(uv,uT*uWind*.0004)),thr=mix(.66,.38,uCover),cl=smoothstep(thr,thr+.1,f)*smoothstep(0.,.2,h);
  float lit=clamp(.55+(f-fbm(vec3(uv+uSun.xz*.035,uT*uWind*.0004)))*5.,0.,1.);
  vec3 cc=mix(vec3(.74,.77,.84),vec3(1.,.99,.96),lit)*mix(1.,.86,smoothstep(thr+.06,thr+.3,f))+uSunC*pow(s,8.)*.3;
  c=mix(c,cc,cl*.92);disc*=1.-cl;}
c+=uSunC*disc;o=vec4(c,1.);}`;

function sh(t,s){const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw gl.getShaderInfoLog(x);return x}
const pg=gl.createProgram();gl.attachShader(pg,sh(gl.VERTEX_SHADER,VS));gl.attachShader(pg,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(pg);
const U={};for(const k of['uF','uR','uU','uK','uSun','uZen','uHor','uSunC','uT','uCover','uWind','uNz'])U[k]=gl.getUniformLocation(pg,k);
const vao=gl.createVertexArray();gl.useProgram(pg);gl.uniform1i(U.uNz,1);

// e: the eye; draws with depth off, so call it first and draw the world over it
function drawSky(e,aspect,t){
  const f=nrm([cam.tx-e[0],cam.ty-e[1],cam.tz-e[2]]),r=nrm(cross(f,[0,1,0])),u=cross(r,f),k=Math.tan(FOV/2);
  gl.useProgram(pg);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.depthMask(false);
  gl.uniform3fv(U.uF,f);gl.uniform3fv(U.uR,r);gl.uniform3fv(U.uU,u);gl.uniform2f(U.uK,k*aspect,k);
  gl.uniform3fv(U.uSun,sky.sun);gl.uniform3fv(U.uZen,sky.zenith);gl.uniform3fv(U.uHor,sky.horizon);gl.uniform3fv(U.uSunC,sky.sunColour);
  gl.uniform1f(U.uT,t);gl.uniform1f(U.uCover,sky.cover);gl.uniform1f(U.uWind,sky.wind);
  gl.bindVertexArray(vao);gl.drawArrays(gl.TRIANGLES,0,3);gl.bindVertexArray(null);gl.depthMask(true)}

export{sky,updateSky,drawSky};
