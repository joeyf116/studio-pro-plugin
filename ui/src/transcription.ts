import * as at from '@coderline/alphatab';

export type Detection = {time:number; duration:number; pitch:number; strength:number};
// String 1 is the highest string in AlphaTex. Times in the draft are sixteenths.
export type TabNote = {tick:number; length:number; string:number; fret:number; review:boolean};
export const tunings:Record<string,number[]> = {
  'Standard': [64,59,55,50,45,40],
  'Drop D': [64,59,55,50,45,38],
  'E♭ standard': [63,58,54,49,44,39],
  'D standard': [62,57,53,48,43,38],
  'Drop C': [62,57,53,48,43,36],
  '7-string standard': [64,59,55,50,45,40,35],
  'Drop A (7 strings)': [64,59,55,50,45,40,33],
  '8-string standard': [64,59,55,50,45,40,35,30],
};
export function pitchName(midi:number){
  return 'C C# D D# E F F# G G# A A# B'.split(' ')[midi%12]+(Math.floor(midi/12)-1);
}

// Remove short, weak precursors and overtones only when a stronger, longer
// note supports that decision. Keep independent octave voicings and re-picks.
export function cleanDetections(events:Detection[]){
  const sorted=events.slice().sort((a,b)=>a.time-b.time);
  let left=0;
  return sorted.filter(n=>{
    while(sorted[left].time<n.time-0.06)left++;
    for(let j=left;j<sorted.length && sorted[j].time<=n.time+0.115;j++){
      const other=sorted[j];
      if(n.strength>=other.strength*0.7 || n.duration>other.duration*0.8)continue;
      if(other.pitch===n.pitch && other.time>n.time && n.duration<=0.11)return false;
      if([12,19,24].includes(n.pitch-other.pitch) && Math.abs(n.time-other.time)<0.06 &&
          (n.duration<0.2 || n.strength<other.strength*0.55))return false;
    }
    return true;
  });
}

// In a band mix, bass and rhythm parts compete for the same melody slots.
// Raise the confidence floor gradually below middle C, retaining strong low leads.
export function fullMixLead(events:Detection[]){
  return events.filter(n=>n.strength>=0.43+0.2*Math.min(1,Math.max(0,(60-n.pitch)/10)));
}

// Vote for beat intervals rather than assuming that every attack is a downbeat.
export function estimateTempo(events:Detection[]){
  const times:number[]=[];
  for(const {time} of events)if(!times.length||time-times.at(-1)!>0.07)times.push(time);
  if(times.length<4)return null;
  let best=0, tempo=0;
  for(let bpm=60;bpm<=190;bpm++){
    let score=0;
    for(let i=0;i<times.length;i++){
      for(let j=i+1;j<Math.min(i+6,times.length);j++){
        const beats=(times[j]-times[i])*bpm/60;
        if(beats>4.2)break;
        const multiple=Math.round(beats*2);
        if(!multiple)continue;
        const distance=(beats-multiple/2)*60/bpm;
        score+=Math.exp(-0.5*(distance/0.035)**2)*(multiple===2?1.3:multiple%2?0.6:1)/(j-i);
      }
    }
    if(score>best){best=score;tempo=bpm;}
  }
  return best>=times.length*0.55?tempo:null;
}

export function arrange(events:Detection[], tuning:number[], bpm:number, duration:number, lead:boolean){
  const unit=15/bpm;
  const end=Math.max(1,Math.round(duration/unit));
  const groups=new Map<number,Detection[]>();
  for(const e of events){
    const tick=Math.round(e.time/unit);
    if(tick<0 || tick>=end)continue;
    if(!groups.has(tick))groups.set(tick,[]);
    groups.get(tick)!.push(e);
  }
  const notes:TabNote[]=[];
  const ringing=new Map<number,TabNote>();
  let hand=4, previousString=3;
  for(const [tick,chord] of groups){
    // Keep a small beam of shapes. Prefer nearby positions and avoid stretches,
    // string collisions and large jumps between successive melody notes.
    let shapes:{cost:number; notes:TabNote[]}[]=[{cost:0,notes:[]}];
    for(const event of chord.sort((a,b)=>b.strength-a.strength)){
      if(lead && shapes[0].notes.length)break;
      const next:typeof shapes=[];
      for(const shape of shapes){
        if(shape.notes.some(n=>tuning[n.string-1]+n.fret===event.pitch))continue;
        for(let i=0;i<tuning.length;i++){
          const fret=event.pitch-tuning[i];
          if(fret<0||fret>24||shape.notes.some(n=>n.string===i+1))continue;
          const frets=[fret,...shape.notes.map(n=>n.fret)].filter(Boolean);
          const span=frets.length?Math.max(...frets)-Math.min(...frets):0;
          if(span>5)continue;
          const movement=fret===0?0.8:Math.abs(fret-hand)*0.7;
          const cost=shape.cost+movement+Math.abs(previousString-i-1)*0.35+span+fret*0.05;
          const length=Math.min(end-tick,Math.max(1,Math.round(event.duration/unit)));
          next.push({cost,notes:[...shape.notes,{tick,length,string:i+1,fret,
            review:event.strength<0.45 || Math.abs(event.time/unit-tick)>0.33 || span>4}]});
        }
      }
      if(next.length)shapes=next.sort((a,b)=>a.cost-b.cost).slice(0,32);
    }
    const chosen=shapes[0].notes;
    if(!chosen.length)continue;
    const frets=chosen.map(n=>n.fret).filter(Boolean);
    if(frets.length)hand=Math.min(...frets);
    previousString=chosen[0].string;
    for(const n of ringing.values()){
      if((lead||chosen.some(c=>c.string===n.string)) && n.tick+n.length>tick)n.length=tick-n.tick;
    }
    for(const n of chosen)ringing.set(n.string,n);
    notes.push(...chosen);
  }
  return notes;
}

export function guitarPro(notes:TabNote[], tuning:number[], bpm:number, title:string, seconds=0){
  if(!notes.length)throw Error('No notes to export.');
  if(!Number.isInteger(bpm)||bpm<30||bpm>300)throw Error('Use a tempo from 30 to 300 bpm.');
  const cells=new Map<number,TabNote[]>();
  if(!Number.isFinite(seconds)||seconds<0||seconds>360)throw Error('Invalid selection duration.');
  let end=Math.ceil(seconds*bpm/15-1e-6);
  for(const n of notes){
    if(![n.tick,n.length,n.fret,n.string].every(Number.isInteger)||n.tick<0||n.length<1||
        n.tick+n.length>48000||n.fret<0||n.fret>24||n.string<1||n.string>tuning.length)
      throw Error('Check the position, duration, string and fret of each note.');
    end=Math.max(end,n.tick+n.length);
    for(let i=n.tick;i<n.tick+n.length;i++){
      const cell=cells.get(i)??[];
      if(cell.some(c=>c.string===n.string))throw Error('Overlapping notes on string '+n.string+' in bar '+(Math.floor(i/16)+1)+'. Shorten or move one.');
      cell.push(n);
      cells.set(i,cell);
    }
  }
  const bars:string[]=[];
  for(let start=0;start<end;start+=16){
    const beats:string[]=[];
    for(let tick=start;tick<start+16;){
      const cell=cells.get(tick)??[];
      let count=1;
      while(tick+count<start+16){
        const next=cells.get(tick+count)??[];
        if(next.length!==cell.length || cell.some((n,i)=>next[i]!==n))break;
        count++;
      }
      const size=[16,8,4,2,1].find(s=>s<=count&&tick%s===0)!;
      const parts=cell.map(n=>(n.tick===tick?String(n.fret):'-')+'.'+n.string);
      const beat=parts.length>1?'('+parts.join(' ')+')':parts[0]||'r';
      beats.push(beat+'.'+(16/size));
      tick+=size;
    }
    bars.push(beats.join(' '));
  }
  const settings=new at.Settings();
  const importer=new at.importer.AlphaTexImporter();
  // Keep filenames and other user-provided text outside the notation grammar.
  importer.initFromString('\\tempo '+bpm+' . \\track "Guitar" \\staff {tabs score} \\tuning '+
    tuning.map(pitchName).join(' ')+' \\instrument 25 '+bars.join(' | '),settings);
  const score=importer.readScore();
  score.title=title;
  return new at.exporter.Gp7Exporter().export(score,settings);
}
