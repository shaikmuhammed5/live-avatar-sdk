// Shared live-avatar renderer for the landing concepts. Canvas 2D warp of one portrait.
(() => {
  const A = 'faces/';
  const FACES = [
    ['priya', 'priya'], ['lukas', 'lukas'], ['amara', 'amara'], ['wei', 'wei'], ['camila', 'camila'], ['omar', 'omar'],
  ];
  // Measured with MediaPipe FaceLandmarker on each portrait: lip = inner-lip midline corner to corner, m = [_, _, chin y].
  const MP = {
    priya: { m: [.5009, .6019, .6960], lip: [[.4402, .5945], [.4504, .5964], [.4592, .5978], [.4711, .5992], [.4851, .6007], [.5009, .6019], [.5165, .6011], [.5303, .5995], [.5415, .5981], [.5499, .5967], [.5599, .5950]], e: [[.4278, .4509], [.5725, .4510]], ew: .0365, eh: .0169 },
    lukas: { m: [.4998, .6036, .7062], lip: [[.4421, .5968], [.4514, .5986], [.4600, .5998], [.4715, .6009], [.4847, .6024], [.4998, .6036], [.5151, .6027], [.5285, .6009], [.5395, .5996], [.5479, .5983], [.5572, .5967]], e: [[.4299, .4490], [.5702, .4482]], ew: .0345, eh: .0153 },
    amara: { m: [.5011, .6030, .6923], lip: [[.4411, .5943], [.4514, .5964], [.4598, .5981], [.4713, .5998], [.4851, .6016], [.5011, .6030], [.5171, .6020], [.5308, .5999], [.5417, .5980], [.5499, .5963], [.5602, .5944]], e: [[.4258, .4511], [.5737, .4528]], ew: .0363, eh: .0171 },
    wei: { m: [.5005, .6031, .6897], lip: [[.4477, .5963], [.4568, .5981], [.4643, .5995], [.4745, .6007], [.4865, .6020], [.5005, .6031], [.5146, .6022], [.5267, .6005], [.5364, .5990], [.5439, .5977], [.5530, .5960]], e: [[.4247, .4492], [.5737, .4485]], ew: .0333, eh: .0171 },
    camila: { m: [.4999, .6024, .6946], lip: [[.4411, .5951], [.4511, .5969], [.4597, .5982], [.4711, .5995], [.4846, .6010], [.4999, .6024], [.5153, .6015], [.5290, .5999], [.5402, .5985], [.5486, .5973], [.5586, .5956]], e: [[.4277, .4505], [.5739, .4507]], ew: .0347, eh: .0163 },
    omar: { m: [.5007, .6052, .7052], lip: [[.4427, .5991], [.4522, .6006], [.4607, .6016], [.4721, .6026], [.4855, .6040], [.5007, .6052], [.5158, .6042], [.5290, .6023], [.5397, .6010], [.5478, .6000], [.5573, .5986]], e: [[.4305, .4468], [.5696, .4462]], ew: .0355, eh: .0167 },
  };
  const IMG = {};
  FACES.forEach(([n, id]) => { const i = new Image(); i.src = A + id + '.webp'; IMG[n] = i; });
  const ready = i => !!i && i.width > 0 && i.complete !== false && (i.naturalWidth === undefined || i.naturalWidth > 0);

  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  // Mouth shaping ported from packages/sdk/src/audio/shape.ts and face/deform.ts.
  const SH = { jawGain: .6, jawPow: 1.5, accGain: 2.4, accOff: .18, accBoost: .3, voiced: .05, hold: .14, holdS: .32, rise: .045, fall: .11, shapeTau: .045, lipGain: 2.5, closeTimed: .05 };
  const DROP = .28, LIFT = .25, PULL_IN = .03, WIDE = .2, ROUND = .4;
  const SWAP = .75;

  class Face {
    constructor(cv, name, opts = {}) {
      this.cv = cv; this.g = cv.getContext('2d'); this.name = name; this.cur = name; this.prev = null; this.xf = 1;
      this.look = { open: 1, round: 1, wide: 1, motion: 1, blink: 1 };
      this.bg = opts.bg || null; this.fade = opts.fade === undefined ? .2 : opts.fade;
      this.t = Math.random() * 9; this.jaw = 0; this.wd = 0; this.rd = 0;
      this.fast = 0; this.slow = 0; this.shp = 0; this.since = Infinity;
      this.gx = 0; this.gy = 0; this.tx = 0; this.ty = 0;
      this.bt = 1 + Math.random() * 2; this.bk = 0;
    }
    get o() { return this.jaw; } get r() { return this.rd; } get w() { return this.wd; }
    gaze(x, y) { this.tx = clamp(x, -1, 1); this.ty = clamp(y, -1, 1); }
    shape(o, r, w, dt) {
      const fg = k => 1 - Math.pow(1 - k, dt * 60), tg = tau => 1 - Math.exp(-dt / tau);
      this.fast += (o - this.fast) * fg(.5); this.slow += (o - this.slow) * fg(.04);
      // Audio input gets the SDK's stress accent and between-syllable hold; timed visemes already carry their closures.
      const acc = this.audio ? Math.min(1, SH.accGain * Math.max(0, this.fast - this.slow - SH.accOff)) : 0;
      const voiced = o > SH.voiced;
      this.since = voiced ? 0 : this.since + dt;
      const hold = this.audio && this.since < SH.holdS ? SH.hold : 0;
      const tgt = Math.max(Math.min(1, SH.jawGain * Math.pow(o, SH.jawPow) * (1 + SH.accBoost * acc)), hold);
      this.jaw += (tgt - this.jaw) * tg(tgt > this.jaw ? SH.rise : this.audio ? SH.fall : SH.closeTimed);
      const ww = voiced ? w : .5, rr = voiced ? r : .5;
      const lt = clamp(.24 * (ww - .45) - .4 * (rr - .7), -.2, .15);
      this.shp += (lt - this.shp) * tg(SH.shapeTau);
      const lip = Math.max(-.2, ramp(.04, .3, this.jaw) * this.shp - .06 * this.jaw);
      this.wd = Math.max(0, lip) * SH.lipGain; this.rd = Math.max(0, -lip) * SH.lipGain;
    }
    lid(g, im, s, ex, ey, ew, eh, b) {
      const W = this.cv.width, cw = Math.max(1, Math.round(W / 500));
      for (let x = ex - ew; x < ex + ew; x += cw) {
        const d = (x + cw / 2 - ex) / ew, f = Math.sqrt(Math.max(0, 1 - d * d));
        const top = ey - eh * f * 1.05, cov = eh * f * 1.95 * b;
        if (cov < .8) continue;
        g.drawImage(im, x * s, (top - eh * .55) * s, cw * s, eh * .55 * s, x, top, cw + .6, cov);
        g.fillStyle = 'rgba(38,24,22,.65)'; g.fillRect(x, top + cov - W / 900, cw + .6, W / 650);
      }
    }
    mouth(g, im, s, F, W, H) {
      const L = this.look, jaw = Math.min(1.3, this.jaw * L.open), wd = this.wd * L.wide, rd = this.rd * L.round;
      // Lip line: the measured inner-lip midline (corner to corner) when present, else a flat line at m.
      const lp = F.lip ? F.lip.map(([x, y]) => [x * W, y * H]) : null;
      const x0 = lp ? lp[0][0] : (F.m[0] - (F.rx || .06)) * W, x1 = lp ? lp[lp.length - 1][0] : (F.m[0] + (F.rx || .06)) * W;
      const base = x => {
        if (!lp) return F.m[1] * H;
        if (x <= lp[0][0]) { const [a, b] = lp; return a[1] + (x - a[0]) * (b[1] - a[1]) / (b[0] - a[0]); }
        for (let i = 1; i < lp.length; i++) if (x <= lp[i][0]) { const a = lp[i - 1], b = lp[i]; return a[1] + (x - a[0]) * (b[1] - a[1]) / (b[0] - a[0]); }
        const a = lp[lp.length - 2], b = lp[lp.length - 1]; return b[1] + (x - b[0]) * (b[1] - a[1]) / (b[0] - a[0]);
      };
      const mx = (x0 + x1) / 2, my = base(mx), bot = F.m[2] * H, hx0 = (x1 - x0) / 2, mw = 2 * hx0;
      const hx = hx0 * (1 - 2 * PULL_IN * jaw + 2 * WIDE * wd - ROUND * rd), squeeze = 1 - ROUND * rd;
      const dn = DROP * mw * jaw * squeeze, up = LIFT * DROP * mw * jaw * squeeze, gap = dn + up;
      if (gap < .4) return;
      const cw = Math.max(2, Math.round(W / 300)), cols = [];
      for (let x = mx - hx; x < mx + hx; x += cw) {
        const d = (x + cw / 2 - mx) / hx, f = Math.pow(Math.max(0, 1 - d * d), .6);
        cols.push([x, up * f, dn * f, base(x + cw / 2)]);
      }
      const loop = () => {
        g.beginPath(); g.moveTo(mx - hx, base(mx - hx));
        cols.forEach(([x, u, , y]) => g.lineTo(x + cw / 2, y - u));
        g.lineTo(mx + hx, base(mx + hx));
        for (let i = cols.length - 1; i >= 0; i--) g.lineTo(cols[i][0] + cw / 2, cols[i][3] + cols[i][2]);
        g.closePath();
      };
      const ell = (cx, cy, rx, ry, inner, outer, core, a) => {
        if (a <= 0 || rx <= 0 || ry <= 0) return;
        g.save(); g.globalAlpha = a; g.translate(cx, cy); g.scale(1, ry / rx);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
        gr.addColorStop(0, inner); gr.addColorStop(core, inner); gr.addColorStop(1, outer);
        g.fillStyle = gr; g.beginPath(); g.arc(0, 0, rx, 0, Math.PI * 2); g.fill(); g.restore();
      };
      const uy = my - up, dy = my + dn;
      g.save(); loop(); g.fillStyle = '#2A1013'; g.fill(); g.clip();
      ell(mx, uy, .62 * 2 * hx, Math.min(.012 * mw, .4 * gap), 'rgba(8,2,3,1)', 'rgba(8,2,3,0)', .2, .22);
      const veil = .75 * (1 - Math.round(ramp(.05 * mw, .2 * mw, gap) * 10) / 10);
      const mix = (a, b, k) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
      const cav = [42, 16, 19];
      ell(mx, dy - .12 * gap, .34 * 2 * hx, .42 * gap, mix([156, 72, 82], cav, veil), mix([104, 44, 52], cav, veil), .7, .9 * ramp(.1 * mw, .22 * mw, gap));
      const lt = ramp(.2 * mw, .34 * mw, gap) * .7;
      if (lt > 0) { const sh = Math.min(.03 * mw, .18 * gap); ell(mx, dy, .26 * 2 * hx, sh * 2, '#BDB2A4', '#9C9183', .5, lt); }
      const ta = ramp(.03 * mw, .075 * mw, gap);
      if (ta > 0) { const shown = Math.min(.15 * mw, .5 * gap), drop = .3 * shown; ell(mx, uy + drop, .4 * 2 * hx, shown - drop, '#D6CBBC', '#A99D8D', .55, ta); }
      g.restore();
      loop(); g.strokeStyle = `rgba(58,22,26,${.25 * ramp(0, .03 * mw, gap)})`; g.lineWidth = .05 * mw; g.stroke();
      cols.forEach(([x, u, d, yb]) => {
        const top = yb - .045 * H;
        if (d >= .5) for (let y = bot; y >= yb + d; y -= cw) g.drawImage(im, x * s, (y - d * (bot - y) / (bot - yb)) * s, cw * s, cw * s, x, y, cw, cw + .6);
        if (u >= .5) for (let y = top; y <= yb - u; y += cw) g.drawImage(im, x * s, (y + u * (y - top) / (yb - top)) * s, cw * s, cw * s, x, y, cw, cw + .6);
      });
    }
    paint(g, name, W, H, B, k) {
      const im = IMG[name], F = MP[name];
      if (!ready(im) || !F) return;
      const s = (im.naturalWidth || im.width) / W, m = this.look.motion, t = this.t, O = Math.min(1.3, this.jaw * this.look.open);
      const tilt = (Math.sin(t * .6) * .012 + Math.sin(t * 1.7) * .004) * m + O * .012 * m + this.gx * .03;
      const dy = (Math.sin(t * 1.1) * .004 + O * .008) * m * H + this.gy * .012 * H;
      g.save();
      g.translate(W / 2, H * 1.02); g.rotate(tilt); if (k !== 1) g.scale(k, k);
      g.transform(1 - Math.abs(this.gx) * .015, 0, -this.gx * .035, 1, this.gx * .014 * W, 0);
      g.translate(-W / 2, -H * 1.02 + dy);
      g.drawImage(im, 0, 0, W, H);
      if (B > 0) F.e.forEach(([ex, ey]) => this.lid(g, im, s, ex * W, ey * H, (F.ew || .036) * W, (F.eh || .015) * H, B));
      this.mouth(g, im, s, F, W, H);
      g.restore();
    }
    draw(dt, o, r, w) {
      const g = this.g, W = this.cv.width, H = this.cv.height, L = this.look;
      this.t += dt;
      this.shape(o || 0, r === undefined ? .5 : r, w === undefined ? .5 : w, Math.min(dt, .1));
      const kg = 1 - Math.exp(-dt * 6);
      this.gx += (this.tx - this.gx) * kg; this.gy += (this.ty - this.gy) * kg;
      if (this.name !== this.cur) { this.prev = ready(IMG[this.cur]) ? this.cur : null; this.cur = this.name; this.xf = 0; }
      if (this.xf < 1 && ready(IMG[this.cur])) this.xf = Math.min(1, this.xf + dt / SWAP);
      this.bt -= dt * L.blink;
      if (this.bt <= 0 && !this.bk) { this.bk = 1e-4; this.bt = 2.2 + Math.random() * 3.8; }
      let B = 0;
      if (this.bk) { this.bk += dt; const p = this.bk / .17; B = p < .45 ? p / .45 : Math.max(0, 1 - (p - .45) / .55); if (p >= 1) this.bk = 0; }
      g.clearRect(0, 0, W, H);
      if (this.xf >= 1 || !this.prev) {
        if (this.xf >= 1) this.prev = null;
        if (this.xf >= 1) this.paint(g, this.cur, W, H, B, 1);
        else { const p = this.xf * this.xf * (3 - 2 * this.xf); this.layer(g, this.cur, W, H, B, .96 + .04 * p, p); }
      } else {
        const p = this.xf * this.xf * (3 - 2 * this.xf);
        this.layer(g, this.prev, W, H, B, 1 + .03 * p, 1 - p);
        this.layer(g, this.cur, W, H, B, .96 + .04 * p, p);
      }
      if (this.fade > 0) {
        g.save(); g.globalCompositeOperation = 'destination-in';
        const fg = g.createLinearGradient(0, H * (1 - this.fade), 0, H);
        fg.addColorStop(0, 'rgba(0,0,0,1)'); fg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = fg; g.fillRect(0, 0, W, H); g.restore();
      }
      if (this.bg) {
        g.save(); g.globalCompositeOperation = 'destination-over';
        const bg = g.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, this.bg[0]); bg.addColorStop(1, this.bg[1]);
        g.fillStyle = bg; g.fillRect(0, 0, W, H); g.restore();
      }
    }
    layer(g, name, W, H, B, k, a) {
      if (a <= .002) return;
      const off = this.off || (this.off = document.createElement('canvas'));
      if (off.width !== W || off.height !== H) { off.width = W; off.height = H; }
      const og = off.getContext('2d'); og.clearRect(0, 0, W, H);
      this.paint(og, name, W, H, B, k);
      g.save(); g.globalAlpha = a; g.drawImage(off, 0, 0); g.restore();
    }
  }

  const sim = t => {
    const syl = Math.pow(Math.max(0, Math.sin(t * 8.2)), 1.4);
    const ph = (Math.sin(t * .9) + Math.sin(t * 2.3) * .5) > -.35 ? 1 : 0;
    return { o: syl * ph * .8, r: .45 + .3 * Math.sin(t * 3.1), w: .45 + .3 * Math.cos(t * 2.6) };
  };

  // Letter-level visemes. o is raw loudness-like openness (the jaw curve in shape() maps it), r/w feed the lip-shape target.
  const V = {
    a: [1, .7, .45, 1.6], e: [.78, .35, .95, 1.4], i: [.68, .3, 1, 1.3], o: [.88, 1.15, .3, 1.6], u: [.6, 1.2, .25, 1.4],
    ee: [.66, .3, 1.05, 1.6], oo: [.6, 1.25, .2, 1.6], ou: [.85, 1.1, .3, 1.7], ow: [.85, 1.1, .3, 1.7], ai: [.9, .5, .8, 1.7], ay: [.9, .5, .8, 1.7],
    ea: [.72, .35, .95, 1.5], oi: [.85, 1, .4, 1.7], oy: [.85, 1, .4, 1.7], y: [.62, .35, .95, 1.1],
    m: [0, .7, .45, 1], b: [0, .7, .45, .8], p: [0, .7, .45, .8],
    f: [.22, .45, .6, .9], v: [.22, .45, .6, .8], ph: [.22, .45, .6, .9], th: [.36, .5, .6, .9],
    w: [.32, 1.3, .2, .8], wh: [.32, 1.3, .2, .8], r: [.4, 1, .35, .7], qu: [.32, 1.3, .2, 1],
    sh: [.38, 1.05, .35, 1], ch: [.38, 1.05, .35, .9], j: [.38, 1.05, .35, .9],
    s: [.3, .35, .85, .9], z: [.3, .35, .85, .8], c: [.34, .5, .6, .7], k: [.38, .55, .5, .7], ck: [.38, .55, .5, .7], g: [.4, .55, .5, .7], x: [.34, .45, .7, .9],
    t: [.32, .45, .7, .6], d: [.36, .45, .7, .6], n: [.34, .5, .6, .7], ng: [.4, .55, .5, .8], l: [.42, .5, .6, .7], h: [.55, .6, .5, .5],
  };
  const DIGRAPHS = ['th', 'sh', 'ch', 'ph', 'ck', 'ng', 'wh', 'qu', 'ee', 'oo', 'ou', 'ow', 'ai', 'ay', 'ea', 'oi', 'oy'];
  const REST = { o: 0, r: .7, w: .45 };
  const visemeCache = new Map();
  const visemes = word => {
    let w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (visemeCache.has(w)) return visemeCache.get(w);
    if (w.length > 3 && /[^aeiou]e$/.test(w)) w = w.slice(0, -1);
    const seq = [];
    for (let i = 0; i < w.length;) {
      const two = w.slice(i, i + 2), key = DIGRAPHS.includes(two) ? two : w[i];
      i += key.length;
      const v = V[key]; if (!v) continue;
      const last = seq[seq.length - 1];
      if (last && last.key === key) { last.d += v[3] * .4; continue; }
      seq.push({ key, o: v[0], r: v[1], w: v[2], d: v[3] });
    }
    if (!seq.length) seq.push({ key: '-', o: .5, r: .7, w: .45, d: 1 });
    const total = seq.reduce((s, x) => s + x.d, 0);
    let acc = 0;
    const out = { seq: seq.map(x => { const s = { ...x, a: acc / total, b: (acc + x.d) / total }; acc += x.d; return s; }), letters: w.length || 1 };
    visemeCache.set(w, out);
    return out;
  };

  // Mouth shape at progress p (0..1) through a word.
  const wordShape = (word, p) => {
    if (!(p >= 0 && p < 1)) return REST;
    const { seq } = visemes(word);
    const s = seq.find(x => p < x.b) || seq[seq.length - 1];
    return { o: s.o, r: s.r, w: s.w };
  };

  // Speaks a line with the browser voice. Word boundary events anchor each word; its length comes from a
  // per-letter rate learned from the voice as it talks, so pauses after commas and full stops stay closed.
  function say(text, onWord, onEnd, opts = {}) {
    const words = text.split(/\s+/).filter(Boolean);
    let c = 0; const starts = words.map(w => { const s = text.indexOf(w, c); c = s + w.length; return s; });
    const rate = opts.rate || 1.02;
    const st = { words, k: 0, ws: 0, bound: false, done: false, started: false, perLetter: .062 / rate };
    const len = k => visemes(words[k]).letters;
    const speakDur = k => Math.max(.12, len(k) * st.perLetter + .05);
    const gapAfter = k => (/[.?!]$/.test(words[k]) ? .45 : /[,;:]$/.test(words[k]) ? .28 : .04) / rate;
    const S = window.speechSynthesis;
    let spoke = false;
    const advanceTo = (k, now) => {
      if (st.bound && k > st.k && st.wsAt) {
        const span = now - st.wsAt, prev = st.k;
        if (k === prev + 1 && !/[,.;:?!]$/.test(words[prev]) && span > .06 && span < 2) {
          st.perLetter += (clamp((span - .03) / (len(prev) + .6), .03, .14) - st.perLetter) * .35;
        }
      }
      st.k = k; st.ws = now; st.wsAt = now; onWord && onWord(k);
    };
    if (S && window.SpeechSynthesisUtterance) {
      try {
        const u = new SpeechSynthesisUtterance(text); u.rate = rate;
        const vs = S.getVoices();
        u.voice = (opts.voice && vs.find(v => v.name === opts.voice)) || vs.find(v => /^en/i.test(v.lang) && /female|samantha|zira|aria|jenny|google us english/i.test(v.name)) || vs.find(v => /^en/i.test(v.lang)) || null;
        u.onstart = () => { st.started = true; st.ws = performance.now() / 1000; st.wait = true; setTimeout(fallback, 450); };
        u.onboundary = e => {
          if (e.name && e.name !== 'word') return;
          let k = 0; while (k + 1 < starts.length && starts[k + 1] <= e.charIndex) k++;
          const now = performance.now() / 1000, first = !st.bound;
          st.bound = true; st.wait = false;
          if (first) { st.k = k; st.ws = now; st.wsAt = now; onWord && onWord(k); } else advanceTo(k, now);
        };
        u.onend = () => { st.done = true; onEnd && onEnd(); };
        S.cancel(); S.speak(u); spoke = true;
      } catch (e) { spoke = false; }
    }
    // Voices that never send word boundaries: after a short wait, fall back to the learned timing alone.
    function fallback() {
      if (st.bound || st.timed || st.done) return;
      st.wait = false; st.timed = true; if (!st.started) { st.started = true; st.silent = true; }
      st.ws = performance.now() / 1000; onWord && onWord(0);
    }
    setTimeout(fallback, spoke ? 2500 : 0);
    st.shape = now => {
      if (!st.started || st.done || st.wait) return REST;
      if (st.timed) {
        let el = now - st.ws;
        while (el > speakDur(st.k) + gapAfter(st.k)) {
          st.ws += speakDur(st.k) + gapAfter(st.k); st.k++; el = now - st.ws;
          if (st.k >= words.length) { st.k = words.length - 1; if (st.silent && !st.done) { st.done = true; onEnd && onEnd(); } return REST; }
          onWord && onWord(st.k);
        }
      }
      return wordShape(words[st.k], (now - st.ws) / speakDur(st.k));
    };
    st.stop = () => { st.done = true; try { S && S.cancel(); } catch (e) { /* no voice */ } };
    return st;
  }

  window.LA = { A, FACES, MP, IMG, Face, sim, wordShape, say };
})();
