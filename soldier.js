/* Weary Soldier Cursor-Chaser
 * - Stands and runs ONLY on solid ledges (text baselines, cards, buttons, and background signal-graph lines)
 * - Uses a Ghost of Tsushima-style grappling rope (kaginawa) to swing & vault to higher ledges
 * - Gets left behind when the page scrolls and must climb/chase back to reclaim his sword (the cursor)
 * - Features battle-weary resting poses inspired by a lone soldier who lost everything but his sword
 */
(function initWearySoldier() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (window.matchMedia('(pointer: coarse)').matches) return;

  const canvas = document.getElementById('runnerCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let width = 0, height = 0, dpr = 1;
  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    refreshDomLedges();
  }

  /* ─── Pointer & Shake Tracking ─── */
  const mouse = {
    x: window.innerWidth * 0.65,
    y: window.innerHeight * 0.45,
    seen: false,
    lastMoveTime: 0,
    shakeScore: 0,
    lastDxSign: 0
  };

  window.addEventListener('pointermove', (e) => {
    const now = performance.now();
    const dx = e.clientX - mouse.x;
    const dy = e.clientY - mouse.y;
    const step = Math.hypot(dx, dy);

    const dxSign = Math.abs(dx) > 4 ? Math.sign(dx) : 0;
    if (dxSign !== 0 && mouse.lastDxSign !== 0 && dxSign !== mouse.lastDxSign && step > 10) {
      mouse.shakeScore = Math.min(4.2, mouse.shakeScore + 1.15);
    }
    if (dxSign !== 0) mouse.lastDxSign = dxSign;

    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.seen = true;
    mouse.lastMoveTime = now;
  }, { passive: true });

  /* ─── Solid Platform Collection (DOM Texts/Cards + Background Signal Lines) ─── */
  const DOM_SELECTOR = [
    'h1', 'h2', 'h3', 'p', 'a.btn-primary', 'a.btn-outline', 'a.btn-nav', 'button.btn-primary',
    '.hero-role', '.hero-meta-item', '.hero-portrait-card', '.hero-portrait-footer',
    '.section-eyebrow', '.svc-card', '.case-item', '.snapshot-card', '.process-step',
    '.contact-card', '.contact-form-box', '.cert-card', '.skill-group',
    '.principle-card', '.interests-panel', '.tag', '.case-tag', '.fact-item', '.tl-item', 'nav', 'footer'
  ].join(',');

  let domLedges = [];
  let domRefreshTimer = 0;

  function refreshDomLedges() {
    const out = [];
    const els = document.querySelectorAll(DOM_SELECTOR);
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const r = el.getBoundingClientRect();
      if (r.width < 22 || r.height < 6) continue;
      if (r.bottom < -60 || r.top > height + 60) continue;
      if (r.right < 0 || r.left > width) continue;

      const tag = el.tagName;
      if (tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'P') {
        /* Text baseline as a solid platform */
        if (r.bottom >= 24 && r.bottom <= height - 6) {
          out.push({ x1: r.left, x2: r.right, y: r.bottom, kind: 'text' });
        }
      } else {
        /* Top surface of cards, buttons, tags, nav, footer */
        if (r.top >= 24 && r.top <= height - 6) {
          out.push({ x1: r.left, x2: r.right, y: r.top, kind: 'box' });
        }
      }
    }
    domLedges = out;
  }

  function getAllLedges() {
    const bg = Array.isArray(window.__SIGNAL_LEDGES__) ? window.__SIGNAL_LEDGES__ : [];
    const all = domLedges.slice();
    for (let i = 0; i < bg.length; i++) {
      const l = bg[i];
      if (l.y >= 24 && l.y <= height - 10 && l.x2 - l.x1 >= 24) {
        all.push({ x1: l.x1, x2: l.x2, y: l.y, kind: 'line' });
      }
    }
    /* Safety floor along bottom of viewport */
    all.push({ x1: 0, x2: width, y: height - 8, kind: 'floor', isFloor: true });
    return all;
  }

  /* Find the solid ledge closest beneath/beside the cursor so his feet NEVER float in air */
  function findCursorStandPoint(ledges, mx, my) {
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < ledges.length; i++) {
      const l = ledges[i];
      const clampedX = Math.max(l.x1 + 6, Math.min(l.x2 - 6, mx));
      const dx = Math.abs(clampedX - mx);
      /* Prefer ledges slightly below the cursor tip (my + 8..22), penalize ledges above */
      const dy = l.y - (my + 12);
      const vertPenalty = dy < -14 ? Math.abs(dy) * 2.8 : Math.abs(dy) * 1.15;
      const floorBias = l.isFloor ? 38 : 0;
      const score = dx * 1.35 + vertPenalty + floorBias;
      if (score < bestScore) {
        bestScore = score;
        best = { x: clampedX, y: l.y, ledge: l };
      }
    }
    return best || { x: mx, y: height - 8, ledge: null };
  }

  /* ─── Soldier State ─── */
  const REST_POSES = ['sketch_rest', 'back_lean', 'clutch_sword', 'tend_blade', 'last_stand'];
  const runner = {
    x: Math.min(200, window.innerWidth * 0.22),
    y: window.innerHeight - 8,
    vx: 0,
    vy: 0,
    grounded: true,
    currentLedge: null,
    dropThroughY: -1,
    facing: 1,
    stride: 0,
    landSquash: 0,
    state: 'idle', /* idle | confused | run | grapple | climb_cursor | pant | rest */
    restPose: 'sketch_rest',
    poseIndex: 0,
    stateTimer: 0,
    jumpCooldown: 0,
    grappleCooldown: 0,
    emote: '',
    emoteTimer: 0,
    caughtMouseX: 0,
    caughtMouseY: 0,
    /* Anti-loop & adaptive route planning */
    bestDist: Infinity,
    bestY: Infinity,
    stuckTimer: 0,
    stuckCount: 0,
    detour: null,       /* { x, y, timer } — alternate longer staircase route */
    detourSide: 1,
    lastGoalMouseX: 0,
    lastGoalMouseY: 0,
    cloak: [],
    grapple: {
      phase: 'none', /* throw | swing | climb | cling */
      timer: 0,
      climbPhase: 0,
      ax: 0,
      ay: 0,
      len: 100,
      angle: 0,
      angVel: 0,
      targetDir: 1
    }
  };

  const dust = [];
  const sparks = [];

  function spawnDust(x, y, vx, vy, count) {
    for (let i = 0; i < count; i++) {
      dust.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 3,
        vx: vx + (Math.random() - 0.5) * 26,
        vy: vy - Math.random() * 20,
        r: 1.3 + Math.random() * 1.8,
        alpha: 0.45
      });
    }
  }

  function spawnSparks(x, y, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 75;
      sparks.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.28 + Math.random() * 0.16,
        maxLife: 0.42
      });
    }
  }

  function setEmote(symbol, duration) {
    runner.emote = symbol;
    runner.emoteTimer = duration;
  }

  /* Leave the soldier behind in page space when scrolling! */
  let lastScrollY = window.scrollY;
  window.addEventListener('scroll', () => {
    const sy = window.scrollY;
    const delta = sy - lastScrollY;
    lastScrollY = sy;
    if (Math.abs(delta) < 0.5) return;

    runner.y = Math.max(-95, Math.min(height + 95, runner.y - delta));
    runner.grounded = false;
    runner.currentLedge = null;
    if (runner.state === 'grapple') runner.grapple.ay -= delta;
    if (runner.state === 'climb_cursor') {
      runner.state = 'run';
      runner.stateTimer = 0;
      setEmote('!', 0.5);
    }
    for (const seg of runner.cloak) seg.y -= delta;
    for (const p of dust) p.y -= delta;
    for (const s of sparks) s.y -= delta;
    refreshDomLedges();

    if (mouse.seen && (runner.state === 'rest' || runner.state === 'pant') && Math.abs(delta) > 6) {
      runner.state = 'run';
      runner.stateTimer = 0;
      setEmote('!', 0.55);
    }
  }, { passive: true });

  window.addEventListener('resize', resize);
  resize();

  /* Find an alternate stepping-stone ledge (longer staircase route left or right) when direct path fails */
  function findDetourLedge(ledges, goalX, goalY, preferSide) {
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < ledges.length; i++) {
      const l = ledges[i];
      if (l.isFloor) continue;
      const rise = runner.y - l.y;
      /* Reachable by a jump (20..100px) OR a clean grapple swing (100..210px) */
      if (rise < 20 || rise > 210) continue;
      if (l.y < goalY - 40) continue;

      const midX = (l.x1 + l.x2) * 0.5;
      const targetX = Math.max(l.x1 + 10, Math.min(l.x2 - 10, goalX));
      const side = Math.sign(targetX - runner.x) || 1;
      const hDist = Math.abs(targetX - runner.x);
      if (hDist > 420) continue;

      /* Prefer jumpable stepping stones and the requested alternate side */
      const sidePenalty = (preferSide && side !== preferSide) ? 160 : 0;
      const climbPenalty = rise > 96 ? 70 : 0;
      const score = hDist * 0.7 + Math.abs(l.y - goalY) * 0.6 + sidePenalty + climbPenalty;
      if (score < bestScore) {
        bestScore = score;
        best = { x: targetX, y: l.y, ledge: l, midX };
      }
    }
    return best;
  }

  /* ─── Ghost of Tsushima Grappling Hook (Kaginawa) ─── */
  function pickGrappleAnchor(goalX, goalY, ledges) {
    const desiredDir = Math.sign(goalX - runner.x) || runner.facing;
    const minY = Math.max(22, Math.min(runner.y, goalY) - 130);
    const maxY = runner.y - 58;
    const candidates = [];

    /* 1. Background signal-graph junction nodes */
    const bgNodes = Array.isArray(window.__SIGNAL_NODES__) ? window.__SIGNAL_NODES__ : [];
    for (let i = 0; i < bgNodes.length; i++) {
      const n = bgNodes[i];
      if (n.y >= minY && n.y <= maxY) candidates.push({ x: n.x, y: n.y });
    }

    /* 2. High solid ledge corners */
    for (let i = 0; i < ledges.length; i++) {
      const l = ledges[i];
      if (l.isFloor || l.y < minY || l.y > maxY) continue;
      candidates.push({ x: l.x1 + 8, y: l.y });
      candidates.push({ x: l.x2 - 8, y: l.y });
    }

    const idealX = runner.x + desiredDir * Math.min(130, Math.max(45, Math.abs(goalX - runner.x) * 0.55));
    const idealY = Math.max(28, Math.min(maxY - 12, (runner.y + goalY) * 0.5 - 48));

    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const distFromRunner = Math.hypot(c.x - runner.x, c.y - runner.y);
      if (distFromRunner < 68 || distFromRunner > 260) continue;
      const score = Math.hypot(c.x - idealX, c.y - idealY);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }

    if (best) return best;

    /* Fallback: snap cleanly to the 64px architectural blueprint grid overhead */
    const GRID = 64;
    return {
      x: Math.max(48, Math.min(width - 48, Math.round(idealX / GRID) * GRID)),
      y: Math.max(28, Math.min(maxY, Math.round(idealY / GRID) * GRID))
    };
  }

  function startGrapple(goalX, goalY, ledges) {
    const anchor = pickGrappleAnchor(goalX, goalY, ledges);
    const dx = runner.x - anchor.x;
    const dy = (runner.y - 16) - anchor.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 52) return false;

    runner.state = 'grapple';
    runner.stateTimer = 0;
    runner.grounded = false;
    runner.currentLedge = null;
    runner.grappleCooldown = 2.2;
    runner.facing = Math.sign(goalX - runner.x) || runner.facing;

    runner.grapple.phase = 'throw';
    runner.grapple.timer = 0;
    runner.grapple.ax = anchor.x;
    runner.grapple.ay = anchor.y;
    runner.grapple.len = Math.min(220, dist);
    runner.grapple.angle = Math.atan2(dx, dy); /* 0 = straight down beneath anchor */
    runner.grapple.targetDir = Math.sign(goalX - runner.x) || runner.facing;
    runner.grapple.angVel = runner.grapple.targetDir * 2.6;
    return true;
  }

  /* Hook the rope directly onto the cursor itself and climb up when no solid base is nearby */
  function startCursorClimb() {
    const ax = mouse.x + 3;
    const ay = mouse.y + 6;
    const dx = runner.x - ax;
    const dy = (runner.y - 16) - ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 22) return false;

    runner.state = 'climb_cursor';
    runner.stateTimer = 0;
    runner.grounded = false;
    runner.currentLedge = null;
    runner.vx = 0;
    runner.vy = 0;
    runner.facing = Math.sign(ax - runner.x) || runner.facing;
    runner.caughtMouseX = mouse.x;
    runner.caughtMouseY = mouse.y;

    runner.grapple.phase = 'throw';
    runner.grapple.timer = 0;
    runner.grapple.climbPhase = 0;
    runner.grapple.ax = ax;
    runner.grapple.ay = ay;
    runner.grapple.len = dist;
    runner.grapple.angle = Math.atan2(dx, Math.max(8, dy));
    runner.grapple.angVel = 0;
    return true;
  }

  /* ─── Drawing Helpers ─── */
  function drawHelmetOnGround(hx, hy, dir) {
    ctx.save();
    ctx.translate(hx, hy);
    /* Rounded iron knight helm resting on the solid ledge */
    ctx.beginPath();
    ctx.arc(0, -3.2, 3.8, Math.PI, 0, false);
    ctx.lineTo(3.8, 0);
    ctx.lineTo(-3.8, 0);
    ctx.closePath();
    ctx.fillStyle = '#2A3444';
    ctx.fill();
    ctx.strokeStyle = '#9FB6D4';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    /* Visor T-slit */
    ctx.strokeStyle = '#090B10';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(dir * 0.4, -2.5);
    ctx.lineTo(dir * 3.1, -2.5);
    ctx.moveTo(dir * 1.8, -2.5);
    ctx.lineTo(dir * 1.8, -0.4);
    ctx.stroke();
    ctx.restore();
  }

  function drawTatteredCloak(anchorX, anchorY, dir, t, droop) {
    if (droop) {
      /* Heavy draped cloak pooled behind seated/kneeling soldier */
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.quadraticCurveTo(anchorX - dir * 7.5, anchorY + 5, anchorX - dir * 9.5, 0);
      ctx.lineTo(anchorX - dir * 3, 0);
      ctx.quadraticCurveTo(anchorX - dir * 2, anchorY + 6, anchorX + dir * 0.5, anchorY + 2);
      ctx.closePath();
      ctx.fillStyle = 'rgba(72, 98, 134, 0.55)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(122, 162, 212, 0.65)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      return;
    }

    if (runner.cloak.length < 3) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(runner.cloak[0].x, runner.cloak[0].y);
    for (let i = 1; i < runner.cloak.length; i++) {
      ctx.lineTo(runner.cloak[i].x, runner.cloak[i].y);
    }
    for (let i = runner.cloak.length - 1; i >= 0; i--) {
      const spread = 1.2 + i * 0.75;
      ctx.lineTo(runner.cloak[i].x, runner.cloak[i].y + spread);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(84, 114, 154, 0.52)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(runner.cloak[0].x, runner.cloak[0].y);
    for (let i = 1; i < runner.cloak.length; i++) {
      ctx.lineTo(runner.cloak[i].x, runner.cloak[i].y);
    }
    ctx.strokeStyle = 'rgba(122, 162, 212, 0.82)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  function drawGrappleRope() {
    if (runner.state !== 'grapple' && runner.state !== 'climb_cursor') return;
    const g = runner.grapple;
    const handX = runner.x + (runner.state === 'climb_cursor' ? 0 : runner.facing * 2);
    const handY = runner.y - 21;
    const progress = g.phase === 'throw' ? Math.min(1, g.timer / 0.13) : 1;
    const tipX = handX + (g.ax - handX) * progress;
    const tipY = handY + (g.ay - handY) * progress;

    /* Taut braided rope */
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    if (g.phase === 'throw') {
      const midX = (handX + tipX) * 0.5;
      const midY = (handY + tipY) * 0.5 + Math.sin(progress * Math.PI) * 10;
      ctx.quadraticCurveTo(midX, midY, tipX, tipY);
    } else {
      ctx.lineTo(tipX, tipY);
    }
    ctx.strokeStyle = 'rgba(208, 222, 240, 0.78)';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    /* Curved iron grappling hook (kaginawa — NOT an arrow!) */
    const ang = Math.atan2(tipY - handY, tipX - handX);
    ctx.translate(tipX, tipY);
    ctx.rotate(ang);
    ctx.strokeStyle = '#96B8E2';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';

    /* Rope eyelet ring */
    ctx.beginPath();
    ctx.arc(-5.5, 0, 1.5, 0, Math.PI * 2);
    ctx.stroke();

    /* Central iron shank */
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(2, 0);
    ctx.stroke();

    /* Upper & lower curved grappling hook flukes */
    ctx.beginPath();
    ctx.arc(1.5, -3.2, 3.2, Math.PI * 0.5, Math.PI * 1.75, true);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(1.5, 3.2, 3.2, -Math.PI * 0.5, -Math.PI * 1.75, false);
    ctx.stroke();
    ctx.restore();
  }

  function drawSoldier(t) {
    const x = runner.x;
    const y = runner.y;
    const dir = runner.facing;
    const speed = Math.abs(runner.vx);
    const bodyStroke = '#E8EFF8';
    const armorAccent = '#8FB2DC';
    const backLimbStroke = 'rgba(138, 164, 198, 0.70)';

    /* Ground shadow only when standing on a solid surface */
    if (runner.grounded) {
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 8.5, 2.3, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fill();
    }

    /* Draw world-space flowing cloak behind running / jumping / swinging soldier */
    if (runner.state !== 'rest' || runner.restPose === 'last_stand') {
      drawTatteredCloak(x, y - 19, dir, t, false);
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    /* Exact relative coordinates of the actual mouse cursor arrow (his sword!) */
    const rawCx = (mouse.x + 4) - x;
    const rawCy = (mouse.y + 8) - y;

    function handTarget(shX, shY, maxReach) {
      const rx = rawCx - shX;
      const ry = rawCy - shY;
      const d = Math.hypot(rx, ry);
      if (d <= maxReach || d < 0.01) return { x: rawCx, y: rawCy };
      return { x: shX + (rx / d) * maxReach, y: shY + (ry / d) * maxReach };
    }

    if (runner.state === 'grapple' || runner.state === 'climb_cursor') {
      const g = runner.grapple;
      if (runner.state === 'climb_cursor' && g.phase !== 'throw') {
        /* Climbing hand-over-hand up the rope to the cursor, or clinging exhausted directly to it! */
        const clinging = g.phase === 'cling';
        const climb = g.climbPhase;
        const swayTilt = -g.angle * 0.45;
        ctx.rotate(swayTilt);

        const breath = clinging ? Math.sin(t * 2.3) * 0.55 : 0;
        const hipX = 0, hipY = -9.5 + breath;
        const shX = 0, shY = -18.2 + breath;
        const headX = dir * 1.1, headY = shY - 4.0;

        /* Legs: alternating climbing pull vs. exhausted dangling legs while clinging to cursor */
        const legA = clinging ? Math.sin(t * 1.8) * 1.2 : Math.sin(climb) * 3.8;
        const legB = clinging ? -Math.sin(t * 1.8) * 1.0 : Math.sin(climb + Math.PI) * 3.8;

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(-dir * 1.8, -4.5 + legB * 0.5);
        ctx.lineTo(-dir * 2.5, 0.5 + legB * 0.6);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(dir * 2.4, -5.0 + legA * 0.5);
        ctx.lineTo(dir * 0.6, 0.2 + legA * 0.6);
        ctx.stroke();

        /* Armored torso */
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        /* Arms: hand-over-hand rope climb, or both hands gripping tightly onto the cursor itself */
        const hand1Y = clinging ? -24.5 : -23.5 + Math.sin(climb) * 3.5;
        const hand2Y = clinging ? -23.0 : -23.5 + Math.sin(climb + Math.PI) * 3.5;

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo(-dir * 2.5, (shY + hand2Y) * 0.5);
        ctx.lineTo(0, hand2Y);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo(dir * 2.8, (shY + hand1Y) * 0.5);
        ctx.lineTo(0, hand1Y);
        ctx.stroke();

        /* Shoulder pauldron */
        ctx.beginPath();
        ctx.arc(shX, shY + 0.5, 2.2, Math.PI, 0);
        ctx.fillStyle = armorAccent;
        ctx.fill();

        /* Helmeted head looking up toward his sword */
        ctx.beginPath();
        ctx.arc(headX, headY, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();
        ctx.strokeStyle = armorAccent;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        /* Ghost of Tsushima rope-swing pose! */
        const swingTilt = g.phase === 'swing' ? -g.angle * 0.55 : dir * 0.2;
        ctx.rotate(swingTilt);

        const hipX = 0, hipY = -10;
        const shX = 0, shY = -19;
        const headX = dir * 0.8, headY = -23.5;

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(dir * 3.5, -5.5);
        ctx.lineTo(-dir * 1.5, -1.5);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(dir * 5.2, -7.2);
        ctx.lineTo(dir * 1.2, -2.5);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo(dir * 2.5, -24);
        ctx.stroke();

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo(-dir * 5.5, -14.5);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(headX, headY, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();
        ctx.strokeStyle = armorAccent;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    } else if (runner.state === 'rest') {
      if (runner.restPose === 'sketch_rest') {
        /* ── Exact homage to the uploaded sketch ──
         * Weary knight slumped sitting, knees drawn up, forearms resting on knees,
         * head bowed low, tattered cloak draped behind, helmet resting beside his boots,
         * cursor leaning right next to him like his sword.
         */
        const breath = Math.sin(t * 1.8) * 0.55;
        const hipX = -dir * 2.5, hipY = -4.2;
        const shX = -dir * 0.5, shY = -12.6 + breath;
        const headX = shX + dir * 2.0, headY = shY - 2.3;

        /* Draped tattered cloak pooling behind him */
        drawTatteredCloak(shX - dir * 1, shY + 0.5, dir, t, true);

        /* Back bent knee & armored boot */
        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(hipX + dir * 5.2, -9.2);
        ctx.lineTo(hipX + dir * 7.2, 0);
        ctx.stroke();

        /* Front bent knee & armored boot */
        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(hipX + dir * 7.0, -8.5);
        ctx.lineTo(hipX + dir * 9.5, 0);
        ctx.stroke();

        /* Slumped armored torso + shoulder pauldron */
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        /* Reaches out and touches the actual cursor (his sword) to be sure it's still there */
        const checkCycle = (runner.stateTimer % 4.5);
        const touchingSword = checkCycle > 1.4 && checkCycle < 3.6;
        const grip = handTarget(shX, shY + 1, 20);

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo(hipX + dir * 5.2, -9.2);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        if (touchingSword) {
          ctx.lineTo((shX + grip.x) * 0.5, (shY + grip.y) * 0.5 + 1.5);
          ctx.lineTo(grip.x, grip.y);
        } else {
          ctx.lineTo(hipX + dir * 4.5, -9.5);
          ctx.lineTo(hipX + dir * 8.2, -7.2);
        }
        ctx.stroke();

        /* Shoulder pauldron highlight */
        ctx.beginPath();
        ctx.arc(shX, shY + 0.6, 2.3, Math.PI, 0);
        ctx.fillStyle = armorAccent;
        ctx.fill();

        /* Bare bowed head (helmet is on the ground!) */
        ctx.beginPath();
        ctx.arc(headX, headY, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();

        /* Helmet resting right beside his boots, just like the sketch! */
        drawHelmetOnGround(hipX + dir * 13.5, 0, dir);
      } else if (runner.restPose === 'back_lean') {
        /* ── Leaning his BACK against the cursor (facing away while resting on his sword) ── */
        const outDir = -dir; /* Faces outward, away from the cursor */
        const breath = Math.sin(t * 2.0) * 0.5;
        const backX = Math.max(-12, Math.min(12, rawCx * 0.45));
        const hipX = backX + outDir * 3.2, hipY = -8.2;
        const shX = backX + dir * 0.8, shY = -16.8 + breath;
        const headX = shX + outDir * 1.6, headY = shY - 4.0;
        const backHand = handTarget(shX, shY + 2, 18);

        /* Cloak draped down between his back and the cursor */
        drawTatteredCloak(shX, shY + 1, outDir, t, true);

        /* Relaxed legs angled forward away from the cursor, one ankle crossed */
        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(hipX + outDir * 3.2, -3.8);
        ctx.lineTo(hipX + outDir * 5.2, 0);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(hipX + outDir * 5.8, -4.4);
        ctx.lineTo(hipX + outDir * 3.2, 0);
        ctx.stroke();

        /* Torso leaning backward directly onto the cursor */
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        /* Back arm hooked behind touching the cursor so he feels his sword safely behind him */
        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1.5);
        ctx.lineTo(backHand.x, backHand.y);
        ctx.stroke();

        /* Front arm draped loosely across his torso/knee */
        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1.2);
        ctx.lineTo(shX + outDir * 4.5, shY + 4.8);
        ctx.lineTo(hipX + outDir * 2.5, hipY - 0.5);
        ctx.stroke();

        /* Shoulder pauldron */
        ctx.beginPath();
        ctx.arc(shX, shY + 0.5, 2.2, Math.PI, 0);
        ctx.fillStyle = armorAccent;
        ctx.fill();

        /* Bare head tilted slightly forward in quiet rest (helmet by his feet) */
        ctx.beginPath();
        ctx.arc(headX, headY, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();

        drawHelmetOnGround(hipX + outDir * 9.5, 0, outDir);
      } else if (runner.restPose === 'clutch_sword') {
        /* Kneeling on one knee, clutching the actual cursor tightly with forehead bowed */
        const heave = Math.sin(t * 1.9) * 0.85;
        const hipX = -dir * 2.5, hipY = -6.5;
        const shX = dir * 3.8, shY = -12.5 + heave;
        const headX = shX + dir * 2.5, headY = shY + 1.4;
        const grip = handTarget(shX, shY + 0.5, 22);

        drawTatteredCloak(shX - dir * 1.5, shY + 0.5, dir, t, true);

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(hipX - dir * 2.5, 0);
        ctx.lineTo(hipX - dir * 7.5, -0.5);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(dir * 3.5, -6.2);
        ctx.lineTo(dir * 4.2, 0);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        /* Both hands gripping the actual cursor directly */
        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo((shX + grip.x) * 0.5, (shY + grip.y) * 0.5 + 1.5);
        ctx.lineTo(grip.x, grip.y + 1);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 0.5);
        ctx.lineTo((shX + grip.x) * 0.5, (shY + grip.y) * 0.5 - 0.5);
        ctx.lineTo(grip.x, grip.y - 0.5);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(headX, headY, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();

        /* Faint battlefield ash / ember motes rising */
        for (let i = 0; i < 3; i++) {
          const ep = (t * 0.42 + i * 0.33) % 1;
          const ex = (i - 1) * 7 + Math.sin(t * 2 + i * 2) * 3;
          const ey = -4 - ep * 22;
          ctx.beginPath();
          ctx.arc(ex, ey, 1.0, 0, Math.PI * 2);
          ctx.fillStyle = i === 1
            ? `rgba(214, 122, 112, ${(Math.sin(ep * Math.PI) * 0.52).toFixed(3)})`
            : `rgba(122, 162, 212, ${(Math.sin(ep * Math.PI) * 0.48).toFixed(3)})`;
          ctx.fill();
        }
      } else if (runner.restPose === 'tend_blade') {
        /* Kneeling carefully tending & wiping the actual cursor (no extra drawn sword) */
        const wipe = Math.sin(t * 3.1);
        const hipX = -dir * 2, hipY = -6.5;
        const shX = dir * 2.8, shY = -14;
        const headX = shX + dir * 2.2, headY = shY - 3.6;
        const grip = handTarget(shX, shY + 1, 22);
        const wipeX = grip.x + wipe * 2.5;
        const wipeY = grip.y - 3 + wipe * 3.5;

        drawTatteredCloak(shX - dir * 1.5, shY + 0.5, dir, t, true);
        drawHelmetOnGround(-dir * 10, 0, dir);

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(hipX - dir * 2, 0);
        ctx.lineTo(hipX - dir * 6.5, -0.5);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(dir * 3.2, -6);
        ctx.lineTo(dir * 3.8, 0);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        /* Left hand holding the cursor, right hand gently tending/wiping along the cursor itself */
        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo(grip.x, grip.y + 1.5);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo((shX + wipeX) * 0.5, (shY + wipeY) * 0.5 + 1.5);
        ctx.lineTo(wipeX, wipeY);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(headX, headY, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();
      } else {
        /* 'last_stand': Weary warrior gripping the actual cursor two-handed (no extra drawn sword) */
        const pulse = Math.sin(t * 2.8) * 0.4;
        const hipX = 0, hipY = -8.8;
        const shX = dir * 2.2, shY = -17.2 + pulse;
        const headX = shX + dir * 0.6, headY = shY - 4.3;
        const grip = handTarget(shX, shY + 1, 22);

        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(-dir * 3.5, -4);
        ctx.lineTo(-dir * 5.8, 0);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(dir * 4.2, -4.5);
        ctx.lineTo(dir * 5.2, 0);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shX, shY);
        ctx.stroke();

        /* Two-handed grip directly onto the actual cursor */
        ctx.strokeStyle = backLimbStroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo((shX + grip.x) * 0.5, (shY + grip.y) * 0.5 + 2.2);
        ctx.lineTo(grip.x - dir * 0.5, grip.y + 1.4);
        ctx.stroke();

        ctx.strokeStyle = bodyStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(shX, shY + 1);
        ctx.lineTo((shX + grip.x) * 0.5, (shY + grip.y) * 0.5 + 0.8);
        ctx.lineTo(grip.x + dir * 0.5, grip.y - 0.4);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(headX, headY, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = bodyStroke;
        ctx.fill();
        ctx.strokeStyle = armorAccent;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    } else if (runner.state === 'pant') {
      /* Heavy panting right after reaching his sword */
      const heave = Math.sin(t * 9.5) * 1.1;
      const hipX = -dir * 1.5, hipY = -9;
      const shX = dir * 4.5, shY = -13.5 + heave;
      const headX = shX + dir * 2.4, headY = shY - 2.4;

      ctx.strokeStyle = backLimbStroke;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(hipX + dir * 1.5, -4.5);
      ctx.lineTo(hipX - dir * 1, 0);
      ctx.stroke();

      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(hipX + dir * 3.5, -4.5);
      ctx.lineTo(hipX + dir * 2.5, 0);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shX, shY);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(shX, shY + 1);
      ctx.lineTo(hipX + dir * 4, -5);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(headX, headY, 3.3, 0, Math.PI * 2);
      ctx.fillStyle = bodyStroke;
      ctx.fill();
    } else if (runner.state === 'confused') {
      /* Lost his sword! Looking left & right desperately */
      const look = Math.sin(t * 14) > 0 ? 1 : -1;
      const hipX = 0, hipY = -9.5;
      const shX = 0, shY = -18;
      const headX = look * 1.3, headY = shY - 4.3;

      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(-4, -4.5);
      ctx.lineTo(-4.5, 0);
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(4, -4.5);
      ctx.lineTo(4.5, 0);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shX, shY);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(shX, shY + 1);
      ctx.lineTo(-6, shY - 1 + Math.sin(t * 14) * 1.8);
      ctx.lineTo(-7.5, shY - 4.5);
      ctx.moveTo(shX, shY + 1);
      ctx.lineTo(6, shY - 1 - Math.sin(t * 14) * 1.8);
      ctx.lineTo(7.5, shY - 4.5);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(headX, headY, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = bodyStroke;
      ctx.fill();
    } else {
      /* WEARY SOLDIER RUN, HEAVY JUMP, OR STANDING IDLE */
      const airborne = !runner.grounded;
      const runFactor = Math.min(1, speed / 150);
      const squash = runner.landSquash * 2.8;
      /* Heavier, weary forward lean & slight tired limp bob */
      const lean = airborne ? dir * 0.34 : dir * (0.14 + runFactor * 0.34);
      const limpBob = airborne ? 0 : (Math.abs(Math.sin(runner.stride)) * 1.6 + Math.max(0, Math.sin(runner.stride)) * 0.7) * runFactor;
      const hipX = 0;
      const hipY = -10.4 + squash - limpBob;
      const torsoLen = 8.9;
      const shX = hipX + Math.sin(lean) * torsoLen;
      const shY = hipY - Math.cos(lean) * torsoLen;
      const headX = shX + Math.sin(lean) * 4.3;
      const headY = shY - Math.cos(lean) * 4.3;

      let fThigh, fKnee, bThigh, bKnee, fArm, bArm;
      if (airborne) {
        const rising = runner.vy < 0;
        fThigh = dir * (rising ? 1.05 : 0.75);
        fKnee = -dir * (rising ? 1.15 : 0.65);
        bThigh = -dir * (rising ? 0.75 : 0.55);
        bKnee = -dir * (rising ? 1.10 : 0.75);
        fArm = dir * (rising ? 0.95 : 0.45);
        bArm = -dir * 0.75;
      } else if (runFactor > 0.08) {
        const s = runner.stride;
        /* Slightly shorter, heavier tired-soldier stride */
        fThigh = Math.sin(s) * 0.88 * runFactor;
        fKnee = -Math.max(0.22, Math.cos(s) * 0.78 + 0.65) * dir * runFactor;
        bThigh = Math.sin(s + Math.PI) * 0.88 * runFactor;
        bKnee = -Math.max(0.22, Math.cos(s + Math.PI) * 0.78 + 0.65) * dir * runFactor;
        fArm = -fThigh * 0.85;
        bArm = -bThigh * 0.85;
      } else {
        /* Weary standing stance */
        fThigh = 0.10; fKnee = -dir * 0.14;
        bThigh = -0.10; bKnee = -dir * 0.08;
        fArm = 0.08; bArm = -0.08;
      }

      const thighL = 5.7, shinL = 5.6, upperArmL = 4.6, foreArmL = 4.4;
      function drawLimb(ox, oy, a1, a2, l1, l2, color, lw) {
        const mx = ox + Math.sin(a1) * l1;
        const my = oy + Math.cos(a1) * l1;
        const ex = mx + Math.sin(a1 + a2) * l2;
        const ey = my + Math.cos(a1 + a2) * l2;
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(mx, my);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }

      drawLimb(shX, shY + 1, bArm, dir * 0.95 * Math.max(0.25, runFactor), upperArmL, foreArmL, backLimbStroke, 1.8);
      drawLimb(hipX, hipY, bThigh, bKnee, thighL, shinL, backLimbStroke, 2.0);

      /* Armored torso */
      ctx.strokeStyle = bodyStroke;
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shX, shY);
      ctx.stroke();

      drawLimb(hipX, hipY, fThigh, fKnee, thighL, shinL, bodyStroke, 2.1);
      drawLimb(shX, shY + 1, fArm, dir * 1.05 * Math.max(0.25, runFactor), upperArmL, foreArmL, bodyStroke, 1.9);

      /* Shoulder pauldron */
      ctx.beginPath();
      ctx.arc(shX, shY + 0.5, 2.2, Math.PI, 0);
      ctx.fillStyle = armorAccent;
      ctx.fill();

      /* Helmeted soldier head */
      ctx.beginPath();
      ctx.arc(headX, headY, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = bodyStroke;
      ctx.fill();
      ctx.strokeStyle = armorAccent;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    /* Emote indicator (! or ?) */
    if (runner.emote && runner.emoteTimer > 0) {
      const pop = Math.min(1, runner.emoteTimer * 4);
      ctx.font = '600 11px "DM Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(122, 162, 212, ${(0.95 * pop).toFixed(3)})`;
      ctx.fillText(runner.emote, 0, -29 - (1 - pop) * 4);
    }

    ctx.restore();
  }

  /* ─── Main Simulation Loop ─── */
  const GRAVITY = 740;
  const MAX_RUN_SPEED = 215; /* Weary but determined soldier pace */
  let rafId = null;
  let lastTime = performance.now();

  function tick(now) {
    const dt = Math.min(0.05, (now - lastTime) * 0.001);
    const t = now * 0.001;
    lastTime = now;

    domRefreshTimer -= dt;
    if (domRefreshTimer <= 0) {
      domRefreshTimer = 0.22;
      refreshDomLedges();
    }

    const ledges = getAllLedges();

    mouse.shakeScore = Math.max(0, mouse.shakeScore - dt * 2.1);
    if (runner.jumpCooldown > 0) runner.jumpCooldown -= dt;
    if (runner.grappleCooldown > 0) runner.grappleCooldown -= dt;
    if (runner.emoteTimer > 0) runner.emoteTimer -= dt;
    if (runner.landSquash > 0) runner.landSquash = Math.max(0, runner.landSquash - dt * 5.5);
    runner.stateTimer += dt;

    /* Determine the solid surface stand-point right beside the cursor so he can physically touch it */
    const standPoint = findCursorStandPoint(ledges, mouse.x, mouse.y);
    const finalGoalX = Math.max(18, Math.min(width - 18, standPoint.x - runner.facing * 5));
    const finalGoalY = standPoint.y;

    /* Reset stuck/detour memory whenever the user moves the cursor meaningfully */
    if (Math.hypot(mouse.x - runner.lastGoalMouseX, mouse.y - runner.lastGoalMouseY) > 26) {
      runner.lastGoalMouseX = mouse.x;
      runner.lastGoalMouseY = mouse.y;
      runner.bestDist = Infinity;
      runner.bestY = Infinity;
      runner.stuckTimer = 0;
      runner.stuckCount = 0;
      runner.detour = null;
    }

    /* Update active detour waypoint if we're taking an alternate longer route */
    if (runner.detour) {
      runner.detour.timer -= dt;
      const reachedDetour = runner.grounded && runner.y <= runner.detour.y + 10 && Math.abs(runner.x - runner.detour.x) < 42;
      if (reachedDetour || runner.detour.timer <= 0) {
        runner.detour = null;
        runner.stuckTimer = 0;
      }
    }

    const goalX = runner.detour ? runner.detour.x : finalGoalX;
    const goalY = runner.detour ? runner.detour.y : finalGoalY;
    const dx = goalX - runner.x;
    const dy = goalY - runner.y;
    const dist = Math.hypot(dx, dy);
    const distToFinal = Math.hypot(finalGoalX - runner.x, finalGoalY - runner.y);
    const mouseStillTime = (now - mouse.lastMoveTime) * 0.001;

    if (mouse.seen) {
      /* Shaking the cursor wildly disorients him */
      if (mouse.shakeScore > 2.25 && runner.state !== 'confused' && runner.state !== 'grapple') {
        runner.state = 'confused';
        runner.stateTimer = 0;
        runner.vx *= 0.25;
        setEmote('?', 0.7);
        if (runner.grounded) spawnDust(runner.x, runner.y, 0, 0, 4);
      }

      if (runner.state === 'confused') {
        runner.vx *= Math.pow(0.06, dt);
        if (runner.stateTimer > 0.46 && mouse.shakeScore < 1.8) {
          runner.state = 'run';
          runner.stateTimer = 0;
          setEmote('!', 0.45);
        }
      } else if (runner.state === 'climb_cursor') {
        /* Hooked directly onto the floating cursor — climb hand-over-hand up the rope & cling to it! */
        const g = runner.grapple;
        const cursorMoved = Math.hypot(mouse.x - runner.caughtMouseX, mouse.y - runner.caughtMouseY) > 20;
        if (cursorMoved) {
          runner.state = 'run';
          runner.stateTimer = 0;
          runner.vy = 20;
          setEmote('!', 0.45);
        } else {
          g.timer += dt;
          if (g.phase === 'throw') {
            if (g.timer >= 0.14) {
              g.phase = 'climb';
              g.timer = 0;
              spawnSparks(g.ax, g.ay, 6);
            }
          } else {
            /* Gentle damped pendulum settle toward hanging right under the cursor */
            const gravAng = -(10.5 / Math.max(30, g.len)) * Math.sin(g.angle);
            g.angVel = (g.angVel + gravAng * dt) * Math.pow(0.88, dt * 60);
            g.angle += g.angVel * dt;

            if (g.phase === 'climb') {
              g.len = Math.max(20, g.len - 92 * dt);
              g.climbPhase += dt * 7.2;
              if (g.len <= 20.5) {
                g.phase = 'cling';
                g.timer = 0;
              }
            } else {
              /* Clinging right onto the cursor with gentle tired sway */
              g.angle += Math.sin(t * 1.9) * 0.002;
            }

            runner.x = Math.max(14, Math.min(width - 14, g.ax + Math.sin(g.angle) * g.len));
            runner.y = g.ay + Math.cos(g.angle) * g.len + 22;
            runner.vx = 0;
            runner.vy = 0;
          }
        }
      } else if (runner.state === 'grapple') {
        const g = runner.grapple;
        g.timer += dt;

        if (g.phase === 'throw') {
          runner.vx *= Math.pow(0.2, dt);
          runner.vy *= Math.pow(0.2, dt);
          if (g.timer >= 0.13) {
            g.phase = 'swing';
            g.timer = 0;
            spawnSparks(g.ax, g.ay, 6);
          }
        } else {
          /* Ghost of Tsushima pendulum swing + strong upward reel so he reaches higher ledges */
          const gravAng = -(9.5 / Math.max(52, g.len)) * Math.sin(g.angle);
          const drive = g.targetDir * 3.4;
          g.angVel = (g.angVel + (gravAng + drive) * dt) * Math.pow(0.92, dt * 60);
          g.angle += g.angVel * dt;
          /* Reel up cleanly so he gains real altitude */
          g.len = Math.max(36, g.len - 140 * dt);

          const prevX = runner.x, prevY = runner.y;
          runner.x = Math.max(14, Math.min(width - 14, g.ax + Math.sin(g.angle) * g.len));
          runner.y = g.ay + Math.cos(g.angle) * g.len + 16;
          runner.vx = (runner.x - prevX) / Math.max(0.008, dt);
          runner.vy = (runner.y - prevY) / Math.max(0.008, dt);
          if (Math.abs(runner.vx) > 8) runner.facing = Math.sign(runner.vx);

          /* Release into upward-forward vault aimed toward the target ledge */
          const swungPast = (g.targetDir > 0 && g.angle > 0.52) || (g.targetDir < 0 && g.angle < -0.52);
          const reachedHeight = runner.y <= goalY + 8 && g.timer > 0.20;
          if (swungPast || reachedHeight || g.timer > 0.68) {
            runner.state = 'run';
            runner.stateTimer = 0;
            const aimDir = Math.sign(goalX - runner.x) || g.targetDir;
            runner.vx = aimDir * Math.max(150, Math.min(MAX_RUN_SPEED * 1.15, Math.abs(runner.vx) * 0.75 + 75));
            runner.vy = Math.min(-265, runner.vy - 110);
            spawnDust(runner.x, runner.y, 0, 15, 3);
          }
        }
      } else if (runner.state === 'rest' || runner.state === 'pant') {
        const cursorMoved = Math.hypot(mouse.x - runner.caughtMouseX, mouse.y - runner.caughtMouseY) > 22;
        if (!runner.grounded || dist > 32 || cursorMoved) {
          runner.state = 'run';
          runner.stateTimer = 0;
          setEmote('!', 0.45);
          if (Math.abs(dx) > 4) runner.facing = Math.sign(dx);
          if (runner.grounded) spawnDust(runner.x, runner.y, -runner.facing * 25, 0, 4);
        } else if (runner.state === 'pant' && runner.stateTimer > 0.75 && mouseStillTime > 0.35) {
          runner.state = 'rest';
          runner.restPose = REST_POSES[runner.poseIndex % REST_POSES.length];
          runner.poseIndex++;
          runner.stateTimer = 0;
        }
      } else {
        if (dist > 22 || !runner.grounded) {
          if (runner.state === 'idle') setEmote('!', 0.4);
          runner.state = 'run';
        }
      }

      /* ─── Grounded & Airborne Platformer AI (with Anti-Loop & Alternate-Route Planning) ─── */
      if (runner.state === 'run') {
        /* Track real progress toward the cursor so he NEVER gets stuck in a failed loop */
        const madeProgress =
          (distToFinal < runner.bestDist - 26) ||
          (runner.grounded && runner.y < runner.bestY - 18 && runner.y >= finalGoalY - 10);

        if (madeProgress) {
          runner.bestDist = Math.min(runner.bestDist, distToFinal);
          if (runner.grounded) runner.bestY = Math.min(runner.bestY, runner.y);
          runner.stuckTimer = 0;
          if (distToFinal < 40) runner.stuckCount = 0;
        } else if (distToFinal > 22) {
          runner.stuckTimer += dt;
        }

        /* Escalate approach if current route isn't making progress after 1.4s */
        if (runner.stuckTimer > 1.45 && runner.grounded) {
          runner.stuckTimer = 0;
          runner.stuckCount++;

          if (runner.stuckCount <= 2) {
            /* Approach 1 & 2: Try taking a longer staircase route on one side, then the opposite side */
            runner.detourSide = runner.stuckCount === 1
              ? (Math.sign(finalGoalX - runner.x) || 1)
              : -runner.detourSide;
            const alt = findDetourLedge(ledges, finalGoalX, finalGoalY, runner.detourSide);
            if (alt) {
              runner.detour = { x: alt.x, y: alt.y, timer: 2.4 };
              setEmote('?', 0.35);
            } else if (mouse.y < runner.y - 16) {
              /* No staircase exists at all -> hook directly to the cursor and climb! */
              startCursorClimb();
            }
          } else {
            /* Approach 3+: Direct rescue — hook his rope straight onto the cursor and climb up! */
            runner.detour = null;
            if (mouse.y < runner.y - 14 && startCursorClimb()) {
              runner.stuckCount = 0;
            } else {
              /* Cursor is at/below him on an unreachable side: settle calmly at the closest solid spot */
              runner.vx = 0;
              runner.vy = 0;
              runner.caughtMouseX = mouse.x;
              runner.caughtMouseY = mouse.y;
              runner.state = 'pant';
              runner.stateTimer = 0;
              runner.stuckCount = 0;
            }
          }
        }

        /* Reached the closest solid ledge under/beside the cursor */
        if (runner.state === 'run' && runner.grounded && distToFinal <= 16 && mouseStillTime > 0.14) {
          const cursorGap = Math.hypot((mouse.x + 4) - runner.x, (mouse.y + 8) - (runner.y - 12));
          if (cursorGap > 36 && mouse.y < runner.y - 14) {
            /* No solid base near the cursor — hook the rope directly to the cursor and climb up! */
            if (!startCursorClimb()) {
              runner.vx = 0;
              runner.vy = 0;
              runner.caughtMouseX = mouse.x;
              runner.caughtMouseY = mouse.y;
              runner.state = 'pant';
              runner.stateTimer = 0;
            }
          } else {
            /* Solid ledge is right beside the cursor — close right up to touch it! */
            runner.vx = 0;
            runner.vy = 0;
            runner.detour = null;
            runner.stuckCount = 0;
            runner.stuckTimer = 0;
            if (runner.currentLedge) {
              const touchX = mouse.x - runner.facing * 5;
              runner.x = Math.max(runner.currentLedge.x1 + 4, Math.min(runner.currentLedge.x2 - 4, touchX));
            }
            runner.facing = Math.sign((mouse.x + 4) - runner.x) || runner.facing;
            runner.caughtMouseX = mouse.x;
            runner.caughtMouseY = mouse.y;
            runner.state = 'pant';
            runner.stateTimer = 0;
            spawnDust(runner.x, runner.y, runner.facing * 18, 0, 4);
          }
        } else if (runner.state === 'run') {
          const desiredDir = Math.abs(dx) > 6 ? Math.sign(dx) : runner.facing;
          const urgency = Math.min(1, Math.abs(dx) / 140);
          const targetVx = Math.abs(dx) > 8 ? desiredDir * (125 + urgency * (MAX_RUN_SPEED - 125)) : 0;
          const accel = runner.grounded ? 620 : 280;

          if (runner.vx < targetVx) runner.vx = Math.min(targetVx, runner.vx + accel * dt);
          else if (runner.vx > targetVx) runner.vx = Math.max(targetVx, runner.vx - accel * dt);

          if (Math.abs(runner.vx) > 14) runner.facing = Math.sign(runner.vx);
          if (runner.grounded) {
            runner.stride += dt * (4.6 + Math.abs(runner.vx) * 0.044);
            if (Math.abs(runner.vx) > 135 && Math.random() < dt * 7) {
              spawnDust(runner.x - runner.facing * 3, runner.y, -runner.vx * 0.1, -6, 1);
            }
          }

          /* Check if there is a reachable stepping-stone ledge within normal jump height (22..96px above) */
          let stepLedge = null;
          if (goalY < runner.y - 22) {
            let bestStepScore = Infinity;
            for (let i = 0; i < ledges.length; i++) {
              const l = ledges[i];
              if (l.isFloor) continue;
              const rise = runner.y - l.y;
              if (rise < 22 || rise > 96) continue;
              if (l.y < goalY - 24) continue;
              const clampedX = Math.max(l.x1 + 8, Math.min(l.x2 - 8, runner.x + desiredDir * 48));
              const hDist = Math.abs(clampedX - runner.x);
              if (hDist > 145) continue;
              const sc = hDist + Math.abs(l.y - goalY) * 0.5;
              if (sc < bestStepScore) {
                bestStepScore = sc;
                stepLedge = { ledge: l, x: clampedX, hDist };
              }
            }
          }

          /* 1. Grounded traversal: Run -> Jump -> Stepping-stone jump -> Grapple ONLY if truly out of jump reach */
          if (runner.state === 'run' && runner.grounded && runner.currentLedge) {
            const ledge = runner.currentLedge;
            const nearRightEdge = desiredDir > 0 && runner.x >= ledge.x2 - 12;
            const nearLeftEdge = desiredDir < 0 && runner.x <= ledge.x1 + 12;
            const riseToGoal = runner.y - goalY;

            if (goalY > runner.y + 40 && !ledge.isFloor) {
              /* Cursor is on a lower line/text: drop down cleanly */
              runner.dropThroughY = ledge.y + 6;
              runner.grounded = false;
              runner.currentLedge = null;
              runner.vy = 55;
            } else if ((nearRightEdge || nearLeftEdge) && Math.abs(dx) > 22 && runner.jumpCooldown <= 0) {
              /* Approaching end of a text line / card / background line: leap across the gap on his own */
              runner.grounded = false;
              runner.currentLedge = null;
              runner.vy = riseToGoal > 12 ? -365 : -280;
              runner.vx = desiredDir * Math.max(155, Math.abs(runner.vx));
              runner.jumpCooldown = 0.45;
              spawnDust(runner.x, runner.y, -desiredDir * 22, 0, 4);
            } else if (riseToGoal >= 22 && riseToGoal <= 96 && Math.abs(dx) < 155 && runner.jumpCooldown <= 0) {
              /* Target is within normal jump reach: jump up without using the rope! */
              runner.grounded = false;
              runner.currentLedge = null;
              runner.vy = -375;
              runner.vx = desiredDir * Math.min(MAX_RUN_SPEED, Math.max(90, Math.abs(dx) * 1.4));
              runner.jumpCooldown = 0.55;
              spawnDust(runner.x, runner.y, 0, 0, 4);
            } else if (stepLedge && stepLedge.hDist < 120 && runner.jumpCooldown <= 0) {
              /* Climb naturally by jumping onto a reachable intermediate text/card/line ledge */
              const stepDir = Math.sign(stepLedge.x - runner.x) || desiredDir;
              runner.grounded = false;
              runner.currentLedge = null;
              runner.vy = -375;
              runner.vx = stepDir * Math.min(MAX_RUN_SPEED, Math.max(85, stepLedge.hDist * 1.35));
              runner.jumpCooldown = 0.55;
              spawnDust(runner.x, runner.y, 0, 0, 4);
            } else if (riseToGoal > 105 && !stepLedge && Math.abs(dx) < 300 && runner.grappleCooldown <= 0) {
              /* Truly too high to jump with no reachable stepping stone:
               * If grappling onto a background node failed before, hook straight to the cursor & climb! */
              if (runner.stuckCount >= 2 && mouse.y < runner.y - 16) {
                startCursorClimb();
              } else {
                startGrapple(goalX, goalY, ledges);
              }
            }
          } else if (runner.state === 'run' && !runner.grounded) {
            /* Mid-air rescue grapple ONLY if falling far below an unreachable high target */
            if (runner.vy > 190 && goalY < runner.y - 115 && runner.grappleCooldown <= 0) {
              startGrapple(goalX, goalY, ledges);
            }
          }
        }
      }
    }

    /* ─── Solid-Surface Physics Integration (Skip when Swinging or Climbing Rope) ─── */
    if (runner.state !== 'grapple' && runner.state !== 'climb_cursor') {
      const prevY = runner.y;
      runner.x = Math.max(14, Math.min(width - 14, runner.x + runner.vx * dt));

      if (runner.grounded) {
        /* Verify his boots are still on a solid ledge; otherwise fall! */
        let stillSupported = null;
        for (let i = 0; i < ledges.length; i++) {
          const l = ledges[i];
          if (runner.x >= l.x1 - 6 && runner.x <= l.x2 + 6 && Math.abs(l.y - runner.y) <= 7) {
            stillSupported = l;
            break;
          }
        }
        if (stillSupported) {
          runner.currentLedge = stillSupported;
          runner.y = stillSupported.y;
          runner.vy = 0;
        } else {
          runner.grounded = false;
          runner.currentLedge = null;
        }
      }

      if (!runner.grounded) {
        runner.vy = Math.min(620, runner.vy + GRAVITY * dt);
        runner.y += runner.vy * dt;

        /* Swept landing check onto solid texts, cards, and background lines */
        if (runner.vy >= 0) {
          let landed = null;
          for (let i = 0; i < ledges.length; i++) {
            const l = ledges[i];
            if (l.y < runner.dropThroughY && !l.isFloor) continue;
            /* If actively heading to a much lower cursor, pass through thin intermediate lines */
            if (runner.state === 'run' && goalY > l.y + 42 && !l.isFloor && l.kind !== 'box') continue;
            if (runner.x >= l.x1 - 5 && runner.x <= l.x2 + 5 && prevY <= l.y + 6 && runner.y >= l.y - 1) {
              if (!landed || l.y < landed.y) landed = l;
            }
          }
          if (landed) {
            const impact = runner.vy;
            runner.y = landed.y;
            runner.vy = 0;
            runner.grounded = true;
            runner.currentLedge = landed;
            runner.dropThroughY = -1;
            if (impact > 160) {
              runner.landSquash = Math.min(1, impact / 420);
              spawnDust(runner.x, runner.y, 0, 0, impact > 320 ? 5 : 3);
            }
          }
        }

        /* Keep softly within vertical bounds */
        if (runner.y > height - 8) {
          runner.y = height - 8;
          runner.vy = 0;
          runner.grounded = true;
          runner.dropThroughY = -1;
          runner.landSquash = 0.7;
          spawnDust(runner.x, runner.y, 0, 0, 4);
        }
      }
    }

    /* Update flowing soldier cloak ribbon */
    const shoulderX = runner.x - runner.facing * 1.5;
    const shoulderY = runner.y - 18.2 + runner.landSquash * 2.5;
    runner.cloak.unshift({ x: shoulderX, y: shoulderY });
    if (runner.cloak.length > 8) runner.cloak.pop();
    for (let i = 1; i < runner.cloak.length; i++) {
      runner.cloak[i].x -= runner.facing * (1.2 + Math.abs(runner.vx) * 0.006);
      runner.cloak[i].y += 0.55 + Math.sin(t * 11 + i * 0.9) * 0.55;
    }

    /* ─── Render ─── */
    ctx.clearRect(0, 0, width, height);

    /* Dust particles */
    for (let i = dust.length - 1; i >= 0; i--) {
      const p = dust[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.alpha -= dt * 1.05;
      p.r += dt * 1.7;
      if (p.alpha <= 0) {
        dust.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(162, 184, 214, ${p.alpha.toFixed(3)})`;
      ctx.fill();
    }

    /* Grapple impact sparks */
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 180 * dt;
      s.life -= dt;
      if (s.life <= 0) {
        sparks.splice(i, 1);
        continue;
      }
      const a = s.life / s.maxLife;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.4, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(218, 234, 255, ${a.toFixed(3)})`;
      ctx.fill();
    }

    drawGrappleRope();
    drawSoldier(t);

    if (!document.hidden) {
      rafId = requestAnimationFrame(tick);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    } else if (document.hidden && rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  });

  rafId = requestAnimationFrame(tick);
})();
