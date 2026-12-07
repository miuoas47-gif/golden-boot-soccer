'use strict';
/* Golden Boot Soccer — a 2D arcade soccer game.
   Written from scratch for the make.fun "Make the best soccer game" bounty.
   No external assets: all art is drawn on canvas, all sound is WebAudio. */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 960, H = 540;
canvas.width = W; canvas.height = H;

// ---------- helpers ----------
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const rand = (a, b) => a + Math.random() * (b - a);

// ---------- constants ----------
const FIELD = { left: 40, right: W - 40, top: 40, bottom: H - 40 };
const GOAL = { half: 70, depth: 26 };           // goal mouth half-height, net depth
const MATCH_LEN = 90;                            // seconds
const PLAYER_R = 15, BALL_R = 8;
const TEAM = {
  blue: { color: '#2563eb', dark: '#1e40af', name: 'Golden Boot FC', dir: 1 },
  red:  { color: '#dc2626', dark: '#991b1b', name: 'Rival Rovers',   dir: -1 },
};

// ---------- state ----------
let state = 'title';        // title | playing | goal | fulltime | paused
let prevState = 'playing';
let score = { blue: 0, red: 0 };
let timeLeft = MATCH_LEN;
let difficulty = 'normal';
let muted = false;
let goalScorer = 'blue';
let goalTimer = 0;
let particles = [];
let floatingTexts = [];
let keys = {};
let lastKick = 0;
let demoMode = null;        // null | 'play' | 'goal' | 'fulltime'
let demoStep = 0;
let kickoffCountdown = 0;
let matchClock = 0;         // seconds elapsed in current match (for demo pacing)
let autoPilot = false;      // demo autopilot controls the player team

// ---------- audio (WebAudio bleeps only) ----------
// Audio starts only after a real user gesture: creating an AudioContext
// before one logs an autoplay warning and plays nothing anyway.
let audioCtx = null;
let userGestured = false;
window.addEventListener('pointerdown', () => { userGestured = true; });
function beep(freq, dur, type, vol) {
  if (muted || !userGestured) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.06, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* audio unavailable: play silent */ }
}
const sfx = {
  kick: () => beep(180, 0.08, 'square', 0.05),
  pass: () => beep(320, 0.06, 'sine', 0.05),
  bounce: () => beep(120, 0.05, 'triangle', 0.04),
  goal: () => { beep(523, 0.15, 'square', 0.07); setTimeout(() => beep(659, 0.15, 'square', 0.07), 140); setTimeout(() => beep(784, 0.35, 'square', 0.08), 280); },
  whistle: () => { beep(2200, 0.25, 'square', 0.05); setTimeout(() => beep(2200, 0.4, 'square', 0.05), 300); },
  click: () => beep(440, 0.05, 'sine', 0.04),
};

// ---------- entities ----------
function makePlayers(teamKey) {
  const t = TEAM[teamKey];
  const cx = teamKey === 'blue' ? FIELD.left + 150 : FIELD.right - 150;
  const gkX = teamKey === 'blue' ? FIELD.left + 26 : FIELD.right - 26;
  const defs = [
    { role: 'gk',  x: gkX,            y: H / 2,             speed: 3.4 },
    { role: 'def', x: cx,             y: H / 2 - 130,      speed: 3.0 },
    { role: 'def', x: cx,             y: H / 2 + 130,      speed: 3.0 },
    { role: 'mid', x: cx + t.dir * 90, y: H / 2,            speed: 3.2 },
    { role: 'fwd', x: cx + t.dir * 190, y: H / 2 - 60,     speed: 3.6 },
    { role: 'fwd', x: cx + t.dir * 190, y: H / 2 + 60,     speed: 3.6 },
  ];
  return defs.map((d, i) => ({
    team: teamKey, role: d.role, num: i + 1,
    x: d.x, y: d.y, hx: d.x, hy: d.y,
    vx: 0, vy: 0, speed: d.speed, hasBall: false, kickCd: 0,
  }));
}

let blue = [], red = [];
let ball = { x: W / 2, y: H / 2, vx: 0, vy: 0, spin: 0 };
let controlled = null;   // the blue outfield player the human drives

function resetPositions(kickoffTeam) {
  blue = makePlayers('blue');
  red = makePlayers('red');
  ball = { x: W / 2, y: H / 2, vx: 0, vy: 0, spin: 0 };
  controlled = blue[4];
  // kickoff team nudges a forward onto the ball
  const k = kickoffTeam === 'red' ? red[4] : blue[4];
  k.x = W / 2 + (kickoffTeam === 'red' ? 26 : -26);
  k.y = H / 2;
  particles = [];
}

function startMatch() {
  score = { blue: 0, red: 0 };
  timeLeft = MATCH_LEN;
  matchClock = 0;
  resetPositions('blue');
  state = 'playing';
  kickoffCountdown = 0;
  updateHUD();
  hideOverlays();
  sfx.whistle();
}

function endMatch() {
  state = 'fulltime';
  const ft = document.getElementById('fulltime-screen');
  const res = document.getElementById('ft-result');
  if (score.blue > score.red) {
    res.textContent = '🏆 YOU WIN! Golden Boot FC take the match!';
    res.style.color = '#facc15';
  } else if (score.blue < score.red) {
    res.textContent = 'Rival Rovers win this one. Rematch?';
    res.style.color = '#fca5a5';
  } else {
    res.textContent = 'It ends level — a hard-fought draw!';
    res.style.color = '#e2e8f0';
  }
  document.getElementById('ft-score').textContent = score.blue + ' – ' + score.red;
  ft.classList.remove('hidden');
  sfx.whistle();
}

function doGoal(teamKey) {
  score[teamKey]++;
  goalScorer = teamKey;
  state = 'goal';
  goalTimer = 2.6;
  spawnConfetti(teamKey === 'blue' ? W - 140 : 140, H / 2);
  const banner = document.getElementById('goal-banner');
  banner.textContent = teamKey === 'blue' ? 'GOAL! Golden Boot FC!' : 'GOAL! Rival Rovers';
  banner.classList.remove('hidden');
  banner.classList.add('pop');
  updateHUD();
  sfx.goal();
}

function spawnConfetti(x, y) {
  const colors = ['#facc15', '#ffffff', '#2563eb', '#dc2626', '#22c55e', '#f97316'];
  for (let i = 0; i < 90; i++) {
    particles.push({
      x, y,
      vx: rand(-260, 260), vy: rand(-320, -40),
      color: colors[i % colors.length],
      life: rand(0.9, 1.8), size: rand(3, 7), rot: rand(0, 6.28), vr: rand(-6, 6),
    });
  }
  floatingTexts.push({ x: W / 2, y: H / 2 - 90, text: '+1', life: 1.4, color: '#facc15' });
}

// ---------- input ----------
window.addEventListener('keydown', (e) => {
  userGestured = true;
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys[k] = true;
  if (k === ' ' && state === 'playing') shoot();
  if (k === 'x' && state === 'playing') passBall();
  if (k === 'p' && (state === 'playing' || state === 'paused')) togglePause();
  if (k === 'm') { muted = !muted; document.getElementById('mute-btn').textContent = muted ? '🔇 Sound off' : '🔊 Sound on'; }
  if (k === 'r' && (state === 'fulltime' || state === 'goal')) startMatch();
  if (k === 'enter' && state === 'title') startMatch();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });

// ---------- actions ----------
function nearestTeammate(p, list) {
  let best = null, bd = 1e9;
  for (const q of list) {
    if (q === p || q.role === 'gk') continue;
    const d = dist(p.x, p.y, q.x, q.y);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

function shoot() {
  const p = controlled;
  if (!p || dist(p.x, p.y, ball.x, ball.y) > 34) return;
  const gx = W - 30, gy = H / 2 + rand(-40, 40);
  const dx = gx - ball.x, dy = gy - ball.y, d = Math.hypot(dx, dy) || 1;
  const power = 620;
  ball.vx = dx / d * power; ball.vy = dy / d * power;
  ball.spin = rand(-3, 3);
  p.kickCd = 0.4;
  sfx.kick();
}

function passBall() {
  const p = controlled;
  if (!p || dist(p.x, p.y, ball.x, ball.y) > 34) return;
  const mate = nearestTeammate(p, blue);
  if (!mate) return;
  const dx = mate.x - ball.x, dy = mate.y - ball.y, d = Math.hypot(dx, dy) || 1;
  ball.vx = dx / d * 430; ball.vy = dy / d * 430;
  p.kickCd = 0.35;
  sfx.pass();
}

function aiShoot(p, teamKey) {
  const gx = teamKey === 'red' ? FIELD.left + 8 : FIELD.right - 8;
  const gy = H / 2 + rand(-46, 46);
  const dx = gx - ball.x, dy = gy - ball.y, d = Math.hypot(dx, dy) || 1;
  const power = 560 + (difficulty === 'hard' ? 90 : difficulty === 'easy' ? -80 : 0);
  ball.vx = dx / d * power; ball.vy = dy / d * power;
  p.kickCd = 0.6;
  sfx.kick();
}

function aiPass(p, list) {
  const mate = nearestTeammate(p, list);
  if (!mate) return;
  const dx = mate.x - ball.x, dy = mate.y - ball.y, d = Math.hypot(dx, dy) || 1;
  ball.vx = dx / d * 400; ball.vy = dy / d * 400;
  p.kickCd = 0.5;
  sfx.pass();
}

function togglePause() {
  if (state === 'playing') {
    prevState = 'playing'; state = 'paused';
    document.getElementById('pause-screen').classList.remove('hidden');
  } else if (state === 'paused') {
    state = 'playing';
    document.getElementById('pause-screen').classList.add('hidden');
  }
}

// ---------- AI ----------
function diffSpeed(base) {
  return base * (difficulty === 'easy' ? 0.82 : difficulty === 'hard' ? 1.14 : 1);
}

function moveToward(p, tx, ty, speed, dt) {
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  if (d < 2) return;
  p.vx = dx / d * speed; p.vy = dy / d * speed;
  p.x += p.vx * dt; p.y += p.vy * dt;
}

function aiControl(p, teamKey, dt) {
  const list = teamKey === 'blue' ? blue : red;
  const foes = teamKey === 'blue' ? red : blue;
  const goalX = teamKey === 'blue' ? FIELD.right - 8 : FIELD.left + 8;
  const ownGoalX = teamKey === 'blue' ? FIELD.left + 8 : FIELD.right - 8;
  const dBall = dist(p.x, p.y, ball.x, ball.y);

  if (p.role === 'gk') {
    // Goalkeeper: hold the line, track the ball, charge loose balls close by.
    const tx = ownGoalX + (teamKey === 'blue' ? 14 : -14);
    const ty = clamp(ball.y, H / 2 - 62, H / 2 + 62);
    if (dBall < 90 && Math.abs(ball.x - ownGoalX) < 190) {
      moveToward(p, ball.x, ball.y, diffSpeed(3.8), dt);
    } else {
      moveToward(p, tx, ty, diffSpeed(2.6), dt);
    }
    if (dBall < 26 && p.kickCd <= 0) {
      // Clear it upfield.
      const mate = nearestTeammate(p, list) || list[3];
      const dx = mate.x - ball.x, dy = mate.y - ball.y, dd = Math.hypot(dx, dy) || 1;
      ball.vx = dx / dd * 520; ball.vy = dy / dd * 520;
      p.kickCd = 0.7; sfx.kick();
    }
    return;
  }

  // Outfield: the closest outfield player chases the ball, others hold shape.
  let closest = null, cd = 1e9;
  for (const q of list) {
    if (q.role === 'gk') continue;
    const dd = dist(q.x, q.y, ball.x, ball.y);
    if (dd < cd) { cd = dd; closest = q; }
  }
  const ballComing = (teamKey === 'blue' && ball.vx > 60) || (teamKey === 'red' && ball.vx < -60);

  if (p === closest || (dBall < 60 && ballComing)) {
    moveToward(p, ball.x, ball.y, diffSpeed(p.speed), dt);
    if (dBall < 24 && p.kickCd <= 0) {
      const distGoal = Math.abs(ball.x - goalX);
      const shootChance = difficulty === 'hard' ? 0.5 : difficulty === 'easy' ? 0.22 : 0.34;
      if (distGoal < 330 && Math.random() < shootChance + (330 - distGoal) / 900) {
        aiShoot(p, teamKey);
      } else if (Math.random() < 0.3) {
        aiPass(p, list);
      } else {
        // Dribble: nudge the ball toward the goal.
        const dx = goalX - ball.x, dy = (H / 2 + rand(-80, 80)) - ball.y;
        const dd = Math.hypot(dx, dy) || 1;
        ball.vx = dx / dd * 200; ball.vy = dy / dd * 200;
        p.kickCd = 0.25;
      }
    }
  } else {
    // Hold formation, shifted toward the ball.
    const shiftX = clamp((ball.x - W / 2) * 0.25, -70, 70);
    const shiftY = clamp((ball.y - H / 2) * 0.2, -50, 50);
    moveToward(p, p.hx + shiftX, p.hy + shiftY, diffSpeed(p.speed * 0.7), dt);
  }
}

// ---------- physics ----------
function stepBall(dt) {
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.vx *= Math.pow(0.35, dt);   // grass friction
  ball.vy *= Math.pow(0.35, dt);
  if (Math.abs(ball.vx) < 4) ball.vx = 0;
  if (Math.abs(ball.vy) < 4) ball.vy = 0;

  // Top / bottom walls bounce.
  if (ball.y < FIELD.top + BALL_R) { ball.y = FIELD.top + BALL_R; ball.vy = Math.abs(ball.vy) * 0.6; sfx.bounce(); }
  if (ball.y > FIELD.bottom - BALL_R) { ball.y = FIELD.bottom - BALL_R; ball.vy = -Math.abs(ball.vy) * 0.6; sfx.bounce(); }

  const inMouth = Math.abs(ball.y - H / 2) < GOAL.half;
  // Left goal line.
  if (ball.x < FIELD.left - GOAL.depth) {
    if (inMouth) {
      // Ball is in the net: park it there and score once only.
      ball.x = FIELD.left - GOAL.depth + 6; ball.vx = 0; ball.vy = 0;
      if (state === 'playing') return doGoal('red');
    } else {
      ball.x = FIELD.left - GOAL.depth; ball.vx = Math.abs(ball.vx) * 0.55; sfx.bounce();
    }
  } else if (ball.x < FIELD.left + BALL_R && !inMouth) {
    ball.x = FIELD.left + BALL_R; ball.vx = Math.abs(ball.vx) * 0.55; sfx.bounce();
  }
  // Right goal line.
  if (ball.x > FIELD.right + GOAL.depth) {
    if (inMouth) {
      ball.x = FIELD.right + GOAL.depth - 6; ball.vx = 0; ball.vy = 0;
      if (state === 'playing') return doGoal('blue');
    } else {
      ball.x = FIELD.right + GOAL.depth; ball.vx = -Math.abs(ball.vx) * 0.55; sfx.bounce();
    }
  } else if (ball.x > FIELD.right - BALL_R && !inMouth) {
    ball.x = FIELD.right - BALL_R; ball.vx = -Math.abs(ball.vx) * 0.55; sfx.bounce();
  }
}

function dribble(p) {
  // Ball sticks to a nearby slow-moving player.
  const d = dist(p.x, p.y, ball.x, ball.y);
  const speed = Math.hypot(ball.vx, ball.vy);
  if (d < PLAYER_R + BALL_R + 4 && speed < 260) {
    const dx = ball.x - p.x, dy = ball.y - p.y, dd = Math.hypot(dx, dy) || 1;
    ball.x = p.x + dx / dd * (PLAYER_R + BALL_R + 2);
    ball.y = p.y + dy / dd * (PLAYER_R + BALL_R + 2);
    ball.vx = p.vx * 0.9; ball.vy = p.vy * 0.9;
    p.hasBall = true;
  } else {
    p.hasBall = false;
  }
}

function tackle(attacker, holder) {
  // Opponents can poke the ball loose when very close.
  if (dist(attacker.x, attacker.y, ball.x, ball.y) < 22 && holder.hasBall) {
    if (Math.random() < 0.35) {
      ball.vx = rand(-160, 160); ball.vy = rand(-160, 160);
      holder.hasBall = false;
    }
  }
}

function keepInField(p) {
  p.x = clamp(p.x, FIELD.left + 10, FIELD.right - 10);
  p.y = clamp(p.y, FIELD.top + 10, FIELD.bottom - 10);
  // Keep players out of the nets.
  if (Math.abs(p.y - H / 2) < GOAL.half + 8) {
    if (p.x < FIELD.left + 4) p.x = FIELD.left + 4;
    if (p.x > FIELD.right - 4) p.x = FIELD.right - 4;
  }
}

function separatePlayers() {
  const all = blue.concat(red);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j];
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      const min = PLAYER_R * 2 - 2;
      if (d > 0 && d < min) {
        const push = (min - d) / 2, nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
      }
    }
  }
}

// ---------- update ----------
function update(dt) {
  if (state === 'goal') {
    goalTimer -= dt;
    stepBall(dt * 0.2);  // ball settles in the net
    updateParticles(dt);
    if (goalTimer <= 0) {
      document.getElementById('goal-banner').classList.add('hidden');
      resetPositions(goalScorer === 'blue' ? 'red' : 'blue');
      state = 'playing';
    }
    return;
  }
  if (state !== 'playing') { updateParticles(dt); return; }

  matchClock += dt;
  timeLeft -= dt;
  if (timeLeft <= 0) { timeLeft = 0; updateHUD(); endMatch(); return; }
  updateHUD();

  // Human control (or autopilot in demo play mode).
  const p = controlled;
  if (p) {
    let mx = 0, my = 0;
    if (autoPilot) {
      const gx = FIELD.right - 8;
      const dx = gx - p.x, dy = (ball.y < H / 2 ? H / 2 - 40 : H / 2 + 40) - p.y;
      const d = Math.hypot(dx, dy) || 1;
      mx = dx / d; my = dy / d;
      if (dist(p.x, p.y, ball.x, ball.y) < 30 && Math.abs(ball.x - gx) < 380 && Math.random() < 0.05) shoot();
    } else {
      if (keys['arrowleft'] || keys['a']) mx -= 1;
      if (keys['arrowright'] || keys['d']) mx += 1;
      if (keys['arrowup'] || keys['w']) my -= 1;
      if (keys['arrowdown'] || keys['s']) my += 1;
    }
    const m = Math.hypot(mx, my) || 1;
    const sp = diffSpeed(p.speed) * 62;
    p.vx = mx / m * sp; p.vy = my / m * sp;
    if (mx || my) { p.x += p.vx * dt; p.y += p.vy * dt; }
  }

  // Switch control to the blue outfield player nearest the ball.
  let best = null, bd = 1e9;
  for (const q of blue) {
    if (q.role === 'gk') continue;
    const d = dist(q.x, q.y, ball.x, ball.y);
    if (d < bd) { bd = d; best = q; }
  }
  if (best && best !== controlled && bd < 200) controlled = best;

  // AI for everyone except the controlled player.
  for (const q of blue) { if (q !== controlled) aiControl(q, 'blue', dt); }
  for (const q of red) aiControl(q, 'red', dt);

  for (const q of blue.concat(red)) {
    q.kickCd = Math.max(0, q.kickCd - dt);
    keepInField(q);
  }
  separatePlayers();

  // Ball: dribble, tackles, physics.
  for (const q of blue.concat(red)) dribble(q);
  for (const a of red) for (const h of blue) tackle(a, h);
  for (const a of blue) for (const h of red) tackle(a, h);
  stepBall(dt);
  if (state === 'playing') updateParticles(dt);
}

function updateParticles(dt) {
  for (const pt of particles) {
    pt.life -= dt;
    pt.vy += 500 * dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt;
    pt.rot += pt.vr * dt;
  }
  particles = particles.filter((pt) => pt.life > 0);
  for (const t of floatingTexts) { t.life -= dt; t.y -= 30 * dt; }
  floatingTexts = floatingTexts.filter((t) => t.life > 0);
}

// ---------- rendering ----------
function drawField() {
  // Grass stripes.
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = i % 2 ? '#2f9e44' : '#37b24d';
    ctx.fillRect(FIELD.left + i * (FIELD.right - FIELD.left) / 12, FIELD.top,
      (FIELD.right - FIELD.left) / 12 + 1, FIELD.bottom - FIELD.top);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(FIELD.left, FIELD.top, FIELD.right - FIELD.left, FIELD.bottom - FIELD.top);
  // Halfway line + centre circle + spot.
  ctx.beginPath(); ctx.moveTo(W / 2, FIELD.top); ctx.lineTo(W / 2, FIELD.bottom); ctx.stroke();
  ctx.beginPath(); ctx.arc(W / 2, H / 2, 70, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(W / 2, H / 2, 4, 0, Math.PI * 2); ctx.fill();
  // Penalty boxes.
  ctx.strokeRect(FIELD.left, H / 2 - 110, 110, 220);
  ctx.strokeRect(FIELD.right - 110, H / 2 - 110, 110, 220);
  ctx.strokeRect(FIELD.left, H / 2 - 55, 42, 110);
  ctx.strokeRect(FIELD.right - 42, H / 2 - 55, 42, 110);
  // Goals (nets).
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(FIELD.left - GOAL.depth, H / 2 - GOAL.half, GOAL.depth, GOAL.half * 2);
  ctx.fillRect(FIELD.right, H / 2 - GOAL.half, GOAL.depth, GOAL.half * 2);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4;
  ctx.strokeRect(FIELD.left - GOAL.depth, H / 2 - GOAL.half, GOAL.depth, GOAL.half * 2);
  ctx.strokeRect(FIELD.right, H / 2 - GOAL.half, GOAL.depth, GOAL.half * 2);
  // Net mesh.
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
  for (let y = H / 2 - GOAL.half; y <= H / 2 + GOAL.half; y += 14) {
    ctx.beginPath(); ctx.moveTo(FIELD.left - GOAL.depth, y); ctx.lineTo(FIELD.left, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(FIELD.right, y); ctx.lineTo(FIELD.right + GOAL.depth, y); ctx.stroke();
  }
}

function drawPlayer(p) {
  const t = TEAM[p.team];
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(p.x + 2, p.y + PLAYER_R - 3, PLAYER_R - 2, 5, 0, 0, Math.PI * 2); ctx.fill();
  // Body.
  ctx.fillStyle = t.color;
  ctx.beginPath(); ctx.arc(p.x, p.y, PLAYER_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = t.dark; ctx.lineWidth = 2.5; ctx.stroke();
  // Direction tick.
  const ang = Math.atan2(p.vy, p.vx);
  if (Math.hypot(p.vx, p.vy) > 10) {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + Math.cos(ang) * (PLAYER_R + 6), p.y + Math.sin(ang) * (PLAYER_R + 6)); ctx.stroke();
  }
  // Number.
  ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(p.num), p.x, p.y + 0.5);
  // Controlled-player ring.
  if (p === controlled && state === 'playing') {
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(p.x, p.y, PLAYER_R + 6, 0, Math.PI * 2); ctx.stroke();
  }
  // GK gloves marker.
  if (p.role === 'gk') {
    ctx.fillStyle = '#facc15'; ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.fillText('GK', p.x, p.y - PLAYER_R - 10);
  }
}

function drawBall() {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(ball.x + 3, ball.y + BALL_R - 2, BALL_R, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#111';
  ctx.beginPath(); ctx.arc(ball.x, ball.y, 2.5, 0, Math.PI * 2); ctx.fill();
}

function drawParticles() {
  for (const pt of particles) {
    ctx.save();
    ctx.translate(pt.x, pt.y); ctx.rotate(pt.rot);
    ctx.globalAlpha = clamp(pt.life, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.fillRect(-pt.size / 2, -pt.size / 2, pt.size, pt.size * 0.6);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  for (const t of floatingTexts) {
    ctx.globalAlpha = clamp(t.life, 0, 1);
    ctx.fillStyle = t.color; ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t.text, t.x, t.y);
  }
  ctx.globalAlpha = 1;
}

function render() {
  ctx.clearRect(0, 0, W, H);
  // Outer surround.
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 0, W, H);
  drawField();
  // Players sorted so lower ones draw later (simple depth).
  const all = blue.concat(red).slice().sort((a, b) => a.y - b.y);
  for (const p of all) drawPlayer(p);
  drawBall();
  drawParticles();
}

// ---------- HUD / overlays ----------
function updateHUD() {
  document.getElementById('score-blue').textContent = score.blue;
  document.getElementById('score-red').textContent = score.red;
  const t = Math.max(0, Math.ceil(timeLeft));
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = String(t % 60).padStart(2, '0');
  document.getElementById('clock').textContent = mm + ':' + ss;
}

function hideOverlays() {
  for (const id of ['title-screen', 'pause-screen', 'fulltime-screen']) {
    document.getElementById(id).classList.add('hidden');
  }
  document.getElementById('goal-banner').classList.add('hidden');
}

// ---------- wiring ----------
document.querySelectorAll('.diff-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    difficulty = btn.dataset.diff;
    document.querySelectorAll('.diff-btn').forEach((b) => b.classList.toggle('active', b === btn));
    sfx.click();
  });
});
document.getElementById('start-btn').addEventListener('click', startMatch);
document.getElementById('restart-btn').addEventListener('click', startMatch);
document.getElementById('resume-btn').addEventListener('click', togglePause);
document.getElementById('quit-btn').addEventListener('click', () => {
  state = 'title';
  document.getElementById('pause-screen').classList.add('hidden');
  document.getElementById('title-screen').classList.remove('hidden');
});
document.getElementById('mute-btn').addEventListener('click', () => {
  muted = !muted;
  document.getElementById('mute-btn').textContent = muted ? '🔇 Sound off' : '🔊 Sound on';
});

// ---------- demo modes (for real screenshots) ----------
function applyDemo() {
  const q = new URLSearchParams(window.location.search);
  demoMode = q.get('demo');
  if (!demoMode) return;
  if (demoMode === 'play') {
    autoPilot = true;
    startMatch();
    // Advance the simulation synchronously so the capture shows live play.
    for (let i = 0; i < 300; i++) update(1 / 60);
  } else if (demoMode === 'goal') {
    startMatch();
    for (let i = 0; i < 120; i++) update(1 / 60);
    // Scripted shot on goal, driven through the real shoot + physics path.
    ball.x = FIELD.right - 160; ball.y = H / 2 - 8; ball.vx = 0; ball.vy = 0;
    controlled.x = ball.x - 28; controlled.y = ball.y;
    shoot();
    for (let i = 0; i < 120 && state !== 'goal'; i++) update(1 / 60);
    if (state !== 'goal') { ball.x = FIELD.right + 8; doGoal('blue'); }
    for (let i = 0; i < 25; i++) update(1 / 60);
  } else if (demoMode === 'fulltime') {
    score = { blue: 2, red: 1 };
    timeLeft = 0;
    resetPositions('blue');
    updateHUD();
    endMatch();
  }
}

// ---------- main loop ----------
let last = performance.now();
function loop(now) {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(loop);
}

resetPositions('blue');
updateHUD();
applyDemo();
requestAnimationFrame(loop);
