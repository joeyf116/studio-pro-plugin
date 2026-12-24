// The playable two-bar loop. Plucked strings are synthesized in the browser.
{
  // [string (1 = high E), fret, length in sixteenths, bend up a whole step]
  const notes = [
    [1, 5, 1], [1, 8, 1], [1, 5, 1], [2, 8, 1], [2, 5, 1], [3, 7, 1], [2, 5, 1], [2, 8, 1], [1, 5, 2], [1, 8, 2, true], [1, 5, 4],
    [2, 8, 2, true], [2, 5, 1], [3, 7, 1], [3, 5, 1], [3, 7, 1], [2, 5, 1], [3, 7, 1], [3, 5, 1], [4, 7, 1], [4, 5, 2], [4, 7, 4],
  ];
  const open = [64, 59, 55, 50, 45, 40];
  const bpm = 112, steps = 32, left = 46, cell = 30.5, top = 46, gap = 26;
  const x = (step) => left + 14 + step * cell;
  const y = (string) => top + (string - 1) * gap;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.getElementById('tab');
  const add = (tag, attrs, text) => {
    const node = document.createElementNS(ns, tag);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    if (text !== undefined) node.textContent = text;
    svg.append(node);
    return node;
  };

  for (let s = 1; s <= 6; s++) add('line', { class: 'string', x1: left, x2: 1036, y1: y(s), y2: y(s) });
  for (const px of [left, x(16) - 16, 1036]) add('line', { class: 'barline', x1: px, x2: px, y1: y(1), y2: y(6) });
  [...'EBGDAE'].forEach((name, i) => add('text', { class: 'small', x: 22, y: y(i + 1) + 5 }, name));
  const head = add('rect', { id: 'head', x: x(0) - 2, y: top - 18, width: 4, height: gap * 5 + 36, rx: 2 });
  let at = 0;
  for (const note of notes) {
    const [string, fret, length, bend] = note;
    note.step = at;
    add('rect', { class: 'gap', x: x(at) - 9, y: y(string) - 10, width: 18, height: 20 });
    note.text = add('text', { x: x(at), y: y(string) + 6 }, fret);
    if (bend) {
      add('path', { class: 'bend', d: `M${x(at) + 10} ${y(string)}q18 0 18 ${top - 14 - y(string)}m-4 6l4 -7l4 7` });
      add('text', { class: 'small', x: x(at) + 28, y: top - 20 }, 'full');
    }
    at += length;
  }

  const play = document.getElementById('play'), tempo = document.getElementById('tempo');
  const scroller = svg.parentElement;
  let audio, out, timer, frame, speed = 0.6;
  let originStep = 0, originTime = 0, next = 0; // position = originStep at originTime
  let sounding = [];
  const buffers = {};
  const stepTime = () => 60 / bpm / 4 / speed;
  const position = () => originStep + Math.max(0, audio.currentTime - originTime) / stepTime();

  // Karplus-Strong plucked string.
  function pluck(midi) {
    if (buffers[midi]) return buffers[midi];
    const rate = audio.sampleRate, period = rate / (440 * 2 ** ((midi - 69) / 12)) - 0.5;
    const size = Math.floor(period), part = period - size;
    const buffer = audio.createBuffer(1, rate * 2, rate), data = buffer.getChannelData(0);
    let low = 0;
    for (let i = 0; i <= size + 1; i++) data[i] = low += (Math.random() * 2 - 1 - low) * 0.55;
    const read = (i) => data[i - size] * (1 - part) + data[i - size - 1] * part;
    for (let i = size + 2; i < data.length; i++) data[i] = 0.997 * 0.5 * (read(i) + read(Math.max(i - 1, size + 1)));
    return buffers[midi] = buffer;
  }

  function sound([string, fret, length, bend], when) {
    const source = audio.createBufferSource(), gain = audio.createGain();
    const end = when + length * stepTime();
    source.buffer = pluck(open[string - 1] + fret);
    if (bend) {
      source.playbackRate.setValueAtTime(1, when + 0.04);
      source.playbackRate.linearRampToValueAtTime(2 ** (2 / 12), when + Math.min(0.22, length * stepTime() * 0.6));
    }
    gain.gain.setValueAtTime(0.5, when);
    gain.gain.setValueAtTime(0.5, Math.max(when, end - 0.03));
    gain.gain.linearRampToValueAtTime(0, end + 0.02);
    source.connect(gain).connect(out);
    source.start(when);
    source.stop(end + 0.05);
    sounding.push(source);
    source.onended = () => { sounding = sounding.filter((s) => s !== source); };
  }

  function schedule() {
    for (;;) {
      const note = notes[next % notes.length];
      const when = originTime + (Math.floor(next / notes.length) * steps + note.step - originStep) * stepTime();
      if (when > audio.currentTime + 0.15) return;
      if (when >= audio.currentTime - 0.02) sound(note, Math.max(when, audio.currentTime));
      next++;
    }
  }

  function draw() {
    const now = position() % steps;
    head.setAttribute('x', x(now) - 2);
    for (const note of notes) note.text.classList.toggle('on', now >= note.step && now < note.step + note[2]);
    if (scroller.scrollWidth > scroller.clientWidth)
      scroller.scrollLeft = x(now) / 1040 * scroller.scrollWidth - scroller.clientWidth / 2;
    frame = requestAnimationFrame(draw);
  }

  function stop() {
    clearInterval(timer);
    cancelAnimationFrame(frame);
    sounding.forEach((s) => s.stop());
    timer = 0;
    play.textContent = 'Play';
  }

  play.addEventListener('click', async () => {
    if (timer) return stop();
    if (!audio) {
      audio = new AudioContext();
      out = audio.createDynamicsCompressor();
      out.connect(audio.destination);
    }
    timer = -1; // a second click while the audio starts means stop
    play.textContent = 'Stop';
    await audio.resume();
    if (timer !== -1) return;
    originStep = next = 0;
    originTime = audio.currentTime + 0.1;
    schedule();
    timer = setInterval(schedule, 40);
    draw();
  });

  document.getElementById('speeds').addEventListener('change', (event) => {
    // Keep the playhead where it is and carry on from there at the new speed.
    if (timer > 0) {
      const here = position();
      originStep = here;
      originTime = Math.max(originTime, audio.currentTime);
    }
    speed = Number(event.target.value);
    tempo.textContent = Math.round(bpm * speed) + ' bpm';
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && timer) stop(); });
}
