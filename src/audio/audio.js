// Sound. Background music loops from config/audio.json's file. Effects are synthesised with Web Audio (no audio files), placed by distance and screen side, and capped so a
// busy crew at 4x doesn't turn into noise. Ambience follows the view: wind on high ground, birds near forest, drips
// when the cut level is underground. Settings are in config/audio.json; the player's volumes are kept on the device.
import{CFG}from'../config.js';
import{events}from'../sim/events.js';
import{W,cut}from'../game/state.js';
import{cam,camDir,eyeOf}from'../render/camera.js';
import{COAL,GOLD,IRON,STONE}from'../world/blocks.js';
import{clamp,cross,nrm}from'../util/math.js';
import{$}from'../ui/dom.js';
import{placeSound}from'./space.js';

const A=CFG.audio,KEY='hollowhold.audio',HARD=new Set([STONE,COAL,IRON,GOLD]);
let ctx=null,fx,amb,noise,music=null,musicGain=null,windLevel,ambT=0,birdT=3,dripT=2,forest=0,under=false;
const last={},live={};
const vol={music:A.musicVolume,effects:A.effectsVolume,ambience:A.ambienceVolume};
try{Object.assign(vol,JSON.parse(localStorage.getItem(KEY)||'{}'))}catch{}

// browsers only allow sound after the player touches the page, so start on the first tap or key
function unlock(){
  if(ctx){if(ctx.state==='suspended'&&!document.hidden)ctx.resume();playMusic();return}
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
  ctx=new AC();fx=ctx.createGain();amb=ctx.createGain();fx.connect(ctx.destination);amb.connect(ctx.destination);applyVolume();
  noise=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);const d=noise.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
  startWind();startMusic();
}
// The track is fetched whole (so the service worker can cache it for offline play) and looped through a media element,
// which streams the decoding instead of holding minutes of raw audio in a phone's memory. Phones only start it from a
// tap, so playMusic() runs again on every tap until it is playing.
function startMusic(){
  if(music||!A.music)return;music=new Audio();music.loop=true;
  musicGain=ctx.createGain();ctx.createMediaElementSource(music).connect(musicGain);musicGain.connect(ctx.destination);applyVolume();
  fetch(encodeURI(A.music)).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.blob()})
    .then(b=>{music.src=URL.createObjectURL(b);playMusic()}).catch(e=>console.warn('No music:',e.message));
}
function playMusic(){if(music&&music.src&&music.paused&&vol.music>0&&!document.hidden)music.play().catch(()=>{})}
const level=v=>(v/100)**2;
// music is linear (25 = a quarter of full volume); effects and ambience use a curve that suits fine control
function applyVolume(){if(!ctx)return;fx.gain.value=level(vol.effects);amb.gain.value=level(vol.ambience);
  if(musicGain){musicGain.gain.value=vol.music/100;if(vol.music>0)playMusic();else music.pause()}}
function setVolume(k,v){vol[k]=v;try{localStorage.setItem(KEY,JSON.stringify(vol))}catch{}applyVolume()}

// ---- building blocks: a burst of filtered noise, and a tone sliding from f0 to f1 ----
function env(out,t,peak,att,dec){const g=ctx.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(peak,t+att);
  g.gain.exponentialRampToValueAtTime(.0001,t+att+dec);g.connect(out);return g}
function burst(out,t,type,f,q,peak,att,dec){const s=ctx.createBufferSource(),b=ctx.createBiquadFilter();s.buffer=noise;
  b.type=type;b.frequency.value=f;b.Q.value=q;s.connect(b);b.connect(env(out,t,peak,att,dec));s.start(t,Math.random()*1.5,att+dec+.05)}
function tone(out,t,wave,f0,f1,peak,att,dec,filt){const o=ctx.createOscillator();o.type=wave;o.frequency.setValueAtTime(f0,t);
  o.frequency.exponentialRampToValueAtTime(f1,t+att+dec);let n=o;
  if(filt){const b=ctx.createBiquadFilter();b.type='bandpass';b.frequency.value=filt[0];b.Q.value=filt[1];o.connect(b);n=b}
  n.connect(env(out,t,peak,att,dec));o.start(t);o.stop(t+att+dec+.05)}

// each recipe returns how long it lasts; r is a small random pitch factor, k the block or item involved
const RECIPES={
  dig(o,t,r,k){if(HARD.has(k)){burst(o,t,'bandpass',2600*r,1.2,.6,.002,.05);tone(o,t,'triangle',2300*r,2100*r,.22,.002,.09);tone(o,t,'sine',180*r,120,.3,.002,.05)}
    else{burst(o,t,'lowpass',900*r,.7,.8,.004,.09);tone(o,t,'sine',140*r,90,.25,.003,.06)}return .15},
  break(o,t,r,k){if(HARD.has(k)){burst(o,t,'lowpass',1400*r,.7,.7,.005,.28);for(const d of[.03,.07,.12])burst(o,t+d,'bandpass',3000*r,2,.2,.002,.03)}
    else burst(o,t,'lowpass',600*r,.7,.8,.01,.22);return .35},
  chop(o,t,r){tone(o,t,'sine',200*r,110,.7,.002,.09);burst(o,t,'bandpass',800*r,2,.5,.002,.04);burst(o,t,'highpass',3000,.7,.15,.001,.02);return .12},
  creak(o,t,r){tone(o,t,'sawtooth',110*r,80,.25,.1,.6,[600*r,6]);return .75},
  fall(o,t,r){tone(o,t,'sine',75*r,38,1,.005,.45);burst(o,t,'lowpass',260,.7,.7,.01,.6);burst(o,t,'highpass',3000,.7,.25,.02,.5);return .7},
  forage(o,t,r){burst(o,t,'highpass',2800*r,.7,.35,.03,.18);burst(o,t+.12,'highpass',3200*r,.7,.25,.03,.15);return .35},
  drop(o,t,r,k){if(k==='logs'){tone(o,t,'sine',120*r,70,.7,.003,.12);burst(o,t,'lowpass',500,.7,.4,.003,.1)}
    else if(k==='berries')burst(o,t,'lowpass',1500*r,.7,.3,.005,.08);
    else{tone(o,t,'sine',340*r,200,.35,.002,.05);burst(o,t,'bandpass',1800*r,1.5,.4,.002,.04)}return .15}};

function play(e,eye,right){
  const S=A.effects[e.type],R=RECIPES[e.type];if(!S||!R)return;const t=ctx.currentTime;
  if(t-(last[e.type]??-9)<S.cooldown)return;
  for(const k in live)live[k]=live[k].filter(x=>x>t);
  const L=live[e.type]||(live[e.type]=[]);if(L.length>=S.maxVoices)return;
  if(Object.values(live).reduce((n,l)=>n+l.length,0)>=A.maxVoices)return;
  const{gain,pan}=placeSound(eye,right,[e.x,e.y,e.z],A.hearingDistance);if(gain*S.volume<.02)return;
  last[e.type]=t;const o=ctx.createGain(),p=ctx.createStereoPanner();o.gain.value=gain*S.volume;p.pan.value=pan;o.connect(p);p.connect(fx);
  const dur=R(o,t+.005,1+(Math.random()*2-1)*A.pitchVariation,e.kind);L.push(t+dur);setTimeout(()=>p.disconnect(),(dur+.3)*1000);
}

// ---- ambience ----
function startWind(){
  const s=ctx.createBufferSource(),lp=ctx.createBiquadFilter(),mod=ctx.createGain(),lfo=ctx.createOscillator(),depth=ctx.createGain(),
    lfo2=ctx.createOscillator(),swell=ctx.createGain();
  s.buffer=noise;s.loop=true;lp.type='lowpass';lp.frequency.value=380;lp.Q.value=.6;
  lfo.frequency.value=.06;depth.gain.value=220;lfo.connect(depth);depth.connect(lp.frequency);   // the wind's pitch drifts
  mod.gain.value=.75;lfo2.frequency.value=.11;swell.gain.value=.25;lfo2.connect(swell);swell.connect(mod.gain);  // and it gusts
  windLevel=ctx.createGain();windLevel.gain.value=0;s.connect(lp);lp.connect(mod);mod.connect(windLevel);windLevel.connect(amb);
  s.start();lfo.start();lfo2.start();
}
function chirp(t,peak){const p=ctx.createStereoPanner();p.pan.value=Math.random()*1.2-.6;p.connect(amb);
  const n=2+(Math.random()*3|0),f=2800+Math.random()*1400,up=Math.random()<.5;
  for(let i=0;i<n;i++)tone(p,t+i*.1,'sine',f*(up?1:1.25),f*(up?1.25:1),peak,.01,.06);setTimeout(()=>p.disconnect(),(n*.1+.4)*1000)}
function drip(t,peak){const p=ctx.createStereoPanner();p.pan.value=Math.random()*1.4-.7;p.connect(amb);
  tone(p,t,'sine',1300+Math.random()*500,2300,peak,.004,.12);setTimeout(()=>p.disconnect(),600)}
function ambience(dt){
  if(!W)return;const N=W.N,x=clamp(Math.floor(cam.tx),0,N-1),z=clamp(Math.floor(cam.tz),0,N-1),ground=W.hm[x+N*z];
  if((ambT-=dt)<0){ambT=1;let n=0;for(const t of W.trees)if(!t.gone&&Math.abs(t.x-cam.tx)<16&&Math.abs(t.z-cam.tz)<16)n++;forest=Math.min(1,n/25);under=cut<ground-1}
  const high=clamp((ground-W.sea)/30,0,1),t=ctx.currentTime,G=A.ambience;
  windLevel.gain.setTargetAtTime(G.wind*(under?.15:.5+.5*high),t,1.5);
  if((birdT-=dt)<0){birdT=1.5+Math.random()*6/(.2+forest);if(!under&&forest>.1)chirp(t,G.birds*forest*.3)}
  if((dripT-=dt)<0){dripT=1.5+Math.random()*3.5;if(under)drip(t,G.drips*.3)}
}

// called every frame: always empties the event queue, plays it only when sound is running
function audioFrame(dt){
  const list=events.splice(0);if(!ctx||ctx.state!=='running')return;
  const d=camDir(),right=nrm(cross([-d[0],-d[1],-d[2]],[0,1,0])),eye=eyeOf();
  for(const e of list)play(e,eye,right);
  ambience(dt);
}

function initAudio(){
  for(const ev of['pointerdown','pointerup','touchend','keydown'])addEventListener(ev,unlock,{passive:true});
  document.addEventListener('visibilitychange',()=>{if(!ctx)return;if(document.hidden){ctx.suspend();music?.pause()}else{ctx.resume();playMusic()}});
  for(const[k,id]of[['music','mus'],['effects','sfx'],['ambience','amb']]){const r=$(id),l=()=>{$('v-'+id).textContent=r.value};
    r.value=vol[k];l();r.addEventListener('input',()=>{l();setVolume(k,+r.value)})}
}
export{initAudio,audioFrame,setVolume};
