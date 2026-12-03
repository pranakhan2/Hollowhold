// Seeded Perlin noise and fractal sums for terrain generation.
function perlin(rng){
  const p=new Uint8Array(512),a=[];for(let i=0;i<256;i++)a[i]=i;
  for(let i=255;i>0;i--){const j=rng()*(i+1)|0;const t=a[i];a[i]=a[j];a[j]=t}
  for(let i=0;i<512;i++)p[i]=a[i&255];
  const fade=t=>t*t*t*(t*(t*6-15)+10),lerp=(a,b,t)=>a+t*(b-a);
  const g=(h,x,y,z)=>{const u=h<8?x:y,v=h<4?y:(h===12||h===14?x:z);return((h&1)?-u:u)+((h&2)?-v:v)};
  return(x,y,z)=>{let X=Math.floor(x),Y=Math.floor(y),Z=Math.floor(z);x-=X;y-=Y;z-=Z;X&=255;Y&=255;Z&=255;
    const u=fade(x),v=fade(y),w=fade(z),A=p[X]+Y,AA=p[A]+Z,AB=p[A+1]+Z,B=p[X+1]+Y,BA=p[B]+Z,BB=p[B+1]+Z;
    return lerp(lerp(lerp(g(p[AA]&15,x,y,z),g(p[BA]&15,x-1,y,z),u),lerp(g(p[AB]&15,x,y-1,z),g(p[BB]&15,x-1,y-1,z),u),v),
                lerp(lerp(g(p[AA+1]&15,x,y,z-1),g(p[BA+1]&15,x-1,y,z-1),u),lerp(g(p[AB+1]&15,x,y-1,z-1),g(p[BB+1]&15,x-1,y-1,z-1),u),v),w)};
}
function fbm(n,x,y,z,oct){let s=0,a=1,f=1,m=0;for(let i=0;i<oct;i++){s+=a*n(x*f,y,z*f);m+=a;a*=.5;f*=2}return s/m}

export{perlin,fbm};
