import{cut,drag,set,tool}from'../game/state.js';
import{setCut}from'../game/world.js';
import{cam,pan,rotate,zoom}from'../render/camera.js';
import{cv,prevF,prevV}from'../render/gl.js';
import{pick}from'../render/pick.js';
import{renderCard}from'./card.js';
import{closeSheets,openSheet}from'./sheets.js';
import{applyRegion,preview,setTool}from'./tools.js';
// input: one finger orbits, or draws a region while a tool is active; two fingers pan, pinch-zoom and twist
const ptrs=new Map();let gest=null;
const two=()=>{const a=[...ptrs.values()];return{c:[(a[0].x+a[1].x)/2,(a[0].y+a[1].y)/2],s:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y),ang:Math.atan2(a[1].y-a[0].y,a[1].x-a[0].x)}};
const keys=new Set();
function initInput(){
cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY,b:e.button,mod:e.shiftKey||e.ctrlKey||e.altKey});
  if(ptrs.size===1){gest={x:e.clientX,y:e.clientY,t:performance.now(),moved:false};
    if(openSheet&&openSheet!=='view')closeSheets();
    if(tool!=='inspect'&&e.button===0&&!e.shiftKey&&!e.ctrlKey&&!e.altKey){const h=pick(e.clientX,e.clientY,false);if(h&&h.type==='block'){set.drag({a:h,b:h});preview()}}}
  else{gest=null;if(drag){set.drag(null);prevV.n=prevF.n=0;renderCard()}}});
cv.addEventListener('pointermove',e=>{const p=ptrs.get(e.pointerId);if(!p)return;
  if(ptrs.size===1){if(gest&&Math.hypot(e.clientX-gest.x,e.clientY-gest.y)>6)gest.moved=true;
    if(drag){const h=pick(e.clientX,e.clientY,false);if(h&&h.type==='block'&&(h.x!==drag.b.x||h.z!==drag.b.z||h.y!==drag.b.y)){drag.b=h;preview()}}
    else if(p.b===1||p.b===2||p.mod)pan(e.clientX-p.x,e.clientY-p.y);else rotate(e.clientX-p.x,e.clientY-p.y);
    p.x=e.clientX;p.y=e.clientY}
  else{const g0=two();p.x=e.clientX;p.y=e.clientY;const g1=two();if(g0.s>0&&g1.s>0)zoom(g0.s/g1.s);pan(g1.c[0]-g0.c[0],g1.c[1]-g0.c[1]);
    let da=g1.ang-g0.ang;da=Math.atan2(Math.sin(da),Math.cos(da));cam.yaw+=da}});
const up=e=>{if(ptrs.size===1&&e.type==='pointerup'){
    if(drag){applyRegion(drag.a,drag.b);set.drag(null);prevV.n=prevF.n=0;renderCard()}
    else if(gest&&!gest.moved&&performance.now()-gest.t<500&&tool==='inspect'){set.sel(pick(e.clientX,e.clientY,true));renderCard()}}
  ptrs.delete(e.pointerId);gest=null};
cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
cv.addEventListener('contextmenu',e=>e.preventDefault());
cv.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(e.deltaY*.0012))},{passive:false});
addEventListener('keydown',e=>{if(e.target.closest('input,select'))return;const k=e.key.toLowerCase();
  if(k===','||k==='<'){setCut(cut-1);return}if(k==='.'||k==='>'){setCut(cut+1);return}if(k==='escape'){setTool('inspect');closeSheets();return}keys.add(k)});
addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));addEventListener('blur',()=>keys.clear());
}

export{keys,initInput};
