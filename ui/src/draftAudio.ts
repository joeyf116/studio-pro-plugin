import {chunk, openRecording, encode} from './localFiles';

// Encode just the selection. Bar one starts at sample zero in the new backing.
export function wave(audio:AudioBuffer, start:number, end:number){
  const rate=audio.sampleRate, from=Math.round(rate*start);
  const count=Math.min(audio.length,Math.round(rate*end))-from;
  const channels=Math.min(2,audio.numberOfChannels);
  const data=new Uint8Array(44+count*channels*2);
  const view=new DataView(data.buffer);
  const tag=(i:number,t:string)=>data.set(new TextEncoder().encode(t),i);
  const u32=(i:number,v:number)=>view.setUint32(i,v,true);
  const u16=(i:number,v:number)=>view.setUint16(i,v,true);
  tag(0,'RIFF');u32(4,data.length-8);tag(8,'WAVEfmt ');u32(16,16);
  u16(20,1);u16(22,channels);u32(24,rate);u32(28,rate*channels*2);
  u16(32,channels*2);u16(34,16);tag(36,'data');u32(40,data.length-44);
  for(let c=0;c<channels;c++){
    const samples=audio.getChannelData(c);
    for(let i=0;i<count;i++){
      const value=Math.min(1,Math.max(-1,samples[from+i]));
      view.setInt16(44+2*(i*channels+c),Math.round(value*(value<0?32768:32767)),true);
    }
  }
  return data;
}

export async function openDraft(name:string, score:Uint8Array, audio:Uint8Array, status:(message:string)=>void){
  const args={name,data:encode(score),size:audio.length,youtube:'',points:'[]',audioOffset:0};
  return openRecording('wav',args,async append=>{
    for(let offset=0;offset<audio.length;offset+=chunk){
      status('Attaching recording · '+Math.round(offset/audio.length*100)+'%');
      await append(audio.subarray(offset,offset+chunk));
    }
  },()=>window.confirm('Replace the existing session and backing recording for this draft?'));
}
