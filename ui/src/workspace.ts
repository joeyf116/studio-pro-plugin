import type { midi } from '@coderline/alphatab';
import './workspace.css';

const sidebar = document.getElementById('sidebar')!;
const panels = [...document.querySelectorAll<HTMLButtonElement>('#panels button')];
const focus = document.getElementById('focus')!;
const jump = document.getElementById('jump') as HTMLDialogElement;
const input = document.getElementById('jump-bar') as HTMLInputElement;
const sections = document.getElementById('jump-sections')!;
const position = document.getElementById('pos-bar') as HTMLButtonElement;

function showPanel(button: HTMLButtonElement) {
  for (const item of panels) {
    item.setAttribute('aria-pressed', String(item === button));
    document.getElementById(item.getAttribute('aria-controls')!)!.hidden = item !== button;
  }
  const mixing = button.getAttribute('aria-controls') === 'mixer-panel';
  const bank = document.getElementById('track-bank')!;
  document.getElementById(mixing ? 'mix-tracks' : 'score-tracks')!.append(bank);
  bank.dispatchEvent(new Event('bankview'));
  sidebar.scrollTop = 0;
}
for (const button of panels) button.addEventListener('click', () => showPanel(button));

export function updatePanels() {
  if (panels[1].getAttribute('aria-pressed') === 'true' &&
      !document.body.matches('.practice.has-score')) showPanel(panels[0]);
  if (!document.body.classList.contains('has-score')) setFocus(false);
}

export function setFocus(on: boolean) {
  document.body.classList.toggle('focused', on);
  focus.setAttribute('aria-pressed', String(on));
  focus.querySelector('span')!.textContent = on ? 'Exit focus' : 'Focus';
  focus.title = on ? 'Exit focus (Esc)' : 'Focus mode (Z)';
}
focus.addEventListener('click', () => setFocus(!document.body.classList.contains('focused')));

export function openJump(lookup: midi.MidiTickLookup | null, current: number, seek: (tick: number) => void) {
  if (!lookup?.masterBars.length || jump.open) return;
  const bars = lookup.masterBars;
  let max = 0;
  const links = document.createDocumentFragment();
  const go = (tick: number) => {
    jump.close();
    seek(tick);
    document.getElementById('viewport')!.focus({ preventScroll: true });
  };
  for (const { masterBar, start } of bars) {
    max = Math.max(max, masterBar.index + 1);
    const section = masterBar.section;
    const title = section?.text || section?.marker;
    if (!title) continue;
    const button = document.createElement('button');
    const number = document.createElement('span');
    number.textContent = 'Bar ' + (masterBar.index + 1);
    button.textContent = title;
    button.append(number);
    button.onclick = () => go(start);
    links.append(button);
  }
  sections.replaceChildren(links);
  input.max = String(max);
  input.value = String(Math.max(1, current + 1));
  input.oninput = () => input.setCustomValidity('');
  input.setCustomValidity('');
  jump.querySelector('form')!.onsubmit = e => {
    e.preventDefault();
    const match = bars.find(b => b.masterBar.index + 1 === input.valueAsNumber);
    if (match) go(match.start);
    else {
      input.setCustomValidity('This bar is skipped in the playback order.');
      input.reportValidity();
    }
  };
  jump.showModal();
  input.focus();
  input.select();
}
jump.querySelector('button')!.onclick = () => jump.close();
export function enableJump(enabled: boolean) {
  position.disabled = !enabled;
  if (!enabled && jump.open) jump.close();
}
