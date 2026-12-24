import type { Detection } from './transcription';

// Context on each side of a decoding block lets us extend held notes without
// treating a continuation as another pick. A real attack in the new block wins.
export function appendBlock(notes:Detection[], block:Detection[], start:number, end:number){
  const held=new Map(notes.filter(n=>n.time+n.duration>=start).map(n=>[n.pitch,n]));
  for(const n of block){
    if(n.time>=end)continue;
    const prev=held.get(n.pitch);
    if(n.time<start){
      if(prev && n.time+n.duration>start)prev.duration=n.time+n.duration-prev.time;
    }else{
      if(prev)prev.duration=Math.min(prev.duration,n.time-prev.time);
      held.delete(n.pitch);
      notes.push(n);
    }
  }
}
