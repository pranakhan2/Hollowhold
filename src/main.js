// Entry point. The game needs WebGL2 from its first line, so check for it before loading anything else.
const cv=document.getElementById('c'),busy=document.getElementById('busy');
const fail=m=>{busy.style.display='block';busy.textContent=m};
if(!cv.getContext('webgl2',{antialias:true}))fail('This browser has no WebGL2 support.');
else import('./start.js').catch(e=>{console.error(e);fail('Hollowhold could not start: '+e.message)});
// Offline support and "install as an app". Only over http(s); localhost counts as secure.
if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('sw.js').catch(e=>console.warn('No offline support:',e.message));
