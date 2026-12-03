// Starts the game once main.js has confirmed WebGL2 is available.
import{initAudio}from'./audio/audio.js';
import{initSaves,loadFrom,saveTo}from'./game/saves.js';
import{initSaveList}from'./ui/saves.js';
import{K,W,cits,set}from'./game/state.js';
import{build}from'./game/world.js';
import{cam,camD,camHit}from'./render/camera.js';
import{frame}from'./render/frame.js';
import{addItem}from'./sim/items.js';
import{renderCard}from'./ui/card.js';
import{initControls,randSeed}from'./ui/controls.js';
import{$}from'./ui/dom.js';
import{initInput}from'./ui/input.js';
import{closeSheets,toggleSheet}from'./ui/sheets.js';
import{setFollow}from'./ui/status.js';
import{applyRegion,setTool,stopAll}from'./ui/tools.js';
initInput();initControls();initAudio();
closeSheets();renderCard();
// debug/test hook used by the browser tests; safe to keep, handy in the console
window.__lab={saveTo,loadFrom,get camD(){return camD},camHit,addItem:(t,x,y,z)=>addItem(W,t,x,y,z),set speed(v){set.speed(v)},get W(){return W},get cits(){return cits},cam,setFollow,setTool,applyRegion,stopAll,toggleSheet,K:(x,y,z)=>K(x,y,z),set depth(v){set.depth(v)}};
// carry on with the autosaved colony if there is one, otherwise start a new world
$('seed').value=randSeed();
loadFrom('auto').then(ok=>{if(!ok)build(true)});initSaves();initSaveList();
requestAnimationFrame(frame);
