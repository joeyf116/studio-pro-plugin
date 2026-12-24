import { createClient } from '@supabase/supabase-js';
import { timing, type Song } from './catalog';

// Public client key only. Database and private bucket policies enforce access.
export const db = createClient('https://gipkqaynnullmruomvkh.supabase.co', 'sb_publishable_PEe1fh7-FZc-8Wp2cmot6w_miyLaVB_', {
  auth:{ persistSession:false, detectSessionInUrl:false, flowType:'pkce' }
});
const bucket=db.storage.from('practice-files');
const chunk=512*1024;
const part=8*chunk;

type Reply={request:number;error?:string; data:string;size:number;duplicate?:boolean};
let serial=0;
const pending=new Map<number,(reply:Reply)=>void>();
window.__JUCE__?.backend.addEventListener('cloudResult',(r:Reply)=>pending.get(r.request)?.(r));

function native(cmd:string,args:Record<string,unknown>={}) {
  const request=++serial;
  return new Promise<Reply>((resolve,reject)=>{
    const timeout=window.setTimeout(()=>{
      pending.delete(request);
      reject(Error('File transfer timed out. Check your local library.'));
    },60000);
    pending.set(request,r=>{
      pending.delete(request);
      clearTimeout(timeout);
      if (r.error) reject(Error(r.error)); else resolve(r);
    });
    window.__JUCE__?.backend.emitEvent('cloudFile',{request,cmd,...args});
  });
}

function encode(bytes:Uint8Array) {
  let s='';
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}
const decode=(s:string)=>Uint8Array.from(atob(s),v=>v.charCodeAt(0));
type Progress=(s:string)=>void;

export async function saveSong(song:Omit<Song,'created_at'>,localId:string,data:string,progress:Progress) {
  const prefix=song.owner_id+'/'+song.id+'/';
  const files:string[]=[];
  async function put(name:string,bytes:Uint8Array) {
    const path=prefix+name;
    const {error}=await bucket.upload(path,bytes,{contentType:'application/octet-stream',cacheControl:'0'});
    if(error) throw error;
    files.push(path);
  }
  if(!data || data.length>22369624) throw Error('Choose a score up to 16 MB.');
  try {
    progress('Saving score…');
    await put('score',decode(data));
    if(song.audio_ext) {
      let offset=0;
      do {
        const buffer=new Uint8Array(part);
        let used=0;
        do {
          const r=await native('read',{song:localId,offset:offset+used});
          if(song.audio_size && r.size!==song.audio_size) throw Error('Recording changed during upload.');
          song.audio_size=r.size;
          const bytes=decode(r.data);
          if(!bytes.length) throw Error('Empty recording.');
          buffer.set(bytes,used);
          used+=bytes.length;
        } while(used<part && offset+used<song.audio_size);
        progress('Saving backing · '+Math.round((offset+used)*100/song.audio_size)+'%');
        await put('audio-'+offset,buffer.slice(0,used));
        offset+=used;
      } while(offset<song.audio_size);
    }
    const {error,status}=await db.from('practice_songs').insert(song);
    if(error && !status) {
      // An interrupted response can mean the commit succeeded. Do not delete
      // media underneath a visible song when the result is unknown.
      const lookup=await db.from('practice_songs').select('id').eq('id',song.id).maybeSingle();
      if(lookup.data)return;
      if(lookup.error){
        files.length=0;
        throw Error('Connection interrupted. Refresh the library before retrying.');
      }
    }
    if(error) throw error;
  } catch(e) {
    if(files.length) await bucket.remove(files);
    throw e;
  }
}

export async function openSong(song:Song, validate:(bytes:Uint8Array)=>boolean, progress:Progress,
                               confirmReplace:()=>Promise<boolean>, prepare:(data:string)=>void) {
  const prefix=song.owner_id+'/'+song.id+'/';
  async function get(name:string) {
    const {data,error}=await bucket.download(prefix+name,{cacheNonce:crypto.randomUUID()},{cache:'no-store'});
    if(error) throw error;
    return new Uint8Array(await data.arrayBuffer());
  }
  const points=JSON.stringify(timing(song.points));
  progress('Checking score…');
  const bytes=await get('score');
  if(!validate(bytes)) throw Error('This tab cannot be opened.');
  await native('begin',{ext:song.audio_ext});
  try {
    for(let offset=0;offset<song.audio_size;offset+=part) {
      progress('Opening backing · '+Math.round(offset*100/song.audio_size)+'%');
      const audio=await get('audio-'+offset);
      if(audio.length!==Math.min(part,song.audio_size-offset)) throw Error('Incomplete audio. Retry the download.');
      for(let j=0;j<audio.length;j+=chunk)
        await native('append',{data:encode(audio.subarray(j,j+chunk)),offset:offset+j});
    }
    const args={name:song.score_name,data:encode(bytes),size:song.audio_size,youtube:song.youtube,points,audioOffset:song.audio_offset};
    prepare(args.data);
    const reply=await native('open',args);
    if(reply.duplicate){
      if(!await confirmReplace()){prepare('');return;}
      await native('open',{...args,replace:true});
    }
  } catch(e){ prepare(''); throw e; } finally { await native('abort').catch(()=>{}); }
}

export async function removeSong(song:Song) {
  const root=song.owner_id+'/'+song.id+'/';
  const paths=[root+'score'];
  for(let i=0;i<song.audio_size;i+=part) paths.push(root+'audio-'+i);
  const result=await db.from('practice_songs').delete().eq('id',song.id).select('id').single();
  if(result.error) throw result.error;
  const {error}=await bucket.remove(paths);
  if(error) throw Error('Song removed. Some files still need storage cleanup.');
}
