// Entry point. The game needs WebGL2 from its first line, so check for it before loading anything else.
const cv=document.getElementById('c'),busy=document.getElementById('busy');
const fail=m=>{busy.style.display='block';busy.textContent=m};
if(!cv.getContext('webgl2',{antialias:true}))fail('This browser has no WebGL2 support.');
else import('./start.js').catch(e=>{console.error(e);fail('Hollowhold could not start: '+e.message)});
