// The one shader program: terrain, models, leaves, water, ghost terrain and flat overlays.
const VS=`#version 300 es
layout(location=0) in vec3 aP;layout(location=1) in vec4 aC;layout(location=2) in vec4 aN;layout(location=3) in vec4 aI;layout(location=4) in vec4 aJ;
uniform mat4 uM,uModel;uniform float uT,uWater;out vec3 vC,vN,vW,vO,vNo;out float vAo,vLeaf;
mat3 rY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
mat3 rX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}
void main(){mat3 R=rY(aJ.z)*rX(aJ.y)*rY(-aJ.z)*rY(aJ.x);vec4 w=uModel*vec4(R*(aP*aI.w)+aI.xyz,1.);
if(uWater>.5&&fract(w.y)>.5)w.y+=.05*sin(uT*1.6+w.x*.9+w.z*.7)+.03*sin(uT*2.3-w.z*1.3);
vW=w.xyz;vC=aC.rgb*aJ.w;vAo=aC.a;vN=mat3(uModel)*(R*aN.xyz);vO=aP;vNo=aN.xyz;vLeaf=aN.w;gl_Position=uM*w;}`;
const FS=`#version 300 es
precision highp float;precision highp sampler3D;in vec3 vC,vN,vW,vO,vNo;in float vAo,vLeaf;
uniform sampler3D uNz;uniform float uTer,uT;
// terrain surface detail: smooth noise sampled in world space, so it runs across neighbouring blocks without seams.
// m is the block id the mesher put in the normal's 4th byte (grass and snow sides arrive as dirt and stone).
float nz(vec3 p){return texture(uNz,p*.03125).r-.5;}
// All four samples are taken before branching on m: texture() picks its mip level from screen-space derivatives,
// which are undefined inside branches that differ between neighbouring pixels (two materials meeting).
vec3 surface(float m,vec3 p,vec3 n,vec3 al){float a=nz(p*.8),b=nz(p*3.1+11.),e=nz(p*5.3+2.),c=nz(p*9.7+37.),side=1.-abs(n.y),k=1.;
if(m==1.||m==11.){float cr=1.-abs(b*2.);k=1.+a*.34+b*.2+c*.14-smoothstep(.93,.99,cr)*.16+side*sin(p.y*8.+a*7.)*.03;if(m==11.)k+=a*.2;}
else if(m==2.){k=1.+a*.3+b*.22+c*.2+smoothstep(.2,.3,e)*.14;}
else if(m==3.){k=1.+a*.16+b*.1+c*.34;al*=mix(vec3(1.),vec3(1.12,1.06,.78),clamp(a*2.4,0.,1.));}
else if(m==4.){float w=dot(p.xz,vec2(.83,.56))*4.+a*12.,rp=pow(.5+.5*sin(w),2.),pt=smoothstep(-.05,.15,b);k=1.+(rp-.37)*.045*max(n.y,0.)*pt+b*.1+c*.08;}
else if(m==5.){k=.9+smoothstep(-.06,.06,e)*.2+c*.26+b*.1;}
else if(m==6.){k=1.+a*.07+b*.05;}
else if(m>=8.&&m<=10.){k=1.+a*.28+b*.2+smoothstep(.17,.26,e)*(m==8.?.18:.4);}
else if(m==12.){k=1.+a*.12+c*.06+side*sin(p.y*11.+a*5.)*.05;}
return al*clamp(k,.55,1.4);}
uniform vec3 uEye,uSun,uFog,uFlatC,uChar[4];uniform int uNC;uniform float uAlpha,uFlat,uWater,uFogN,uFogF,uFade,uTex,uTexK,uGhost,uCut;uniform sampler2D uS;out vec4 o;
void main(){if(uFlat>.5){o=vec4(uFlatC,uAlpha);return;}
if(uFade>0.){float k=1.;for(int i=0;i<4;i++){if(i>=uNC)break;vec3 ab=uChar[i]-uEye;float t=clamp(dot(vW-uEye,ab)/dot(ab,ab),0.,1.);
if(t<.97)k=min(k,smoothstep(uFade*.45,uFade,length(vW-uEye-ab*t)));}
float h=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*43758.5453);if(k<h)discard;}
vec3 n=normalize(vN);float sun=max(dot(n,uSun),0.);float hemi=.5+.5*n.y;
vec3 amb=mix(vec3(.36,.32,.28),vec3(.62,.70,.82),hemi);
vec3 al=vC;if(uTer>.5)al=surface(floor(vLeaf*127.+.5),vW-n*.01,n,al);
if(uTex>.5&&vLeaf>.5){vec3 bw=pow(abs(normalize(vNo)),vec3(4.));bw/=bw.x+bw.y+bw.z;vec3 q=vO*uTexK;
vec4 tx=texture(uS,q.zy)*bw.x+texture(uS,q.xz)*bw.y+texture(uS,q.xy)*bw.z;if(tx.a<.5)discard;al*=tx.rgb/max(tx.a,.5);}
vec3 c;float alpha=uAlpha,dist=length(vW-uEye);
if(uWater>.5){
// ripples: two drifting noise layers tilt the normal, which breaks the sky sheen and sun highlight into moving glints;
// faded with distance so far lakes don't shimmer. Only on the surface (normal up); sides stay flat.
float up=step(.5,n.y),rk=up*(1.-smoothstep(25.,90.,dist));vec3 q=vec3(vW.x,vW.z,uT*.35);
float r1=nz(q*vec3(4.3,4.3,1.)+vec3(uT*.12,uT*.05,0.)),r2=nz(q*vec3(6.1,6.1,1.3)+vec3(-uT*.07,uT*.11,9.));
n=normalize(n+vec3(r1-r2,0.,r1+r2-nz(q*1.3+4.))*.9*rk);
vec3 v=normalize(uEye-vW);float fr=pow(1.-max(dot(v,n),0.),3.);
vec3 cw=al*(amb*.8+vec3(1.,.95,.84)*max(dot(n,uSun),0.)*.72)*(1.+(r1-r2)*.12*rk);cw=mix(cw,uFog,fr*.32);
cw+=vec3(1.,.97,.9)*pow(max(dot(reflect(-uSun,n),v),0.),60.)*.55;
// shore foam: distance from this spot to the nearest shore side or corner (bits from the mesher), a wobbling,
// lapping edge, broken up by noise
int mk=int(vAo*255.+.5);vec2 f=fract(vW.xz);float d=9.;
if((mk&1)!=0)d=min(d,1.-f.x);if((mk&2)!=0)d=min(d,f.x);if((mk&4)!=0)d=min(d,1.-f.y);if((mk&8)!=0)d=min(d,f.y);
if((mk&16)!=0)d=min(d,length(1.-f));if((mk&32)!=0)d=min(d,length(vec2(f.x,1.-f.y)));
if((mk&64)!=0)d=min(d,length(vec2(1.-f.x,f.y)));if((mk&128)!=0)d=min(d,length(f));
// narrow water (little open water around: a one- or two-wide river) gets a thinner band
float op=vLeaf*1.27,br=nz(vec3(vW.x*3.1,vW.z*3.1,uT*.4)),w=(.2+br*.25+.06*sin(uT*1.4+vW.x*.7+vW.z*.5))*mix(.35,1.,smoothstep(.2,.6,op));
float foam=up*(1.-smoothstep(w-.1,w,d))*smoothstep(-.2,.05,nz(vec3(vW.xz*5.3,uT*.6)+7.));
c=mix(cw,vec3(.93,.96,.97)*(amb*.55+sun*.5+.15),foam*.85);alpha=mix(uAlpha,.96,foam);}
else c=al*(amb*.8+vec3(1.,.95,.84)*sun*.72)*(.42+.58*vAo);
c=mix(c,uFog,smoothstep(uFogN,uFogF,dist));
if(uGhost>.5){c=mix(c,vec3(.8,.88,.95),.12);float side=1.-.35*abs(normalize(vN).y);o=vec4(c,uAlpha*side*(1.-.4*smoothstep(2.,30.,vW.y-uCut)));return;}
o=vec4(c,alpha);}`;

export{VS,FS};
