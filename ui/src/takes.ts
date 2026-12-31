import type {Transport} from './bridge';
import {appMix,cameraStream,recorderFor,saveTake,stopStream,takeSound} from './takeMedia';
import './takes.css';

type Player={
  section:()=>{start:number;loop:string;wraps:number;playing:boolean;playback:boolean};
  play:(seconds:number)=>void;
  stop:()=>void;
};
const clock=(s:number)=>Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0');
const message=(e:unknown)=>e instanceof Error?e.message:'Check your camera and sound device.';

export function setupTakes(player:Player){
  const button=document.querySelector<HTMLButtonElement>('#take')!;
  const home=document.querySelector<HTMLButtonElement>('#take-home')!;
  const label=button.querySelector('span')!;
  const dialog=document.createElement('dialog');
  dialog.id='playthrough';
  dialog.setAttribute('aria-labelledby','take-title');
  dialog.innerHTML=`
    <header><h2 id="take-title">Record a playthrough</h2><button data-close>Close</button></header>
    <video playsinline muted aria-label="Playthrough preview"></video>
    <section data-setup>
      <div class="sources">
        <label>Camera<select data-camera><option value="">Default camera</option></select></label>
        <label>Sound<select data-audio></select></label>
      </div>
      <div class="signal"><meter min="0" max="1" low="0.05" high="0.92" optimum="0.6" aria-label="Audio level"></meter><span data-level>Check your level</span></div>
      <div class="sync"><label>Audio delay <input type="number" data-delay min="0" max="500" value="0" required> ms</label>
        <button data-reset-delay>Reset delay</button></div>
      <p data-hint></p>
      <footer><label><input type="checkbox" checked data-once> One loop</label>
        <label><input type="checkbox" checked data-count> 3s countdown</label>
        <button data-start class="primary">Record</button></footer>
    </section>
    <section data-review hidden>
      <footer>
        <label>Speed <select data-speed><option value="0.5">50%</option><option value="0.75">75%</option><option selected value="1">100%</option></select></label>
        <label><input type="checkbox" data-repeat> Repeat</label>
        <button data-again>Try again</button><button data-save class="primary">Save video</button>
      </footer>
      <p>Keep this take by saving it before leaving the app or recording another.</p>
    </section>
    <p role="status"></p><button data-retry hidden>Retry devices</button>`;
  document.body.append(dialog);
  const get=<T extends HTMLElement=HTMLButtonElement>(selector:string)=>dialog.querySelector<T>(selector)!;
  const video=get<HTMLVideoElement>('video'), camera=get<HTMLSelectElement>('[data-camera]'),
    sound=get<HTMLSelectElement>('[data-audio]'), start=get('[data-start]'), level=get<HTMLMeterElement>('meter');
  const once=get<HTMLInputElement>('[data-once]'), countdown=get<HTMLInputElement>('[data-count]');
  const speed=get<HTMLSelectElement>('[data-speed]'), repeat=get<HTMLInputElement>('[data-repeat]');
  const retry=get('[data-retry]');
  const delay=get<HTMLInputElement>('[data-delay]');
  const preset=get('[data-reset-delay]');
  delay.oninput=()=>{if(delay.validity.valid)audio?.setDelay(delay.valueAsNumber);};
  preset.onclick=()=>{delay.value=delay.defaultValue;audio?.setDelay(delay.valueAsNumber);};
  countdown.checked=localStorage.getItem('take.countdown')!=='off';
  const status=(s:string)=>{get('[role=status]').textContent=s;};
  const overlay=document.createElement('div');
  overlay.id='take-counter';overlay.hidden=true;overlay.setAttribute('role','status');document.body.append(overlay);

  let section:ReturnType<Player['section']>;
  let cameraFeed:MediaStream|undefined, audio:Awaited<ReturnType<typeof takeSound>>|undefined;
  let recorder:MediaRecorder|undefined, blob:Blob|undefined, url='', saved=false;
  let generation=0, timer=0, started=false, finishing=false, saving=false, warning='', ready=false;
  let cameraId=localStorage.getItem('take.camera')||'';
  let delayKey='';
  let audioId=localStorage.getItem('take.sound')||(appMix?'mix':'device');

  function badge(text:string,live=false){
    home.textContent=live?(text==='Cancel'?text:'Stop · '+text):blob?'Review take':'Record a take';
    home.classList.toggle('live',live);
    label.textContent=text;button.classList.toggle('live',live);
    button.title=live?'Stop recording':blob?'Review last take':'Record a playthrough';
    button.setAttribute('aria-label',button.title);
  }
  function release(){
    generation++;
    // A pending source request can outlive a closed dialog.
    if(!audio&&audioId==='mix'&&appMix)window.__JUCE__?.backend.emitEvent('takeAudio',false);
    clearInterval(timer);
    overlay.hidden=true;
    stopStream(cameraFeed);cameraFeed=undefined;
    audio?.dispose();audio=undefined;
    video.srcObject=null;
  }
  function close(){
    video.pause();dialog.close();release();
    badge(blob?'Review':'Record');
  }
  get('[data-close]').onclick=close;
  dialog.oncancel=e=>{e.preventDefault();if(!saving)close();};
  function show(review:boolean){
    retry.hidden=true;
    get('h2').textContent=review?'Review take':'Record a playthrough';
    get('[data-setup]').hidden=review;get('[data-review]').hidden=!review;
    video.controls=review;video.muted=!review;
    if(!dialog.open)dialog.showModal();
  }
  function review(){
    if(!blob)return;
    show(true);
    if(!url)url=URL.createObjectURL(blob);
    video.src=url;video.defaultPlaybackRate=Number(speed.value);
    video.playbackRate=Number(speed.value);video.loop=repeat.checked;
    get('[data-save]').textContent='Save '+(blob.type.startsWith('video/mp4')?'MP4':'WebM');
    status(warning||'Press play to check your timing and technique.');
  }
  speed.onchange=()=>{video.playbackRate=Number(speed.value);};
  repeat.onchange=()=>{video.loop=repeat.checked;};
  get('[data-save]').onclick=async()=>{
    if(!blob||saving)return;
    saving=true;get('[data-close]').disabled=true;get('[data-save]').disabled=true;get('[data-again]').disabled=true;
    video.pause();status('Choose where to save your take…');
    try{
      const ok=await saveTake(blob,n=>status('Saving video · '+n+'%'));
      if(ok)saved=true;
      status(ok?'Video saved.':'Save canceled. Your take is still available.');
    }catch(e){status(message(e));}
    finally{saving=false;get('[data-close]').disabled=false;get('[data-save]').disabled=false;get('[data-again]').disabled=false;}
  };
  function sources(devices:MediaDeviceInfo[]){
    camera.replaceChildren(new Option('Default camera',''));
    sound.replaceChildren();
    if(appMix)sound.add(new Option('Overwound mix','mix'));
    sound.add(new Option('Mixer or microphone…','device'));
    for(const d of devices){
      if(!d.deviceId)continue;
      if(d.kind==='videoinput')camera.add(new Option(d.label||'Camera '+camera.length,d.deviceId));
      if(d.kind==='audioinput'&&d.label)sound.add(new Option(d.label,d.deviceId));
    }
    camera.value=cameraId;sound.value=audioId;
    if(camera.selectedIndex<0)camera.selectedIndex=0;
    if(sound.selectedIndex<0)sound.selectedIndex=0;
  }
  async function preview(){
    release();
    const token=generation;
    show(false);
    video.pause();video.removeAttribute('src');video.load();
    ready=false;start.disabled=true;level.value=0;warning='';
    get('[data-level]').textContent='Check your level';
    camera.disabled=sound.disabled=delay.disabled=preset.disabled=true;
    once.parentElement!.hidden=!section.loop;
    once.parentElement!.lastChild!.textContent=' One loop · '+section.loop;
    get('[data-hint]').textContent=audioId==='mix'
      ?'Records the same master mix you hear in Overwound, including the output limiter when enabled. For direct monitoring, choose a loopback input. YouTube audio is separate.'
      :'Choose a stereo mix that contains both guitar and playback. For Quantum ES, check loopback routing in Universal Control. Check the meter before recording.';
    status('Opening camera…');
    try{
      if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)
        throw Error('Camera recording is unavailable in this webview. Try the Windows standalone app with WebView2.');
      const devices=await navigator.mediaDevices.enumerateDevices();
      if(token!==generation)return;
      sources(devices);
      const cameras=devices.filter(d=>d.kind==='videoinput');
      if(cameraId&&cameras.some(d=>d.label)&&!cameras.some(d=>d.deviceId===cameraId))
        throw Error('The previous camera is missing.');
      if(!cameraId)cameraId=cameras.find(d=>/C920/i.test(d.label))?.deviceId||'';
      const cam=await cameraStream(cameraId);
      if(token!==generation){stopStream(cam);return;}
      cameraFeed=cam;
      video.srcObject=cam;await video.play();
      if(token!==generation)return;
      status('Opening audio…');
      if(audioId!=='device'&&audioId!=='mix'&&devices.some(d=>d.kind==='audioinput'&&d.label)&&!devices.some(d=>d.deviceId===audioId))
        throw Error('The previous sound device is missing.');
      const feed=await takeSound(audioId,peak=>{
        if(token!==generation)return;
        level.value=Math.max(peak,level.value*0.92);
        get('[data-level]').textContent=level.value>=0.98?'Near clipping':level.value>0.002?'Signal detected':'Play to check sound';
      },s=>{if(token===generation){warning=s;status(s);}});
      if(token!==generation){feed.dispose();return;}
      audio=feed;
      const available=await navigator.mediaDevices.enumerateDevices();
      if(token!==generation)return;
      if(audioId==='device')audioId=feed.device.getSettings().deviceId||'device';
      sources(available);
      const flow=/flow\s*8/i.test(feed.device.label)&&/main/i.test(feed.device.label);
      delayKey='take.delay.'+(cam.getVideoTracks()[0].getSettings().deviceId||cameraId)+'.'+audioId;
      delay.defaultValue=flow?'120':'0';
      preset.textContent=flow?'FLOW 8 · 120 ms':'Reset delay';
      delay.value=localStorage.getItem(delayKey)??delay.defaultValue;
      if(!delay.validity.valid)delay.value='0';
      feed.setDelay(delay.valueAsNumber);
      delay.disabled=preset.disabled=false;
      for(const track of [...cam.getTracks(),feed.device]){
        track.onended=()=>{
          if(generation!==token)return;
          warning='Capture device disconnected. Check your connection.';
          if(recorder)finish();
          else{release();ready=false;start.disabled=true;retry.hidden=false;status(warning);if(!dialog.open)close();}
        };
      }
      const size=cam.getVideoTracks()[0].getSettings();
      status((size.width?size.width+' × '+size.height+' · ':'')+'Local only · up to 6 minutes');
      ready=true;
    }catch(e){
      if(token!==generation)return;
      release();retry.hidden=false;camera.disabled=sound.disabled=false;
      status(message(e)+' Check permissions, close other camera apps or choose another device.');
    }finally{
      if(token===generation){
        camera.disabled=sound.disabled=false;start.disabled=!ready;
      }
    }
  }
  retry.onclick=()=>{cameraId='';audioId=appMix?'mix':'device';void preview();};
  camera.onchange=()=>{cameraId=camera.value;void preview();};
  sound.onchange=()=>{audioId=sound.value;void preview();};
  function setup(){
    section=player.section();
    if(section.playing)player.stop();
    void preview();
  }
  get('[data-again]').onclick=setup;

  function finish(){
    if(finishing)return;
    clearInterval(timer);
    overlay.hidden=true;
    if(!recorder){close();return;}
    finishing=true;
    if(section.playback)player.stop();
    home.disabled=button.disabled=true;
    // Allow the last queued stereo packet to reach the encoder.
    setTimeout(()=>{if(recorder?.state==='recording')recorder.stop();},120+delay.valueAsNumber);
  }
  function record(){
    if(!cameraFeed||!audio)return;
    const chunks:Blob[]=[];
    let size=0;
    try{
      const capture=recorderFor(new MediaStream([...cameraFeed.getVideoTracks(),...audio.stream.getAudioTracks()]));
      capture.ondataavailable=e=>{
        if(e.data.size){chunks.push(e.data);size+=e.data.size;}
        if(size>=400*1024*1024)finish();
      };
      capture.onerror=()=>{warning='Recording was interrupted. Check the video before saving.';finish();};
      capture.onstop=()=>{
        if(!finishing&&section.playback)player.stop();
        release();recorder=undefined;finishing=false;home.disabled=button.disabled=false;
        if(size){
          if(url)URL.revokeObjectURL(url);
          url='';blob=new Blob(chunks,{type:capture.mimeType||chunks[0].type});saved=false;
          badge('Review');review();
        }else{badge(blob?'Review':'Record');window.alert('No video was captured. Check the camera and try again.');}
      };
      capture.start(1000);
      recorder=capture;started=false;
      section.wraps=player.section().wraps;
      if(section.playback)player.play(section.start);
      const at=performance.now();
      badge('0:00',true);
      timer=window.setInterval(()=>{
        const elapsed=(performance.now()-at)/1000;
        badge(clock(elapsed),true);
        if(elapsed>=360)finish();
      },250);
    }catch(e){
      if(recorder)finish();
      else{close();window.alert('Could not start recording. '+message(e));}
    }
  }
  start.onclick=()=>{
    if(!ready||!delay.reportValidity())return;
    if(blob&&!saved&&!window.confirm('Replace your unsaved take with a new recording?'))return;
    localStorage.setItem(delayKey,delay.value);
    localStorage.setItem('take.countdown',countdown.checked?'on':'off');
    localStorage.setItem('take.camera',cameraId);localStorage.setItem('take.sound',audioId);
    dialog.close();(section.playback?button:home).focus();
    if(!countdown.checked){record();return;}
    let remaining=3;
    overlay.textContent=String(remaining);overlay.hidden=false;
    badge('Cancel',true);
    timer=window.setInterval(()=>{
      if(--remaining){overlay.textContent=String(remaining);return;}
      clearInterval(timer);overlay.hidden=true;record();
    },1000);
  };
  home.onclick=button.onclick=()=>{
    if(recorder||!overlay.hidden){finish();return;}
    if(blob){if(player.section().playing)player.stop();review();}
    else setup();
  };
  window.addEventListener('pagehide',()=>{release();if(url)URL.revokeObjectURL(url);});
  return {
    get active(){return !!recorder || !overlay.hidden || finishing;},
    stopActive(){
      if(!recorder&&overlay.hidden)return false;
      finish();return true;
    },
    frame(t:Transport){
      if(!recorder||finishing)return;
      if(t.pPlaying)started=true;
      if((started&&!t.pPlaying)||(section.loop&&once.checked&&(t.pLoopCount??0)>section.wraps))finish();
    }
  };
}
