const socket = io();

// Sesión única por pestaña/dispositivo
let sessionId = sessionStorage.getItem('ovejas_session_id');
if (!sessionId) {
  sessionId = 'sess_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  sessionStorage.setItem('ovejas_session_id', sessionId);
}

let myId = sessionId;
let myName = sessionStorage.getItem('ovejas_nick') || 'Pastor';
let roomCode = sessionStorage.getItem('ovejas_room') || null;
let lastState = null;
let selectedTool = 'normal';
let horizontal = true;
let isMuted = false;

let lastTurnId = null;
let lastFocusedBoard = null;

socket.on('connect', () => {
  const savedRoom = sessionStorage.getItem('ovejas_room');
  if (savedRoom) {
    socket.emit('joinRoom', { code: savedRoom, nickname: myName, sessionId });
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
   SONIDOS WEB AUDIO API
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
  location.reload();
});

/* =========================================================
   AVISO GRANDE DE TURNO Y CÁMARA AUTOMÁTICA
   ========================================================= */
let overlayTimer = null;
function showTurnOverlay(text, isMine) {
  const overlay = document.getElementById('turnOverlay');
  const box = document.getElementById('turnOverlayText');
  box.textContent = text;
  box.className = `turn-overlay-box ${isMine ? 'my-turn' : ''}`;
  overlay.classList.remove('hidden');
  void box.offsetWidth;
  if (overlayTimer) clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => overlay.classList.add('hidden'), 1550);
}

function focusCameraOn(side) {
  const leftBox = document.getElementById('leftBoardBox');
  const rightBox = document.getElementById('rightBoardBox');

  leftBox.classList.toggle('board-active', side === 'left');
  leftBox.classList.toggle('board-dimmed', side === 'right');
  rightBox.classList.toggle('board-active', side === 'right');
  rightBox.classList.toggle('board-dimmed', side === 'left');

  if (side && side !== lastFocusedBoard) {
    lastFocusedBoard = side;
    const targetEl = side === 'left' ? leftBox : rightBox;
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

/* =========================================================
   CONTROLES DE LOBBY Y JUEGO
   ========================================================= */
document.getElementById('createBtn').addEventListener('click', () => {
  myName = document.getElementById('nickCreate').value.trim() || 'Pastor 1';
  sessionStorage.setItem('ovejas_nick', myName);
  socket.emit('createRoom', {
    mode: document.getElementById('modeSelect').value,
    gridSize: Number(document.getElementById('stadiumSelect').value),
    nickname: myName,
    sessionId
  });
});

document.getElementById('joinBtn').addEventListener('click', () => {
  myName = document.getElementById('nickJoin').value.trim() || 'Pastor';
  sessionStorage.setItem('ovejas_nick', myName);
  socket.emit('joinRoom', {
    code: document.getElementById('codeInput').value,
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

function toggleOrientation() {
  horizontal = !horizontal;
  document.getElementById('orientLabel').textContent = horizontal ? 'Horizontal' : 'Vertical';
}
document.getElementById('rotateBtn').addEventListener('click', toggleOrientation);
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r' && lastState?.game?.phase === 'setup') toggleOrientation();
});

document.getElementById('randomPlaceBtn').addEventListener('click', () => socket.emit('randomSetup', { code: roomCode, sessionId }));
document.getElementById('clearPlaceBtn').addEventListener('click', () => socket.emit('clearSetup', { code: roomCode, sessionId }));
document.getElementById('confirmReadyBtn').addEventListener('click', () => socket.emit('confirmTeamReady', { code: roomCode, sessionId }));
document.getElementById('replayBtn').addEventListener('click', () => socket.emit('restartGame', { code: roomCode, sessionId }));

document.querySelectorAll('.tool-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    selectedTool = btn.dataset.tool;
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    renderState(lastState);
  });
});

/* =========================================================
   EVENTOS SOCKET.IO
   ========================================================= */
socket.on('errorMsg', (msg) => {
  if (msg === 'No existe esa sala.') sessionStorage.removeItem('ovejas_room');
  alert(msg);
});

socket.on('joinedRoom', ({ myId: id, state }) => {
  myId = id;
  roomCode = state.code;
  sessionStorage.setItem('ovejas_room', roomCode);
  document.getElementById('lobby').classList.add('hidden');
  document.getElementById('arena').classList.remove('hidden');
  document.getElementById('roomPill').textContent = `SALA: ${state.code}`;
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

socket.on('fxEvent', ({ type, targetTeam, cells, label, confetti }) => {
  if (!lastState) return;
  const me = lastState.game.players.find(p => p.id === myId);
  const myTeam = me?.team || 'blue';
  const isLeft = targetTeam === myTeam;
  const gridId = isLeft ? 'leftGrid' : 'rightGrid';
  const gridEl = document.getElementById(gridId);
  const startRect = document.getElementById(isLeft ? 'rightBoardBox' : 'leftBoardBox').getBoundingClientRect();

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
          const box = document.getElementById(isLeft ? 'leftBoardBox' : 'rightBoardBox');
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
   RENDERIZADO
   ========================================================= */
function clearPreviews(el) {
  el.querySelectorAll('.tile').forEach(t => t.classList.remove('preview-ok', 'preview-bad', 'preview-radar', 'preview-bomb', 'preview-shield'));
}

function renderLeaderboard(g) {
  const box = document.getElementById('leaderboardBox');
  const sorted = [...g.players].sort((a, b) => b.hitsDealt - a.hitsDealt);
  box.innerHTML = `
    <table class="rank-table">
      <thead><tr><th>Equipo</th><th>Jugador</th><th>🎯 Aciertos</th></tr></thead>
      <tbody>
        ${sorted.map(p => `
          <tr class="rank-row ${p.id === g.currentTurnId && g.phase === 'playing' ? 'active-turn' : ''}">
            <td>${p.team === 'blue' ? '🔵 Azul' : '🔴 Rojo'}</td>
            <td>${p.name}</td>
            <td>${p.hitsDealt}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderState(state) {
  if (!state) return;
  lastState = state;
  const g = state.game;
  const size = g.gridSize;
  const me = g.players.find(p => p.id === myId) || g.players[0];
  const myTeam = me.team;
  const enemyTeam = myTeam === 'blue' ? 'red' : 'blue';
  const myBoard = g.boards[myTeam];
  const enemyBoard = g.boards[enemyTeam];
  const isHost = state.hostId === myId;
  const isMyTurn = g.phase === 'playing' && g.currentTurnId === myId;

  document.getElementById('rolePill').textContent = `${myTeam === 'blue' ? '🔵' : '🔴'} ${me.name}`;
  document.getElementById('gameTitle').textContent = `🏆 ${g.title}`;

  // Cronómetro
  const timerPill = document.getElementById('timerPill');
  timerPill.classList.toggle('hidden', g.phase !== 'playing');
  if (g.phase === 'playing') {
    timerPill.textContent = `⏱️ ${g.turnSecondsLeft}s`;
    timerPill.classList.toggle('urgent', g.turnSecondsLeft <= 5);
  }

  // Sala de espera
  const waitBox = document.getElementById('waitingRoomBox');
  if (g.phase === 'lobby') {
    waitBox.classList.remove('hidden');
    document.getElementById('playerCountLabel').textContent = g.players.length;
    document.getElementById('waitingPlayersList').innerHTML = g.players.map(p =>
      `<span class="chip ${p.team === 'blue' ? 'team-blue' : 'team-red'}">${p.team === 'blue' ? '🔵' : '🔴'} ${p.name}</span>`
    ).join('');
    const canStart = isHost && g.players.some(p => p.team === 'blue') && g.players.some(p => p.team === 'red');
    document.getElementById('startMatchBtn').classList.toggle('hidden', !canStart);
  } else {
    waitBox.classList.add('hidden');
  }

  // Barra de colocación manual (ovejas, lodo y cofres)
  const setupBar = document.getElementById('setupBar');
  const inSetup = g.phase === 'setup' && !myBoard.ready;
  setupBar.classList.toggle('hidden', !inSetup);
  if (inSetup) {
    const nextItem = myBoard.setupQueue[0];
    let itemTxt = '✅ ¡Todo colocado!';
    if (nextItem) {
      if (nextItem.kind === 'sheep') itemTxt = `🐑 Oveja (${nextItem.size} casillas)`;
      else if (nextItem.kind === 'mud') itemTxt = '🟤 Charco de Lodo (1)';
      else if (nextItem.kind === 'chest') itemTxt = '🎁 Cofre Dorado (1)';
    }
    document.getElementById('placingItemLabel').textContent = itemTxt;
    document.getElementById('confirmReadyBtn').disabled = myBoard.setupQueue.length > 0;
  }

  // Barra de habilidades
  const toolbar = document.getElementById('toolbar');
  toolbar.classList.toggle('hidden', g.phase !== 'playing');

  const ab = me.abilities;
  document.getElementById('radarCount').textContent = ab.radar;
  document.getElementById('bombCount').textContent = ab.bomb;
  document.getElementById('tractorCount').textContent = ab.tractor;
  document.getElementById('shieldCount').textContent = ab.shield;
  document.getElementById('btnRadar').disabled = ab.radar <= 0;
  document.getElementById('btnBomb').disabled = ab.bomb <= 0;
  document.getElementById('btnTractor').disabled = ab.tractor <= 0;
  document.getElementById('btnShield').disabled = ab.shield <= 0;

  if ((selectedTool === 'radar' && ab.radar <= 0) || (selectedTool === 'bomb' && ab.bomb <= 0) ||
      (selectedTool === 'tractor' && ab.tractor <= 0) || (selectedTool === 'shield' && ab.shield <= 0)) {
    selectedTool = 'normal';
    document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === 'normal'));
  }

  // Banner de turno + Aviso grande al cambiar turno
  const banner = document.getElementById('turnBanner');
  banner.classList.toggle('is-my-turn', isMyTurn);

  if (g.phase === 'lobby') {
    banner.textContent = `🚪 Esperando jugadores... Código: ${state.code}`;
    lastTurnId = null;
  } else if (g.phase === 'setup') {
    banner.textContent = myBoard.ready ? '✅ ¡Tu equipo está listo! Esperando al rival...' : '🗺️ Coloca ovejas, lodo y cofres en tu pradera';
    lastTurnId = null;
  } else if (g.phase === 'playing') {
    banner.textContent = isMyTurn ? '✨ ¡TU TURNO! ✨' : `⏳ Turno de ${g.currentTurnName}`;
    if (g.currentTurnId !== lastTurnId) {
      lastTurnId = g.currentTurnId;
      showTurnOverlay(isMyTurn ? '¡TU TURNO!' : `Turno de ${g.currentTurnName}`, isMyTurn);
    }
  } else {
    banner.textContent = g.winnerText;
    lastTurnId = null;
  }

  // Cámara automática: apunta al tablero que corresponde
  if (g.phase === 'setup') {
    focusCameraOn('left');
  } else if (g.phase === 'playing') {
    if (isMyTurn) {
      focusCameraOn(selectedTool === 'shield' ? 'left' : 'right');
    } else {
      // Si es turno de tu compañero, mira el tablero rival; si es turno del enemigo, mira tu tablero
      focusCameraOn(g.currentTurnTeam === myTeam ? 'right' : 'left');
    }
  } else {
    focusCameraOn(null);
  }

  // Títulos y marcadores de tableros
  document.getElementById('leftTitle').textContent = `🛡️ Tu Equipo (${myTeam === 'blue' ? 'Azul 🔵' : 'Rojo 🔴'})`;
  document.getElementById('leftScoreTag').textContent = `🐑 Vivas: ${myBoard.totalSheep - myBoard.foundCount}/${myBoard.totalSheep}`;
  document.getElementById('rightTitle').textContent = `🎯 Equipo Rival (${enemyTeam === 'blue' ? 'Azul 🔵' : 'Rojo 🔴'})`;
  document.getElementById('rightScoreTag').textContent = `🐑 Encontradas: ${enemyBoard.foundCount}/${enemyBoard.totalSheep}`;

  const leftMode = inSetup ? 'setup' : (isMyTurn && selectedTool === 'shield' ? 'shield' : 'none');
  const rightMode = isMyTurn && selectedTool !== 'shield' ? 'attack' : 'none';

  renderGrid('leftGrid', myBoard.ownGrid, size, [], myBoard.shields, leftMode, true, myBoard.setupQueue[0] || null);
  renderGrid('rightGrid', enemyBoard.publicGrid, size, enemyBoard.radarMarks, enemyBoard.shields, rightMode, false, null);

  renderLeaderboard(g);

  const endCard = document.getElementById('endCard');
  if (g.phase === 'finished') {
    endCard.classList.remove('hidden');
    document.getElementById('endTitle').textContent = g.winnerText;
    document.getElementById('replayBtn').classList.toggle('hidden', !isHost);
  } else {
    endCard.classList.add('hidden');
  }

  document.getElementById('logList').innerHTML = g.logs.map(l => `<li>${l}</li>`).join('');
}

function renderGrid(containerId, grid, size, radarMarks, shields, interactionMode, showOwn, nextSetupItem) {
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

      // Colocación manual (ovejas, lodo y cofres)
      if (interactionMode === 'setup' && nextSetupItem) {
        cell.classList.add('clickable');
        cell.addEventListener('mouseenter', () => {
          clearPreviews(el);
          const coords = [];
          let valid = true;
          for (let i = 0; i < nextSetupItem.size; i++) {
            const nr = horizontal ? r : r + i;
            const nc = horizontal ? c + i : c;
            if (nr < 0 || nr >= size || nc < 0 || nc >= size || grid[nr][nc] !== 0) valid = false;
            coords.push([nr, nc]);
          }
          coords.forEach(([nr, nc]) => {
            const t = el.querySelector(`[data-r="${nr}"][data-c="${nc}"]`);
            if (t) t.classList.add(valid ? 'preview-ok' : 'preview-bad');
          });
        });
        cell.addEventListener('mouseleave', () => clearPreviews(el));
        cell.addEventListener('click', () => {
          playSFX('hit');
          socket.emit('placeSetupItem', { code: roomCode, r, c, horizontal, sessionId });
        });
      }

      // Escudo en tu propio tablero
      if (interactionMode === 'shield' && !shields.includes(key) && (val === 0 || val === 1 || val === 4 || val === 6)) {
        cell.classList.add('clickable');
        cell.addEventListener('mouseenter', () => { clearPreviews(el); cell.classList.add('preview-shield'); });
        cell.addEventListener('mouseleave', () => clearPreviews(el));
        cell.addEventListener('click', () => socket.emit('placeShield', { code: roomCode, r, c, sessionId }));
      }

      // Ataque en tablero rival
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
          socket.emit('useAction', { code: roomCode, r, c, tool: selectedTool, sessionId });
        });
      }

      el.appendChild(cell);
    }
  }
}