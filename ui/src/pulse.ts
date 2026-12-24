// Track attacks in the recording itself. Dense polyphonic note lists can
// otherwise make the fastest candidate tempo win even on a slow groove.
export function pulseTempo(samples:Float32Array, rate=22050){
  const hop=Math.round(rate/200);
  const size=Math.floor(samples.length/hop);
  if(size*hop<rate*6)return null;
  const envelope=new Float32Array(size);
  let low=0, previous=0, bass=0, treble=0;
  for(let i=0;i<size;i++){
    let b=0,t=0;
    for(let j=i*hop;j<(i+1)*hop;j++){
      const s=samples[j];
      low+=0.04*(s-low);
      b+=Math.abs(low);
      t+=Math.abs(s-previous);
      previous=s;
    }
    envelope[i]=Math.max(0,Math.sqrt(b)-bass)+Math.max(0,Math.sqrt(t)-treble);
    bass=Math.sqrt(b);treble=Math.sqrt(t);
  }
  // Smooth over 25 ms to tolerate small differences between repeated hits.
  for(let i=0;i<size-4;i++)
    envelope[i]=(envelope[i]+2*envelope[i+1]+3*envelope[i+2]+2*envelope[i+3]+envelope[i+4])/9;
  const mean=envelope.reduce((a,b)=>a+b,0)/size;
  let power=0;
  for(let i=0;i<size;i++){
    envelope[i]-=mean;
    power+=envelope[i]**2;
  }
  if(!power)return null;
  const correlation=new Map<number,number>();
  function at(lag:number){
    const cached=correlation.get(lag);
    if(cached!==undefined)return cached;
    let value=0;
    for(let i=lag;i<size;i++)value+=envelope[i]*envelope[i-lag];
    correlation.set(lag,value/power);
    return value/power;
  }
  let best=0,tempo=0;
  for(let bpm=60;bpm<=190;bpm++){
    let score=0;
    for(let beat=1;beat<=4;beat++){
      const k=Math.round(rate*60*beat/(hop*bpm));
      score+=(at(k-1)+2*at(k)+at(k+1))/4;
    }
    if(score>best){best=score;tempo=bpm;}
  }
  return best>0.28?tempo:null;
}
