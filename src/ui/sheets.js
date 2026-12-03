import{tool}from'../game/state.js';
import{$}from'./dom.js';
import{status}from'./status.js';
import{setTool}from'./tools.js';
// sheets slide up from the dock; one open at a time
const SHEETS=['world','jobs','zones','people','view','debug'];let openSheet=null;
function closeSheets(){for(const n of SHEETS){const s=$('s-'+n);s.classList.remove('open');s.inert=true;$('d-'+n).setAttribute('aria-expanded','false')}openSheet=null}
function toggleSheet(n){const was=openSheet;closeSheets();if(was===n)return;openSheet=n;const s=$('s-'+n);s.classList.add('open');s.inert=false;$('d-'+n).setAttribute('aria-expanded','true');if(n!=='view'&&n!=='people'&&n!=='debug'&&tool!=='inspect')setTool('inspect');status()}

export{SHEETS,openSheet,closeSheets,toggleSheet};
