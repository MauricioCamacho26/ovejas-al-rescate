const socket = io();

// Sesión única por pestaña/dispositivo (persiste al recargar o reconectar)
let sessionId = sessionStorage.getItem('ovejas_session_id');
if (!sessionId) {
  sessionId = 'sess_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  sessionStorage.setItem('ovejas_session_id', sessionId);
}

let myId = sessionId;
let myRole = null;
let myName = sessionStorage.getItem('ovejas_nick') || 'Pastor';
let roomCode = sessionStorage.getItem('ovejas_room') || null;
let lastState = null;
let selectedTool = 'normal';
let selectedRivalId = null;
let spectatorRevealAll = false;
let isMuted = false;

let placedSheep = [];
let horizontal = true;
let lastPhase = null;

// Reconexión automática si el jugador ya estaba en una sala
socket.on('connect', () => {
  const savedRoom = sessionStorage.getItem('ovejas_room');
  const savedRole = sessionStorage.getItem('ovejas_role');
  if (savedRoom) {
    socket.emit('joinRoom', {
      code: savedRoom,
      asSpectator: savedRole === 'spectator',
      nickname: myName,
      sessionId
    });
  }
});

/* =========================================================
   MOTOR DE ANIMACIONES EN CANVAS
   ========================================================= */
const canvas = document.getElementById('fxCanvas');
const ctx = canvas.getContext('2d');
let particles = [];
let rings = [];
let projectiles = [];
let rainDrops = [];

function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function launchProjectile(fromX, fromY, toX, toY, emoji, onImpact) {
  projectiles.push({ fromX, fromY, toX, toY, t: 0, speed: 0.055, emoji, onImpact });
}

function spawnBurst(x, y, type) {
  const configs = {
    hit:          { count: 24, colors: ['#ffffff', '#fef08a', '#f97316'], speed: 6, size: 7 },
    bomb:         { count: 46, colors: ['#ffffff', '#fde047', '#f97316', '#ef4444'], speed: 9, size: 9 },
    tractor:      { count: 36, colors: ['#fde047', '#22c55e', '#a16207', '#ffffff'], speed: 7.5, size: 8 },
    chest:        { count: 34, colors: ['#fef08a', '#facc15', '#fbbf24', '#ffffff'], speed: 7, size: 8 },
    shield:       { count: 20, colors: ['#c084fc', '#a855f7', '#ffffff'], speed: 4.5, size: 6 },
    shield_break: { count: 26, colors: ['#c084fc', '#facc15', '#ffffff'], speed: 6.5, size: 7 },
    mud:          { count: 22, colors: ['#78350f', '#92400e', '#451a03'], speed: 5, size: 7 },
    miss:         { count: 10, colors: ['#86efac', '#4ade80', '#a16207'], speed: 3.5, size: 5 },
    radar:        { count: 16, colors: ['#38bdf8', '#7dd3fc', '#e0f2fe'], speed: 4.5, size: 5 }
  };
  const cfg = configs[type] || configs.miss;

  for (let i = 0; i < cfg.count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const spd = (0.4 + Math.random() * 0.9) * cfg.speed;
    particles.push({
      x, y, vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd - 1.5,
      size: cfg.size * (0.6 + Math.random() * 0.8),
      color: cfg.colors[Math.floor(Math.random() * cfg.colors.length)],
      life: 1, decay: 0.02 + Math.random() * 0.02, gravity: type === 'radar' ? 0 : 0.18
    });
  }

  if (['bomb', 'tractor', 'radar', 'hit', 'chest', 'shield'].includes(type)) {
    rings.push({
      x, y, radius: 10,
      maxRadius: type === 'bomb' ? 120 : (type === 'radar' ? 100 : 70),
      color: type === 'radar' ? '#38bdf8' : (type === 'shield' ? '#c084fc' : '#facc15'),
      life: 1
    });
  }
}

function spawnConfetti() {
  const colors = ['#facc15', '#4ade80', '#38bdf8', '#f472b6', '#fb923c', '#ffffff'];
  for (let i = 0; i < 85; i++) {
    particles.push({
      x: Math.random() * canvas.width, y: -20 - Math.random() * 180,
      vx: (Math.random() - 0.5) * 4, vy: 2.5 + Math.random() * 4,
      size: 6 + Math.random() * 5, color: colors[Math.floor(Math.random() * colors.length)],
      life: 1, decay: 0.006, gravity: 0.04
    });
  }
}

function spawnFloatText(x, y, text, color) {
  const el = document.createElement('div');
  el.className = 'float-text';
  el.textContent = text;
  el.style.left = `${x}px`; el.style.top = `${y}px`; el.style.color = color;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1050);
}

function animateFX() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (lastState?.game?.weather === 'storm') {
    if (rainDrops.length < 70) {
      rainDrops.push({ x: Math.random() * canvas.width, y: -20, len: 14 + Math.random() * 10, vy: 11 + Math.random() * 5 });
    }
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
    ctx.lineWidth = 2;
    for (let i = rainDrops.length - 1; i >= 0; i--) {
      const d = rainDrops[i];
      d.y += d.vy; d.x -= 2;
      ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - 3, d.y + d.len); ctx.stroke();
      if (d.y > canvas.height) rainDrops.splice(i, 1);
    }
  } else {
    rainDrops = [];
  }

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const pr = projectiles[i];
    pr.t += pr.speed;
    if (pr.t >= 1) { pr.onImpact(); projectiles.splice(i, 1); continue; }
    const x = pr.fromX + (pr.toX - pr.fromX) * pr.t;
    const y = pr.fromY + (pr.toY - pr.fromY) * pr.t - Math.sin(pr.t * Math.PI) * 110;
    ctx.font = '28px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(pr.emoji, x, y);
  }

  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.radius += (r.maxRadius - r.radius) * 0.16;
    r.life -= 0.045;
    if (r.life <= 0) { rings.splice(i, 1); continue; }
    ctx.beginPath(); ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
    ctx.strokeStyle = r.color; ctx.globalAlpha = r.life; ctx.lineWidth = 4; ctx.stroke();
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx; p.y += p.vy; p.vy += p.gravity; p.life -= p.decay;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  requestAnimationFrame(animateFX);
}
animateFX();

/* =========================================================
   SONIDOS WEB AUDIO API + MUTE
   ========================================================= */
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function playSFX(type) {
  if (isMuted) return;
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain); gain.connect(audioCtx.destination);
  const now = audioCtx.currentTime;

  if (type === 'chest' || type === 'win') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(523, now);
    osc.frequency.setValueAtTime(659, now + 0.1);
    osc.frequency.setValueAtTime(784, now + 0.2);
    osc.frequency.setValueAtTime(1046, now + 0.3);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
    osc.start(now); osc.stop(now + 0.45);
  } else if (type === 'bomb' || type === 'tractor') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(170, now);
    osc.frequency.exponentialRampToValueAtTime(35, now + 0.38);
    gain.gain.setValueAtTime(0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.4);
    osc.start(now); osc.stop(now + 0.4);
  } else if (type === 'hit' || type === 'shield') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.15);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);
    osc.start(now); osc.stop(now + 0.22);
  } else if (type === 'radar') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1400, now + 0.2);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
    osc.start(now); osc.stop(now + 0.25);
  } else {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(150, now + 0.12);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.14);
    osc.start(now); osc.stop(now + 0.14);
  }
}

document.getElementById('muteBtn').addEventListener('click', () => {
  isMuted = !isMuted;
  document.getElementById('muteBtn').textContent = isMuted ? '🔇' : '🔊';
});

document.getElementById('leaveBtn').addEventListener('click', () => {
  sessionStorage.removeItem('ovejas_room');
  sessionStorage.removeItem('ovejas_role');
  location.reload();
});

/* =========================================================
   CONTROLES DE LOBBY Y JUEGO
   ========================================================= */
const modeSelect = document.getElementById('modeSelect');
const levelBox = document.getElementById('levelBox');
const levelSelect = document.getElementById('levelSelect');
const stadiumSelect = document.getElementById('stadiumSelect');

modeSelect.addEventListener('change', () => {
  levelBox.classList.toggle('hidden', modeSelect.value !== 'coop');
});

document.getElementById('createBtn').addEventListener('click', () => {
  myName = document.getElementById('nickCreate').value.trim() || 'Pastor 1';
  sessionStorage.setItem('ovejas_nick', myName);
  socket.emit('createRoom', {
    mode: modeSelect.value,
    level: levelSelect.value,
    gridSize: Number(stadiumSelect.value),
    nickname: myName,
    sessionId
  });
});

document.getElementById('joinBtn').addEventListener('click', () => {
  myName = document.getElementById('nickJoin').value.trim() || 'Pastor';
  sessionStorage.setItem('ovejas_nick', myName);
  socket.emit('joinRoom', {
    code: document.getElementById('codeInput').value,
    asSpectator: false,
    nickname: myName,
    sessionId
  });
});

document.getElementById('specBtn').addEventListener('click', () => {
  myName = document.getElementById('nickJoin').value.trim() || 'Espectador';
  sessionStorage.setItem('ovejas_nick', myName);
  socket.emit('joinRoom', {
    code: document.getElementById('codeInput').value,
    asSpectator: true,
    nickname: myName,
    sessionId
  });
});

document.getElementById('pickBlueBtn').addEventListener('click', () => socket.emit('switchTeam', { code: roomCode, team: 'blue', sessionId }));
document.getElementById('pickRedBtn').addEventListener('click', () => socket.emit('switchTeam', { code: roomCode, team: 'red', sessionId }));
document.getElementById('startMatchBtn').addEventListener('click', () => socket.emit('startMatch', { code: roomCode, sessionId }));

document.querySelectorAll('.emote-btn').forEach(btn => {
  btn.addEventListener('click', () => socket.emit('sendEmote', { code: roomCode, emoji: btn.dataset.e, senderName: myName }));
});

document.getElementById('toggleRevealBtn').addEventListener('click', () => {
  spectatorRevealAll = !spectatorRevealAll;
  document.getElementById('toggleRevealBtn').textContent = `👁️ Mostrar Ovejas Ocultas: ${spectatorRevealAll ? 'ON' : 'OFF'}`;
  renderState(lastState);
});

function toggleOrientation() {
  horizontal = !horizontal;
  document.getElementById('orientLabel').textContent = horizontal ? 'Horizontal' : 'Vertical';
}
document.getElementById('rotateBtn').addEventListener('click', toggleOrientation);
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r' && lastState?.game?.phase === 'setup') toggleOrientation();
});

document.getElementById('randomPlaceBtn').addEventListener('click', () => {
  if (!lastState) return;
  const size = lastState.game.gridSize;
  const sheepSizes = lastState.game.sheepSizes;
  placedSheep = [];
  const used = new Set();

  for (const len of sheepSizes) {
    let ok = false, guard = 0;
    while (!ok && guard < 400) {
      guard++;
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * size);
      const c = Math.floor(Math.random() * size);
      const coords = [];
      for (let i = 0; i < len; i++) {
        const nr = horiz ? r : r + i, nc = horiz ? c + i : c;
        if (nr < size && nc < size && !used.has(`${nr},${nc}`)) coords.push([nr, nc]);
      }
      if (coords.length === len) {
        coords.forEach(([sr, sc]) => used.add(`${sr},${sc}`));
        placedSheep.push(coords);
        ok = true;
      }
    }
  }
  renderState(lastState);
});

document.getElementById('confirmReadyBtn').addEventListener('click', () => {
  if (!lastState || placedSheep.length < lastState.game.sheepSizes.length) return;
  socket.emit('submitPlacement', { code: roomCode, sheepPlacements: placedSheep, sessionId });
});

document.getElementById('replayBtn').addEventListener('click', () => {
  placedSheep = [];
  socket.emit('restartGame', { code: roomCode, sessionId });
});
document.getElementById('nextLvlBtn').addEventListener('click', () => {
  placedSheep = [];
  const next = Math.min(3, (lastState?.game?.level || 1) + 1);
  socket.emit('restartGame', { code: roomCode, nextLevel: next, sessionId });
});

const toolHints = {
  normal: 'Modo: 🎯 1 casilla',
  radar: 'Modo: 🐕 Radar 2x2',
  bomb: 'Modo: 💣 Bomba Cruz (+)',
  tractor: 'Modo: 🚜 Tractor (3 en línea)',
  shield: 'Modo: 🛡️ Escudo (Tu Pradera / Aliado)'
};

document.querySelectorAll('.tool-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    selectedTool = btn.dataset.tool;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('toolHint').textContent = toolHints[selectedTool];
    renderState(lastState);
  });
});

/* =========================================================
   EVENTOS SOCKET.IO
   ========================================================= */
socket.on('errorMsg', (msg) => {
  if (msg === 'No existe esa sala.') {
    sessionStorage.removeItem('ovejas_room');
    sessionStorage.removeItem('ovejas_role');
  }
  alert(msg);
});

socket.on('joinedRoom', ({ myId: id, role, state }) => {
  myId = id;
  myRole = role;
  roomCode = state.code;
  sessionStorage.setItem('ovejas_room', roomCode);
  sessionStorage.setItem('ovejas_role', role);

  document.getElementById('lobby').classList.add('hidden');
  document.getElementById('arena').classList.remove('hidden');

  const me = state.game.players.find(p => p.id === myId);
  document.getElementById('roomPill').textContent = `SALA: ${state.code}`;
  document.getElementById('rolePill').textContent = role === 'spectator' ? '👁️ ESPECTADOR' : `🐑 ${me?.name || myName}`;
  document.getElementById('directorBar').classList.toggle('hidden', role !== 'spectator');
  renderState(state);
});

socket.on('timerTick', ({ seconds }) => {
  const pill = document.getElementById('timerPill');
  pill.textContent = `⏱️ ${seconds}s`;
  pill.classList.toggle('urgent', seconds <= 5);
});

socket.on('emoteEvent', ({ emoji, senderName }) => {
  const el = document.createElement('div');
  el.className = 'float-emote';
  el.innerHTML = `${emoji}<span>${senderName}</span>`;
  el.style.left = `${20 + Math.random() * 60}vw`;
  el.style.top = `${55 + Math.random() * 20}vh`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1100);
});

socket.on('fxEvent', ({ type, board, cells, label, confetti }) => {
  const gridId = board === 'left' ? 'leftGrid' : 'rightGrid';
  const gridEl = document.getElementById(gridId);
  const startRect = document.getElementById(board === 'left' ? 'rightBoardBox' : 'leftBoardBox').getBoundingClientRect();

  if (confetti) spawnConfetti();

  if (cells && cells.length > 0 && gridEl) {
    const [cr, cc] = cells[0];
    const tile = gridEl.querySelector(`[data-r="${cr}"][data-c="${cc}"]`);
    if (tile) {
      const rect = tile.getBoundingClientRect();
      const tx = rect.left + rect.width / 2;
      const ty = rect.top + rect.height / 2;
      const emoji = type === 'bomb' ? '💣' : (type === 'tractor' ? '🚜' : (type === 'radar' ? '🐕' : (type === 'shield' ? '🛡️' : '🧶')));

      launchProjectile(startRect.left + startRect.width / 2, startRect.top + 40, tx, ty, emoji, () => {
        playSFX(type);
        spawnBurst(tx, ty, type);
        const defaultLabels = { hit: '¡OVEJA! 🐑', bomb: '¡BOOM! 💣', tractor: '¡TRACTOR! 🚜', mud: '¡LODO! 🟤', chest: '¡COFRE! 🎁' };
        const txt = label || defaultLabels[type];
        if (txt) spawnFloatText(tx, ty - 12, txt, type === 'chest' ? '#fde047' : '#ffffff');

        if (type === 'bomb' || type === 'tractor' || type === 'hit') {
          const box = document.getElementById(board === 'left' ? 'leftBoardBox' : 'rightBoardBox');
          box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
        }
      });
      return;
    }
  }
  playSFX(type);
});

socket.on('stateUpdate', (state) => renderState(state));

/* =========================================================
   RENDERIZADO Y TABLA DE POSICIONES
   ========================================================= */
function clearPreviews(el) {
  el.querySelectorAll('.tile').forEach(t => t.classList.remove('preview-ok', 'preview-bad', 'preview-radar', 'preview-bomb', 'preview-shield'));
}

function getPlacementCoords(r, c, size) {
  const coords = [];
  for (let i = 0; i < size; i++) coords.push([horizontal ? r : r + i, horizontal ? c + i : c]);
  return coords;
}

function isPlacementValid(coords, gridSize) {
  const used = new Set(placedSheep.flat().map(([r, c]) => `${r},${c}`));
  return coords.every(([r, c]) => r >= 0 && r < gridSize && c >= 0 && c < gridSize && !used.has(`${r},${c}`));
}

function renderLeaderboard(g) {
  const box = document.getElementById('leaderboardBox');
  if (g.mode === 'coop') {
    const sorted = [...g.players].sort((a, b) => b.hitsDealt - a.hitsDealt);
    box.innerHTML = `
      <div style="margin-bottom:8px; font-size:0.88rem;">
        🐑 Ovejas rescatadas: <strong>${g.enemy.foundCount}/${g.enemy.totalSheep}</strong>
      </div>
      <table class="rank-table">
        <thead><tr><th>#</th><th>Pastor</th><th>Aciertos</th></tr></thead>
        <tbody>
          ${sorted.map((p, i) => `
            <tr class="rank-row ${i === 0 ? 'leader' : ''}">
              <td>${i === 0 ? '👑' : i + 1}</td>
              <td>${p.name}</td>
              <td>🎯 ${p.hitsDealt}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    return;
  }

  const ranked = [...g.players].sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (b.hitsDealt !== a.hitsDealt) return b.hitsDealt - a.hitsDealt;
    return a.foundCount - b.foundCount;
  });

  box.innerHTML = `
    <table class="rank-table">
      <thead><tr><th>#</th><th>Jugador</th><th>🎯</th><th>Estado</th></tr></thead>
      <tbody>
        ${ranked.map((p, i) => {
          const teamDot = p.team === 'blue' ? '🔵 ' : (p.team === 'red' ? '🔴 ' : '');
          const isLeader = i === 0 && p.alive;
          const badge = p.alive
            ? `<span class="status-badge alive">🐑 ${p.totalSheep - p.foundCount}/${p.totalSheep}</span>`
            : `<span class="status-badge dead">💀 Eliminado</span>`;
          return `
            <tr class="rank-row ${isLeader ? 'leader' : ''} ${!p.alive ? 'eliminated' : ''}">
              <td>${isLeader ? '👑' : i + 1}</td>
              <td>${teamDot}${p.name}</td>
              <td>${p.hitsDealt}</td>
              <td>${badge}</td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
}

function renderState(state) {
  if (!state) return;
  lastState = state;
  const g = state.game;

  if (g.phase === 'setup' && lastPhase !== 'setup') {
    placedSheep = [];
  }
  lastPhase = g.phase;

  const size = g.gridSize;
  const me = g.players.find(p => p.id === myId);
  const isHost = state.hostId === myId;

  document.body.classList.remove('weather-storm', 'weather-hay');
  const weatherLabels = { sunny: '☀️ Soleado', hay: '🌟 Lluvia de Heno', storm: '🌧️ Tormenta' };
  document.getElementById('weatherPill').textContent = weatherLabels[g.weather] || '☀️ Soleado';
  if (g.weather === 'storm') document.body.classList.add('weather-storm');
  if (g.weather === 'hay') document.body.classList.add('weather-hay');

  document.getElementById('specPill').textContent = `👁️ ${state.spectatorCount}`;
  document.getElementById('gameTitle').textContent = `🏆 ${g.title}`;

  const timerPill = document.getElementById('timerPill');
  timerPill.classList.toggle('hidden', g.phase !== 'playing');
  if (g.phase === 'playing') {
    timerPill.textContent = `⏱️ ${g.turnSecondsLeft}s`;
    timerPill.classList.toggle('urgent', g.turnSecondsLeft <= 5);
  }

  const waitBox = document.getElementById('waitingRoomBox');
  if (g.phase === 'lobby') {
    waitBox.classList.remove('hidden');
    document.getElementById('playerCountLabel').textContent = g.players.length;
    document.getElementById('teamPicker').classList.toggle('hidden', !(g.mode === 'teams' && myRole === 'player'));
    document.getElementById('waitingPlayersList').innerHTML = g.players.map(p => {
      const cls = p.team === 'blue' ? 'team-blue' : (p.team === 'red' ? 'team-red' : '');
      const icon = p.team === 'blue' ? '🔵' : (p.team === 'red' ? '🔴' : '🐑');
      return `<span class="chip ${cls}">${icon} ${p.name}</span>`;
    }).join('');
    document.getElementById('startMatchBtn').classList.toggle('hidden', !(isHost && g.players.length >= 2));
  } else {
    waitBox.classList.add('hidden');
  }

  const setupBar = document.getElementById('setupBar');
  const inMySetup = g.phase === 'setup' && myRole === 'player' && me && !me.ready;
  setupBar.classList.toggle('hidden', !inMySetup);
  if (inMySetup) {
    const nextSize = g.sheepSizes[placedSheep.length];
    document.getElementById('placingSizeLabel').textContent = nextSize ? `${nextSize} casillas` : '¡Listas!';
    document.getElementById('confirmReadyBtn').disabled = placedSheep.length < g.sheepSizes.length;
  }

  const toolbar = document.getElementById('toolbar');
  toolbar.classList.toggle('hidden', !(g.phase === 'playing' && myRole === 'player'));

  const ab = g.mode === 'coop' ? g.sharedAbilities : me?.abilities;
  if (ab && myRole === 'player') {
    document.getElementById('radarCount').textContent = ab.radar;
    document.getElementById('bombCount').textContent = ab.bomb;
    document.getElementById('tractorCount').textContent = ab.tractor;
    document.getElementById('shieldCount').textContent = ab.shield;
    document.getElementById('btnRadar').disabled = ab.radar <= 0;
    document.getElementById('btnBomb').disabled = ab.bomb <= 0;
    document.getElementById('btnTractor').disabled = ab.tractor <= 0;
    document.getElementById('btnShield').disabled = ab.shield <= 0 || g.mode === 'coop';

    if ((selectedTool === 'radar' && ab.radar <= 0) || (selectedTool === 'bomb' && ab.bomb <= 0) ||
        (selectedTool === 'tractor' && ab.tractor <= 0) || (selectedTool === 'shield' && ab.shield <= 0)) {
      selectedTool = 'normal';
      document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === 'normal'));
      document.getElementById('toolHint').textContent = toolHints.normal;
    }
  }

  document.getElementById('shotsBox').classList.toggle('hidden', g.mode !== 'coop');
  if (g.mode === 'coop') document.getElementById('shotsVal').textContent = g.shotsLeft;

  const banner = document.getElementById('turnBanner');
  if (g.phase === 'lobby') banner.textContent = `🚪 Esperando jugadores... Código: ${state.code}`;
  else if (g.phase === 'setup') banner.textContent = me?.ready ? '✅ ¡Listo! Esperando a los demás...' : `🐑 Coloca tus ${g.sheepSizes.length} ovejas`;
  else if (g.phase === 'playing') {
    const active = g.players[g.turnIdx];
    banner.textContent = active?.id === myId ? '✨ ¡ES TU TURNO!' : `⏳ Turno de ${active?.name || '...'}`;
  } else {
    banner.textContent = g.winnerText;
  }

  // Pestañas de rivales / aliados (Jugador vs Jugador)
  const rivalTabs = document.getElementById('rivalTabs');
  const tabCandidates = myRole === 'spectator'
    ? g.players
    : g.players.filter(p => p.id !== myId);

  if ((g.mode === 'ffa' || g.mode === 'teams' || myRole === 'spectator') && g.mode !== 'coop' && g.phase !== 'lobby') {
    rivalTabs.classList.remove('hidden');
    const currentValid = tabCandidates.some(r => r.id === selectedRivalId);
    if (!selectedRivalId || !currentValid) {
      const firstEnemy = tabCandidates.find(r => r.alive && (!me?.team || r.team !== me.team));
      selectedRivalId = (firstEnemy || tabCandidates[0])?.id || null;
    }
    rivalTabs.innerHTML = tabCandidates.map(r => {
      const isAlly = me?.team && r.team === me.team && r.id !== myId;
      const icon = r.team === 'blue' ? '🔵' : (r.team === 'red' ? '🔴' : (r.alive ? '🎯' : '💀'));
      return `<button type="button" class="rival-tab ${r.id === selectedRivalId ? 'active' : ''} ${isAlly ? 'ally' : ''} ${!r.alive ? 'dead' : ''}" data-rid="${r.id}">
        ${icon} ${r.name} ${isAlly ? '(Aliado)' : ''}
      </button>`;
    }).join('');
    rivalTabs.querySelectorAll('.rival-tab').forEach(btn => {
      btn.onclick = () => { selectedRivalId = btn.dataset.rid; renderState(lastState); };
    });
  } else {
    rivalTabs.classList.add('hidden');
    if (g.mode === 'solo') selectedRivalId = 'BOT';
  }

  const isMyTurn = g.phase === 'playing' && g.currentTurnId === myId;

  const leftPlayer = me || g.players[0];
  let leftGridData = leftPlayer ? leftPlayer.ownGrid : Array.from({ length: size }, () => Array(size).fill(0));
  if (inMySetup) {
    leftGridData = Array.from({ length: size }, () => Array(size).fill(0));
    placedSheep.flat().forEach(([r, c]) => { leftGridData[r][c] = 1; });
  }
  const canShieldOwn = isMyTurn && selectedTool === 'shield' && myRole === 'player';
  renderGrid('leftGrid', leftGridData, size, [], leftPlayer?.shields || [], inMySetup ? 'setup' : (canShieldOwn ? 'shield' : 'none'), true, leftPlayer?.id);

  if (g.mode === 'coop') {
    document.getElementById('rightTitle').textContent = '🌿 Pradera Salvaje';
    const showSecret = myRole === 'spectator' && spectatorRevealAll;
    renderGrid('rightGrid', showSecret ? g.enemy.ownGrid : g.enemy.publicGrid, size, g.enemy.radarMarks, [], isMyTurn ? 'attack' : 'none', showSecret, 'ENEMY');
  } else {
    const targetP = g.players.find(p => p.id === selectedRivalId)
      || g.players.find(p => p.id !== myId && p.alive)
      || g.players.find(p => p.id !== myId)
      || g.players[0];

    const isAlly = me?.team && targetP?.team === me.team && targetP.id !== myId;
    document.getElementById('rightTitle').textContent = `${isAlly ? '🤝 Aliado' : '🎯 Pradera de'} ${targetP?.name || 'Rival'}`;
    const showSecret = (myRole === 'spectator' && spectatorRevealAll) || isAlly;

    let rightMode = 'none';
    if (isMyTurn && targetP && targetP.alive) {
      if (isAlly && selectedTool === 'shield') rightMode = 'shield';
      else if (!isAlly && targetP.id !== myId && selectedTool !== 'shield') rightMode = 'attack';
    }
    renderGrid(
      'rightGrid',
      targetP ? (showSecret ? targetP.ownGrid : targetP.publicGrid) : Array.from({ length: size }, () => Array(size).fill(0)),
      size,
      targetP?.radarMarks || [],
      targetP?.shields || [],
      rightMode,
      showSecret,
      targetP?.id || null
    );
  }

  renderLeaderboard(g);

  const endCard = document.getElementById('endCard');
  if (g.phase === 'finished') {
    endCard.classList.remove('hidden');
    document.getElementById('endTitle').textContent = g.winnerText;
    document.getElementById('replayBtn').classList.toggle('hidden', !isHost);
    const coopWon = g.mode === 'coop' && g.enemy.foundCount === g.enemy.totalSheep;
    document.getElementById('nextLvlBtn').classList.toggle('hidden', !(isHost && coopWon && g.level < 3));
  } else {
    endCard.classList.add('hidden');
  }

  document.getElementById('logList').innerHTML = g.logs.map(l => `<li>${l}</li>`).join('');
}

function renderGrid(containerId, grid, size, radarMarks, shields, interactionMode, showOwn, targetId = null) {
  const el = document.getElementById(containerId);
  el.style.setProperty('--grid-size', size);
  el.innerHTML = '';

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const val = grid[r][c];
      const cell = document.createElement('div');
      cell.className = `tile ${(r + c) % 2 === 0 ? 'grass-a' : 'grass-b'}`;
      cell.dataset.r = r;
      cell.dataset.c = c;

      const key = `${r},${c}`;
      if (shields && shields.includes(key)) cell.classList.add('shielded');

      const emoji = document.createElement('span');
      emoji.className = 'emoji';
      const isMarked = radarMarks && radarMarks.includes(key);

      if (val === 1 && showOwn) { cell.classList.add('sheep-own'); emoji.textContent = '🐑'; }
      else if (val === 4 && showOwn) { cell.classList.add('mud-own'); emoji.textContent = '🟤'; }
      else if (val === 6 && showOwn) { cell.classList.add('chest-own'); emoji.textContent = '🎁'; }
      else if (val === 2) { cell.classList.add('miss'); emoji.textContent = '🌱'; }
      else if (val === 3) { cell.classList.add('hit'); emoji.textContent = '🐑'; }
      else if (val === 5) { cell.classList.add('mud-hit'); emoji.textContent = '💩'; }
      else if (val === 7) { cell.classList.add('chest-open'); emoji.textContent = '✨'; }
      else if (isMarked) { cell.classList.add('radar-detected'); emoji.textContent = '🐾'; }

      cell.appendChild(emoji);

      if (interactionMode === 'setup' && lastState && placedSheep.length < lastState.game.sheepSizes.length) {
        cell.classList.add('clickable');
        const nextSize = lastState.game.sheepSizes[placedSheep.length];
        cell.addEventListener('mouseenter', () => {
          clearPreviews(el);
          const coords = getPlacementCoords(r, c, nextSize);
          const valid = isPlacementValid(coords, size);
          coords.forEach(([nr, nc]) => {
            const t = el.querySelector(`[data-r="${nr}"][data-c="${nc}"]`);
            if (t) t.classList.add(valid ? 'preview-ok' : 'preview-bad');
          });
        });
        cell.addEventListener('mouseleave', () => clearPreviews(el));
        cell.addEventListener('click', () => {
          const coords = getPlacementCoords(r, c, nextSize);
          if (isPlacementValid(coords, size)) { placedSheep.push(coords); playSFX('hit'); renderState(lastState); }
        });
      }

      if (interactionMode === 'shield' && !shields.includes(key)) {
        cell.classList.add('clickable');
        cell.addEventListener('mouseenter', () => { clearPreviews(el); cell.classList.add('preview-shield'); });
        cell.addEventListener('mouseleave', () => clearPreviews(el));
        cell.addEventListener('click', () => socket.emit('placeShield', { code: roomCode, targetId, r, c, sessionId }));
      }

      if (interactionMode === 'attack' && (selectedTool !== 'normal' || val === 0)) {
        cell.classList.add('clickable');
        cell.addEventListener('mouseenter', () => {
          clearPreviews(el);
          let coords = [[r, c]], cls = 'preview-ok';
          if (selectedTool === 'radar') { cls = 'preview-radar'; coords = [[r,c],[r,c+1],[r+1,c],[r+1,c+1]]; }
          else if (selectedTool === 'bomb') { cls = 'preview-bomb'; coords = [[r,c],[r-1,c],[r+1,c],[r,c-1],[r,c+1]]; }
          else if (selectedTool === 'tractor') { cls = 'preview-bomb'; coords = [[r,c],[r,c+1],[r,c+2]]; }
          coords.forEach(([nr, nc]) => {
            const t = el.querySelector(`[data-r="${nr}"][data-c="${nc}"]`);
            if (t) t.classList.add(cls);
          });
        });
        cell.addEventListener('mouseleave', () => clearPreviews(el));
        cell.addEventListener('click', () => {
          clearPreviews(el);
          socket.emit('useAction', { code: roomCode, targetId, r, c, tool: selectedTool, sessionId });
        });
      }

      el.appendChild(cell);
    }
  }
}