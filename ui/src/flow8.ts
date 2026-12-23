import { controls, display, groups, type Control } from './flow8Map';
import './flow8.css';

type Result = { devices: { id: string; name: string }[]; connected: string; error: string }
  | { channel: number; cc: number; value: number };

export function setupFlow8() {
  const backend = window.__JUCE__?.backend;
  const panel = document.createElement('dialog');
  panel.id = 'flow8';
  panel.setAttribute('aria-labelledby','flow-title');
  panel.innerHTML = `
    <header class="dialog-head"><h2 id="flow-title">FLOW 8 <span>USB MIDI</span></h2>
      <button data-close>Close</button></header>
    <div class="flow-connect">
      <select aria-label="FLOW 8 MIDI output"></select><button data-scan>Refresh</button>
      <button data-connect class="primary" disabled>Connect</button>
    </div>
    <p data-status role="status"></p>
    <nav aria-label="Mixer section"></nav>
    <div class="flow-parts" role="group" aria-label="Channel"></div>
    <div class="flow-scroll">
      <div class="flow-caption"><h3></h3><label><input type="checkbox"> Live faders</label></div>
      <div class="flow-grid"></div>
      <details><summary>Setup and control limits</summary>
        <p>Connect the rear USB data port to the computer. Select FLOW 8 MIDI OUT and connect. For guitar on 6R use input 5/6 here. In the standalone app, choose the FLOW 8 ASIO driver and your individual input in Audio → Audio setup. Use Recording mode for separate channels.</p>
        <p>Reduce monitoring volume before changing gain or routing. Adjust a slider to preview, then choose Send. Live faders send while dragging only after the first Send for each control. Switching channels never sends settings.</p>
        <p>USB MIDI does not report the mix. Labels show the last command from this panel. Units are estimates. Check the hardware or FLOW Mix for actual values. Use FLOW Mix for routing, stereo links, monitor tap points, snapshot storage and other settings outside the MIDI chart.</p>
      </details>
    </div>
    <footer>Last sent only · No hardware readback · Closing disconnects MIDI</footer>`;
  const confirm = document.createElement('dialog');
  confirm.id='flow-confirm';
  confirm.setAttribute('aria-labelledby','flow-warning');
  confirm.innerHTML=`<h3 id="flow-warning"></h3><p></p>
    <input aria-label="Type RESET" placeholder="Type RESET" hidden>
    <div><button data-cancel autofocus>Cancel</button><button data-accept>Confirm</button></div>`;
  document.body.append(panel,confirm);
  const find = <T extends HTMLElement = HTMLElement>(selector:string) => panel.querySelector<T>(selector)!;
  const port = find<HTMLSelectElement>('select');
  const refresh = find<HTMLButtonElement>('[data-scan]');
  const connect = find<HTMLButtonElement>('[data-connect]');
  const live = find<HTMLInputElement>('input');
  const status = find('[data-status]');
  const grid = find('.flow-grid');
  const parts = find('.flow-parts');
  const scroll = find('.flow-scroll');
  const accept = confirm.querySelector<HTMLButtonElement>('[data-accept]')!;
  const text = confirm.querySelector('input')!;
  const last = new Map<string,number>();
  const repaint = new Map<string,(value:number)=>void>();
  let connected = '';
  let group = 0, channel = 1;
  const key = (ch:number,cc:number) => ch+'/'+cc;
  const emit = (cmd:string, fields:object={}) => backend?.emitEvent('flow8',{cmd,...fields});

  function send(c:Control, value:number) {
    if (!connected || !panel.open) return;
    const snapshot = c.channel===16 && c.cc===-1;
    const reset = snapshot && value===16;
    const phantom = c.cc===12 && c.channel<=2;
    const apply = () => {
      if (connected && panel.open)
        emit('send',{channel:c.channel,cc:c.cc,value,confirmed:phantom||snapshot});
    };
    if (!phantom && !snapshot) { apply(); return; }
    confirm.querySelector('h3')!.textContent = reset?'Reset the mixer?':snapshot?'Recall snapshot '+value+'?':
      'Turn '+(value?'on':'off')+' 48 V on input '+c.channel+'?';
    confirm.querySelector('p')!.textContent = reset?
      'This sends the mixer reset command. Unsaved mix settings can be lost. Lower monitoring volume and type RESET.':
      snapshot?'This can replace levels, routing, FX and phantom settings. Check connected equipment and lower monitoring volume first.':
      'Mute the monitors and check that connected equipment supports phantom power before switching.';
    text.hidden=!reset;
    text.value='';
    accept.disabled=reset;
    text.oninput=()=>{accept.disabled=text.value!=='RESET';};
    accept.onclick=()=>{confirm.close();apply();};
    confirm.showModal();
  }
  confirm.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>confirm.close();

  function row(c:Control) {
    const item = document.createElement('div');
    item.className='flow-control';
    const id=key(c.channel,c.cc);
    const title = document.createElement('strong');
    title.textContent=c.title;
    title.title='MIDI channel '+c.channel+' · '+(c.cc===-1?'Program change':c.cc===-2?'Note 0':'CC '+c.cc);
    const sent=document.createElement('small');
    const area=document.createElement('div');
    area.className='flow-action';
    item.append(title,sent,area);
    let mark=(v:number)=>{sent.textContent='Sent '+display(c.kind,v);};
    const button=(label:string, action:()=>void)=>{
      const b=document.createElement('button');
      b.textContent=label;
      b.disabled=!connected;
      b.setAttribute('aria-label',c.title+' '+label);
      b.onclick=action;
      area.append(b);
      return b;
    };
    if (c.kind==='switch'||c.kind==='parameter') {
      for (const v of [0,127]) button(display(c.kind,v),()=>send(c,v));
    } else if (c.kind==='tap') {
      button('Tap tempo',()=>send(c,127));
    } else if (c.kind==='program') {
      const select=document.createElement('select');
      const snapshots=c.channel===16;
      select.setAttribute('aria-label',c.title);
      for(let i=1;i<=(snapshots?15:16);i++)
        select.add(new Option((snapshots?'Snapshot ':'Preset ')+i,String(i)));
      select.value=String(last.get(id)||1);
      area.append(select);
      button(snapshots?'Recall':'Load',()=>send(c,Number(select.value)));
      if (snapshots) button('Reset…',()=>send(c,16)).className='flow-danger';
    } else {
      const slider=document.createElement('input');
      const preview=document.createElement('output');
      slider.type='range';
      slider.min='0';
      slider.max=c.kind==='percent'?'100':'127';
      slider.value=String(last.get(id)??(['eq','pan'].includes(c.kind)?64:0));
      slider.setAttribute('aria-label',c.title);
      area.append(slider,preview);
      const apply=button('Send',()=>send(c,slider.valueAsNumber));
      apply.disabled=true;
      const show=()=>{
        preview.textContent=display(c.kind,slider.valueAsNumber);
        slider.setAttribute('aria-valuetext',preview.textContent);
        slider.title='MIDI '+slider.value;
      };
      slider.oninput=()=>{
        show();
        apply.disabled=!connected;
        if (live.checked && last.has(id)) send(c,slider.valueAsNumber);
      };
      mark=v=>{
        sent.textContent='Sent '+display(c.kind,v);
        if (slider.valueAsNumber===v) apply.disabled=true;
      };
      show();
    }
    if (last.has(id)) mark(last.get(id)!);
    else sent.textContent='Unknown';
    repaint.set(id,mark);
    return item;
  }

  function render() {
    const tab=groups[group];
    for (const [i,b] of Array.from(find('nav').children).entries())
      b.setAttribute('aria-pressed',String(group===i));
    parts.replaceChildren(...tab.names.map((label,i)=>{
      const b=document.createElement('button');
      b.textContent=label;
      b.setAttribute('aria-pressed',String(channel===tab.first+i));
      b.onclick=()=>{channel=tab.first+i;render();};
      return b;
    }));
    const name=tab.names[channel-tab.first];
    find('h3').textContent=group===0?'Input '+name:group===1?name+' bus':group===2?
      name+(channel===14?' · Reverb / modulation':' · Tap presets 1–12'):'Mixer snapshots';
    live.parentElement!.hidden=group===3;
    live.disabled=!connected;
    repaint.clear();
    grid.replaceChildren(...controls(channel).map(row));
    scroll.scrollTop=0;
  }
  groups.forEach((tab,i)=>{
    const b=document.createElement('button');
    b.textContent=tab.name;
    b.onclick=()=>{group=i;channel=tab.first;render();};
    find('nav').append(b);
  });
  function open() {
    if (panel.open || document.querySelector('dialog[open]')) return;
    last.clear();
    connected='';
    live.checked=false;
    port.replaceChildren(new Option('Select FLOW 8',''));
    connect.disabled=true;
    connect.textContent='Connect';
    status.textContent=backend?'Looking for FLOW 8…':'USB control requires the native app or VST3.';
    panel.showModal();
    render();
    emit('scan');
  }
  refresh.onclick=()=>emit('scan');
  connect.onclick=()=>{
    connect.disabled=true;
    if (connected) emit('disconnect');
    else if (port.value) emit('connect',{id:port.value});
  };
  find('[data-close]').onclick=()=>panel.close();
  panel.onclose=()=>{
    connected='';
    last.clear();
    live.checked=false;
    emit('disconnect');
  };
  document.getElementById('flow8-open')!.onclick=open;
  backend?.addEventListener('flow8Open',open);
  backend?.addEventListener('flow8Result',(reply:Result)=>{
    if (!panel.open) return;
    if ('devices' in reply) {
      if (confirm.open) confirm.close();
      if (connected!==reply.connected) { last.clear(); live.checked=false; }
      connected=reply.connected;
      port.replaceChildren(...reply.devices.map(d=>new Option(d.name,d.id)));
      if (!reply.devices.length) port.add(new Option('No FLOW 8 output',''));
      if (connected) port.value=connected;
      port.disabled=!!connected || !port.value;
      refresh.disabled=!!connected;
      connect.disabled=!port.value;
      connect.textContent=connected?'Disconnect':'Connect';
      status.textContent=reply.error || (connected?'Connected · Adjust a value, then Send.':
        port.value?'Connect to enable sending. No settings will be applied.':'Check the rear USB cable and driver, then refresh.');
      render();
      return;
    }
    if (!connected) return;
    const id=key(reply.channel,reply.cc);
    if (reply.cc===-1 && reply.channel===16) {
      last.clear();
      live.checked=false;
      render();
      status.textContent=reply.value===16?'Mixer reset sent.':'Snapshot '+reply.value+' recall sent.';
      return;
    }
    last.set(id,reply.value);
    if(reply.cc===-1) {
      last.delete(key(reply.channel,1));
      last.delete(key(reply.channel,2));
      render();
    }
    repaint.get(id)?.(reply.value);
    status.textContent='Sent to '+port.selectedOptions[0].text+' · MIDI channel '+reply.channel;
  });
}
