type InterfaceState = {
  name:string; model?:string; quantum:boolean; rate?:number; buffer?:number;
  input?:string; output?:string; channel?:number; routing?:boolean; control?:boolean; error?:string;
};

export function setupInterface() {
  const backend=window.__JUCE__?.backend;
  if(!backend) return;
  const panel=document.querySelector<HTMLElement>('#interface-panel')!;
  const get=(selector:string)=>panel.querySelector<HTMLElement>(selector)!;
  const flow=document.querySelector<HTMLElement>('#flow8-section')!;
  const status=get('[role=status]');
  for(const button of panel.querySelectorAll<HTMLButtonElement>('[data-command]')) {
    button.onclick=()=>{
      if(button.getAttribute('aria-pressed')==='true') return;
      backend.emitEvent('audioInterface',button.dataset.command);
    };
  }
  backend.addEventListener('audioInterfaceResult',(device:InterfaceState)=>{
    panel.hidden=false;
    flow.hidden=!/flow/i.test(device.name);
    get('[data-device]').textContent=device.model || device.name;
    const format=[device.model && device.name,device.rate && device.rate/1000+' kHz',
      device.buffer && device.buffer+' samples'].filter(Boolean);
    get('[data-format]').textContent=format.join(' · ');
    get('[data-format]').hidden=!format.length;
    get('[data-route]').hidden=!device.routing;
    for(const ch of [1,2]) {
      const button=get('[data-command=input'+ch+']');
      button.setAttribute('aria-pressed',String(device.channel===ch));
      button.title='Use only input '+ch+' and main outputs 1 + 2';
    }
    get('[data-channels]').hidden=!device.input;
    get('[data-channels]').textContent='In · '+device.input+'\nOut · '+device.output;
    get('[data-command=control]').hidden=!device.control;
    get('[data-guide]').hidden=!device.quantum;
    get('[data-guide]').textContent=device.routing
      ? 'Select one input for main 1 + 2. Use Universal Control for gain and direct monitoring.'
      : 'For guitar, select Quantum ES ASIO on Windows. Use input 1 and main outputs 1 + 2.';
    status.textContent=device.error || '';
    status.hidden=!device.error;
  });
}
