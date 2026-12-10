const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingTimeout: 60000,
  pingInterval: 25000
});

app.use(express.static(path.join(__dirname, 'public')));

const TURN_DURATION = 30;

const STADIUMS = {
  7:  { name: 'Pradera Chica (7x7)',   sheep: [3, 2, 1],       mud: 2, chests: 2 },
  9:  { name: 'Estadio Mediano (9x9)', sheep: [4, 3, 2, 1],    mud: 3, chests: 3 },
  10: { name: 'Gran Estadio (10x10)',  sheep: [4, 3, 3, 2, 1], mud: 4, chests: 4 }
};

const rooms = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? generateCode() : code;
}

function createEmptyGrid(size) {
  // 0: pasto, 1: oveja, 2: fallo, 3: oveja atrapada, 4: lodo oculto, 5: lodo pisado, 6: cofre oculto, 7: cofre abierto
  return Array.from({ length: size }, () => Array(size).fill(0));
}

function buildSetupQueue(stadium) {
  const queue = [];
  stadium.sheep.forEach(len => queue.push({ kind: 'sheep', size: len }));
  for (let i = 0; i < stadium.mud; i++) queue.push({ kind: 'mud', size: 1 });
  for (let i = 0; i < stadium.chests; i++) queue.push({ kind: 'chest', size: 1 });
  return queue;
}

function createTeamBoard(size, stadium) {
  return {
    grid: createEmptyGrid(size),
    sheep: [],
    radarMarks: [],
    shields: [],
    setupQueue: buildSetupQueue(stadium),
    ready: false
  };
}

function randomizeTeamBoard(board, size, stadium) {
  board.grid = createEmptyGrid(size);
  board.sheep = [];
  board.radarMarks = [];
  board.shields = [];

  for (const len of stadium.sheep) {
    let placed = false, guard = 0;
    while (!placed && guard < 600) {
      guard++;
      const horizontal = Math.random() < 0.5;
      const r = Math.floor(Math.random() * size);
      const c = Math.floor(Math.random() * size);
      const coords = [];
      for (let i = 0; i < len; i++) {
        const nr = horizontal ? r : r + i;
        const nc = horizontal ? c + i : c;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size || board.grid[nr][nc] !== 0) break;
        coords.push([nr, nc]);
      }
      if (coords.length === len) {
        coords.forEach(([sr, sc]) => { board.grid[sr][sc] = 1; });
        board.sheep.push({ size: len, coords, found: false });
        placed = true;
      }
    }
  }

  const placeSingle = (val, count) => {
    for (let i = 0; i < count; i++) {
      const empty = [];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (board.grid[r][c] === 0) empty.push([r, c]);
        }
      }
      if (empty.length > 0) {
        const [r, c] = empty[Math.floor(Math.random() * empty.length)];
        board.grid[r][c] = val;
      }
    }
  };

  placeSingle(4, stadium.mud);
  placeSingle(6, stadium.chests);
  board.setupQueue = [];
}

function createPlayerObj(sessionId, socketId, name, team, isBot = false) {
  return {
    id: sessionId,
    socketId,
    name: (name || '').trim().slice(0, 14) || 'Pastor',
    team, // 'blue' o 'red'
    isBot,
    abilities: { radar: 1, bomb: 0, tractor: 0, shield: 1 },
    hitsDealt: 0,
    skipTurn: false,
    connected: true
  };
}

function coordLabel(r, c) {
  return `${'ABCDEFGHIJ'[r] || r}${c + 1}`;
}

function addLog(game, msg) {
  game.logs.unshift(msg);
  if (game.logs.length > 18) game.logs.pop();
}

function buildTurnOrder(players) {
  const blues = players.filter(p => p.team === 'blue');
  const reds = players.filter(p => p.team === 'red');
  const order = [];
  const max = Math.max(blues.length, reds.length);
  for (let i = 0; i < max; i++) {
    if (blues[i]) order.push(blues[i].id);
    if (reds[i]) order.push(reds[i].id);
  }
  return order;
}

function createInitialGame(mode, gridSize, hostSessionId, hostSocketId, hostName) {
  const cleanMode = mode === 'solo' ? 'solo' : 'teams';
  const size = STADIUMS[gridSize] ? Number(gridSize) : 7;
  const stadium = STADIUMS[size];

  const host = createPlayerObj(hostSessionId, hostSocketId, hostName || 'Pastor 1', 'blue', false);
  const players = [host];

  const boards = {
    blue: createTeamBoard(size, stadium),
    red: createTeamBoard(size, stadium)
  };

  if (cleanMode === 'solo') {
    const bot = createPlayerObj('BOT', null, 'Lobo Bot IA', 'red', true);
    players.push(bot);
    randomizeTeamBoard(boards.red, size, stadium);
    boards.red.ready = true;
  }

  return {
    mode: cleanMode,
    gridSize: size,
    stadium,
    title: cleanMode === 'solo' ? `Modo IA • ${stadium.name}` : `Equipos 2v2 • ${stadium.name}`,
    phase: cleanMode === 'solo' ? 'setup' : 'lobby',
    players,
    boards,
    turnOrder: buildTurnOrder(players),
    turnIdx: 0,
    turnSecondsLeft: TURN_DURATION,
    botTargets: [],
    winnerText: '',
    logs: [
      cleanMode === 'solo'
        ? '🐑 Coloca tus ovejas, charcos de lodo y cofres en tu pradera.'
        : `🚪 Sala 2v2 creada (${stadium.name}). Comparte el código.`
    ]
  };
}

function updateFoundSheep(sheepList, grid) {
  let newlyFound = 0;
  sheepList.forEach(s => {
    if (!s.found && s.coords.every(([r, c]) => grid[r][c] === 3)) {
      s.found = true;
      newlyFound++;
    }
  });
  return newlyFound;
}

function grantRandomReward(abilities) {
  const roll = Math.random();
  if (roll < 0.25) { abilities.radar += 1; return { kind: 'radar', label: '+1 Perro Radar 🐕' }; }
  if (roll < 0.50) { abilities.bomb += 1; return { kind: 'bomb', label: '+1 Bomba de Lana 💣' }; }
  if (roll < 0.72) { abilities.tractor += 1; return { kind: 'tractor', label: '+1 Tractor 🚜' }; }
  if (roll < 0.86) { abilities.shield += 1; return { kind: 'shield', label: '+1 Cerca Escudo 🛡️' }; }
  return { kind: 'extra', label: '¡Tiro Extra Inmediato ⚡!' };
}

function hitCell(targetBoard, r, c) {
  const size = targetBoard.grid.length;
  if (r < 0 || r >= size || c < 0 || c >= size) return null;
  const val = targetBoard.grid[r][c];
  if (val === 2 || val === 3 || val === 5 || val === 7) return null;

  const key = `${r},${c}`;
  if (targetBoard.shields.includes(key)) {
    targetBoard.shields = targetBoard.shields.filter(k => k !== key);
    return { type: 'shield_break', r, c, newlyFound: 0 };
  }

  targetBoard.radarMarks = targetBoard.radarMarks.filter(k => k !== key);

  if (val === 1) {
    targetBoard.grid[r][c] = 3;
    const newlyFound = updateFoundSheep(targetBoard.sheep, targetBoard.grid);
    return { type: 'hit', r, c, newlyFound };
  }
  if (val === 4) { targetBoard.grid[r][c] = 5; return { type: 'mud', r, c, newlyFound: 0 }; }
  if (val === 6) { targetBoard.grid[r][c] = 7; return { type: 'chest', r, c, newlyFound: 0 }; }
  targetBoard.grid[r][c] = 2;
  return { type: 'miss', r, c, newlyFound: 0 };
}

function stopRoomTimer(room) {
  if (room.timerInterval) {
    clearInterval(room.timerInterval);
    room.timerInterval = null;
  }
}

function startRoomTimer(room) {
  stopRoomTimer(room);
  const g = room.game;
  if (!g || g.phase !== 'playing') return;

  g.turnSecondsLeft = TURN_DURATION;
  io.to(room.code).emit('timerTick', { seconds: g.turnSecondsLeft });

  room.timerInterval = setInterval(() => {
    if (!room.game || room.game.phase !== 'playing') {
      stopRoomTimer(room);
      return;
    }
    const activeId = room.game.turnOrder[room.game.turnIdx];
    const active = room.game.players.find(p => p.id === activeId);
    if (!active || active.isBot) return;

    room.game.turnSecondsLeft -= 1;
    io.to(room.code).emit('timerTick', { seconds: room.game.turnSecondsLeft });

    if (room.game.turnSecondsLeft <= 0) autoPlayOnTimeout(room);
  }, 1000);
}

function autoPlayOnTimeout(room) {
  const g = room.game;
  const activeId = g.turnOrder[g.turnIdx];
  const actor = g.players.find(p => p.id === activeId);
  if (!actor) return;

  const enemyTeam = actor.team === 'blue' ? 'red' : 'blue';
  const targetBoard = g.boards[enemyTeam];
  const size = g.gridSize;
  const cands = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const v = targetBoard.grid[r][c];
      if (v === 0 || v === 1 || v === 4 || v === 6) cands.push([r, c]);
    }
  }
  if (cands.length === 0) return;

  const [r, c] = cands[Math.floor(Math.random() * cands.length)];
  addLog(g, `⏱️ Se acabó el tiempo de ${actor.name}. Tiro automático en ${coordLabel(r, c)}.`);
  performAttack(room, actor, r, c, 'normal');
}

function advanceTurn(room) {
  const g = room.game;
  const total = g.turnOrder.length;
  for (let i = 1; i <= total; i++) {
    const nextIdx = (g.turnIdx + i) % total;
    const p = g.players.find(pl => pl.id === g.turnOrder[nextIdx]);
    if (!p) continue;
    if (p.skipTurn) {
      p.skipTurn = false;
      addLog(g, `🟤 ${p.name} estaba atascado en el lodo y perdió su turno.`);
      continue;
    }
    g.turnIdx = nextIdx;
    g.turnSecondsLeft = TURN_DURATION;
    return;
  }
}

function checkGameEnd(room) {
  const g = room.game;
  const blueLost = g.boards.blue.sheep.length > 0 && g.boards.blue.sheep.every(s => s.found);
  const redLost = g.boards.red.sheep.length > 0 && g.boards.red.sheep.every(s => s.found);

  if (blueLost || redLost) {
    g.phase = 'finished';
    stopRoomTimer(room);
    if (g.mode === 'solo') {
      g.winnerText = redLost ? '🏆 ¡GANASTE! Rescataste todas las ovejas del Lobo Bot.' : '🐺 El Lobo Bot encontró todo tu rebaño.';
    } else {
      g.winnerText = redLost ? '🏆 ¡VICTORIA DEL EQUIPO AZUL 🔵!' : '🏆 ¡VICTORIA DEL EQUIPO ROJO 🔴!';
    }
    return 'win';
  }
  return null;
}

function performAttack(room, actor, r, c, tool) {
  const g = room.game;
  const enemyTeam = actor.team === 'blue' ? 'red' : 'blue';
  const targetBoard = g.boards[enemyTeam];
  const enemyLabel = enemyTeam === 'blue' ? 'Equipo Azul 🔵' : 'Equipo Rojo 🔴';

  if (tool === 'radar') {
    if (actor.abilities.radar <= 0) return;
    actor.abilities.radar -= 1;
    const scanned = [];
    let foundTraces = 0;
    for (let dr = 0; dr <= 1; dr++) {
      for (let dc = 0; dc <= 1; dc++) {
        const nr = r + dr, nc = c + dc;
        if (nr < g.gridSize && nc < g.gridSize) {
          scanned.push([nr, nc]);
          if (targetBoard.grid[nr][nc] === 1 || targetBoard.grid[nr][nc] === 6) {
            foundTraces++;
            const k = `${nr},${nc}`;
            if (!targetBoard.radarMarks.includes(k)) targetBoard.radarMarks.push(k);
          }
        }
      }
    }
    addLog(g, `🐕 ${actor.name} usó Perro Radar en ${enemyLabel} (${coordLabel(r, c)}): ${foundTraces} señal(es).`);
    io.to(room.code).emit('fxEvent', { type: 'radar', targetTeam: enemyTeam, cells: scanned, label: `📡 ${foundTraces} SEÑAL(ES)` });
    io.to(room.code).emit('stateUpdate', getPublicState(room));
    return;
  }

  let coords = [[r, c]];
  let fxKind = null;
  if (tool === 'bomb') {
    if (actor.abilities.bomb <= 0) return;
    actor.abilities.bomb -= 1;
    fxKind = 'bomb';
    coords = [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]];
  } else if (tool === 'tractor') {
    if (actor.abilities.tractor <= 0) return;
    actor.abilities.tractor -= 1;
    fxKind = 'tractor';
    coords = [[r, c], [r, c + 1], [r, c + 2]];
  }

  const results = [];
  coords.forEach(([tr, tc]) => {
    const res = hitCell(targetBoard, tr, tc);
    if (res) results.push(res);
  });
  if (results.length === 0) return;

  const hits = results.filter(x => x.type === 'hit').length;
  const muds = results.filter(x => x.type === 'mud').length;
  const chests = results.filter(x => x.type === 'chest').length;
  const shieldsBroken = results.filter(x => x.type === 'shield_break').length;
  const completedSheep = results.reduce((acc, x) => acc + x.newlyFound, 0);

  actor.hitsDealt += hits;

  let extraTurn = false;
  let rewardMsg = null;

  if (chests > 0) {
    const reward = grantRandomReward(actor.abilities);
    rewardMsg = `🎁 ${reward.label}`;
    if (reward.kind === 'extra') extraTurn = true;
    addLog(g, `🎁 ¡${actor.name} abrió un Cofre Dorado y ganó ${reward.label}!`);
  }
  if (completedSheep > 0) {
    const bonus = grantRandomReward(actor.abilities);
    addLog(g, `🎉 ¡${actor.name} rescató una oveja completa! Bono: ${bonus.label}`);
    if (!rewardMsg) rewardMsg = `🐑 ¡COMPLETA! ${bonus.label}`;
  }
  if (muds > 0) {
    actor.skipTurn = true;
  }

  if (fxKind === 'bomb') addLog(g, `💣 ${actor.name} lanzó BOMBA en ${coordLabel(r, c)} (${hits} aciertos).`);
  else if (fxKind === 'tractor') addLog(g, `🚜 ${actor.name} pasó TRACTOR en ${coordLabel(r, c)} (${hits} aciertos).`);
  else if (shieldsBroken > 0) addLog(g, `🛡️ ¡Una Cerca Escudo bloqueó a ${actor.name} en ${coordLabel(r, c)}!`);
  else if (hits > 0) addLog(g, `🐑 ${actor.name} encontró una oveja en ${coordLabel(r, c)}!`);
  else if (muds > 0) addLog(g, `🟤 ${actor.name} pisó lodo en ${coordLabel(r, c)} y pierde su próximo turno.`);
  else if (chests === 0) addLog(g, `🌿 ${actor.name} buscó en ${coordLabel(r, c)}: solo pasto.`);

  const endFx = checkGameEnd(room);
  const finalFx = endFx || fxKind || (shieldsBroken > 0 ? 'shield_break' : (chests > 0 ? 'chest' : (hits > 0 ? 'hit' : (muds > 0 ? 'mud' : 'miss'))));

  io.to(room.code).emit('fxEvent', {
    type: finalFx,
    targetTeam: enemyTeam,
    cells: results.map(x => [x.r, x.c]),
    label: rewardMsg || (shieldsBroken > 0 ? '🛡️ ¡ESCUDO ROTO!' : null),
    confetti: completedSheep > 0 || endFx === 'win'
  });

  if (g.phase === 'playing') {
    if (!extraTurn) advanceTurn(room);
    else g.turnSecondsLeft = TURN_DURATION;

    io.to(room.code).emit('stateUpdate', getPublicState(room));
    io.to(room.code).emit('timerTick', { seconds: g.turnSecondsLeft });

    const nextActor = g.players.find(p => p.id === g.turnOrder[g.turnIdx]);
    if (nextActor?.isBot) setTimeout(() => runBotTurn(room), 1150);
  } else {
    io.to(room.code).emit('stateUpdate', getPublicState(room));
  }
}

function runBotTurn(room) {
  const g = room.game;
  if (!g || g.phase !== 'playing') return;
  const bot = g.players.find(p => p.id === g.turnOrder[g.turnIdx]);
  if (!bot || !bot.isBot) return;

  const targetBoard = g.boards.blue;
  const size = g.gridSize;
  let chosen = null;

  while (g.botTargets.length > 0 && !chosen) {
    const [tr, tc] = g.botTargets.shift();
    if (tr >= 0 && tr < size && tc >= 0 && tc < size) {
      const v = targetBoard.grid[tr][tc];
      if (v === 0 || v === 1 || v === 4 || v === 6) chosen = [tr, tc];
    }
  }

  if (!chosen) {
    const cands = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const v = targetBoard.grid[r][c];
        if (v === 0 || v === 1 || v === 4 || v === 6) cands.push([r, c]);
      }
    }
    if (cands.length === 0) return;
    chosen = cands[Math.floor(Math.random() * cands.length)];
  }

  const [r, c] = chosen;
  const res = hitCell(targetBoard, r, c);
  if (!res) return;

  const lbl = coordLabel(r, c);
  let extraTurn = false;

  if (res.type === 'shield_break') {
    addLog(g, `🛡️ ¡Tu Cerca Escudo en ${lbl} bloqueó al Lobo Bot!`);
  } else if (res.type === 'hit') {
    bot.hitsDealt += 1;
    addLog(g, `🐺 Lobo Bot encontró una oveja en ${lbl}!${res.newlyFound ? ' (¡Oveja completa!)' : ''}`);
    [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].forEach(([nr, nc]) => {
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const v = targetBoard.grid[nr][nc];
        if (v === 0 || v === 1 || v === 4 || v === 6) g.botTargets.push([nr, nc]);
      }
    });
  } else if (res.type === 'mud') {
    bot.skipTurn = true;
    addLog(g, `🟤 Lobo Bot pisó lodo en ${lbl} y perderá su siguiente turno.`);
  } else if (res.type === 'chest') {
    extraTurn = true;
    addLog(g, `🎁 Lobo Bot encontró un cofre en ${lbl} y gana tiro extra.`);
  } else {
    addLog(g, `🌿 Lobo Bot buscó en ${lbl}: solo pasto.`);
  }

  const endFx = checkGameEnd(room);
  io.to(room.code).emit('fxEvent', {
    type: endFx || res.type,
    targetTeam: 'blue',
    cells: [[r, c]],
    label: res.type === 'shield_break' ? '🛡️ ¡BLOQUEADO!' : (res.type === 'chest' ? '🎁 ¡COFRE BOT!' : null)
  });

  if (g.phase === 'playing') {
    if (!extraTurn) advanceTurn(room);
    io.to(room.code).emit('stateUpdate', getPublicState(room));
    io.to(room.code).emit('timerTick', { seconds: g.turnSecondsLeft });
    const nextActor = g.players.find(p => p.id === g.turnOrder[g.turnIdx]);
    if (nextActor?.isBot) setTimeout(() => runBotTurn(room), 1150);
  } else {
    io.to(room.code).emit('stateUpdate', getPublicState(room));
  }
}

function getPublicState(room) {
  const g = room.game;
  const hideSecrets = (grid) => grid.map(row => row.map(v => (v === 1 || v === 4 || v === 6 ? 0 : v)));
  const activeId = g.turnOrder[g.turnIdx] || null;
  const activePlayer = g.players.find(p => p.id === activeId) || null;

  const packBoard = (b) => ({
    ownGrid: b.grid,
    publicGrid: hideSecrets(b.grid),
    radarMarks: b.radarMarks,
    shields: b.shields,
    setupQueue: b.setupQueue,
    ready: b.ready,
    foundCount: b.sheep.filter(s => s.found).length,
    totalSheep: b.sheep.length || g.stadium.sheep.length
  });

  return {
    code: room.code,
    hostId: room.hostSessionId,
    game: {
      mode: g.mode,
      gridSize: g.gridSize,
      title: g.title,
      phase: g.phase,
      turnSecondsLeft: g.turnSecondsLeft,
      currentTurnId: activeId,
      currentTurnName: activePlayer?.name || '',
      currentTurnTeam: activePlayer?.team || null,
      winnerText: g.winnerText,
      logs: g.logs,
      boards: {
        blue: packBoard(g.boards.blue),
        red: packBoard(g.boards.red)
      },
      players: g.players.map(p => ({
        id: p.id,
        name: p.name,
        team: p.team,
        isBot: p.isBot,
        connected: p.connected,
        hitsDealt: p.hitsDealt,
        abilities: p.abilities
      }))
    }
  };
}

function findPlayer(room, socketId, sessionId) {
  return room.game.players.find(p => (sessionId && p.id === sessionId) || p.socketId === socketId);
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ mode, gridSize, nickname, sessionId }) => {
    const sid = sessionId || socket.id;
    const code = generateCode();
    const room = {
      code,
      hostSessionId: sid,
      timerInterval: null,
      cleanupTimeout: null,
      game: createInitialGame(mode, gridSize, sid, socket.id, nickname)
    };
    rooms.set(code, room);
    socket.join(code);
    socket.emit('joinedRoom', { myId: sid, state: getPublicState(room) });
  });

  socket.on('joinRoom', ({ code, nickname, sessionId }) => {
    const sid = sessionId || socket.id;
    const clean = (code || '').trim().toUpperCase();
    const room = rooms.get(clean);
    if (!room) return socket.emit('errorMsg', 'No existe esa sala.');

    if (room.cleanupTimeout) {
      clearTimeout(room.cleanupTimeout);
      room.cleanupTimeout = null;
    }

    socket.join(clean);

    const existing = room.game.players.find(p => p.id === sid);
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
      addLog(room.game, `🔄 ${existing.name} se reconectó.`);
      socket.emit('joinedRoom', { myId: sid, state: getPublicState(room) });
      io.to(clean).emit('stateUpdate', getPublicState(room));
      return;
    }

    const g = room.game;
    if (g.mode === 'solo') return socket.emit('errorMsg', 'Esta sala es de Modo IA.');
    if (g.phase !== 'lobby') return socket.emit('errorMsg', 'La partida ya comenzó.');
    if (g.players.length >= 4) return socket.emit('errorMsg', 'La sala ya está llena (máx. 4 jugadores).');

    const blues = g.players.filter(p => p.team === 'blue').length;
    const reds = g.players.filter(p => p.team === 'red').length;
    const team = blues <= reds ? 'blue' : 'red';

    const newPlayer = createPlayerObj(sid, socket.id, nickname || `Pastor ${g.players.length + 1}`, team, false);
    g.players.push(newPlayer);
    addLog(g, `🐑 ${newPlayer.name} entró al Equipo ${team === 'blue' ? 'Azul 🔵' : 'Rojo 🔴'}.`);
    socket.emit('joinedRoom', { myId: sid, state: getPublicState(room) });
    io.to(clean).emit('stateUpdate', getPublicState(room));
  });

  socket.on('switchTeam', ({ code, team, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.mode !== 'teams' || room.game.phase !== 'lobby') return;
    if (team !== 'blue' && team !== 'red') return;
    const p = findPlayer(room, socket.id, sessionId);
    if (!p) return;
    const countInTarget = room.game.players.filter(pl => pl.team === team).length;
    if (p.team !== team && countInTarget >= 2) return socket.emit('errorMsg', 'Ese equipo ya tiene 2 jugadores.');
    p.team = team;
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('startMatch', ({ code, sessionId }) => {
    const room = rooms.get(code);
    if (!room) return;
    const caller = findPlayer(room, socket.id, sessionId);
    if (!caller || caller.id !== room.hostSessionId) return;

    const g = room.game;
    const hasBlue = g.players.some(p => p.team === 'blue');
    const hasRed = g.players.some(p => p.team === 'red');
    if (!hasBlue || !hasRed) return socket.emit('errorMsg', 'Debe haber al menos 1 jugador en el Equipo Azul y 1 en el Equipo Rojo.');

    g.turnOrder = buildTurnOrder(g.players);
    g.phase = 'setup';
    addLog(g, '🐑 ¡Acomoden sus ovejas, charcos de lodo y cofres en el tablero de su equipo!');
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  // Colocación manual colaborativa (ovejas, lodo y cofres)
  socket.on('placeSetupItem', ({ code, r, c, horizontal, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'setup') return;
    const g = room.game;
    const p = findPlayer(room, socket.id, sessionId);
    if (!p) return;

    const board = g.boards[p.team];
    if (board.ready || board.setupQueue.length === 0) return;

    const item = board.setupQueue[0];
    const coords = [];
    for (let i = 0; i < item.size; i++) {
      const nr = horizontal ? r : r + i;
      const nc = horizontal ? c + i : c;
      if (nr < 0 || nr >= g.gridSize || nc < 0 || nc >= g.gridSize || board.grid[nr][nc] !== 0) {
        return; // Inválido
      }
      coords.push([nr, nc]);
    }

    if (item.kind === 'sheep') {
      coords.forEach(([sr, sc]) => { board.grid[sr][sc] = 1; });
      board.sheep.push({ size: item.size, coords, found: false });
    } else if (item.kind === 'mud') {
      board.grid[r][c] = 4;
    } else if (item.kind === 'chest') {
      board.grid[r][c] = 6;
    }

    board.setupQueue.shift();
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('randomSetup', ({ code, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'setup') return;
    const g = room.game;
    const p = findPlayer(room, socket.id, sessionId);
    if (!p) return;
    const board = g.boards[p.team];
    if (board.ready) return;

    randomizeTeamBoard(board, g.gridSize, g.stadium);
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('clearSetup', ({ code, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'setup') return;
    const g = room.game;
    const p = findPlayer(room, socket.id, sessionId);
    if (!p) return;
    const board = g.boards[p.team];
    if (board.ready) return;

    g.boards[p.team] = createTeamBoard(g.gridSize, g.stadium);
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('confirmTeamReady', ({ code, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'setup') return;
    const g = room.game;
    const p = findPlayer(room, socket.id, sessionId);
    if (!p) return;

    const board = g.boards[p.team];
    if (board.ready || board.setupQueue.length > 0) return;

    board.ready = true;
    addLog(g, `✅ Equipo ${p.team === 'blue' ? 'Azul 🔵' : 'Rojo 🔴'} está listo.`);

    if (g.boards.blue.ready && g.boards.red.ready) {
      g.phase = 'playing';
      g.turnOrder = buildTurnOrder(g.players);
      g.turnIdx = 0;
      addLog(g, '🚀 ¡Ambos equipos listos! Comienza la batalla.');
      startRoomTimer(room);
    }
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('placeShield', ({ code, r, c, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'playing') return;
    const g = room.game;
    const actor = g.players.find(p => p.id === g.turnOrder[g.turnIdx]);
    const caller = findPlayer(room, socket.id, sessionId);
    if (!actor || !caller || actor.id !== caller.id || actor.abilities.shield <= 0) return;

    const myBoard = g.boards[actor.team];
    const val = myBoard.grid[r]?.[c];
    if (val === undefined || val === 2 || val === 3 || val === 5 || val === 7) return;

    const key = `${r},${c}`;
    if (myBoard.shields.includes(key)) return;

    actor.abilities.shield -= 1;
    myBoard.shields.push(key);
    addLog(g, `🛡️ ${actor.name} puso Cerca Escudo en su pradera (${coordLabel(r, c)}).`);

    io.to(code).emit('fxEvent', { type: 'shield', targetTeam: actor.team, cells: [[r, c]], label: '🛡️ ¡ESCUDO!' });
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('useAction', ({ code, r, c, tool, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'playing') return;
    const g = room.game;
    const actor = g.players.find(p => p.id === g.turnOrder[g.turnIdx]);
    const caller = findPlayer(room, socket.id, sessionId);
    if (!actor || !caller || actor.id !== caller.id) return;

    performAttack(room, actor, r, c, tool);
  });

  socket.on('sendEmote', ({ code, emoji, senderName }) => {
    const room = rooms.get(code);
    if (!room) return;
    io.to(code).emit('emoteEvent', { emoji, senderName: senderName || 'Pastor' });
  });

  socket.on('restartGame', ({ code, sessionId }) => {
    const room = rooms.get(code);
    if (!room) return;
    const caller = findPlayer(room, socket.id, sessionId);
    if (!caller || caller.id !== room.hostSessionId) return;

    stopRoomTimer(room);
    const oldG = room.game;
    const fresh = createInitialGame(oldG.mode, oldG.gridSize, room.hostSessionId, socket.id, oldG.players[0]?.name);

    if (oldG.mode === 'teams') {
      fresh.players = oldG.players.map(p => createPlayerObj(p.id, p.socketId, p.name, p.team, false));
      fresh.phase = 'setup';
      fresh.turnOrder = buildTurnOrder(fresh.players);
    }
    room.game = fresh;
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('disconnect', () => {
    rooms.forEach((room, code) => {
      const p = room.game.players.find(pl => pl.socketId === socket.id);
      if (p) {
        p.connected = false;
        addLog(room.game, `⚠️ ${p.name} perdió conexión (puede volver con el código).`);
        io.to(code).emit('stateUpdate', getPublicState(room));
      }

      const humansOnline = room.game.players.some(pl => !pl.isBot && pl.connected);
      if (!humansOnline && !room.cleanupTimeout) {
        room.cleanupTimeout = setTimeout(() => {
          const stillEmpty = !room.game.players.some(pl => !pl.isBot && pl.connected);
          if (stillEmpty) {
            stopRoomTimer(room);
            rooms.delete(code);
          }
        }, 120000);
      }
    });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`🐑 Ovejas al Rescate v2.0 (IA + 2v2 Tablero Compartido) en puerto ${PORT}`);
});