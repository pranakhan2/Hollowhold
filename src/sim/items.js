// Items and stockpile tiles.
import{CFG}from'../config.js';
import{settle}from'./path.js';
// Item catalogue (config/items.json). Categories hold shared properties; every item inherits from the categories above it.
const ITEM_TREE=CFG.items;
const ITEMS={},CATS={};
(function flat(node,path,inh){for(const[id,def]of Object.entries(node.kids)){const{kids,...own}=def,props={...inh,...own};
  if(kids){CATS[id]={name:def.name,path:[...path,id]};flat(def,[...path,id],props)}else ITEMS[id]={...props,id,path:[...path,id]}}})(ITEM_TREE,[],{});
const isA=(type,cat)=>ITEMS[type].path.includes(cat);
// a stockpile tile holds piles of one item type, up to the item's cap (logs 3, berries 4, stone and ore 5)
const CAP=Object.fromEntries(Object.entries(ITEMS).map(([k,v])=>[k,v.cap||5]));
const newSlot=()=>({items:[],res:0,rtype:null});
const slotType=sl=>sl.items.length?sl.items[0].type:sl.rtype;
function accepts(sl,type){const t=slotType(sl);return(!t||t===type)&&sl.items.length+sl.res<CAP[type]}
function reserveSlot(sl,type){sl.res++;sl.rtype=type}
function releaseSlot(sl){sl.res=Math.max(0,sl.res-1);if(!sl.res&&!sl.items.length)sl.rtype=null}
function placeAt(W,it){const k=it.x+W.N*(it.z+W.N*it.y),sl=W.slots.get(k);it.pile=false;
  if(sl&&accepts(sl,it.type)){sl.items.push(it);it.pile=true;return}
  let a=W.itemAt.get(k);if(!a)W.itemAt.set(k,a=[]);a.push(it)}
function unplace(W,it){const k=it.x+W.N*(it.z+W.N*it.y);
  if(it.pile){const sl=W.slots.get(k);if(sl){const j=sl.items.indexOf(it);if(j>=0)sl.items.splice(j,1)}it.pile=false;return}
  const a=W.itemAt.get(k);if(!a)return;const j=a.indexOf(it);if(j>=0)a.splice(j,1);if(!a.length)W.itemAt.delete(k)}
function addItem(W,type,x,y,z){const it={type,x,y:settle(W,x,y,z),z,rot:Math.random()*6.2832,pile:false,res:false,skip:0};W.items.push(it);placeAt(W,it);return it}
// item types that still have room somewhere (null means an empty tile takes anything)
function roomFor(W){const r=new Set();for(const s of W.slots.values()){const t=slotType(s);if(!t)return null;if(s.items.length+s.res<CAP[t])r.add(t)}return r}
function freeSlots(W){let n=0;for(const s of W.slots.values())if(!s.items.length&&!s.res)n++;return n}

export{ITEMS,CATS,isA,CAP,newSlot,slotType,accepts,reserveSlot,releaseSlot,placeAt,unplace,addItem,roomFor,freeSlots};
