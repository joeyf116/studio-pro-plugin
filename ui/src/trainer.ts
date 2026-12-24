import './trainer.css';
import { advance, validPlan, workload, type Plan, type Round } from './trainerProgress';

type Bounds = { start: number; end: number };

interface Controls {
  bounds(): Bounds | null;
  restoreBounds(bounds?: Bounds | null): void;
  view: { mode: string; loopFromBar: number; loopToBar: number; loopEnabled: boolean; speed: number };
  setLoop(from: number, to: number): void;
  setSpeed(ratio: number): void;
  play(): void;
  stop(): void;
  seek(): void;
  sync(): void;
  barCount(): number;
  part(): number;
  select(index: number): void;
}

export type Section = { plan?: Plan; id?: string; queued?: number; note?: string; state?: string; best?: number; track?: number; bounds?: Bounds | null; name: string; from: number; to: number; speed: number };
type Stats = { seconds: number; loops: number; best: number };
const defaults: Plan = { start: 60, target: 100, step: 5, repeats: 3, expand: false };
const range = (from: number, to: number) => from === to ? 'Bar ' + from : 'Bars ' + from + '–' + to;

export class Trainer {
  private controls: Controls;
  private root = document.getElementById('trainer-slot')!;
  private key = '';
  private sections: Section[] = [];
  private stats: Stats = { seconds: 0, loops: 0, best: 0 };
  private round: Round | null = null;
  private plan = defaults;
  private initialEnd = 0;
  private quick = document.getElementById('quick-recall') as HTMLSelectElement;
  private from = 0;
  private lastCount?: number;
  private lastPlaying = 0;
  private lastSaved = 0;
  private selection = '';

  constructor(controls: Controls) {
    this.controls = controls;
    this.root.innerHTML = `
      <div id="training-hint" class="small muted">Choose a loop above or open a saved passage to train.</div>
      <form id="training-form">
        <div id="training-preview"></div>
        <progress hidden aria-label="Completed repetitions"></progress>
        <fieldset>
          <label>Start %<input type="number" name="start" min="25" max="150" step="5" required></label>
          <label>Target %<input type="number" name="target" min="25" max="150" step="5" required></label>
          <label>Increase %<input type="number" name="step" min="5" max="50" step="5" required></label>
          <label>Repetitions<input type="number" name="repeats" min="1" max="20" required></label>
          <label class="check"><input type="checkbox" name="expand"> Add a bar after target</label>
        </fieldset>
        <button class="primary" type="submit">Start training</button>
        <div role="status"></div>
      </form>
      <div class="training-stats" aria-label="Practice totals for this song"></div>
      <h2>Saved passages</h2>
      <form id="passage-form">
        <input name="passage" aria-label="Passage name" placeholder="Name this loop" maxlength="48" required>
        <button type="submit">Save</button>
      </form>
      <div class="passages"></div>
      <button type="button" data-publish-practice hidden>Publish tab and practices…</button>
      <div class="training-warning" role="status"></div>`;
    this.quick.onchange = () => {
      const id = this.quick.value;
      this.quick.selectedIndex = 0;
      if (id) this.recall(id);
    };
    this.find('fieldset').oninput = () => {
      this.status('');
      this.preview();
    };
    this.find('#training-form').addEventListener('submit', e => {
      e.preventDefault();
      if (this.round) {
        this.end('Training ended.');
        this.controls.stop();
      } else this.start();
    });
    this.find('#passage-form').addEventListener('submit', e => {
      e.preventDefault();
      const input = this.input('passage');
      const name = input.value.trim();
      const { loopFromBar: from, loopToBar: to, speed } = controls.view;
      if (!name || !from) return;
      const plan = this.readPlan();
      if (!validPlan(plan)) return this.status('Check training speeds and repetitions before saving.');
      this.last = Date.now().toString(36);
      this.active = { id:this.last, plan, name, from, to, speed, track:controls.part(), bounds:controls.bounds() };
      this.sections.unshift(this.active);
      input.value = '';
      this.renderSections();
      this.save();
    });
    this.writePlan();
    this.renderStats();
    this.refresh();
    window.addEventListener('pagehide', () => this.save());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.save();
    });
  }

  private find(selector: string) { return this.root.querySelector<HTMLElement>(selector)!; }
  private input(name: string) { return this.root.querySelector<HTMLInputElement>('[name=' + name + ']')!; }
  private status(text: string) { this.find('#training-form [role=status]').textContent = text; }

  load(songKey: string, restoring = false) {
    if (this.key && !restoring) this.save();
    this.key = songKey ? 'spt.trainer.' + songKey : '';
    this.stats = { seconds: 0, loops: 0, best: 0 };
    this.sections = [];
    this.days = {};
    this.last = "";
    this.active = undefined;
    this.lastCount = undefined;
    this.lastPlaying = 0;
    this.find('.training-warning').textContent = '';
    this.input('passage').value = '';
    this.end('');
    this.plan = defaults;
    try {
      const data = this.key && JSON.parse(localStorage.getItem(this.key) || 'null');
      if (data?.days) this.days = data.days;
      this.last = data?.last || '';
      if (data?.plan && validPlan(data.plan)) this.plan = data.plan;
      if (data?.stats && [data.stats.seconds, data.stats.loops, data.stats.best].every(n => Number.isFinite(n) && n >= 0))
        this.stats = data.stats;
      if (Array.isArray(data?.sections))
        this.sections = data.sections.filter((s: Section) => s && typeof s.name === 'string'
          && Number.isInteger(s.from) && Number.isInteger(s.to) && s.from > 0 && s.to >= s.from
          && s.to <= this.controls.barCount() && Number.isFinite(s.speed) && s.speed >= 0.25 && s.speed <= 1.5);
    } catch { /* Local preferences are optional. */ }
    this.sections.forEach((s,i)=>{s.id ||= 'old-'+i;});
    this.writePlan();
    this.renderSections();
    this.renderStats();
    this.refresh();
  }

  save() {
    if (!this.key) return;
    this.lastSaved = performance.now();
    try {
      localStorage.setItem(this.key, JSON.stringify({ days:this.days, last:this.last, plan: this.plan, sections: this.sections, stats: this.stats }));
    } catch { this.find('.training-warning').textContent = 'Changes will only last for this session.'; }
  }

  private writePlan() {
    for (const key of ['start', 'target', 'step', 'repeats'] as const) this.input(key).value = String(this.plan[key]);
    this.input('expand').checked = this.plan.expand;
  }

  private days: Record<string,number> = {};
  private last = '';
  private active?: Section;

  importPassages(passages:Section[],tracks:number) {
    if(!passages.length)return;
    for(const s of passages){
      if(s.to>this.controls.barCount() || (s.track??0)>=tracks)continue;
      if(this.sections.some(p=>p.name===s.name && p.from===s.from && p.to===s.to && p.track===s.track && p.speed===s.speed && JSON.stringify(p.plan)===JSON.stringify(s.plan) && JSON.stringify(p.bounds??null)===JSON.stringify(s.bounds??null))) continue;
      this.sections.push({...s,id:crypto.randomUUID()});
    }
    this.renderSections();
    this.save();
  }

  recall(id: string) {
    const s = this.sections.find(section => section.id === id);
    if (!s) return;
    this.end('');
    if (s.plan && validPlan(s.plan)) {
      this.plan = s.plan;
      this.writePlan();
    }
    this.active = s;
    this.last = id;
    if (s.track !== undefined && this.controls.part() !== s.track) this.controls.select(s.track);
    this.controls.setLoop(s.from, s.to);
    this.controls.restoreBounds(s.bounds);
    this.controls.setSpeed(s.speed);
    this.controls.sync();
    this.controls.seek();
    this.refresh();
    this.save();
  }

  publish?:()=>void;
  private renderSections() {
    const publish=this.find('[data-publish-practice]') as HTMLButtonElement;
    publish.hidden=!this.publish||!this.sections.length;
    publish.onclick=()=>this.publish?.();
    this.quick.parentElement!.hidden = !this.sections.length;
    this.quick.replaceChildren(new Option('Open a passage…', ''), ...this.sections.map(s =>
      new Option(s.name + ' · ' + range(s.from, s.to), s.id)));

    this.find('.passages').replaceChildren(...this.sections.map(s => {
      const row = document.createElement('div');
      const recall = document.createElement('button');
      const detail = document.createElement('small');
      detail.textContent = (s.bounds ? 'A–B · ' : '') + range(s.from, s.to) + ' · ' + Math.round(s.speed * 100) + '%';
      if (s.plan && validPlan(s.plan))
        detail.textContent += ' · Train ' + s.plan.start + '–' + s.plan.target + '%';
      recall.textContent = s.name;
      recall.append(detail);
      recall.onclick = () => this.recall(s.id!);
      const more = document.createElement('details');
      more.innerHTML = '<summary>Edit passage &amp; notes</summary><select aria-label="Progress"><option>Learning</option><option>Improving</option><option>Comfortable</option></select><textarea maxlength="500" placeholder="What to work on" aria-label="Practice notes"></textarea>';
      const rename = document.createElement('input');
      rename.value = s.name;
      rename.maxLength = 48;
      rename.setAttribute('aria-label', 'Rename passage');
      rename.onchange = () => {
        s.name = rename.value.trim() || s.name;
        rename.value = s.name;
        recall.replaceChildren(s.name, detail);
        remove.setAttribute('aria-label', 'Remove ' + s.name);
        const option = Array.from(this.quick.options).find(o => o.value === s.id);
        if (option) option.text = s.name + ' · ' + range(s.from, s.to);
        this.save();
      };
      const update = document.createElement('button');
      update.textContent = 'Use current trainer settings';
      update.onclick = () => {
        const plan = this.readPlan();
        if (!validPlan(plan)) return this.status('Check training speeds and repetitions before saving.');
        s.plan = plan;
        this.save();
        this.renderSections();
        const rowIndex = this.sections.indexOf(s);
        const editor = this.root.querySelectorAll('details')[rowIndex];
        editor.open = true;
        const saved = editor.querySelector('button')!;
        saved.focus();
        const message = document.createElement('div');
        message.setAttribute('role', 'status');
        saved.after(message);
        message.textContent = 'Plan saved at ' + plan.start + '–' + plan.target + '%.';

      };
      const nameLabel = document.createElement('label');
      nameLabel.textContent = 'Passage name';
      nameLabel.append(rename);
      more.prepend(nameLabel, update);
      const state = more.querySelector('select')!;
      const notes = more.querySelector('textarea')!;
      state.value = s.state || 'Learning';
      notes.value = s.note || '';
      state.onchange = () => {s.state = state.value; this.save();};
      notes.oninput = () => {s.note = notes.value; this.save();};
      const queue = document.createElement('button');
      queue.title = 'Toggle practice queue';
      queue.textContent = s.queued ? 'Queued' : '+ Queue';
      queue.setAttribute('aria-pressed',String(!!s.queued));
      queue.onclick = () => {
        s.queued = s.queued ? 0 : Date.now();
        queue.textContent = s.queued ? 'Queued' : '+ Queue';
        queue.setAttribute('aria-pressed',String(!!s.queued));
        this.save();
      };
      if (document.body.classList.contains('app')) more.append(queue);
      if (s.best) detail.textContent += ' · Best '+s.best+'%';
      const remove = document.createElement('button');
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + s.name);
      remove.title = 'Remove saved passage';
      remove.onclick = () => {
        if (remove.textContent === '×') {
          remove.textContent = 'Delete?';
          remove.onblur = () => { remove.textContent = '×'; };
          return;
        }
        if (this.active === s) this.active = undefined;
        if (this.last === s.id) this.last = '';
        this.sections = this.sections.filter(section => section !== s);
        this.refresh();
        this.renderSections();
        this.save();
      };
      row.append(recall, remove, more);
      return row;
    }));
  }

  private renderStats() {
    const { seconds, loops, best } = this.stats;
    const clock = Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
    this.find('.training-stats').hidden = seconds < 1 && !loops;
    this.find('.training-stats').textContent = clock + ' played · ' + loops + (loops === 1 ? ' loop' : ' loops')
      + (best ? ' · Best ' + best + '%' : '');
  }

  private refresh() {
    const { loopFromBar: from, loopToBar: to, loopEnabled } = this.controls.view;
    this.selection = [from, to, loopEnabled].join('/');
    this.find('#training-hint').hidden = !!from;
    this.find('#training-form').hidden = !from;
    if (!this.round) this.preview();
    this.find('#passage-form').hidden = !from;
    this.find('h2').hidden = !from && !this.sections.length;
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('form button')) button.disabled = !from;
  }

  private readPlan(): Plan {
    return {
      start: this.input('start').valueAsNumber, target: this.input('target').valueAsNumber,
      step: this.input('step').valueAsNumber, repeats: this.input('repeats').valueAsNumber,
      expand: this.input('expand').checked,
    };
  }

  private preview() {
    const plan = this.readPlan();
    const preview = this.find('#training-preview');
    const end = this.controls.view.loopToBar;
    if (!validPlan(plan) || !end) {
      preview.textContent = 'Check speeds and repetitions. Target must be at least the start speed.';
      return;
    }
    const { total } = workload(plan, end, this.controls.barCount());
    preview.textContent = total + (total === 1 ? ' repetition' : ' repetitions')
      + (plan.expand ? ' · through bar ' + this.controls.barCount() : ' · ' + range(this.controls.view.loopFromBar, end));
  }

  private start() {
    const plan = this.readPlan();
    if (!validPlan(plan)) return this.status('Choose a target at or above the start speed.');
    const c = this.controls;
    const { loopFromBar: from, loopToBar: end } = c.view;
    if (!from || end > c.barCount()) return;
    this.plan = plan;
    this.save();
    const bounds = c.bounds();
    c.setLoop(from, end);
    c.restoreBounds(bounds);
    c.setSpeed(plan.start / 100);
    c.sync();
    c.seek();
    this.initialEnd = end;
    this.from = from;
    this.round = { speed: plan.start, done: 0, end };
    this.root.querySelector('fieldset')!.disabled = true;
    this.find('#training-form button').textContent = 'End training';
    this.progress();
    c.play();
  }

  progressText() {
    return this.round ? this.round.speed+'% · '+(this.round.done+1)+' / '+this.plan.repeats : Math.round(this.controls.view.speed*100)+'%';
  }

  private progress() {
    if (!this.round) return;
    const { total, completed } = workload(this.plan, this.initialEnd, this.controls.barCount(), this.round);
    const meter = this.root.querySelector('progress')!;
    meter.hidden = false;
    meter.max = total;
    meter.value = completed;
    this.find('#training-preview').textContent = completed + ' of ' + total + ' complete · ' + range(this.from, this.round.end);
    this.status(this.round.speed + '% · Repeat ' + (this.round.done + 1) + ' of ' + this.plan.repeats);
  }

  private end(message: string) {
    this.round = null;
    this.find('progress').hidden = true;
    this.preview();
    this.root.querySelector('fieldset')!.disabled = false;
    this.find('#training-form button').textContent = 'Start training';
    this.status(message);
  }

  resetPass() {
    if (this.round) this.end('Training ended after repositioning.');
  }

  tick(t: { pPlaying?: boolean; pCount?: number; pLoopCount?: number; pResting?: boolean }) {
    if (!this.key) return;
    const c = this.controls;
    const v = c.view;
    const count = t.pLoopCount ?? 0;
    const wraps = Math.max(0, count - (this.lastCount ?? count));
    this.lastCount = count;
    if (this.selection !== [v.loopFromBar, v.loopToBar, v.loopEnabled].join('/')) this.refresh();
    if (this.round && (v.mode !== 'practice' || !v.loopEnabled || v.loopFromBar !== this.from
        || v.loopToBar !== this.round.end || Math.round(v.speed * 100) !== this.round.speed))
      this.end('Training ended after a manual change.');

    const now = performance.now();
    if (!t.pPlaying || v.mode !== 'practice' || (t.pCount ?? 0) > 0) {
      if (this.lastPlaying) this.save();
      this.lastPlaying = 0;
      return;
    }
    const before = Math.floor(this.stats.seconds);
    if (this.lastPlaying && !t.pResting) {
      const elapsed = Math.min(now - this.lastPlaying, 500) / 1000;
      this.stats.seconds += elapsed;
      const day = new Date().toDateString();
      this.days[day] = (this.days[day] || 0) + elapsed;
    }
    this.lastPlaying = t.pResting ? 0 : now;
    if (wraps) {
      this.stats.loops += wraps;
      if (this.round) {
        this.stats.best = Math.max(this.stats.best, this.round.speed);
        const active = this.active;
        if (active && active.from===this.from && active.to===this.round.end
            && (active.track===undefined || active.track===c.part())
            && JSON.stringify(active.bounds??null)===JSON.stringify(c.bounds())) {
          active.best = Math.max(active.best||0,this.round.speed);
        }
        if (active && active.best) {
          const index = this.sections.indexOf(active);
          const label = this.root.querySelectorAll('.passages small')[index];
          if (label) label.textContent = (label.textContent||'').split(' · Best')[0] + ' · Best ' + active.best + '%';
        }
        const next = advance(this.plan, this.round, wraps, c.barCount());
        if (next) {
          if (next.end !== this.round.end) {
            c.setLoop(this.from, next.end);
            c.sync();
          }
          if (next.speed !== this.round.speed) c.setSpeed(next.speed / 100);
          this.round = next;
          this.progress();
        } else {
          this.end('Target completed at ' + this.plan.target + '%.');
          c.stop();
        }
      }
    }
    if (wraps && !this.round) this.save();
    if (wraps || Math.floor(this.stats.seconds) !== before) this.renderStats();
    if (now - this.lastSaved >= 5000) this.save();
  }
}
