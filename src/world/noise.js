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

// A tileable cube of smooth noise (S texels a side, bytes centred on 128) for the shaders: terrain detail and clouds
// sample it in world or sky space, so it wraps without seams and the GPU's filtering and mipmaps do the smoothing.
function noiseVolume(S,rng){const n=S*S*S,a=new Float32Array(n),b=new Float32Array(n),I=(x,y,z)=>((x+S)%S)+S*(((y+S)%S)+S*((z+S)%S));
  for(let i=0;i<n;i++)a[i]=rng();
  // three wrapped box blurs along each axis make features a few texels wide
  for(let pass=0;pass<3;pass++)for(const[dx,dy,dz]of[[1,0,0],[0,1,0],[0,0,1]]){
    for(let z=0;z<S;z++)for(let y=0;y<S;y++)for(let x=0;x<S;x++)b[I(x,y,z)]=(a[I(x-dx,y-dy,z-dz)]+a[I(x,y,z)]+a[I(x+dx,y+dy,z+dz)])/3;a.set(b)}
  let m=0,v=0;for(let i=0;i<n;i++)m+=a[i];m/=n;for(let i=0;i<n;i++)v+=(a[i]-m)**2;const sd=Math.sqrt(v/n);
  const o=new Uint8Array(n);for(let i=0;i<n;i++)o[i]=Math.max(0,Math.min(255,Math.round(128+(a[i]-m)/sd*42)));return o}

export{perlin,fbm,noiseVolume};
