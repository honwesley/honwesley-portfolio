/* =========================================================
   Light / dark theme switch
   ========================================================= */
(() => {
  const root = document.documentElement;
  const btn = document.querySelector('.theme-toggle');
  if (!btn) return;
  const sync = () => {
    const dark = root.dataset.theme === 'dark';
    btn.setAttribute('aria-checked', String(dark));
  };
  sync();
  btn.addEventListener('click', () => {
    const flip = () => {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch (e) { /* storage off: still switches for this page */ }
      sync();
      document.dispatchEvent(new Event('themechange'));
    };
    if (!document.startViewTransition || root.classList.contains('theming') || matchMedia('(prefers-reduced-motion: reduce)').matches) { flip(); return; }
    // the new theme opens in a circle from the switch
    const r = btn.getBoundingClientRect();
    root.style.setProperty('--tx', r.left + r.width / 2 + 'px');
    root.style.setProperty('--ty', r.top + r.height / 2 + 'px');
    root.classList.add('theming');
    document.startViewTransition(flip).finished.finally(() => root.classList.remove('theming'));
  });
})();

/* =========================================================
   Mobile menu: a disclosure button that shows the site links
   ========================================================= */
(() => {
  const top = document.querySelector('.top');
  const btn = top && top.querySelector('.menu-btn');
  const nav = document.getElementById('site-nav');
  if (!btn || !nav) return;
  const word = btn.querySelector('.menu-word');
  const mq = window.matchMedia('(max-width: 900px)');
  const links = () => [...nav.querySelectorAll('a')];
  const setOpen = (open, focusBtn) => {
    top.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (word) word.textContent = open ? 'Close' : 'Menu';
    // hidden links stay out of the tab order on small screens
    nav.inert = mq.matches && !open;
    if (open) links()[0]?.focus();
    else if (focusBtn) btn.focus();
  };
  const sync = () => { if (!mq.matches) top.classList.remove('open'); setOpen(false, false); };
  btn.addEventListener('click', () => setOpen(btn.getAttribute('aria-expanded') !== 'true', true));
  nav.addEventListener('click', (e) => { if (e.target.closest('a') && mq.matches) setOpen(false, false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && top.classList.contains('open')) { e.preventDefault(); setOpen(false, true); }
  });
  document.addEventListener('click', (e) => { if (top.classList.contains('open') && !top.contains(e.target)) setOpen(false, false); });
  // keep Tab inside the open menu (button plus links)
  top.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !top.classList.contains('open')) return;
    const items = [btn, ...links()];
    const i = items.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); items[items.length - 1].focus(); }
    else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
  });
  mq.addEventListener('change', sync);
  window.addEventListener('pageshow', sync);
  sync();
})();

/* =========================================================
   Pendubot simulation
   A JavaScript copy of the MATLAB project: github.com/honwesley/pendubot
   Comments name the MATLAB file that each part follows. tests/check.cjs compares the two.
   Angles: q1 = link 1 from upright, q2 = link 2 relative to link 1, clockwise positive.
   x = [q1, q2, q1 rate, q2 rate]. SI units.
   The motor never switches off. A hybrid supervisor runs:
     - swing-up: energy pumping through collocated partial feedback linearization of the shoulder
     - balance: the selected controller (PID, LQR, NMPC or fuzzy), once a short simulation
       ahead says that it will hold the arm
   The motor torque acts on the shoulder only. The elbow has no motor, only a little friction.
   ========================================================= */
(() => {
  const cv = typeof document === 'undefined' ? null : document.getElementById('pendubot');
  const testing = typeof module === 'object' && module.exports;   // tests/check.cjs, in Node
  if (!cv && !testing) return;

  // ---------- plant: params.m ----------
  // Masses, friction and the torque limit are assumptions (solid aluminum bars), not measurements.
  const G = 9.81, L1 = 11 * 0.0254, L2 = 11 * 0.0254;
  const m1 = 2700 * L1 * 0.0508 * 0.00635, m2 = 2700 * L2 * 0.0508 * 0.00635;
  const lc1 = L1 / 2, lc2 = L2 / 2, I1 = m1 * L1 * L1 / 12, I2 = m2 * L2 * L2 / 12;
  const B1 = 0.002, B2 = 0.0014;        // N·m·s/rad, shoulder and elbow friction
  const UMAX = 3;                       // N·m
  const H = 0.001;                      // s, physics and control step (1 kHz)
  // Plant constants with a point mass (kg) on the tip of link 2: params.m, add_tip_mass.m
  const plant = (tip = 0) => {
    const P = {
      a: I1 + m1 * lc1 * lc1 + m2 * L1 * L1 + tip * L1 * L1,
      d: I2 + m2 * lc2 * lc2 + tip * L2 * L2,
      h: m2 * L1 * lc2 + tip * L1 * L2,
      p: (m1 * lc1 + m2 * L1) * G + tip * L1 * G,
      s: m2 * lc2 * G + tip * L2 * G,
    };
    P.etop = P.p + P.s;
    return P;
  };
  const NOM = plant();                  // what the controllers believe, whatever is on the tip

  // ---------- gains: controller_params.m ----------
  const K = [-30.29586874990222, -26.19724593052928, -6.6802155543927695, -3.5032286340973524];  // LQR, Q = diag(10, 40, 1, 1), R = 2
  const P = [[203.14348173827764, 135.0334839206604, 44.09855899093712, 17.90800169729357],     // Riccati solution: V = z'Pz
             [135.0334839206604, 98.00580796831072, 29.803336229336367, 12.153577594561726],
             [44.09855899093712, 29.803336229336367, 9.734177421831816, 3.952892231609775],
             [17.90800169729357, 12.153577594561726, 3.952892231609775, 1.612213618608667]];
  const PC = [[14.252841181261989, 9.474144993503964, 3.094018829657127, 1.2564513607881194],     // chol(P)
              [0, 2.871651895751728, 0.1706868528384049, 0.08697963201571739],
              [0, 0, 0.3634431204839054, 0.13911883396193422],
              [0, 0, 0, 0.0813885141394802]];
  const Q = [10, 40, 1, 1], R = 2;
  const PID = { kp1: 3.2789, kd1: 2.58753, ki1: 2, kp2: 25.21231, kd2: 3.42211 };
  const FZ = 30;                        // N·m, fuzzy input and output scale
  const NM = { nb: 8, per: 10, h: 0.005, every: 10, iters: 3 };   // 0.4 s horizon, 8 blocks, a new plan every 10 ms
  const SW = { kp: 4, kd: 1.6, ke: 4.6, kx: 3, kick: 8 };
  const CATCH = 40, LOSE = 120, AHEAD = 200, AHEAD_H = 0.002;     // hand-off thresholds on V, 0.4 s look-ahead

  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const clampU = (u) => Math.max(-UMAX, Math.min(UMAX, u));
  const err = (x, z = [0, 0, 0, 0]) => { z[0] = wrap(x[0]); z[1] = wrap(x[1]); z[2] = x[2]; z[3] = x[3]; return z; };
  const cost = (z) => { let s = 0; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s += z[i] * P[i][j] * z[j]; return s; };
  const lqrU = (z) => -(K[0] * z[0] + K[1] * z[1] + K[2] * z[2] + K[3] * z[3]);

  // Accelerations: pendubot_dynamics.m. e1 and e2 are disturbance torques on the shoulder and the elbow.
  const acc = [0, 0];
  function accel(q1, q2, w1, w2, u, c, e1, e2) {
    const s2 = Math.sin(q2), c2 = Math.cos(q2), s12 = Math.sin(q1 + q2);
    const M11 = c.a + c.d + 2 * c.h * c2, M12 = c.d + c.h * c2, M22 = c.d;
    const r1 = u + e1 + c.h * s2 * (2 * w1 * w2 + w2 * w2) + c.p * Math.sin(q1) + c.s * s12 - B1 * w1;
    const r2 = e2 - c.h * s2 * w1 * w1 + c.s * s12 - B2 * w2;
    const det = M11 * M22 - M12 * M12;
    acc[0] = (M22 * r1 - M12 * r2) / det;
    acc[1] = (M11 * r2 - M12 * r1) / det;
  }
  // One RK4 step, in place
  function rk4(x, u, h, c, e1 = 0, e2 = 0) {
    const a = x[0], b = x[1], p = x[2], q = x[3], k = h / 2;
    accel(a, b, p, q, u, c, e1, e2);
    const p1 = acc[0], q1 = acc[1], pa = p + k * p1, qa = q + k * q1;
    accel(a + k * p, b + k * q, pa, qa, u, c, e1, e2);
    const p2 = acc[0], q2 = acc[1], pb = p + k * p2, qb = q + k * q2;
    accel(a + k * pa, b + k * qa, pb, qb, u, c, e1, e2);
    const p3 = acc[0], q3 = acc[1], pc = p + h * p3, qc = q + h * q3;
    accel(a + h * pb, b + h * qb, pc, qc, u, c, e1, e2);
    x[0] = a + h / 6 * (p + 2 * pa + 2 * pb + pc);
    x[1] = b + h / 6 * (q + 2 * qa + 2 * qb + qc);
    x[2] = p + h / 6 * (p1 + 2 * p2 + 2 * p3 + acc[0]);
    x[3] = q + h / 6 * (q1 + 2 * q2 + 2 * q3 + acc[1]);
  }
  function energy(x, c) {
    const c2 = Math.cos(x[1]);
    return 0.5 * (c.a + c.d + 2 * c.h * c2) * x[2] * x[2] + (c.d + c.h * c2) * x[2] * x[3] + 0.5 * c.d * x[3] * x[3]
      + c.p * Math.cos(x[0]) + c.s * Math.cos(x[0] + x[1]);
  }

  // ---------- swing-up: swingup_control.m ----------
  function swingup(x) {
    const c = NOM, w1 = x[2], w2 = x[3], s2 = Math.sin(x[1]), c2 = Math.cos(x[1]), s12 = Math.sin(x[0] + x[1]);
    const E = c.etop - energy(x, c);    // positive: too little energy
    let v = -SW.kp * wrap(x[0]) - SW.kd * w1 + E * (SW.ke * w1 + SW.kx * w2);
    if (Math.abs(w1) < 0.05 && Math.abs(w2) < 0.05 && Math.abs(E) > 0.2) v += SW.kick;   // start moving from rest
    const M12 = c.d + c.h * c2;
    const a2 = (-M12 * v - c.h * s2 * w1 * w1 + c.s * s12 - B2 * w2) / c.d;
    return (c.a + c.d + 2 * c.h * c2) * v + M12 * a2 - c.h * s2 * (2 * w1 * w2 + w2 * w2) - c.p * Math.sin(x[0]) - c.s * s12 + B1 * w1;
  }

  // ---------- balance controllers: balance_torque.m, fuzzy_torque.m ----------
  const newMem = () => ({ i: 0, plan: new Float64Array(NM.nb), wait: 0, solved: false });
  function pid(z, mem) {
    const a2 = z[0] + z[1], w2 = z[2] + z[3];
    mem.i = Math.max(-0.5, Math.min(0.5, mem.i + z[0] * H));
    return PID.kp1 * z[0] + PID.kd1 * z[2] + PID.kp2 * a2 + PID.kd2 * w2 + PID.ki1 * mem.i;
  }
  const IN = [-1, -0.4, 0, 0.4, 1], OUT = [-1, -0.5, 0, 0.5, 1];
  function fuzzy(z) {
    const unit = (v) => Math.max(-1, Math.min(1, v / FZ));
    const e = unit(-(K[0] * z[0] + K[1] * z[1])), de = unit(-(K[2] * z[2] + K[3] * z[3]));
    // Two neighbouring triangles are active on each input, so at most 4 of the 25 rules
    let i = 0, j = 0;
    while (i < 3 && e > IN[i + 1]) i++;
    while (j < 3 && de > IN[j + 1]) j++;
    const f = (e - IN[i]) / (IN[i + 1] - IN[i]), g = (de - IN[j]) / (IN[j + 1] - IN[j]);
    let num = 0, den = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      const w = Math.min(a ? f : 1 - f, b ? g : 1 - g);           // min AND
      num += w * OUT[Math.max(0, Math.min(4, i + a + j + b - 2))];  // rule table: the labels add up, limited to NB and PB
      den += w;
    }
    return FZ * num / den;
  }

  // ---------- NMPC: nmpc_predict.m, nmpc_solve.m ----------
  const NB = NM.nb, NR = 5 * NB * NM.per + 4, HJ = NM.h;
  const wq = Q.map((q) => Math.sqrt(HJ * q)), wr = Math.sqrt(HJ * R);
  const rx = new Float64Array(4), rz = [0, 0, 0, 0];
  // Weighted residuals r and average LQR torque per block for the plan v. Returns the cost, sum(r^2).
  function predict(z, v, r, base) {
    rx[0] = z[0]; rx[1] = z[1]; rx[2] = z[2]; rx[3] = z[3];
    let n = 0, J = 0;
    for (let b = 0; b < NB; b++) {
      let sum = 0;
      for (let s = 0; s < NM.per; s++) {
        err(rx, rz);
        const ub = clampU(lqrU(rz)), u = clampU(ub + v[b]);
        sum += ub / NM.per;
        for (let i = 0; i < 4; i++) { const w = wq[i] * rz[i]; r[n++] = w; J += w * w; }
        const w = wr * u; r[n++] = w; J += w * w;
        rk4(rx, u, HJ, NOM);
      }
      base[b] = sum;
    }
    err(rx, rz);
    for (let i = 0; i < 4; i++) {
      let w = 0;
      for (let j = i; j < 4; j++) w += PC[i][j] * rz[j];
      r[n++] = w; J += w * w;
    }
    return J;
  }
  const cand = () => ({ v: new Float64Array(NB), r: new Float64Array(NR), b: new Float64Array(NB), J: 0 });
  let best = cand(), trial = cand();
  const JAC = Array.from({ length: NB }, () => new Float64Array(NR)), scratch = new Float64Array(NB);
  const HES = Array.from({ length: NB }, () => new Float64Array(NB)), step8 = new Float64Array(NB);
  const LINE = [1, 0.5, 0.25, 0.1, 0.03];
  const evaluate = (z, c) => { c.J = predict(z, c.v, c.r, c.b); };
  const swap = () => { const t = best; best = trial; trial = t; };
  // Gauss-Newton with a line search on the full nonlinear model. Changes plan in place.
  function solve(z, plan) {
    best.v.set(plan); evaluate(z, best);                          // old plan
    trial.v.fill(0); evaluate(z, trial);                          // and plain LQR
    if (trial.J < best.J) swap();
    const v = new Float64Array(NB);
    for (let it = 0; it < NM.iters; it++) {
      v.set(best.v);
      const Jv = best.J;
      for (let k = 0; k < NB; k++) {                              // numerical Jacobian
        const e = best.b[k] + v[k] >= 0 ? -1e-2 : 1e-2, g = JAC[k];
        v[k] += e; predict(z, v, g, scratch); v[k] = best.v[k];
        for (let n = 0; n < NR; n++) g[n] = (g[n] - best.r[n]) / e;
      }
      let tr = 0;
      for (let a = 0; a < NB; a++) {
        const ga = JAC[a];
        for (let b = 0; b <= a; b++) { const gb = JAC[b]; let s = 0; for (let n = 0; n < NR; n++) s += ga[n] * gb[n]; HES[a][b] = s; }
        let s = 0; for (let n = 0; n < NR; n++) s += ga[n] * best.r[n];
        step8[a] = -s; tr += HES[a][a];
      }
      const reg = 1e-3 * Math.max(1e-6, tr / NB);
      for (let a = 0; a < NB; a++) {                              // Cholesky solve
        for (let b = 0; b <= a; b++) {
          let s = HES[a][b] + (a === b ? reg : 0);
          for (let k = 0; k < b; k++) s -= HES[a][k] * HES[b][k];
          HES[a][b] = a === b ? Math.sqrt(s) : s / HES[b][b];
        }
        let s = step8[a]; for (let k = 0; k < a; k++) s -= HES[a][k] * step8[k];
        step8[a] = s / HES[a][a];
      }
      for (let a = NB - 1; a >= 0; a--) {
        let s = step8[a]; for (let k = a + 1; k < NB; k++) s -= HES[k][a] * step8[k];
        step8[a] = s / HES[a][a];
      }
      best.J = Infinity;                                          // the best of the five steps, better or not
      for (const l of LINE) {
        for (let k = 0; k < NB; k++) trial.v[k] = Math.max(-2 * UMAX, Math.min(2 * UMAX, v[k] + l * step8[k]));
        evaluate(z, trial);
        if (trial.J < best.J) swap();
      }
      if (best.J >= Jv * (1 - 1e-6)) { plan.set(v); return; }     // no more improvement: keep the previous plan
    }
    plan.set(best.v);
  }
  function nmpc(z, mem, every) {
    mem.solved = mem.wait <= 0;
    if (mem.solved) { solve(z, mem.plan); mem.wait = every; }
    mem.wait--;
    return clampU(lqrU(z)) + mem.plan[0];
  }
  const balance = (kind, z, mem, every = NM.every) =>
    (kind === 'pid' ? pid(z, mem) : kind === 'fuzzy' ? fuzzy(z) : kind === 'nmpc' ? nmpc(z, mem, every) : lqrU(z));

  // ---------- switching: can_balance.m, hybrid_controller.m ----------
  // Would this controller hold the arm from here? Simulates 0.4 s ahead. LQR stands in for NMPC, which would be too slow.
  function canBalance(kind, z) {
    const x = Float64Array.from(z), e = [0, 0, 0, 0], mem = newMem(), k = kind === 'nmpc' ? 'lqr' : kind;
    for (let n = 0; n < AHEAD; n++) {
      if (cost(err(x, e)) > LOSE) return false;
      rk4(x, clampU(balance(k, e, mem)), AHEAD_H, NOM);
    }
    return cost(err(x, e)) <= cost(z);
  }
  // One control step. s: { mode: 'swing' | 'balance', mem }. hold: true while the arm is held, so it can't be caught.
  function control(kind, x, s, { hold = false, lose = LOSE, every = NM.every } = {}) {
    const z = err(x), V = cost(z);
    if (s.mode === 'swing' && !hold && V < CATCH && canBalance(kind, z)) { s.mode = 'balance'; s.mem = newMem(); }
    else if (s.mode === 'balance' && V > lose) s.mode = 'swing';
    s.mem.solved = false;
    return clampU(s.mode === 'balance' ? balance(kind, z, s.mem, every) : swingup(x));
  }

  if (testing) { module.exports = { plant, control, rk4, newMem, wrap, H }; return; }

  // ---------- state ----------
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rad = Math.PI / 180;
  const START = { up: 0, down: Math.PI, lean: 30 * rad };        // link 1 start angles
  let x = Float64Array.from([reduce ? START.up : START.down, 0, 0, 0]);   // start hanging down: watch it swing up
  const sup = { mode: reduce ? 'balance' : 'swing', mem: newMem() };
  let u = 0, kind = 'lqr', solveUs = 0, grab = null;
  let tip = 0, real = plant();          // extra mass on the tip (kg), and the arm that carries it
  let pushLeft = 0, pushGlow = 0;       // control steps left of the push on joint 2
  const PUSH = 0.05, PUSH_STEPS = 100;  // N·m for 0.1 s, the push test in the MATLAB project
  let nmEvery = NM.every;               // steps between NMPC plans: 10 ms, or 20 ms on a slow device
  let running = true;                   // false after a reset: the arm is frozen and the motor is off until started
  const N = 600;                        // 10 s of history at 60 Hz
  const hist = { q1: new Float32Array(N), q2: new Float32Array(N), u: new Float32Array(N), e: new Float32Array(N) };
  let head = 0;

  // Times how long the arm takes to get, and stay, within 2 deg of upright
  const watch = { on: false, what: '', t: 0, last: 0 };
  const startWatch = (what) => { watch.on = !!what; watch.what = what; watch.t = 0; watch.last = 0; };
  if (!reduce) startWatch('Swing-up');
  const changed = () => { if (running) { startWatch(''); say(IDLE); } };   // a time from two different setups means nothing

  // ---------- controller picker ----------
  const NAMES = { pid: 'PID', lqr: 'LQR', nmpc: 'NMPC', fuzzy: 'Fuzzy' };
  const NOTES = {
    pid: 'Two PID loops, on the link 1 angle and the absolute link 2 angle, summed into one torque.',
    lqr: 'Full-state feedback from the Riccati solution on the linearized model.',
    nmpc: 'Plans torque 0.4 s ahead on the full nonlinear model, with a new plan every 10 ms.',
    fuzzy: '25 rules on the angle error and rate error, built from the LQR gains.',
  };
  const picker = document.querySelectorAll('[data-ctl]');
  const ctlNote = document.getElementById('ctl-note');
  const showNote = () => {
    if (ctlNote) ctlNote.textContent = kind === 'nmpc' && nmEvery > NM.every
      ? 'Plans torque 0.4 s ahead on the full nonlinear model. Planning every 20 ms instead of 10 to keep up on this device.' : NOTES[kind];
  };
  picker.forEach((btn) => btn.addEventListener('click', () => {
    if (kind === btn.dataset.ctl) return;
    kind = btn.dataset.ctl; sup.mem = newMem(); solveUs = 0; slow = 0; changed();
    picker.forEach((p) => p.setAttribute('aria-pressed', String(p === btn)));
    showNote();
  }));

  // ---------- reset and start ----------
  // A reset puts the arm in a known position with the motor off and time frozen
  // (upright would otherwise fall straight away). Start motor, or the same reset
  // button again, releases it.
  const resetBtns = document.querySelectorAll('[data-reset]');
  const startBtn = document.querySelector('[data-start]');
  const pushBtn = document.querySelector('[data-push]');
  const rigNote = document.getElementById('rig-status');
  const IDLE = 'Drag link 1, or press Push link 2.';
  let armed = null;
  const say = (text) => { if (rigNote && rigNote.textContent !== text) rigNote.textContent = text; };
  function setButtons() {
    resetBtns.forEach((b) => b.setAttribute('aria-pressed', String(!running && armed === b.dataset.reset)));
    if (startBtn) startBtn.disabled = running;
    if (pushBtn) pushBtn.disabled = !running;
    say(running ? IDLE : 'Motor off. Press Start motor, or the same position again.');
  }
  function resetTo(where) {
    x = Float64Array.from([START[where], 0, 0, 0]);
    u = 0; grab = null; pushLeft = 0; pushGlow = 0; solveUs = 0; startWatch('');
    sup.mode = where === 'down' ? 'swing' : 'balance'; sup.mem = newMem();
    hist.q1.fill(x[0] / rad); hist.q2.fill(0); hist.u.fill(0); hist.e.fill(energy(x, real) - real.etop);
    running = false; armed = where; setButtons();
  }
  function startMotor() {
    if (running) return;
    running = true; startWatch({ down: 'Swing-up', lean: '30° lean' }[armed] || ''); armed = null;
    last = performance.now(); setButtons();
  }
  resetBtns.forEach((b) => b.addEventListener('click', () => {
    if (!running && armed === b.dataset.reset) startMotor(); else resetTo(b.dataset.reset);
  }));
  if (startBtn) startBtn.addEventListener('click', startMotor);

  // ---------- push on joint 2, and extra mass on the tip ----------
  if (pushBtn) pushBtn.addEventListener('click', () => {
    if (!running) return;
    pushLeft = PUSH_STEPS; pushGlow = 0.45; startWatch('Push'); say(IDLE);
  });
  const massBtns = document.querySelectorAll('[data-mass]');
  massBtns.forEach((btn) => btn.addEventListener('click', () => {
    if (tip === Number(btn.dataset.mass)) return;
    tip = Number(btn.dataset.mass); real = plant(tip); changed();
    massBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    if (!running) hist.e.fill(energy(x, real) - real.etop);
  }));

  // ---------- drawing setup ----------
  const sA = document.getElementById('scope-a'), sB = document.getElementById('scope-b');
  const ctx = cv.getContext('2d'), cA = sA.getContext('2d'), cB = sB.getContext('2d');
  const css = (n) => getComputedStyle(cv).getPropertyValue(n).trim();  // read on the canvas: the rig sets its own palette
  const col = {};
  const readColors = () => { ['ink', 'steel', 'rule', 'link', 'ch1', 'ch2', 'signal', 'plate'].forEach((k) => { col[k] = css('--' + k); }); };
  readColors();
  document.addEventListener('themechange', readColors);

  let W = 0, Hh = 0, dpr = 1;
  const dims = new Map();
  function size() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    [cv, sA, sB].forEach((c) => {
      const r = c.getBoundingClientRect();
      c.width = r.width * dpr; c.height = r.height * dpr; dims.set(c, [r.width, r.height]);
    });
    [W, Hh] = dims.get(cv);
  }
  new ResizeObserver(size).observe(cv);
  size();

  const geom = () => {
    const scale = Hh * 0.44 / (L1 + L2), bx = W / 2, by = Hh * 0.5;
    const p1 = [bx + L1 * scale * Math.sin(x[0]), by - L1 * scale * Math.cos(x[0])];
    const a2 = x[0] + x[1];
    const p2 = [p1[0] + L2 * scale * Math.sin(a2), p1[1] - L2 * scale * Math.cos(a2)];
    return { scale, bx, by, p1, p2 };
  };

  // ---------- shove link 1 ----------
  // Only link 1 can be grabbed. A force on link 1 enters the equations as a torque on the shoulder
  // alone, so the free elbow still only feels gravity and the motion of link 1.
  const toLocal = (ev) => { const r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  let grabS = 0;   // where on link 1 it was grabbed, metres from the shoulder
  cv.addEventListener('pointerdown', (ev) => {
    const [mx, my] = toLocal(ev), { bx, by, p1 } = geom();
    const dx = p1[0] - bx, dy = p1[1] - by, len2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((mx - bx) * dx + (my - by) * dy) / len2));
    const cx = bx + t * dx, cy = by + t * dy;
    if (!running || Math.hypot(mx - cx, my - cy) > 36) return;
    grabS = Math.max(0.25, t) * L1;
    grab = [mx, my]; startWatch(''); say(IDLE); cv.setPointerCapture(ev.pointerId); ev.preventDefault();
  });
  cv.addEventListener('pointermove', (ev) => { if (grab) grab = toLocal(ev); });
  const release = () => { if (grab) startWatch('Shove'); grab = null; };
  cv.addEventListener('pointerup', release);
  cv.addEventListener('pointercancel', release);

  // Spring from the pointer to the grabbed point on link 1, mapped to a shoulder torque: tau = J^T F.
  function external() {
    if (!grab) return 0;
    const { scale, bx, by } = geom();
    const tx = (grab[0] - bx) / scale, ty = (by - grab[1]) / scale;   // pointer in metres, y up
    const px = grabS * Math.sin(x[0]), py = grabS * Math.cos(x[0]);
    const jx = grabS * Math.cos(x[0]), jy = -grabS * Math.sin(x[0]);
    let Fx = 60 * (tx - px) - 2 * jx * x[2], Fy = 60 * (ty - py) - 2 * jy * x[2];
    const Fm = Math.hypot(Fx, Fy); if (Fm > 30) { Fx *= 30 / Fm; Fy *= 30 / Fm; }
    return jx * Fx + jy * Fy;
  }

  // ---------- step ----------
  let owed = 0;   // simulated time still to run, so no fraction of a step is lost between frames
  function step(dt) {
    owed += dt;
    while (owed >= H) {
      owed -= H;
      const c0 = performance.now();
      u = control(kind, x, sup, { hold: !!grab, every: nmEvery });
      const us = (performance.now() - c0) * 1000;
      // NMPC only plans every 10 ms, so time its plans; time every update for the others
      if (!(sup.mode === 'balance' && kind === 'nmpc')) solveUs = 0.98 * solveUs + 0.02 * us;
      else if (sup.mem.solved) solveUs = 0.9 * solveUs + 0.1 * us;
      const pushing = pushLeft > 0;
      rk4(x, u, H, real, external(), pushing ? PUSH : 0);
      if (pushing) { pushLeft--; continue; }                      // the clock starts when the push ends
      if (watch.on) {
        watch.t += H;
        if (Math.max(Math.abs(wrap(x[0])), Math.abs(wrap(x[1]))) > 2 * rad) watch.last = watch.t;
        else if (watch.t - watch.last >= 1) {                     // stayed there for a second
          say(watch.last ? `${watch.what}: within 2° after ${(watch.last + H).toFixed(2)} s with ${NAMES[kind]}.` : `${watch.what}: never left 2° with ${NAMES[kind]}.`);
          watch.on = false;
        }
      }
    }
  }

  // ---------- draw ----------
  function drawRig() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, Hh);
    const { scale, bx, by, p1, p2 } = geom();
    ctx.fillStyle = col.rule; ctx.fillRect(bx - 70, by + 18, 140, 8);
    ctx.fillStyle = col.steel; ctx.fillRect(bx - 9, by, 18, 22);
    ctx.setLineDash([4, 6]); ctx.strokeStyle = col.rule; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(bx, by, (L1 + L2) * scale, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    if (grab) {
      const gx = bx + grabS * scale * Math.sin(x[0]), gy = by - grabS * scale * Math.cos(x[0]);
      ctx.strokeStyle = col.signal; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(grab[0], grab[1]); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col.signal; ctx.beginPath(); ctx.arc(grab[0], grab[1], 5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = col.ink; ctx.lineWidth = 14;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
    ctx.strokeStyle = col.link; ctx.lineWidth = 11;
    ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
    if (tip > 0) {                                                // extra mass, area in proportion
      ctx.fillStyle = col.ch2; ctx.beginPath(); ctx.arc(p2[0], p2[1], 30 * Math.sqrt(tip), 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = col.signal; ctx.beginPath(); ctx.arc(bx, by, 12, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col.plate; ctx.beginPath(); ctx.arc(bx, by, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col.plate; ctx.strokeStyle = col.ink; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(p1[0], p1[1], 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (Math.abs(u) > 0.02) {
      ctx.strokeStyle = col.ch1; ctx.lineWidth = 3;
      const span = Math.min(Math.abs(u) / UMAX, 1) * Math.PI * 0.9;
      ctx.beginPath(); ctx.arc(bx, by, 21, -Math.PI / 2, -Math.PI / 2 + Math.sign(u) * span, u < 0); ctx.stroke();
    }
    if (pushGlow > 0) {                                           // clockwise arrow around the elbow
      const r = 20, a = 0.9;
      ctx.globalAlpha = Math.min(1, pushGlow / 0.25); ctx.strokeStyle = ctx.fillStyle = col.ch2; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p1[0], p1[1], r, -Math.PI * 0.8, a - 0.25); ctx.stroke();
      const ax = p1[0] + r * Math.cos(a), ay = p1[1] + r * Math.sin(a), tx = -Math.sin(a), ty = Math.cos(a);
      ctx.beginPath(); ctx.moveTo(ax + 5 * tx, ay + 5 * ty);
      ctx.lineTo(ax - 7 * tx + 7 * ty, ay - 7 * ty - 7 * tx); ctx.lineTo(ax - 7 * tx - 7 * ty, ay - 7 * ty + 7 * tx);
      ctx.fill(); ctx.globalAlpha = 1;
    }
  }
  function drawScope(c, el, series) {
    const [w, h] = dims.get(el);
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    c.strokeStyle = 'rgba(255,247,232,.1)'; c.lineWidth = 1;
    for (let i = 1; i < 10; i++) { const gx = w * i / 10; c.beginPath(); c.moveTo(gx, 0); c.lineTo(gx, h); c.stroke(); }
    for (let i = 1; i < 4; i++) { const gy = h * i / 4; c.beginPath(); c.moveTo(0, gy); c.lineTo(w, gy); c.stroke(); }
    series.forEach(([arr, color, sc]) => {
      c.strokeStyle = color; c.lineWidth = 1.6; c.beginPath();
      for (let i = 0; i < N; i++) {
        const v = arr[(head + i) % N], px = w * i / (N - 1), py = h / 2 - Math.max(-1, Math.min(1, v / sc)) * (h / 2 - 5);
        i ? c.lineTo(px, py) : c.moveTo(px, py);
      }
      c.stroke();
    });
  }

  // ---------- telemetry ----------
  const T = {};
  ['mode', 'q1', 'q2', 'w1', 'w2', 'u', 'e', 'solve'].forEach((k) => { T[k] = document.getElementById('t-' + k); });
  const fx = (v, d) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d);
  const deg = (r) => fx(r / rad, 1) + '°';
  const MODE = { swing: 'Swinging up', balance: 'Balancing' };
  setButtons();

  let last = performance.now(), acc60 = 0, visible = true, tick = 0, slow = 0;
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; }).observe(cv);
  function frame(now) {
    const dt = Math.max(0, Math.min((now - last) / 1000, 1 / 20)); last = now;
    if (visible && !document.hidden) {
      if (running) {
        const c0 = performance.now();
        step(dt);
        // If NMPC planning takes over 60% of real time for about half a second, plan half as often
        if (kind === 'nmpc' && sup.mode === 'balance' && nmEvery === NM.every) {
          slow = performance.now() - c0 > 600 * dt ? slow + dt : Math.max(0, slow - dt);
          if (slow > 0.5) { nmEvery = 2 * NM.every; showNote(); }
        }
      }
      pushGlow = Math.max(0, pushGlow - dt);
      acc60 += dt;
      while (acc60 >= 1 / 60) {
        acc60 -= 1 / 60;
        hist.q1[head] = wrap(x[0]) / rad; hist.q2[head] = wrap(x[1]) / rad;
        hist.u[head] = u; hist.e[head] = energy(x, real) - real.etop; head = (head + 1) % N;
      }
      drawRig();
      drawScope(cA, sA, [[hist.q1, col.ch1, 180], [hist.q2, col.ch2, 180]]);
      drawScope(cB, sB, [[hist.u, col.ch1, UMAX], [hist.e, col.ch2, 1.5]]);
      if (++tick % 6 === 0) {
        T.mode.textContent = !running ? 'Motor off' : grab ? 'Held' : MODE[sup.mode];
        T.mode.dataset.mode = !running ? 'off' : grab ? 'held' : sup.mode;
        T.q1.textContent = deg(wrap(x[0])); T.q2.textContent = deg(wrap(x[1]));
        T.w1.textContent = fx(x[2], 2); T.w2.textContent = fx(x[3], 2);
        T.u.textContent = fx(u, 2); T.e.textContent = fx(energy(x, real) - real.etop, 3);
        T.solve.textContent = solveUs < 1 ? '< 1' : solveUs < 10 ? solveUs.toFixed(1) : Math.round(solveUs).toString();
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

/* =========================================================
   Lightbox
   ========================================================= */
(() => {
  const dlg = document.getElementById('lightbox');
  if (!dlg) return;
  const img = dlg.querySelector('img'), cap = dlg.querySelector('.lb-cap');
  const view = dlg.querySelector('.lb-view'), zoomBtn = dlg.querySelector('.lb-zoom');
  let opener = null;
  // Zoom to at least twice the fitted size, keeping the clicked point (or the middle) in view.
  function zoom(on, fx = .5, fy = .5) {
    if (on && !img.naturalWidth) return;
    img.style.width = on ? Math.max(img.naturalWidth, img.clientWidth * 2) + 'px' : '';
    dlg.classList.toggle('zoomed', on);
    zoomBtn.setAttribute('aria-pressed', String(on));
    if (on) {
      view.scrollLeft = fx * img.offsetWidth - view.clientWidth / 2;
      view.scrollTop = fy * img.offsetHeight - view.clientHeight / 2;
    }
  }
  zoomBtn.addEventListener('click', () => zoom(!dlg.classList.contains('zoomed')));
  img.addEventListener('click', (e) => {
    const r = img.getBoundingClientRect();
    zoom(!dlg.classList.contains('zoomed'), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  document.querySelectorAll('.shot[data-full]').forEach((btn) => {
    const alt = btn.querySelector('img')?.alt || '';
    btn.setAttribute('aria-label', 'Enlarge: ' + alt);
    btn.addEventListener('click', () => {
      zoom(false); opener = btn; img.src = btn.dataset.full; img.alt = alt; cap.textContent = alt;
      dlg.showModal();
    });
  });
  dlg.querySelector('.lb-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => {
    opener?.focus();
    setTimeout(() => { if (!dlg.open) { zoom(false); img.removeAttribute('src'); } }, 260);  // after the fade
  });
})();

/* =========================================================
   Projects page filter, with cards gliding to new spots
   ========================================================= */
(() => {
  const grid = document.getElementById('tiles');
  if (!grid) return;
  const chips = [...document.querySelectorAll('.chip')];
  const tiles = [...grid.querySelectorAll('.card')];
  const count = document.getElementById('count');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function apply(filter) {
    const before = new Map(tiles.filter((t) => !t.hidden).map((t) => [t, t.getBoundingClientRect()]));
    tiles.forEach((t) => { t.hidden = filter !== 'all' && !t.dataset.cats.split(' ').includes(filter); });
    count.textContent = tiles.filter((t) => !t.hidden).length;
    const c = count.parentElement; c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump');
    if (reduce) return;
    tiles.filter((t) => !t.hidden).forEach((t) => {
      t.querySelectorAll('.card-media').forEach((el) => { el.style.animation = 'none'; });
      const a = before.get(t), b = t.getBoundingClientRect();
      if (a) {
        const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / b.width;
        if (dx || dy || sx !== 1) {
          t.animate([{ transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${sx})` },
                     { transformOrigin: 'top left', transform: 'none' }],
                    { duration: 250, easing: 'cubic-bezier(.2,.7,.2,1)' });
        }
      } else {
        t.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }],
                  { duration: 220, easing: 'ease-out' });
      }
    });
  }

  chips.forEach((c) => c.addEventListener('click', () => {
    chips.forEach((x) => x.setAttribute('aria-pressed', String(x === c)));
    apply(c.dataset.filter);
    history.replaceState(null, '', c.dataset.filter === 'all' ? location.pathname : '#' + c.dataset.filter);
  }));

  const start = location.hash.slice(1);
  const chip = chips.find((c) => c.dataset.filter === start);
  if (chip) chip.click();
})();

/* =========================================================
   About page: sticky section titles sit just under the site header
   ========================================================= */
(() => {
  const heads = [...document.querySelectorAll('.ab-head')];
  if (!heads.length) return;
  const top = document.querySelector('.top');
  let topH = 56;
  const measure = () => {
    // the heads stick just under the header (CSS: top = --top-h + its 1px border)
    topH = top ? top.getBoundingClientRect().height : 0;
  };
  let ticking = false;
  const update = () => {
    ticking = false;
    // stuck only while pinned under the header, not after its section has scrolled away
    heads.forEach((h) => h.classList.toggle('stuck', Math.abs(h.getBoundingClientRect().top - topH) < 1));
  };
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  measure(); update();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => { measure(); update(); });
  if (top) new ResizeObserver(() => { measure(); update(); }).observe(top);
})();

/* =========================================================
   Motion: scroll reveals, card tilt, closing panel. The look lives in styles.css, section 18.
   Only what starts below the fold is hidden, so nothing flashes, and without this script
   everything is simply visible.
   ========================================================= */
(() => {
  if (typeof document === 'undefined' || !('IntersectionObserver' in window)) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const MEDIA = '.cards-feature .card-media, .fig .shot, .ab-fig .shot, .ab-video video, .p-video';
  const SIDE = '.did li, .steps li, .how li, .timeline > li, .worklist li';
  const RISE = '.cards-all .card, .band-head .label, .band-head .section-h, .more-link, .cards-feature .card-body, .showcase-text > *, .rig, ' +
    '.p-summary, .impact, .p-sec h2, .p-sec > p, .pairs dt, .pairs dd, .p-aside h2, .toollist li, .doclist li, .rating, ' +
    '.figs-h, .fig figcaption, .ab-fig figcaption, .pn, .sub-h, .awards li, .edu > *, .skills > div, .exp-page > .actions, .ab-head > *, .ab-foot';
  const fold = innerHeight;
  const items = [...document.querySelectorAll([MEDIA, SIDE, RISE].join())].filter((el) => el.getBoundingClientRect().top > fold);
  items.forEach((el) => {
    if (el.parentElement.closest('.rv')) return;  // a parent already brings it in
    el.classList.add('rv');
    if (el.matches(MEDIA)) el.classList.add('rv-media');
    else if (el.matches(SIDE)) el.classList.add('rv-side');
  });

  const show = (el, i = 0) => {
    if (!el.classList.contains('rv') || el.classList.contains('in')) return;
    io.unobserve(el);
    const wait = Math.min(i, 8) * 70;
    el.style.setProperty('--d', wait + 'ms');
    el.classList.add('in');
    if (el.matches('.rating')) stars(el);
    // hand the element back to its own styles, so hover effects work normally
    setTimeout(() => { el.classList.remove('rv', 'rv-media', 'rv-side', 'in'); el.style.removeProperty('--d'); }, wait + 950);
  };
  const stars = (el) => { el.classList.add('stars-in'); };
  const io = new IntersectionObserver((entries) => {
    entries.filter((e) => e.isIntersecting).forEach((e, i) => show(e.target, i));
  }, { rootMargin: '0px 0px -7% 0px' });
  document.querySelectorAll('.rv').forEach((el) => io.observe(el));
  // keyboard users never land on something still hidden
  document.addEventListener('focusin', (e) => { const el = e.target.closest('.rv'); if (el) show(el); });

  const rules = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.remove('undrawn'); rules.unobserve(e.target); }
  }), { rootMargin: '0px 0px -7% 0px' });
  document.querySelectorAll('.band-head, .figs-h').forEach((el) => {
    if (el.getBoundingClientRect().top > fold) { el.classList.add('undrawn'); rules.observe(el); }
  });

  // The closing panel sits behind the page, so watch the end of the page instead of the panel.
  const foot = document.querySelector('.foot'), main = document.getElementById('main');
  if (foot && main && main.getBoundingClientRect().bottom > fold) {
    foot.classList.add('foot-wait');
    const go = () => { foot.classList.remove('foot-wait'); foot.classList.add('foot-go'); removeEventListener('scroll', check); };
    const check = () => { if (main.getBoundingClientRect().bottom < innerHeight * .6) go(); };
    addEventListener('scroll', check, { passive: true });
    foot.addEventListener('focusin', go, { once: true });
  }

  // Cards lean toward the pointer
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    document.querySelectorAll('.card, .plate-fig').forEach((card) => {
      const m = card.querySelector('.card-media, picture');
      if (!m) return;
      card.addEventListener('pointermove', (e) => {
        const r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        m.style.setProperty('--ry', (x * 7).toFixed(2) + 'deg');
        m.style.setProperty('--rx', (-y * 7).toFixed(2) + 'deg');
        m.style.setProperty('--mx', ((x + .5) * 100).toFixed(1) + '%');
        m.style.setProperty('--my', ((y + .5) * 100).toFixed(1) + '%');
      });
      card.addEventListener('pointerleave', () => ['--rx', '--ry', '--mx', '--my'].forEach((k) => m.style.removeProperty(k)));
    });
  }
})();
