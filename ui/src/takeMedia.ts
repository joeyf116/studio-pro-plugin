import {base64ToBytes} from './bridge';
import {chunk,encode,native} from './localFiles';

const backend=window.__JUCE__?.backend;
type Packet={data:string;rate:number;overflow:boolean};
let receive:((packet:Packet)=>void)|undefined;
backend?.addEventListener('takeAudioData',(packet:Packet)=>receive?.(packet));

export const appMix=!!backend;
export function stopStream(stream?:MediaStream){
  stream?.getTracks().forEach(track=>track.stop());
}

export function cameraStream(id:string){
  return navigator.mediaDevices.getUserMedia({video:{
    deviceId:id?{exact:id}:undefined,width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30}
  }});
}

export async function takeSound(id:string, level:(v:number)=>void, issue:(message:string)=>void){
  const ctx=new AudioContext({sampleRate:48000});
  let source:MediaStream|undefined, stream:MediaStream|undefined, frame=0, timer=0;
  let handler:typeof receive;
  const dispose=()=>{
    if(handler && receive===handler){
      receive=undefined;
      backend?.emitEvent('takeAudio',false);
    }
    clearTimeout(timer);cancelAnimationFrame(frame);
    stopStream(source);stopStream(stream);
    void ctx.close();
  };
  try{
    await ctx.resume();
    const meter=ctx.createAnalyser();
    meter.fftSize=2048;
    const destination=ctx.createMediaStreamDestination();
    const delay=ctx.createDelay(0.5);
    delay.connect(destination);
    stream=destination.stream;
    if(id==='mix'&&backend){
      let next=0, firstPacket:()=>void;
      const connected=new Promise<void>((resolve,reject)=>{
        firstPacket=resolve;
        timer=window.setTimeout(()=>reject(Error('No audio from Overwound. Check Audio setup or select a mixer input.')),3000);
      });
      // Each packet is contiguous stereo PCM. Schedule on the audio clock so
      // small variations in UI timer delivery don't turn into audible gaps.
      const timeout=()=>issue('No app audio. Check Audio setup or choose a mixer input.');
      handler=({data,rate,overflow}:Packet)=>{
        firstPacket();
        clearTimeout(timer);
        timer=window.setTimeout(timeout,2000);
        const pcm=base64ToBytes(data);
        const samples=new Int16Array(pcm.buffer,pcm.byteOffset,pcm.length/2);
        const buffer=ctx.createBuffer(2,samples.length/2,rate);
        for(let c=0;c<2;c++){
          const out=buffer.getChannelData(c);
          for(let i=0;i<out.length;i++)out[i]=samples[2*i+c]/32768;
        }
        const node=ctx.createBufferSource();
        node.buffer=buffer;
        node.connect(delay);
        node.connect(meter);
        if(overflow || next>ctx.currentTime+0.3){
          issue('App audio fell behind. Check this take for gaps.');
          // Never overlap previously scheduled packets. Drop a stale backlog
          // rather than summing two copies of the mix at the same instant.
          if(next>ctx.currentTime+0.3)return;
        }
        if(next<ctx.currentTime)next=ctx.currentTime+0.045;
        node.start(next);
        next+=buffer.duration;
      };
      receive=handler;
      backend.emitEvent('takeAudio',true);
      await connected;
    }else{
      source=await navigator.mediaDevices.getUserMedia({audio:{
        deviceId:id==='device'?undefined:{exact:id},channelCount:{ideal:2},sampleRate:{ideal:48000},
        echoCancellation:false,noiseSuppression:false,autoGainControl:false
      }});
      const input=ctx.createMediaStreamSource(source);
      input.connect(delay);
      input.connect(meter);
    }
    // Never route the meter to the speakers. The app or mixer already monitors.
    const data=new Float32Array(meter.fftSize);
    const update=()=>{
      meter.getFloatTimeDomainData(data);
      let peak=0;
      for(const value of data)peak=Math.max(peak,Math.abs(value));
      level(peak);
      frame=requestAnimationFrame(update);
    };
    update();
    return {
      stream,dispose,
      device:(source??stream).getAudioTracks()[0],
      setDelay:(ms:number)=>{delay.delayTime.value=ms/1000;}
    };
  }catch(e){dispose();throw e;}
}

export function recorderFor(stream:MediaStream){
  const mimeType=['video/mp4;codecs=avc1.42E028,mp4a.40.2','video/webm;codecs=vp8,opus','video/webm']
    .find(type=>MediaRecorder.isTypeSupported(type));
  return new MediaRecorder(stream,{mimeType,videoBitsPerSecond:6000000,audioBitsPerSecond:256000});
}

export async function saveTake(blob:Blob, progress:(value:number)=>void){
  const ext=blob.type.startsWith('video/mp4')?'mp4':'webm';
  if(!backend){
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download='Playthrough '+new Date().toISOString().slice(0,19).replaceAll(':','-')+'.'+ext;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    return true;
  }
  if((await native('takeBegin',{ext})).cancelled)return false;
  try{
    for(let offset=0;offset<blob.size;offset+=chunk){
      const data=encode(new Uint8Array(await blob.slice(offset,offset+chunk).arrayBuffer()));
      await native('takeChunk',{offset,data});
      progress(Math.round(Math.min(1,(offset+chunk)/blob.size)*100));
    }
    await native('takeFinish',{size:blob.size});
    return true;
  }catch(e){
    await native('takeAbort').catch(()=>{});
    throw e;
  }
}
