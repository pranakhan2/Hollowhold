// The status pill, job and stock summaries, and the people list.
import{W,cits,follow,msg,msgT,set,speed}from'../game/state.js';
import{cam}from'../render/camera.js';
import{CAP,CATS,ITEMS,freeSlots}from'../sim/items.js';
import{isBad}from'../sim/jobs.js';
import{$}from'./dom.js';
import{NAMES}from'../world/blocks.js';
function say(m){set.msg(m);set.msgT(3.5);status()}
function activity(c){const j=c.job;let a='Idle';
  if(j){if(j.type==='mine')a=c.mode==='work'?`Digging ${NAMES[W.vox[j.i]].toLowerCase()} ${Math.min(99,Math.round(c.act/c.dur*100))}%`:'Heading to a dig';
    else if(j.type==='fell')a=c.mode==='work'?'Chopping a tree':'Walking to a tree';
    else if(j.type==='forage')a=c.mode==='work'?'Picking berries':'Heading to a berry bush';
    else if(j.type==='pick')a=`Fetching ${ITEMS[j.it.type].name.toLowerCase()}`;
    else if(j.type==='drop')a=`Hauling ${ITEMS[c.carry.type].name.toLowerCase()}`;
    else if(j.type==='move')a='Walking';else if(j.type==='wander')a='Wandering';else if(j.type==='aside')a='Stepping aside'}
  if(c.sink>.5&&c.mode==='walk')a=!j||j.type==='move'||j.type==='wander'?'Swimming':a+', swimming';
  return a}
// stock grouped by catalogue branch, e.g. "Food › Plant food › Fruit: 4 berries"
function stockText(){const by=new Map();
  for(const it of W.items){const d=ITEMS[it.type],g=d.path.slice(0,-1).map(p=>CATS[p].name).join(' › ');if(!by.has(g))by.set(g,{});const o=by.get(g);(o[it.type]||(o[it.type]={s:0,l:0}))[it.pile?'s':'l']++}
  if(!by.size)return'Nothing gathered yet.';
  return[...by].map(([g,o])=>g+': '+Object.entries(o).map(([t,c])=>`${c.s+c.l} ${ITEMS[t].name.toLowerCase()}`+(c.l?` (${c.l} loose)`:'')).join(', ')).join('\n')}
function status(){if(!W||!cits.length)return;
  const busy=cits.filter(c=>c.job&&c.job.type!=='wander'&&c.job.type!=='aside').length;
  $('p-name').textContent=follow?follow.name:`${cits.length} citizens`;
  $('p-act').textContent=(msgT>0?msg+' · ':'')+(speed===0?'Paused · ':'')+(follow?activity(follow):`${busy} working, ${cits.length-busy} idle`);
  const marked=W.trees.filter(t=>t.mark&&!t.gone).length,stairs=W.stairs||0,bm=W.bushes.filter(b=>b.mark&&!b.gone),ripe=bm.filter(b=>b.ripe).length;
  $('j-queue').textContent=(W.desSet.size||marked||bm.length)?`${W.desSet.size} block${W.desSet.size===1?'':'s'} to dig · ${marked} tree${marked===1?'':'s'} to fell · ${bm.length} bush${bm.length===1?'':'es'} in forage areas (${ripe} ripe)`:'No jobs queued.';
  const kept=W.desSet.size&&W.desSet.size<3000?[...W.desSet].filter(i=>isBad(W,i)).length:0;
  $('j-stairs').hidden=!kept&&!(stairs&&W.desSet.size);
  $('j-stairs').textContent=(stairs&&W.desSet.size?`Deep digs keep a staircase of up to ${stairs} steps along one edge so people can climb out. `:'')+(kept?`${kept} marked block${kept===1?' is':'s are'} being kept as a step because digging ${kept===1?'it':'them'} would cut someone or something off. Tap one and choose Dig anyway if you're sure.`:'');
  $('z-stock').textContent=(W.slots.size?`${W.slots.size} tiles, ${freeSlots(W)} empty. Each tile holds one kind of item: ${Object.entries(CAP).map(([t,n])=>`${n} ${ITEMS[t].name.toLowerCase()}`).join(', ')}.`:'No stockpiles yet.')+'\n'+stockText();
  for(const c of cits){const row=c.row;if(!row)continue;row.querySelector('span').textContent=activity(c)+(c.carry&&c.job?.type!=='drop'?` · carrying ${ITEMS[c.carry.type].name.toLowerCase()}`:'');
    const b=row.querySelector('button');b.textContent=follow===c?'Following':'Follow';b.classList.toggle('on',follow===c)}}
function buildPeople(){const L=$('p-list');L.replaceChildren();
  for(const c of cits){const row=document.createElement('div');row.className='person';
    const dot=document.createElement('i');dot.style.background=`rgb(${c.look.shirt})`;dot.style.borderColor=`rgb(${c.look.hair})`;
    const t=document.createElement('div'),b=document.createElement('b'),sp=document.createElement('span');b.textContent=c.name;t.append(b,sp);
    const bt=document.createElement('button');bt.textContent='Follow';bt.onclick=()=>{setFollow(follow===c?null:c);status()};
    row.append(dot,t,bt);L.append(row);c.row=row}}
function setFollow(c){set.follow(c||null);$('pill').classList.toggle('following',!!follow);if(follow&&cam.dist>60)cam.dist=36;status()}

export{say,activity,stockText,status,buildPeople,setFollow};
