// What happened in the world since the last frame: the crew pushes events, the audio module drains them each frame.
// Kept tiny and free of browser APIs so other listeners (messages, tests) can use it later.
const events=[];
const emit=(type,x,y,z,kind)=>{if(events.length<64)events.push({type,x:x+.5,y:y+.5,z:z+.5,kind})};
// a tool swing lands when its animation passes 72% of each 0.85 s cycle, the same moment a tree starts to shake
const struck=(a,b)=>Math.floor((b-.612)/.85)>Math.floor((a-.612)/.85);
export{events,emit,struck};
