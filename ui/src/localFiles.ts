// Local JUCE file transfers, shared by downloads and offline drafts.
export const chunk=512*1024;

type Reply={cancelled?:boolean;request:number;error?:string; data:string;size:number;duplicate?:boolean};
let serial=0;
const pending=new Map<number,(reply:Reply)=>void>();
window.__JUCE__?.backend.addEventListener('cloudResult',(r:Reply)=>pending.get(r.request)?.(r));

export function native(cmd:string,args:Record<string,unknown>={}) {
  const request=++serial;
  return new Promise<Reply>((resolve,reject)=>{
    const timeout=window.setTimeout(()=>{
      pending.delete(request);
      reject(Error('File transfer timed out. Check your local library.'));
    },cmd==='takeBegin'?600000:60000);
    pending.set(request,r=>{
      pending.delete(request);
      clearTimeout(timeout);
      if (r.error) reject(Error(r.error)); else resolve(r);
    });
    window.__JUCE__?.backend.emitEvent('cloudFile',{request,cmd,...args});
  });
}

export function encode(bytes:Uint8Array) {
  let s='';
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}

// The native bridge stages one recording at a time. Always release it on exit.
let transferring=false;
export async function openRecording(ext:string, args:Record<string,unknown>,
    stream:(append:(bytes:Uint8Array)=>Promise<void>)=>Promise<void>,
    confirmReplace:()=>boolean|Promise<boolean>){
  if(transferring)throw Error('Another recording is opening. Try again when it finishes.');
  transferring=true;
  try{
    await native('begin',{ext});
    let offset=0;
    await stream(async bytes=>{
      for(let i=0;i<bytes.length;i+=chunk){
        const data=bytes.subarray(i,i+chunk);
        await native('append',{offset,data:encode(data)});
        offset+=data.length;
      }
    });
    const reply=await native('open',args);
    if(reply.duplicate){
      if(!await confirmReplace())return false;
      await native('open',{...args,replace:true});
    }
    return true;
  }finally{
    await native('abort').catch(()=>{});
    transferring=false;
  }
}
