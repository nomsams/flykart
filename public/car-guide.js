// Widgets for car-guide.html. The brain is the car's real one (car-guide-brain.js) with the same neuron update as src/core.ts.
// The little rooms are a simplified stand-in for the simulator: they are for understanding, not for measuring.
(() => {
  "use strict";
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const BRAIN = window.CAR_BRAIN;
  const NAMES = ["flag direction", "flag size", "view 1 (far left)", "view 2", "view 3", "view 4 (just left)", "view 5 (ahead)", "view 6 (just right)", "view 7", "view 8", "view 9 (far right)", "own speed", "last steering", "last pedal", "floor type", "most open way", "wanted speed", "sonar closeness", "sonar echo"];

  // ---------------------------------------------------------------- the brain
  class Brain {
    constructor() { this.cut = new Set(); this.gain = new Array(BRAIN.inputs).fill(1); this.outGain = [1, 1, 1, 1]; this.reset(); }
    reset() { this.v = new Float64Array(BRAIN.hidden); this.s = new Uint8Array(BRAIN.hidden); this.o = [0, 0, 0, 0]; }
    step(inputs) {
      const H = BRAIN.hidden, I = BRAIN.inputs, active = [], next = new Uint8Array(H);
      for (let n = 0; n < H; n += 1) if (this.s[n] && !this.cut.has(n)) active.push(n);
      for (let n = 0; n < H; n += 1) {
        let current = BRAIN.bias[n];
        for (let i = 0; i < I; i += 1) current += BRAIN.input[n * I + i] * inputs[i] * this.gain[i];
        for (const m of active) current += BRAIN.recurrent[n * H + m];
        const v = this.v[n] * 0.86 + current * 0.22;
        next[n] = v > 0.42 && !this.cut.has(n) ? 1 : 0;
        this.v[n] = next[n] ? 0 : v;
      }
      this.s = next;
      for (let o = 0; o < 4; o += 1) {
        let sum = 0; for (let n = 0; n < H; n += 1) if (next[n]) sum += BRAIN.output[o * H + n];
        this.o[o] = this.o[o] * 0.72 + Math.tanh(sum * this.outGain[o]) * 0.28;
      }
      const drive = this.o[1] - this.o[2], reverse = clamp((this.o[3] - 0.25) / 0.75, 0, 1);
      return { steer: this.o[0], throttle: reverse > 0 ? 0 : clamp(drive, 0, 1), brake: clamp(-drive, 0, 1), reverse };
    }
  }

  // ---------------------------------------------------------------- a small room (1 px = 1.1 cm)
  const W = 420, H = 300;
  const SECTORS = 9, SPAN = (50 * Math.PI) / 180, ANGLES = Array.from({ length: SECTORS }, (_, k) => -SPAN + ((k + 0.5) / SECTORS) * 2 * SPAN);
  function makeRoom(seed, count = 11) {
    const r = rng(seed), things = [];
    for (let tries = 0; things.length < count && tries < 200; tries += 1) {
      const t = { x: 30 + r() * (W - 60), y: 30 + r() * (H - 60), r: r() < 0.4 ? 5 + r() * 3 : 11 + r() * 13, tone: Math.floor(r() * 4) };
      if (Math.hypot(t.x - 50, t.y - 150) > t.r + 45 && things.every((o) => Math.hypot(o.x - t.x, o.y - t.y) > o.r + t.r + 26)) things.push(t);
    }
    let flag = { x: W - 50, y: 60 };
    for (let tries = 0; tries < 100; tries += 1) {
      const f = { x: 160 + r() * (W - 190), y: 30 + r() * (H - 60) };
      if (things.every((o) => Math.hypot(o.x - f.x, o.y - f.y) > o.r + 20)) { flag = f; break; }
    }
    return { things, flag };
  }
  /** Distance from (x, y) along `a` to the first thing or wall, and what it hit. */
  function ray(room, x, y, a, max = 400) {
    const dx = Math.cos(a), dy = Math.sin(a);
    let best = max, tone = -1;
    for (const o of room.things) {
      const ox = o.x - x, oy = o.y - y, along = ox * dx + oy * dy, off = ox * ox + oy * oy - along * along;
      if (along > 0 && off < o.r * o.r) { const d = along - Math.sqrt(o.r * o.r - off); if (d >= 0 && d < best) { best = d; tone = o.tone; } }
    }
    for (const [d, side] of [[dx > 0 ? (W - x) / dx : dx < 0 ? -x / dx : max, dx > 0 ? 4 : 5], [dy > 0 ? (H - y) / dy : dy < 0 ? -y / dy : max, dy > 0 ? 6 : 7]]) if (d >= 0 && d < best) { best = d; tone = side; }
    return { d: best, tone };
  }
  /** A sonar: sound bounces away from slanted flat walls, so a wall only answers when the car faces it fairly squarely. */
  function ping(room, x, y, h) {
    let best = 400;
    for (const o of room.things) { const d = Math.hypot(o.x - x, o.y - y); if (d - o.r < best && Math.abs(wrap(Math.atan2(o.y - y, o.x - x) - h)) < 0.2 + Math.atan(o.r / Math.max(1, d))) best = d - o.r; }
    for (const [d, normal] of [[W - x, 0], [H - y, Math.PI / 2], [x, Math.PI], [y, -Math.PI / 2]]) if (d < best && Math.abs(wrap(normal - h)) < 0.35) best = d;
    return Math.max(0, best);
  }
  const free = (room, x, y, rad) => x > rad && y > rad && x < W - rad && y < H - rad && room.things.every((o) => Math.hypot(o.x - x, o.y - y) > o.r + rad);

  class Car {
    constructor(room, brain) { this.room = room; this.brain = brain; this.options = { sonar: true, memory: true, delay: 0 }; this.reset(); }
    reset(pose) {
      Object.assign(this, pose || { x: 45, y: 150, h: 0 });
      this.wl = 0; this.wr = 0; this.pressed = 0; this.last = { steer: 0, drive: 0 }; this.flagAge = 1e9; this.flagBearing = 0; this.backing = 0; this.queue = []; this.trail = []; this.hits = 0; this.touching = false; this.reached = false; this.ticks = 0; this.sensors = new Array(19).fill(0); this.brain.reset();
    }
    sense() {
      const s = this.sensors, room = this.room, nose = { x: this.x + Math.cos(this.h) * 11, y: this.y + Math.sin(this.h) * 11 };
      for (let k = 0; k < SECTORS; k += 1) {
        let near = 400; for (const off of [-0.07, 0, 0.07]) near = Math.min(near, ray(room, this.x, this.y, this.h + ANGLES[k] + off).d);
        s[2 + k] = clamp(1 - near / 220, 0, 1);
      }
      const dx = room.flag.x - this.x, dy = room.flag.y - this.y, dist = Math.hypot(dx, dy), bearing = wrap(Math.atan2(dy, dx) - this.h);
      const seen = Math.abs(bearing) < 0.9 && ray(room, this.x, this.y, this.h + bearing).d > dist - 6;
      if (seen) { this.flagAge = 0; this.flagBearing = bearing; this.flagTurnFrom = this.h; } else this.flagAge += 1;
      const remembered = !seen && this.options.memory && this.flagAge < 60;
      s[0] = seen ? clamp(bearing / Math.PI, -1, 1) : remembered ? clamp(wrap(this.flagBearing - (this.h - this.flagTurnFrom)) / Math.PI, -1, 1) : 0;
      s[1] = seen || remembered ? clamp(21 / Math.max(1, dist), 0.05, 1) : 0;
      const v = (this.wl + this.wr) / 2;
      s[11] = clamp(v / 30, -1, 1); s[12] = clamp(this.last.steer, -1, 1); s[13] = clamp(this.last.drive, -1, 1); s[14] = 0.45;
      let best = 0, cost = 1e9;
      for (let k = 0; k < SECTORS; k += 1) {
        const blocked = Math.max(s[2 + k], k > 0 ? 0.7 * s[1 + k] : 0, k < 8 ? 0.7 * s[3 + k] : 0);
        const c = (1.6 * Math.abs(wrap(ANGLES[k] - s[0] * Math.PI))) / Math.PI + 2.4 * Math.pow(Math.max(0, blocked), 1.5) + (s[2 + k] > 0.85 ? 3 : 0);
        if (c < cost) { cost = c; best = ANGLES[k]; }
      }
      s[15] = clamp(best / SPAN, -1, 1);
      const front = Math.max(s[5], s[6], s[7]);
      s[16] = clamp((84 * (1 - 0.88 * Math.pow(front, 1.1)) * (1 - 0.45 * Math.min(1, Math.abs(best) / 0.5))) / 90, 0, 1);
      const echo = ping(room, nose.x, nose.y, this.h);
      s[17] = this.options.sonar && echo < 360 ? clamp(1 - echo / 200, 0, 1) : 0; s[18] = this.options.sonar && echo < 360 ? 1 : 0;
      return s;
    }
    step() {
      this.ticks += 1;
      const s = this.sense();
      let a = this.brain.step(s);
      // The back-out reflex: standing against something, it reverses for most of a second.
      if (this.backing > 0) { this.backing -= 1; a = { steer: this.backSteer, throttle: 0, brake: 0, reverse: 0.8 }; }
      else if (this.pressed > 8 || (Math.abs((this.wl + this.wr) / 2) < 4 && Math.max(s[5], s[6], s[7]) > 0.92 && this.ticks > 20)) { this.pressed = 0; this.backing = 24; this.backSteer = -Math.sign(s[15] || 1); }
      this.last = { steer: a.steer, drive: a.throttle - a.brake };
      this.queue.push(a);
      const d = this.queue.length > this.options.delay ? this.queue.shift() : { steer: 0, throttle: 0, brake: 0, reverse: 0 };
      const drive = (d.throttle - d.reverse) * (1 - d.brake), turn = d.steer * 0.55 * drive;
      const keep = d.brake > 0.5 ? 0.6 : Math.exp(-(1 / 30) / 0.16);
      this.wl += (clamp(drive + turn, -1, 1) * 30 - this.wl) * (1 - keep); this.wr += (clamp(drive - turn, -1, 1) * 30 - this.wr) * (1 - keep);
      const v = (this.wl + this.wr) / 2, yaw = ((this.wl - this.wr) / 13) * 0.72, h1 = this.h + yaw / 30;
      const nx = this.x + (Math.cos(h1) * v) / 30, ny = this.y + (Math.sin(h1) * v) / 30;
      const fits = (x, y, h) => [-4, 0, 4].every((off) => free(this.room, x + Math.cos(h) * off, y + Math.sin(h) * off, 7.7));
      if (fits(nx, ny, h1)) { this.x = nx; this.y = ny; this.h = h1; this.touching = false; this.pressed = 0; }
      else { this.pressed += 1; if (!this.touching) this.hits += 1; this.touching = true; if (fits(this.x, this.y, h1)) this.h = h1; this.wl *= 0.5; this.wr *= 0.5; }
      if (this.ticks % 4 === 0) { this.trail.push([this.x, this.y]); if (this.trail.length > 220) this.trail.shift(); }
      if (Math.hypot(this.room.flag.x - this.x, this.room.flag.y - this.y) < 22) this.reached = true;
      return d;
    }
  }

  function drawRoom(ctx, room, car, scale, extras = {}) {
    ctx.save(); ctx.scale(scale, scale); ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = css("--bg"); ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = css("--line"); ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, W - 3, H - 3);
    const tones = [css("--teal"), css("--amber"), css("--meh"), css("--body-fill")];
    for (const o of room.things) { ctx.fillStyle = tones[o.tone]; ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, 7); ctx.fill(); }
    ctx.fillStyle = css("--red"); ctx.fillRect(room.flag.x - 1, room.flag.y - 14, 2, 18); ctx.beginPath(); ctx.moveTo(room.flag.x + 1, room.flag.y - 14); ctx.lineTo(room.flag.x + 13, room.flag.y - 10); ctx.lineTo(room.flag.x + 1, room.flag.y - 6); ctx.fill();
    if (car) {
      if (car.trail.length) { ctx.strokeStyle = css("--teal"); ctx.globalAlpha = 0.45; ctx.lineWidth = 1.5; ctx.beginPath(); car.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.globalAlpha = 1; }
      if (extras.rays) {
        ctx.lineWidth = 1;
        for (let k = 0; k < SECTORS; k += 1) {
          const d = (1 - car.sensors[2 + k]) * 220 + 8, a = car.h + ANGLES[k];
          ctx.strokeStyle = car.sensors[2 + k] > 0.8 ? css("--red") : css("--muted"); ctx.globalAlpha = 0.55; ctx.beginPath(); ctx.moveTo(car.x, car.y); ctx.lineTo(car.x + Math.cos(a) * d, car.y + Math.sin(a) * d); ctx.stroke();
        }
        ctx.globalAlpha = 1;
        if (car.sensors[18]) { const d = (1 - car.sensors[17]) * 200; ctx.fillStyle = css("--amber"); ctx.globalAlpha = 0.18; ctx.beginPath(); ctx.moveTo(car.x, car.y); ctx.arc(car.x, car.y, d + 11, car.h - 0.2, car.h + 0.2); ctx.fill(); ctx.globalAlpha = 1; }
      }
      ctx.translate(car.x, car.y); ctx.rotate(car.h);
      ctx.fillStyle = css("--ink"); ctx.fillRect(-11.8, -7.7, 23.6, 15.4);
      ctx.fillStyle = css("--paper"); ctx.fillRect(6, -3, 4, 6);
      ctx.fillStyle = css("--muted"); for (const [x, y] of [[-9, -10], [5, -10], [-9, 7.5], [5, 7.5]]) ctx.fillRect(x, y, 6, 2.5);
    }
    ctx.restore();
  }
  const sizeCanvas = (canvas, w, h) => { const k = Math.min(2, window.devicePixelRatio || 1); canvas.width = w * k; canvas.height = h * k; return canvas.getContext("2d"); };
  /** Run `frame` only while the element is on screen. */
  function whileVisible(element, frame) {
    let on = false, id = 0;
    const loop = () => { if (!on) return; frame(); id = requestAnimationFrame(loop); };
    new IntersectionObserver(([e]) => { on = e.isIntersecting; cancelAnimationFrame(id); if (on) loop(); }).observe(element);
  }
  const point = (canvas, event, w, h) => { const b = canvas.getBoundingClientRect(); return { x: ((event.clientX - b.left) / b.width) * w, y: ((event.clientY - b.top) / b.height) * h }; };
  const bar = (label, value, text, color) => `<div class="stepline"><span class="lbl">${label}</span><span class="bar"><i style="width:${clamp(value, 0, 100)}%${color ? `;background:${color}` : ""}"></i></span><b>${text}</b></div>`;

  // ---------------------------------------------------------------- widget: what the car perceives
  function senses() {
    const root = $("#w-senses"); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, W, H), list = $(".list", root), room = makeRoom(12), car = new Car(room, new Brain());
    const heard = NAMES.map((_, i) => { let s = 0; for (let n = 0; n < BRAIN.hidden; n += 1) s += Math.abs(BRAIN.input[n * BRAIN.inputs + i]); return s / BRAIN.hidden; });
    const loud = Math.max(...heard);
    const draw = () => {
      car.sense(); drawRoom(ctx, room, car, canvas.width / W, { rays: true });
      list.innerHTML = NAMES.map((n, i) => {
        const v = car.sensors[i], w = heard[i] / loud;
        return `<div class="pkrow" style="opacity:${w < 0.1 ? 0.45 : 1}"><span>${n}</span><span class="bar2"><i style="width:${Math.abs(v) * 100}%"></i></span><span class="tag ${w > 0.3 ? "yes" : w > 0.03 ? "part" : "no"}">${w > 0.3 ? "loud" : w > 0.03 ? "faint" : "deaf"}</span></div>`;
      }).join("");
    };
    const move = (e) => { const p = point(canvas, e, W, H); if (e.shiftKey) car.h = Math.atan2(p.y - car.y, p.x - car.x); else if (free(room, p.x, p.y, 9)) { car.x = p.x; car.y = p.y; } draw(); };
    canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); move(e); });
    canvas.addEventListener("pointermove", (e) => { if (e.buttons) move(e); });
    $("input", root).addEventListener("input", (e) => { car.h = (e.target.value * Math.PI) / 180; draw(); });
    $(".sonar", root).addEventListener("change", (e) => { car.options.sonar = e.target.checked; draw(); });
    draw();
  }

  // ---------------------------------------------------------------- widget: one neuron
  function neuron() {
    const root = $("#w-neuron"); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, 560, 220), input = $(".in", root), leak = $(".leak", root), out = $(".readout", root);
    const trace = [];
    let v = 0, t = 0;
    whileVisible(root, () => {
      const current = Number(input.value), keep = Number(leak.value);
      $(".inv", root).textContent = current.toFixed(2); $(".leakv", root).textContent = keep.toFixed(2);
      t += 1;
      if (t % 2) return;
      v = v * keep + current * 0.22; const spike = v > 0.42; trace.push([spike ? 0.55 : v, spike, current]); if (spike) v = 0; if (trace.length > 140) trace.shift();
      const k = canvas.width / 560; ctx.save(); ctx.scale(k, k); ctx.clearRect(0, 0, 560, 220);
      const y = (u) => 190 - u * 280;
      ctx.strokeStyle = css("--red"); ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.moveTo(0, y(0.42)); ctx.lineTo(560, y(0.42)); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = css("--red"); ctx.font = `600 11px ${css("--mono")}`; ctx.fillText("threshold 0.42", 6, y(0.42) - 5);
      ctx.strokeStyle = css("--teal"); ctx.lineWidth = 2; ctx.beginPath(); trace.forEach(([u], i) => (i ? ctx.lineTo(i * 4, y(u)) : ctx.moveTo(0, y(u)))); ctx.stroke();
      ctx.fillStyle = css("--ink"); trace.forEach(([, s], i) => { if (s) ctx.fillRect(i * 4 - 1, 200, 3, 16); });
      ctx.restore();
      const rate = trace.filter((p) => p[1]).length / Math.max(1, trace.length);
      out.textContent = `spikes on ${(100 * rate).toFixed(0)}% of ticks (a tick is 1/30 s)`;
    });
  }

  // ---------------------------------------------------------------- widget: the 48 neurons
  function brainWidget() {
    const root = $("#w-brain"); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, 560, 340), brain = new Brain(), history = [], outs = $(".outs", root);
    const sliders = $$("input[type=range]", root);
    let t = 0;
    const inputs = () => {
      const s = new Array(19).fill(0);
      const get = (n) => Number($(`input.${n}`, root).value);
      s[0] = get("flag"); s[1] = s[0] ? 0.3 : 0.001; s[5] = get("left"); s[7] = get("right"); s[6] = Math.max(s[5], s[7]) * 0.8; s[17] = get("sonar"); s[18] = s[17] > 0 ? 1 : 0;
      s[11] = 0.6; s[13] = 0.6; s[14] = 0.45; s[15] = clamp((s[5] - s[7]) * 1.5 + s[0] * 2, -1, 1); s[16] = clamp(0.9 - 0.8 * Math.max(s[5], s[7]), 0, 1);
      return s;
    };
    canvas.addEventListener("click", (e) => {
      const p = point(canvas, e, 560, 340), n = Math.floor(p.y / 7);
      if (n >= 0 && n < BRAIN.hidden) { if (brain.cut.has(n)) brain.cut.delete(n); else brain.cut.add(n); }
    });
    $(".restore", root).addEventListener("click", () => brain.cut.clear());
    whileVisible(root, () => {
      t += 1; if (t % 2) return;
      sliders.forEach((s) => { s.parentElement.querySelector("output").textContent = Number(s.value).toFixed(2); });
      const a = brain.step(inputs()); history.push(brain.s); if (history.length > 130) history.shift();
      const k = canvas.width / 560; ctx.save(); ctx.scale(k, k); ctx.clearRect(0, 0, 560, 340);
      for (const n of brain.cut) { ctx.fillStyle = css("--red-soft"); ctx.fillRect(0, n * 7, 560, 6); }
      ctx.fillStyle = css("--ink"); history.forEach((s, i) => { for (let n = 0; n < BRAIN.hidden; n += 1) if (s[n]) ctx.fillRect(40 + i * 4, n * 7 + 1, 3, 5); });
      ctx.fillStyle = css("--muted"); ctx.font = `10px ${css("--mono")}`; for (let n = 0; n < BRAIN.hidden; n += 8) ctx.fillText(`#${n}`, 4, n * 7 + 8);
      ctx.restore();
      outs.innerHTML = bar(a.steer < 0 ? "steer: left" : "steer: right", Math.abs(a.steer) * 100, a.steer.toFixed(2)) + bar("forward", a.throttle * 100, a.throttle.toFixed(2)) + bar("brake", a.brake * 100, a.brake.toFixed(2), css("--amber")) + bar("reverse", a.reverse * 100, a.reverse.toFixed(2), css("--red"));
    });
  }

  // ---------------------------------------------------------------- widget: drive it (used twice)
  function driveWidget(id, seed) {
    const root = $(id); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, W, H), status = $(".status", root), brain = new Brain();
    let room = makeRoom(seed), car = new Car(room, brain), roomSeed = seed, running = true, flags = 0, drives = 0, held = 0;
    const restart = (fresh) => { if (fresh) { roomSeed += 1; room = makeRoom(roomSeed); car.room = room; } car.reset(); held = 0; };
    const checks = { sonar: $(".sonar", root), memory: $(".memory", root) };
    for (const [key, box] of Object.entries(checks)) if (box) box.addEventListener("change", () => { car.options[key] = box.checked; });
    const delay = $(".delay", root);
    if (delay) delay.addEventListener("input", () => { car.options.delay = Number(delay.value); $(".delayv", root).textContent = `${(delay.value / 30).toFixed(2)} s`; });
    $(".go", root).addEventListener("click", (e) => { running = !running; e.target.textContent = running ? "Pause" : "Run"; });
    $(".again", root).addEventListener("click", () => restart(false));
    $(".new", root).addEventListener("click", () => restart(true));
    canvas.addEventListener("click", (e) => {
      const p = point(canvas, e, W, H);
      if (e.shiftKey) { room.flag = p; return; }
      const hit = room.things.findIndex((o) => Math.hypot(o.x - p.x, o.y - p.y) < o.r);
      if (hit >= 0) room.things.splice(hit, 1); else if (Math.hypot(car.x - p.x, car.y - p.y) > 28) room.things.push({ x: p.x, y: p.y, r: 10, tone: 1 });
    });
    whileVisible(root, () => {
      if (running) for (let i = 0; i < 2; i += 1) {
        if (held > 0) { held -= 1; if (!held) restart(true); break; }
        car.step();
        if (car.reached || car.ticks >= 1500) { drives += 1; flags += car.reached ? 1 : 0; held = 30; }
      }
      drawRoom(ctx, room, car, canvas.width / W, { rays: true });
      status.textContent = `${(car.ticks / 30).toFixed(0)} s · bumps ${car.hits} · flags reached here: ${flags} of ${drives}${car.reached ? " · got it!" : ""}`;
    });
  }

  // ---------------------------------------------------------------- widget: luck or better?
  function noise() {
    const root = $("#w-noise"); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, 560, 220), out = $(".readout", root);
    const run = () => {
      const n = Number($(".n", root).value), gain = Number($(".gain", root).value) / 100, variants = Number($(".k", root).value);
      $(".nv", root).textContent = n; $(".gainv", root).textContent = `${(gain * 100).toFixed(0)} points`; $(".kv", root).textContent = variants;
      const r = rng(5), sample = (p) => { let s = 0; for (let i = 0; i < n; i += 1) s += r() < p ? 1 : 0; return s / n; };
      let wrong = 0; const hist = new Array(41).fill(0), T = 600;
      for (let t = 0; t < T; t += 1) {
        const a = sample(0.69), b = sample(0.69 + gain);
        if (b <= a) wrong += 1;
        hist[clamp(Math.round((b - a) * 100) + 20, 0, 40)] += 1;
      }
      let lucky = 0; for (let t = 0; t < 200; t += 1) { let best = 0; for (let v = 0; v < variants; v += 1) best = Math.max(best, sample(0.69)); lucky += best - 0.69; }
      const k = canvas.width / 560; ctx.save(); ctx.scale(k, k); ctx.clearRect(0, 0, 560, 220);
      const top = Math.max(...hist);
      hist.forEach((h, i) => { ctx.fillStyle = i <= 20 ? css("--red") : css("--teal"); ctx.fillRect(8 + i * 13.3, 190 - (170 * h) / top, 11, (170 * h) / top); });
      ctx.fillStyle = css("--muted"); ctx.font = `11px ${css("--mono")}`; ctx.fillText("-20", 8, 208); ctx.fillText("0", 272, 208); ctx.fillText("+20 points measured", 430, 208);
      ctx.restore();
      out.innerHTML = `The truly better brain looks <b>no better</b> in ${((100 * wrong) / T).toFixed(0)}% of comparisons.<br>Best of ${variants} identical brains looks <b>${((100 * lucky) / 200).toFixed(0)} points</b> better than it is.`;
    };
    $$("input", root).forEach((i) => i.addEventListener("input", run)); run();
  }

  // ---------------------------------------------------------------- widget: train it yourself
  function train() {
    const root = $("#w-train"); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, 560, 200), out = $(".readout", root), button = $(".go", root), prog = $(".prog i", root);
    const KNOBS = [["flag direction", (b, g) => { b.gain[0] = g; }], ["the two views beside ahead", (b, g) => { b.gain[5] = g; b.gain[7] = g; }], ["sonar", (b, g) => { b.gain[17] = g; b.gain[18] = g; }], ["how hard it pushes forward", (b, g) => { b.outGain[1] = g; }]];
    const drive = (knobs, seed) => {
      const room = makeRoom(seed), brain = new Brain(), car = new Car(room, brain);
      KNOBS.forEach(([, set], i) => set(brain, Math.exp(knobs[i])));
      car.reset();
      for (let t = 0; t < 900 && !car.reached; t += 1) car.step();
      return (car.reached ? 1 + 0.4 * (1 - car.ticks / 900) : 0) - 0.04 * Math.min(10, car.hits);
    };
    const exam = (knobs) => { let reached = 0; for (let s = 0; s < 60; s += 1) reached += drive(knobs, 9000 + s) > 0.55 ? 1 : 0; return reached / 60; };
    const pause = () => new Promise((r) => setTimeout(r, 0));
    let busy = false;
    button.addEventListener("click", async () => {
      if (busy) return; busy = true; button.disabled = true;
      const rooms = Number($(".rooms", root).value), random = rng(Date.now() & 0xffff), best = [];
      let mean = [0, 0, 0, 0], spread = 0.45;
      for (let gen = 0; gen < 10; gen += 1) {
        const scored = [];
        for (let c = 0; c < 12; c += 1) {
          const knobs = mean.map((m) => (c ? m + spread * gauss(random) : m));
          let fit = 0; for (let s = 0; s < rooms; s += 1) fit += drive(knobs, 100 + gen * 50 + s) / rooms;
          scored.push({ knobs, fit });
          await pause();
        }
        scored.sort((a, b) => b.fit - a.fit);
        mean = mean.map((_, i) => scored.slice(0, 4).reduce((a, s) => a + s.knobs[i], 0) / 4); spread *= 0.88;
        best.push(scored[0].fit); prog.style.width = `${(gen + 1) * 10}%`;
        const k = canvas.width / 560; ctx.save(); ctx.scale(k, k); ctx.clearRect(0, 0, 560, 200);
        ctx.strokeStyle = css("--teal"); ctx.lineWidth = 2.5; ctx.beginPath(); best.forEach((f, i) => { const x = 20 + i * 57, y = 180 - clamp(f, 0, 1.4) * 115; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
        ctx.fillStyle = css("--muted"); ctx.font = `11px ${css("--mono")}`; ctx.fillText("best score of each generation (on that generation's own rooms)", 20, 14);
        ctx.restore();
        out.textContent = `generation ${gen + 1} of 10…`;
      }
      out.textContent = "now the exam: 60 rooms it never trained in…"; await pause();
      const before = exam([0, 0, 0, 0]), after = exam(mean);
      out.innerHTML = `Exam in 60 new rooms: before training <b>${(100 * before).toFixed(0)}%</b>, after <b>${(100 * after).toFixed(0)}%</b>.<br>${KNOBS.map(([n], i) => `${n} ×${Math.exp(mean[i]).toFixed(2)}`).join(" · ")}`;
      busy = false; button.disabled = false;
    });
    $(".rooms", root).addEventListener("input", (e) => { $(".roomsv", root).textContent = e.target.value; });
  }

  // ---------------------------------------------------------------- widget: getting lost
  function drift() {
    const root = $("#w-drift"); if (!root) return;
    const canvas = $("canvas", root), ctx = sizeCanvas(canvas, 560, 320), out = $(".readout", root);
    const run = () => {
      const stretch = 1 + Number($(".dist", root).value) / 100, gyro = Number($(".gyro", root).value);
      $(".distv", root).textContent = `${$(".dist", root).value}%`; $(".gyrov", root).textContent = `${gyro}° a minute`;
      const r = rng(4);
      let x = 140, y = 230, h = -0.2, ex = x, ey = y, eh = h, turn = 0;
      const truth = [[x, y]], mine = [[x, y]], marks = [];
      for (let t = 1; t <= 1800; t += 1) {
        turn = 0.98 * turn + 0.05 * gauss(r) * 0.2;
        if (x < 110) turn += Math.sin(-h) * 0.01; if (x > 450) turn += Math.sin(Math.PI - h) * 0.01; if (y < 80) turn += Math.sin(Math.PI / 2 - h) * 0.01; if (y > 250) turn += Math.sin(-Math.PI / 2 - h) * 0.01;
        h += turn * 0.5; const step = 27 / 30 / 1.6;
        x += Math.cos(h) * step; y += Math.sin(h) * step;
        eh += turn * 0.5 + (gyro * Math.PI) / 180 / 1800;
        ex += Math.cos(eh) * step * stretch; ey += Math.sin(eh) * step * stretch;
        if (t % 6 === 0) { truth.push([x, y]); mine.push([ex, ey]); }
        if (t === 300 || t === 900 || t === 1800) marks.push([t / 30, Math.hypot(ex - x, ey - y) * 1.6 * 1.1, ex, ey, x, y]);
      }
      const k = canvas.width / 560; ctx.save(); ctx.scale(k, k); ctx.clearRect(0, 0, 560, 320);
      const line = (path, color) => { ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath(); path.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.stroke(); };
      line(truth, css("--teal")); line(mine, css("--red"));
      ctx.font = `600 11px ${css("--mono")}`;
      for (const [s, , a, b, c, d] of marks) { ctx.setLineDash([3, 3]); ctx.strokeStyle = css("--muted"); ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = css("--ink"); ctx.fillText(`${s}s`, c + 4, d - 4); }
      ctx.restore();
      out.innerHTML = marks.map(([s, e]) => `after ${s} s: off by <b>${e.toFixed(0)} cm</b>`).join(" · ");
    };
    $$("input", root).forEach((i) => i.addEventListener("input", run)); run();
  }

  // ---------------------------------------------------------------- widget: the route memory
  function compass() {
    const root = $("#w-compass"); if (!root) return;
    const canvas = $("canvas.room", root), ctx = sizeCanvas(canvas, W, H), fan = $("canvas.fanc", root), fctx = sizeCanvas(fan, 300, 150), status = $(".status", root);
    const room = makeRoom(31, 13), route = [];
    for (let i = 0; i <= 40; i += 1) { const t = i / 40; let x = 40 + t * 340, y = 150 + Math.sin(t * 5.2) * 80; for (const o of room.things) { const d = Math.hypot(x - o.x, y - o.y); if (d < o.r + 14) { x = o.x + ((x - o.x) / d) * (o.r + 14); y = o.y + ((y - o.y) / d) * (o.r + 14); } } route.push({ x, y }); }
    room.flag = route[route.length - 1];
    const COLS = 24, CELLS = 800, FIRE = 40, wire = rng(8), claws = Array.from({ length: CELLS * 6 }, () => Math.floor(wire() * COLS * 2));
    const view = (x, y, h) => {
      const v = new Array(COLS * 2).fill(0);
      for (let c = 0; c < COLS; c += 1) { const hit = ray(room, x, y, h - 0.9 + (1.8 * c) / (COLS - 1)); v[c] = clamp(60 / (hit.d + 10), 0, 1.5); v[COLS + c] = hit.tone / 7; }
      for (const from of [0, COLS]) { const part = v.slice(from, from + COLS), mean = part.reduce((a, b) => a + b, 0) / COLS, sd = Math.sqrt(part.reduce((a, b) => a + (b - mean) ** 2, 0) / COLS) + 0.05; for (let i = 0; i < COLS; i += 1) v[from + i] = (v[from + i] - mean) / sd; }
      return v;
    };
    const code = (v) => { const score = new Array(CELLS); for (let c = 0; c < CELLS; c += 1) { let s = 0; for (let k = 0; k < 6; k += 1) s += (k < 3 ? 1 : -1) * v[claws[c * 6 + k]]; score[c] = [s, c]; } score.sort((a, b) => b[0] - a[0]); return score.slice(0, FIRE).map((p) => p[1]); };
    const familiar = new Set();
    route.forEach((p, i) => { const q = route[Math.min(40, i + 1)], o = route[Math.max(0, i - 1)]; code(view(p.x, p.y, Math.atan2(q.y - o.y, q.x - o.x))).forEach((c) => familiar.add(c)); });
    let car = { x: route[8].x, y: route[8].y + 12, h: 0.6 }, running = false;
    const look = () => { const out = []; for (let d = -60; d <= 60; d += 10) { const a = car.h + (d * Math.PI) / 180, c = code(view(car.x, car.y, a)); out.push({ d, a, n: c.filter((k) => !familiar.has(k)).length / FIRE }); } return out; };
    const draw = (scan) => {
      drawRoom(ctx, room, null, canvas.width / W);
      const k = canvas.width / W; ctx.save(); ctx.scale(k, k);
      ctx.setLineDash([4, 4]); ctx.strokeStyle = css("--muted"); ctx.beginPath(); route.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke(); ctx.setLineDash([]);
      ctx.translate(car.x, car.y); ctx.rotate(car.h); ctx.fillStyle = css("--ink"); ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-9, -8); ctx.lineTo(-9, 8); ctx.fill(); ctx.restore();
      const best = scan.reduce((a, b) => (b.n < a.n ? b : a));
      const f = fan.width / 300; fctx.save(); fctx.scale(f, f); fctx.clearRect(0, 0, 300, 150);
      scan.forEach((s, i) => { fctx.fillStyle = s === best ? css("--red") : css("--teal"); const h = s.n * 120; fctx.fillRect(8 + i * 22, 125 - h, 18, h); });
      fctx.fillStyle = css("--muted"); fctx.font = `11px ${css("--mono")}`; fctx.fillText("left 60°", 4, 144); fctx.fillText("right 60°", 236, 144); fctx.fillText("how NEW each direction looks", 4, 12);
      fctx.restore();
      return best;
    };
    canvas.addEventListener("click", (e) => { const p = point(canvas, e, W, H); if (free(room, p.x, p.y, 8)) { car.x = p.x; car.y = p.y; running = false; draw(look()); } });
    $(".turn", root).addEventListener("input", (e) => { car.h = (e.target.value * Math.PI) / 180; running = false; draw(look()); });
    $(".go", root).addEventListener("click", () => { running = !running; });
    let t = 0;
    whileVisible(root, () => {
      t += 1; if (!running || t % 4) return;
      const best = draw(look()); car.h = best.a; const nx = car.x + Math.cos(car.h) * 5, ny = car.y + Math.sin(car.h) * 5;
      const end = Math.hypot(nx - room.flag.x, ny - room.flag.y) < 16;
      if (end || !free(room, nx, ny, 6)) { running = false; status.textContent = end ? "It reached the end of the route." : "It ran into something: the familiar-looking way was wrong."; return; }
      car.x = nx; car.y = ny; status.textContent = "Following whatever looks most familiar…";
    });
    draw(look());
  }

  // ---------------------------------------------------------------- widget: looking up at a bare ceiling
  function lookUp() {
    const root = $("#w-ceiling"); if (!root) return;
    const canvas = $("canvas.room", root), ctx = sizeCanvas(canvas, W, H), eye = $("canvas.eye", root), ectx = sizeCanvas(eye, 133, 100), status = $(".status", root);
    const seamY = [40, 149, 258], lamp = { x: 250, y: 105, r: 14 }, door = { x: 90, y: 0, w: 82, h: 12 };
    const place = rng(21), stickers = Array.from({ length: 8 }, () => ({ x: 30 + place() * (W - 60), y: 30 + place() * (H - 60) }));
    const box = (n) => $("input." + n, root);
    let t = 0, along = 0, sideways = 0, x = 60, y = 150, h = 0, running = true, last = "";
    /** The ceiling itself, drawn into a canvas already set to room coordinates. */
    const ceiling = (c, evening) => {
      c.fillStyle = evening ? "#8f8a80" : "#c9c7c0"; c.fillRect(0, 0, W, H);
      c.strokeStyle = evening ? "#6a665e" : "#99968e"; c.lineWidth = 2; for (const s of seamY) { c.beginPath(); c.moveTo(0, s); c.lineTo(W, s); c.stroke(); }
      c.fillStyle = evening ? "#fff6c8" : "#a8a59c"; c.beginPath(); c.arc(lamp.x, lamp.y, lamp.r, 0, 7); c.fill();
      c.fillStyle = "#4a453d"; c.fillRect(door.x - door.w / 2, door.y, door.w, door.h);
      for (let i = 0; i < Number(box("stickers").value); i += 1) { c.fillStyle = "#2b2b2b"; c.fillRect(stickers[i].x - 6, stickers[i].y - 6, 12, 12); }
    };
    const inView = (p) => { const dx = p.x - x, dy = p.y - y, f = dx * Math.cos(h) + dy * Math.sin(h), r = -dx * Math.sin(h) + dy * Math.cos(h); return Math.abs(f) < 92 && Math.abs(r) < 125; };
    box("stickers").addEventListener("input", () => { $(".stickersv", root).textContent = box("stickers").value; });
    $(".go", root).addEventListener("click", (e) => { running = !running; e.target.textContent = running ? "Pause" : "Drive"; });
    whileVisible(root, () => {
      if (running) {
        t += 1;
        const px = x, py = y;
        x = W / 2 + 160 * Math.sin(t / 260); y = H / 2 + 105 * Math.sin(t / 170 + 0.4);
        h = Math.atan2(y - py, x - px);
        // Doubt grows with the distance driven (the wheels overrate it) and is cut down by whatever the ceiling can tell.
        const moved = Math.hypot(x - px, y - py);
        along += 0.12 * moved; sideways += 0.12 * moved;
      }
      const seams = box("seams").checked, marks = box("marks").checked, evening = box("evening").checked;
      const seen = [];
      if (seams && seamY.some((s) => inView({ x, y: s }))) sideways = Math.min(sideways, 4);
      if (marks && inView(lamp)) seen.push("lamp");
      if (marks && inView({ x: door.x, y: door.h / 2 })) seen.push("doorway");
      if (stickers.slice(0, Number(box("stickers").value)).some(inView)) seen.push("sticker");
      if (seen.length) { along = Math.min(along, 5); sideways = Math.min(sideways, 5); }
      const k = canvas.width / W; ctx.save(); ctx.scale(k, k); ctx.clearRect(0, 0, W, H); ceiling(ctx, evening);
      ctx.save(); ctx.translate(x, y); ctx.rotate(h);
      ctx.strokeStyle = "#1e6b66"; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5; ctx.strokeRect(-92, -125, 184, 250); ctx.setLineDash([]);
      ctx.fillStyle = "#1b2320"; ctx.fillRect(-11.8, -7.7, 23.6, 15.4); ctx.fillStyle = "#fafcf8"; ctx.fillRect(6, -3, 4, 6); ctx.restore();
      ctx.fillStyle = "rgba(179,38,30,0.28)"; ctx.strokeStyle = "#b3261e"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(x, y, Math.max(4, Math.min(along, 120)), Math.max(4, Math.min(sideways, 120)), 0, 0, 7); ctx.fill(); ctx.stroke();
      ctx.restore();
      // What the upward camera has in its picture: the patch above, with the car's nose up.
      const e = eye.width / 133; ectx.save(); ectx.scale(e, e); ectx.fillStyle = "#6d6960"; ectx.fillRect(0, 0, 133, 100);
      ectx.translate(66.5, 50); ectx.scale(0.5, 0.5); ectx.rotate(-h - Math.PI / 2); ectx.translate(-x, -y); ceiling(ectx, evening); ectx.restore();
      const text = `across the seams ±${Math.round(Math.min(sideways, 120) * 1.1)} cm · along them ±${Math.round(Math.min(along, 120) * 1.1)} cm${seen.length ? " · fix from: " + seen.join(", ") : ""}`;
      if (text !== last) { status.textContent = text; last = text; }
    });
  }

  // ---------------------------------------------------------------- results as bars
  function charts() {
    const R = window.CAR_RESULTS || {};
    $$("[data-chart]").forEach((box) => {
      const draw = (key) => {
        const set = R[key]; if (!set) { box.querySelector(".where").innerHTML = "<p class=cap>No result recorded.</p>"; return; }
        if (set.kind === "gain") {
          const span = 10, at = (v) => 50 + (clamp(v, -span, span) / span) * 50;
          box.querySelector(".where").innerHTML = set.rows.map((r) => {
            const tone = r.gain - r.ci > 0 ? "good" : r.gain + r.ci < 0 ? "bad" : "meh";
            return `<div class="stepline gain ${tone}"><span class="lbl">${r.name}</span><span class="axis" role="img" aria-label="${r.gain} points, plus or minus ${r.ci}"><u style="left:${at(r.gain - r.ci)}%;width:${at(r.gain + r.ci) - at(r.gain - r.ci)}%"></u><i style="left:${at(r.gain)}%"></i></span><b>${r.gain > 0 ? "+" : ""}${r.gain}</b></div>`;
          }).join("") + `<div class="stepline"><span class="lbl cap">against the normal car, in points</span><span class="ends"><span>-${span}</span><span>0</span><span>+${span}</span></span><b></b></div>`;
        } else box.querySelector(".where").innerHTML = set.rows.map((r) => bar(r.name, (r.value / (set.max || 100)) * 100, `${r.value}${set.unit ?? "%"}`, r.mark === "good" ? "var(--good)" : r.mark === "bad" ? "var(--bad)" : r.mark === "base" ? "var(--red)" : "")).join("");
        const cap = box.querySelector(".cap.note"); if (cap) cap.textContent = set.note || "";
      };
      const buttons = $$(".seg button", box);
      buttons.forEach((b) => b.addEventListener("click", () => { buttons.forEach((o) => o.setAttribute("aria-pressed", String(o === b))); draw(b.dataset.key); }));
      draw(box.dataset.chart);
    });
  }

  // ---------------------------------------------------------------- predict boxes, quiz, scoreboard, contents
  function questions() {
    $$(".predict, .quiz .q").forEach((box) => {
      const why = box.querySelector(".why"); if (why) why.hidden = true;
      $$(".opts button", box).forEach((b) => b.addEventListener("click", () => {
        $$(".opts button", box).forEach((o) => { o.classList.toggle("right", o.hasAttribute("data-right")); o.classList.toggle("wrong", o === b && !b.hasAttribute("data-right")); });
        if (why) why.hidden = false;
      }));
    });
  }
  function rail() {
    const links = $$(".toc a"), number = $$("#sb-num, #mb-num"), what = $$("#sb-what, #mb-what"), meter = $$("#sb-bar, #mb-bar");
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        links.forEach((a) => a.classList.toggle("here", a.getAttribute("href") === `#${e.target.id}`));
        const score = e.target.dataset.score;
        if (score) { number.forEach((n) => { n.textContent = `${score}%`; }); what.forEach((n) => { n.textContent = e.target.dataset.what || ""; }); meter.forEach((n) => { n.style.width = `${score}%`; }); }
      }
    }, { rootMargin: "-20% 0px -70% 0px" });
    $$("section.ch, header.hero").forEach((s) => seen.observe(s));
  }

  senses(); neuron(); brainWidget(); driveWidget("#w-drive", 3); driveWidget("#w-delay", 17); noise(); train(); drift(); lookUp(); compass(); charts(); questions(); rail();
})();
