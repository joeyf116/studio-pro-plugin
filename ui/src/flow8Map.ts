// Behringer FLOW 8 Quick Start Guide, MIDI implementation, pages 44–45.
// MIDI channels are one-based. Negative CC numbers are internal operation tags.
export const groups = [
  { name: 'Inputs', first: 1, names: ['1', '2', '3', '4', '5/6', '7/8', 'USB/BT'] },
  { name: 'Outputs', first: 8, names: ['Main', 'Mon 1', 'Mon 2', 'FX 1', 'FX 2'] },
  { name: 'Effects', first: 14, names: ['FX 1', 'FX 2'] },
  { name: 'Snapshots', first: 16, names: [] },
];

export type Control = {
  channel: number;
  cc: number;
  title: string;
  kind: 'level' | 'eq' | 'pan' | 'gain' | 'cut' | 'percent' | 'limit' | 'switch' | 'parameter' | 'program' | 'tap';
};
export function controls(channel: number) {
  const list: Control[] = [];
  const add = (cc: number, title: string, kind: Control['kind'], ch = channel) =>
    list.push({ channel: ch, cc, title, kind });
  if (channel >= 1 && channel <= 7) {
    add(7, 'Main level', 'level');
    add(10, channel <= 4 ? 'Pan' : 'Balance', 'pan');
    add(5, 'Mute', 'switch');
    add(6, 'Solo', 'switch');
    if (channel !== 7) {
      add(8, 'Input gain', 'gain');
      add(9, 'Low cut', 'cut');
      add(11, 'Compressor', 'percent');
      if (channel <= 2) add(12, '48 V phantom', 'switch');
    }
    ['Mon 1', 'Mon 2', 'FX 1', 'FX 2'].forEach((name,i) => add(14+i,name+' send','level'));
    ['Low', 'Low mid', 'High mid', 'High'].forEach((name,i) => add(1+i,name+' EQ','eq'));
  } else if (channel >= 8 && channel <= 12) {
    add(7, 'Bus level', 'level');
    if (channel === 8) add(10, 'Balance', 'pan');
    if (channel <= 10) {
      add(8, 'Limiter', 'limit');
      ['62 Hz','125 Hz','250 Hz','500 Hz','1 kHz','2 kHz','4 kHz','8 kHz','16 kHz']
        .forEach((name,i) => add(11+i,name,'eq'));
    }
  } else if (channel === 14 || channel === 15) {
    add(-1, 'Effect preset', 'program');
    add(7, 'Return level', 'level', channel-3);
    add(1, 'Parameter 1', 'percent');
    add(2, 'Parameter 2', 'parameter');
    if (channel === 15) add(-2, 'Delay tempo', 'tap', 16);
    add(1, 'Mute both FX', 'switch', 16);
  } else if (channel === 16) add(-1, 'Recall snapshot', 'program');
  return list;
}
export function display(kind: Control['kind'], v: number) {
  const bipolar = (v-64)/(v<64?64:63);
  const db = (n: number) => (n>0?'+':'') + n.toFixed(1) + ' dB';
  switch (kind) {
    case 'level': return v===0 ? 'Off' : db(-70+80*(v-1)/126);
    case 'gain': return db(-20+80*v/127);
    case 'limit': return db(-30+30*v/127);
    case 'cut': return Math.round(20+580*v/127)+' Hz';
    case 'eq': return db(15*bipolar);
    case 'pan': return v===64?'Center':(v<64?'L ':'R ')+Math.round(100*Math.abs(bipolar))+'%';
    case 'percent': return v+'%';
    case 'switch': return v?'On':'Off';
    case 'parameter': return v?'B':'A';
    case 'program': return '#'+v;
    case 'tap': return 'Tap';
  }
}
