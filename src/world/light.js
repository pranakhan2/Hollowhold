// Sky visibility, a larger-scale ambient occlusion: how much of the space in front of a surface is solid. Gorges, pits,
// cliff feet, overhangs and tunnels come out darker; open ground stays fully lit. It doesn't depend on the sun, so it
// stays right when a day and night cycle moves it.
// W.skyT holds, for each layer y, a running total of solid blocks over x and z ((N+1)^2 entries per layer), so any box
// costs four lookups per layer. Built once per world (lazily, by the mesher); dig() keeps it up to date with skyDug.
// It ignores the cut level: lowering the cut shows the same lighting, not a sunlit cavern.
import{CFG}from'../config.js';
import{H,OP}from'./blocks.js';

function skyTable(W){const{N,vox}=W,M=N+1,L=M*M,T=new Uint16Array(L*H);
  for(let y=0;y<H;y++){const o=y*L;for(let z=0;z<N;z++){let row=0;for(let x=0;x<N;x++){row+=OP[vox[x+N*(z+N*y)]];T[o+(x+1)+M*(z+1)]=T[o+(x+1)+M*z]+row}}}
  return W.skyT=T}
// a block at x,y,z turned from solid to air
function skyDug(W,x,y,z){const T=W.skyT;if(!T)return;const M=W.N+1,o=y*M*M;for(let j=z+1;j<M;j++)for(let i=x+1;i<M;i++)T[o+i+M*j]--}
// solid blocks in [xa,xb) x [ya,yb) x [za,zb); outside the map is air, below it bedrock doesn't matter (boxes start at 0)
// step>1 samples every step-th layer and scales up (the far box is a coarse estimate anyway)
function solids(W,xa,xb,ya,yb,za,zb,step=1){const T=W.skyT,N=W.N,M=N+1,L=M*M;
  if(xa<0)xa=0;if(xb>N)xb=N;if(za<0)za=0;if(zb>N)zb=N;if(ya<0)ya=0;if(yb>H)yb=H;if(xa>=xb||za>=zb||ya>=yb)return 0;
  const a=xb+M*zb,b=xa+M*zb,c=xb+M*za,d=xa+M*za;let s=0,n=0;for(let y=ya;y<yb;y+=step){const o=y*L;s+=T[o+a]-T[o+b]-T[o+c]+T[o+d];n++}return s*(yb-ya)/n}
// the share of solid in a box in front of a face corner (X,Y,Z): above a floor, below a ceiling, or beside a wall
// from the corner upward. a is the face's axis (0 x, 1 y, 2 z), s its side (+1 or -1); R half-width, D depth.
function frac(W,X,Y,Z,a,s,R,D,step){let xa=X-R,xb=X+R,za=Z-R,zb=Z+R,ya=Y,yb=Y+D;
  if(a===1&&s<0){ya=Y-D;yb=Y}else if(a===0){xa=s>0?X:X-D;xb=s>0?X+D:X}else if(a===2){za=s>0?Z:Z-D;zb=s>0?Z+D:Z}
  return solids(W,xa,xb,ya,yb,za,zb,step)/((xb-xa)*(yb-ya)*(zb-za))}
// brightness factor for a corner, from SKY_MIN (enclosed) to 1 (open sky), from a near and a far box. Up to
// SKY_FREE solid counts as open (ordinary slopes and hills stay fully lit); from SKY_FULL on it is fully enclosed.
const SKY_NEAR=.55,{darkest:SKY_MIN,openUpTo:SKY_FREE,enclosedFrom:SKY_FULL}=CFG.view.skyLight;
function skyLight(W,X,Y,Z,a,s){if(!W.skyT)skyTable(W);
  const occ=SKY_NEAR*frac(W,X,Y,Z,a,s,3,4,1)+(1-SKY_NEAR)*frac(W,X,Y,Z,a,s,6,8,2),t=Math.min(Math.max((occ-SKY_FREE)/(SKY_FULL-SKY_FREE),0),1);
  return 1-(1-SKY_MIN)*t*t*(3-2*t)}

export{skyTable,skyDug,solids,skyLight};
