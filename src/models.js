// Low-poly model builders for trees, items and people. Plain arrays, no WebGL.
import{clamp,cross,dot,nrm,rnd3}from'./util/math.js';
import{TREE_KX,TREE_KY}from'./world/gen.js';
// low-poly model builder: flat-shaded triangles, outward winding fixed against each primitive's centre
class Geo{constructor(){this.p=[];this.c=[];this.n=[];this.ao=()=>1;this.leaf=0}
  tri(A,B,C,col,ctr){let n=nrm(cross([B[0]-A[0],B[1]-A[1],B[2]-A[2]],[C[0]-A[0],C[1]-A[1],C[2]-A[2]]));
    const m=[(A[0]+B[0]+C[0])/3-ctr[0],(A[1]+B[1]+C[1])/3-ctr[1],(A[2]+B[2]+C[2])/3-ctr[2]];
    if(dot(n,m)<0){const t=B;B=C;C=t;n=[-n[0],-n[1],-n[2]]}
    for(const V of[A,B,C]){this.p.push(V[0],V[1],V[2]);this.c.push(col[0],col[1],col[2],Math.round(clamp(this.ao(V[1]),0,1)*255));this.n.push(n[0]*127,n[1]*127,n[2]*127,this.leaf?127:0)}}
  frustum(cx,cz,y0,y1,r0,r1,seg,col,rot=0,cap=true){const ctr=[cx,(y0+y1)/2,cz];
    const ring=(y,r)=>Array.from({length:seg},(_,i)=>{const a=rot+i/seg*6.2832;return[cx+Math.cos(a)*r,y,cz+Math.sin(a)*r]});
    const A=ring(y0,r0),B=ring(y1,r1),tp=[cx,y1,cz],bt=[cx,y0,cz];
    for(let i=0;i<seg;i++){const j=(i+1)%seg;
      if(r1>0){this.tri(A[i],A[j],B[j],col,ctr);this.tri(A[i],B[j],B[i],col,ctr);if(cap)this.tri(B[i],B[j],tp,col,ctr)}else this.tri(A[i],A[j],tp,col,ctr);
      if(cap)this.tri(A[i],A[j],bt,col,ctr)}}
  blob(cx,cy,cz,rx,ry,rz,col,sd){const ctr=[cx,cy,cz],R=4,S=7,v=[];
    for(let r=0;r<=R;r++){const la=Math.PI*r/R,row=[];for(let s=0;s<S;s++){const lo=6.2832*(s+(r%2)*.5)/S,j=(r===0||r===R)?1:.84+.32*rnd3(r,s,sd,77);
      row.push([cx+Math.sin(la)*Math.cos(lo)*rx*j,cy+Math.cos(la)*ry*j,cz+Math.sin(la)*Math.sin(lo)*rz*j])}v.push(row)}
    for(let r=0;r<R;r++)for(let s=0;s<S;s++){const s2=(s+1)%S,a=v[r][s],b=v[r][s2],c=v[r+1][s],d=v[r+1][s2];
      if(r>0)this.tri(a,b,c,col,ctr);if(r<R-1)this.tri(b,d,c,col,ctr)}}
  box(x0,y0,z0,x1,y1,z1,col){const ctr=[(x0+x1)/2,(y0+y1)/2,(z0+z1)/2],P=(i)=>[i&1?x1:x0,i&2?y1:y0,i&4?z1:z0];
    for(const f of[[0,1,3,2],[4,5,7,6],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5]]){this.tri(P(f[0]),P(f[1]),P(f[2]),col,ctr);this.tri(P(f[0]),P(f[2]),P(f[3]),col,ctr)}}
  hlog(x0,x1,cy,cz,r,bark,end){const ctr=[(x0+x1)/2,cy,cz],seg=7,ring=x=>Array.from({length:seg},(_,i)=>{const a=i/seg*6.2832;return[x,cy+Math.cos(a)*r,cz+Math.sin(a)*r]});
    const A=ring(x0),B=ring(x1);for(let i=0;i<seg;i++){const j=(i+1)%seg;this.tri(A[i],A[j],B[j],bark,ctr);this.tri(A[i],B[j],B[i],bark,ctr);
      this.tri(A[i],A[j],[x0,cy,cz],end,ctr);this.tri(B[i],B[j],[x1,cy,cz],end,ctr)}}
}
// Canopies: a darker solid core, a leaf-textured shell and a slightly larger fluff shell. The shells are cut out by the
// leaf texture, so gaps show deeper leaves and the silhouette goes ragged.
function treeGeo(kind){
  const g=new Geo(),ramp=(lo,hi,a=.5)=>y=>a+(1-a)*clamp((y-lo)/(hi-lo),0,1),dk=c=>c.map(v=>v*.62);
  const layers=f=>{g.leaf=0;f(.8,true);g.leaf=1;f(1,false);f(1.13,false);g.leaf=0};
  let c0=0;
  if(kind===0){g.ao=ramp(-.3,2,.7);g.frustum(0,0,-.3,6.5,.26,.12,6,[92,66,44]);c0=g.p.length;
    [[1.4,4.6,2.15,[34,84,52]],[3.0,6.2,1.7,[38,92,56]],[4.5,7.6,1.25,[42,100,60]],[5.9,8.7,.78,[48,108,64]]].forEach(([a,b,r,c],i)=>{g.ao=ramp(a,b,.45);
      layers((k,core)=>g.frustum(0,0,a+(1-k)*.5,b-(1-k)*1.2,r*k,0,8,core?dk(c):c,i*.4+(k>1?.39:0)))})}
  else if(kind===1){g.ao=ramp(-.3,2,.7);g.frustum(0,0,-.3,3.6,.36,.22,7,[100,72,46]);g.frustum(.1,0,2.4,3.4,.12,.06,5,[100,72,46]);c0=g.p.length;
    g.ao=ramp(2.6,6.4,.45);
    [[0,4.6,0,2.0,1.5,2.0],[1.15,4.0,.45,1.4,1.1,1.4],[-1.0,4.1,-.5,1.5,1.1,1.5],[.2,5.5,-.3,1.3,1.0,1.3],[-.45,4.0,1.15,1.3,1.0,1.3],[.6,3.9,-1.15,1.2,.9,1.2]]
      .forEach((b,i)=>{const c=[[68,128,48],[74,136,50],[62,118,44]][i%3];layers((k,core)=>g.blob(b[0],b[1],b[2],b[3]*k,b[4]*k,b[5]*k,core?dk(c):c,i+(k>1?50:0)))})}
  else if(kind===2){g.ao=ramp(-.3,2,.75);g.frustum(0,0,-.3,5.7,.2,.13,6,[226,222,210]);
    for(const y of[.9,1.6,2.5,3.3,4.2])g.frustum(0,0,y,y+.11,.205,.2,6,[52,52,50],0,false);c0=g.p.length;
    g.ao=ramp(3.4,7.4,.45);
    [[0,5.3,0,1.2,1.9,1.2],[.55,4.4,.3,1.0,1.3,1.0],[-.5,4.7,-.25,.9,1.3,.9],[0,6.6,0,.8,1.0,.8]].forEach((b,i)=>{const c=[[132,172,66],[146,182,72]][i%2];
      layers((k,core)=>g.blob(b[0],b[1],b[2],b[3]*k,b[4]*k,b[5]*k,core?dk(c):c,i+9+(k>1?50:0)))})}
  else{g.ao=ramp(0,.9,.6);for(const[cy,cz]of[[.24,-.26],[.24,.26],[.66,0]])g.hlog(-1,1,cy,cz,.23,[96,68,42],[204,168,118]);return g}
  for(let i=0;i<g.p.length;i+=3){g.p[i+1]*=TREE_KY;if(i>=c0){g.p[i]*=TREE_KX;g.p[i+2]*=TREE_KX}}
  for(let t=0;t<g.p.length;t+=9){const P=g.p,A=[P[t],P[t+1],P[t+2]],n=nrm(cross([P[t+3]-A[0],P[t+4]-A[1],P[t+5]-A[2]],[P[t+6]-A[0],P[t+7]-A[1],P[t+8]-A[2]]));
    for(let v=0;v<3;v++){const j=(t/3+v)*4;g.n[j]=n[0]*127;g.n[j+1]=n[1]*127;g.n[j+2]=n[2]*127}}
  return g;
}
function brickGeo(){const g=new Geo();g.ao=y=>.7+.3*clamp(y/.14,0,1);const C=[[152,150,146],[138,136,133],[162,159,152],[130,128,126]];
  [[-.36,-.24],[0,-.24],[-.36,.01],[0,.01]].forEach(([x,z],i)=>g.box(x+.01,0,z,x+.35,.14,z+.23,C[i]));return g}
function basketGeo(){const g=new Geo();g.ao=y=>.65+.35*clamp(y/.3,0,1);g.frustum(0,0,0,.24,.2,.26,8,[150,108,62],0,true);g.frustum(0,0,.24,.27,.27,.27,8,[124,88,50],0,false);
  [[0,0],[.1,.06],[-.1,.05],[.04,-.11],[-.07,-.08],[.12,-.06]].forEach(([x,z],i)=>g.blob(x,.27,z,.075,.06,.075,i%3?[184,28,52]:[120,30,90],i+40));return g}
function itemGeo(type){if(type==='berries')return basketGeo();
  const g=new Geo();g.ao=y=>.6+.4*clamp(y/.6,0,1);
  if(type==='logs')return treeGeo(3);
  const C={stone:[[132,134,138],[118,120,125]],coal:[[60,60,66],[44,44,50]],iron:[[178,120,90],[150,100,76]],gold:[[236,190,70],[214,168,52]]}[type];
  if(type==='stone'){g.blob(0,.3,0,.42,.32,.38,C[0],3);g.blob(.3,.18,.25,.22,.18,.2,C[1],4)}
  else{g.blob(-.15,.2,0,.24,.2,.22,C[0],5);g.blob(.2,.18,.12,.2,.17,.2,C[1],6);g.blob(0,.18,-.22,.18,.16,.18,C[0],7)}
  return g;
}
const HAIRS=['short','long','ponytail','bun','spiky','buzz'];
function humanGeo(L){
  const P={},sk=L.skin,hc=L.hair;
  const b=new Geo();b.ao=y=>.82+.18*clamp(y,0,1);
  b.box(-.19,.36,-.12,.19,.72,.12,L.shirt);b.box(-.19,.36,-.125,.19,.42,.125,L.pants);
  b.box(-.17,.72,-.16,.17,1.04,.16,sk);b.box(-.1,.86,.16,-.05,.92,.17,[30,26,26]);b.box(.05,.86,.16,.1,.92,.17,[30,26,26]);
  b.box(-.03,.82,.16,.03,.86,.18,[sk[0]*.85,sk[1]*.8,sk[2]*.8]);
  const cap=()=>{b.box(-.185,.96,-.175,.185,1.09,.175,hc);b.box(-.185,.78,-.175,.185,.96,-.09,hc);b.box(-.185,.9,-.1,-.17,.98,.08,hc);b.box(.17,.9,-.1,.185,.98,.08,hc)};
  if(L.style==='buzz'){b.box(-.18,1.0,-.17,.18,1.065,.17,hc);b.box(-.18,.82,-.17,.18,1.0,-.13,hc)}
  else cap();
  if(L.style==='long'){b.box(-.19,.5,-.2,.19,.96,-.1,hc);b.box(-.2,.6,-.17,-.16,.98,.1,hc);b.box(.16,.6,-.17,.2,.98,.1,hc)}
  if(L.style==='ponytail'){b.box(-.055,.6,-.3,.055,.96,-.17,hc);b.box(-.062,.9,-.21,.062,.95,-.165,L.shirt)}
  if(L.style==='bun')b.box(-.09,1.08,-.11,.09,1.22,.07,hc);
  if(L.style==='spiky')for(const[x,z]of[[0,0],[.1,.07],[-.1,.07],[.1,-.08],[-.1,-.08],[0,-.12]])b.frustum(x,z,1.07,1.2,.07,0,5,hc);
  P.body=b;
  const leg=()=>{const l=new Geo();l.ao=()=>.9;l.box(-.075,-.3,-.075,.075,0,.075,L.pants);l.box(-.08,-.36,-.085,.08,-.3,.12,[38,34,32]);return l};
  P.legL=leg();P.legR=leg();
  const arm=tool=>{const a=new Geo();a.ao=()=>.92;a.box(-.06,-.24,-.06,.06,0,.06,L.shirt);a.box(-.055,-.34,-.055,.055,-.24,.055,sk);
    if(tool)a.box(-.022,-.34,-.02,.022,-.29,.5,[120,84,50]);
    if(tool==='axe')a.box(-.028,-.48,.36,.028,-.24,.48,[176,180,188]);
    if(tool==='pick'){a.box(-.028,-.58,.4,.028,-.08,.47,[176,180,188]);a.box(-.032,-.36,.38,.032,-.27,.49,[90,90,96])}
    return a};
  P.armL=arm(null);P.armR=arm('axe');P.armP=arm('pick');P.armE=arm(null);return P;
}

export{Geo,treeGeo,brickGeo,basketGeo,itemGeo,HAIRS,humanGeo};
