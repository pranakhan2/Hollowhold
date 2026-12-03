// State shared by the game shell. Other modules read these live bindings; change them only through set.*
import{H}from'../world/blocks.js';
let speed=1,W=null,cut=H-1,sel=null,follow=null,cits=[],tool='inspect',drag=null,msg='',msgT=0,depth=1;
const set={speed:v=>{speed=v},W:v=>{W=v},cut:v=>{cut=v},sel:v=>{sel=v},follow:v=>{follow=v},cits:v=>{cits=v},tool:v=>{tool=v},
  drag:v=>{drag=v},msg:v=>{msg=v},msgT:v=>{msgT=v},depth:v=>{depth=v}};
const vis=y=>!W||cut>=W.maxY||y<=cut;
const K=(x,y,z)=>x+W.N*(z+W.N*y);

export{speed,W,cut,sel,follow,cits,tool,drag,msg,msgT,depth,set,vis,K};
