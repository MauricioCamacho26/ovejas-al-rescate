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
  7:  { name: 'Pradera Chica (7x7)',   sheep: [3, 2, 1],       mud: 2, chests: 3 },
  9:  { name: 'Estadio Mediano (9x9)', sheep: [4, 3, 2, 1],    mud: 4, chests: 5 },
  10: { name: 'Gran Estadio (10x10)',  sheep: [4, 3, 3, 2, 1], mud: 5, chests: 6 }
};

const COOP_LEVELS = {
  1: { name: 'Nivel 1: Pradera Soleada',  extraShots: 12 },
  2: { name: 'Nivel 2: Bosque Neblinoso', extraShots: 6 },
  3: { name: 'Nivel 3: Valle del Lobo',   extraShots: 2 }
};

const rooms = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? generateCode() : code;
}

function createEmptyGrid(size) {
  return Array.from({ length: size }, () => Array(size).fill(0));
}

function spawnRandomTile(grid, value) {
  const size = grid.length;
  const empty = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === 0) empty.push([r, c]);
    }
  }
  if (empty.length === 0) return false;
  const [r, c] = empty[Math.floor(Math.random() * empty.length)];
  grid[r][c] = value;
  return true;
}

function populateExtras(grid, mudCount, chestCount) {
  for (let i = 0; i < mudCount; i++) spawnRandomTile(grid, 4);
  for (let i = 0; i < chestCount; i++) spawnRandomTile(grid, 6);
}

function generateRandomMeadow(size, sheepSizes, mudCount, chestCount) {
  const grid = createEmptyGrid(size);
  const sheep = [];
  for (const len of sheepSizes) {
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
        if (nr < 0 || nr >= size || nc < 0 || nc >= size || grid[nr][nc] !== 0) break;
        coords.push([nr, nc]);
      }
      if (coords.length === len) {
        coords.forEach(([sr, sc]) => { grid[sr][sc] = 1; });
        sheep.push({ size: len, coords, found: false });
        placed = true;
      }
    }
  }
  populateExtras(grid, mudCount, chestCount);
  return { grid, sheep, radarMarks: [], shields: [] };
}

function createPlayerObj(sessionId, socketId, name, gridSize, isBot = false, team = null) {
  return {
    id: sessionId,
    socketId,
    name: (name || '').trim().slice(0, 14) || 'Pastor',
    isBot,
    team,
    grid: createEmptyGrid(gridSize),
    sheep: [],
    radarMarks: [],
    shields: [],
    abilities: { radar: 1, bomb: 0, tractor: 0, shield: 1 },
    hitsDealt: 0,
    ready: isBot,
    alive: true,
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

function createInitialGame(mode, level, gridSize, hostSessionId, hostSocketId, hostName) {
  const size = STADIUMS[gridSize] ? Number(gridSize) : 7;
  const stadium = STADIUMS[size];
  const lvl = Number(level) || 1;
  const coopCfg = COOP_LEVELS[lvl] || COOP_LEVELS[1];

  const hostTeam = mode === 'teams' ? 'blue' : null;
  const host = createPlayerObj(hostSessionId, hostSocketId, hostName || 'Pastor 1', size, false, hostTeam);
  const players = [host];

  if (mode === 'solo') {
    const bot = createPlayerObj('BOT', null, 'Lobo Bot IA', size, true, null);
    const botM = generateRandomMeadow(size, stadium.sheep, stadium.mud, stadium.chests);
    bot.grid = botM.grid;
    bot.sheep = botM.sheep;
    players.push(bot);
  }

  const enemy = mode === 'coop'
    ? { name: 'Pradera Salvaje', ...generateRandomMeadow(size, stadium.sheep, stadium.mud, stadium.chests) }
    : null;

  const baseCoopShots = Math.floor(size * size * 0.45) + coopCfg.extraShots;
  const titles = {
    solo: `Individual • ${stadium.name}`,
    ffa: `Todos contra Todos • ${stadium.name}`,
    teams: `Equipos 2v2 • ${stadium.name}`,
    coop: `${coopCfg.name} • ${stadium.name}`
  };

  return {
    mode,
    level: lvl,
    gridSize: size,
    sheepSizes: stadium.sheep,
    mudCount: stadium.mud,
    chestCount: stadium.chests,
    title: titles[mode] || 'Ovejas al Rescate',
    phase: mode === 'solo' ? 'setup' : 'lobby',
    turnIdx: 0,
    turnCount: 0,
    turnSecondsLeft: TURN_DURATION,
    weather: 'sunny',
    shotsLeft: mode === 'coop' ? baseCoopShots : null,
    sharedAbilities: mode === 'coop' ? { radar: 2, bomb: 1, tractor: 1, shield: 0 } : null,
    players,
    enemy,
    botTargets: [],
    winnerText: '',
    logs: [
      mode === 'solo'
        ? `🐑 Coloca tus ${stadium.sheep.length} ovejas en tu pradera y presiona ¡Listo!`
        : `🚪 Sala creada (${stadium.name}). Comparte el código.`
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

function hitCell(targetObj, r, c) {
  const size = targetObj.grid.length;
  if (r < 0 || r >= size || c < 0 || c >= size) return null;
  const val = targetObj.grid[r][c];
  if (val === 2 || val === 3 || val === 5 || val === 7) return null;

  const key = `${r},${c}`;
  if (targetObj.shields && targetObj.shields.includes(key)) {
    targetObj.shields = targetObj.shields.filter(k => k !== key);
    return { type: 'shield_break', r, c, newlyFound: 0 };
  }

  targetObj.radarMarks = targetObj.radarMarks.filter(k => k !== key);

  if (val === 1) {
    targetObj.grid[r][c] = 3;
    const newlyFound = updateFoundSheep(targetObj.sheep, targetObj.grid);
    return { type: 'hit', r, c, newlyFound };
  }
  if (val === 4) { targetObj.grid[r][c] = 5; return { type: 'mud', r, c, newlyFound: 0 }; }
  if (val === 6) { targetObj.grid[r][c] = 7; return { type: 'chest', r, c, newlyFound: 0 }; }
  targetObj.grid[r][c] = 2;
  return { type: 'miss', r, c, newlyFound: 0 };
}

function triggerDynamicWeather(room) {
  const g = room.game;
  g.turnCount += 1;
  if (g.turnCount % 4 !== 0) return;

  const options = ['sunny', 'hay', 'storm'];
  g.weather = options[Math.floor(Math.random() * options.length)];

  if (g.weather === 'hay') {
    if (g.mode === 'coop') spawnRandomTile(g.enemy.grid, 6);
    else g.players.forEach(p => { if (p.alive) spawnRandomTile(p.grid, 6); });
    addLog(g, '🌟 ¡CLIMA: Lluvia de Heno! Cayó 1 Cofre Dorado extra.');
  } else if (g.weather === 'storm') {
    if (g.mode === 'coop') spawnRandomTile(g.enemy.grid, 4);
    else g.players.forEach(p => { if (p.alive) spawnRandomTile(p.grid, 4); });
    addLog(g, '🌧️ ¡CLIMA: Tormenta! Apareció 1 charco de lodo nuevo.');
  } else {
    addLog(g, '☀️ ¡CLIMA: Pradera Soleada!');
  }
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
    const active = room.game.players[room.game.turnIdx];
    if (!active || active.isBot) return;

    room.game.turnSecondsLeft -= 1;
    io.to(room.code).emit('timerTick', { seconds: room.game.turnSecondsLeft });

    if (room.game.turnSecondsLeft <= 0) autoPlayOnTimeout(room);
  }, 1000);
}

function autoPlayOnTimeout(room) {
  const g = room.game;
  const actor = g.players[g.turnIdx];
  if (!actor) return;

  let targetObj = g.mode === 'coop'
    ? g.enemy
    : g.players.find(p => p.alive && p.id !== actor.id && (g.mode !== 'teams' || p.team !== actor.team));

  if (!targetObj) return;

  const size = g.gridSize;
  const cands = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const v = targetObj.grid[r][c];
      if (v === 0 || v === 1 || v === 4 || v === 6) cands.push([r, c]);
    }
  }
  if (cands.length === 0) return;

  const [r, c] = cands[Math.floor(Math.random() * cands.length)];
  addLog(g, `⏱️ Se acabó el tiempo de ${actor.name}. Tiro automático en ${coordLabel(r, c)}.`);
  performAttack(room, actor, targetObj, r, c, 'normal');
}

function advanceTurn(room) {
  const g = room.game;
  triggerDynamicWeather(room);

  const total = g.players.length;
  for (let i = 1; i <= total; i++) {
    const nextIdx = (g.turnIdx + i) % total;
    const p = g.players[nextIdx];
    if (!p.alive) continue;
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
  const game = room.game;
  if (game.mode === 'coop') {
    if (game.enemy.sheep.every(s => s.found)) {
      game.phase = 'finished';
      game.winnerText = `🏆 ¡Misión Cumplida! Completaron ${game.title}.`;
      stopRoomTimer(room);
      return 'win';
    }
    if (game.shotsLeft <= 0) {
      game.phase = 'finished';
      game.winnerText = '🌙 Se acabaron los turnos. ¡Inténtenlo de nuevo!';
      stopRoomTimer(room);
      return 'lose';
    }
    return null;
  }

  game.players.forEach(p => {
    if (p.alive && p.sheep.length > 0 && p.sheep.every(s => s.found)) {
      p.alive = false;
      addLog(game, `💀 ¡${p.name} perdió todas sus ovejas y queda ELIMINADO!`);
    }
  });

  if (game.mode === 'teams') {
    const blueAlive = game.players.some(p => p.team === 'blue' && p.alive);
    const redAlive = game.players.some(p => p.team === 'red' && p.alive);
    if (!blueAlive || !redAlive) {
      game.phase = 'finished';
      game.winnerText = blueAlive ? '🏆 ¡Victoria del EQUIPO AZUL 🔵!' : '🏆 ¡Victoria del EQUIPO ROJO 🔴!';
      stopRoomTimer(room);
      return 'win';
    }
    return null;
  }

  const survivors = game.players.filter(p => p.alive);
  if (survivors.length <= 1) {
    game.phase = 'finished';
    game.winnerText = survivors.length === 1
      ? `🏆 ¡${survivors[0].name} gana la batalla de la pradera!`
      : '🤝 Empate total en la pradera.';
    stopRoomTimer(room);
    return 'win';
  }
  return null;
}

function performAttack(room, actor, targetObj, r, c, tool) {
  const g = room.game;
  const abilities = g.mode === 'coop' ? g.sharedAbilities : actor.abilities;

  if (tool === 'radar') {
    if (!abilities || abilities.radar <= 0) return;
    abilities.radar -= 1;
    const scanned = [];
    let foundTraces = 0;
    for (let dr = 0; dr <= 1; dr++) {
      for (let dc = 0; dc <= 1; dc++) {
        const nr = r + dr, nc = c + dc;
        if (nr < g.gridSize && nc < g.gridSize) {
          scanned.push([nr, nc]);
          if (targetObj.grid[nr][nc] === 1 || targetObj.grid[nr][nc] === 6) {
            foundTraces++;
            const k = `${nr},${nc}`;
            if (!targetObj.radarMarks.includes(k)) targetObj.radarMarks.push(k);
          }
        }
      }
    }
    addLog(g, `🐕 ${actor.name} usó Perro Radar en ${targetObj.name} (${coordLabel(r, c)}): ${foundTraces} señal(es).`);
    io.to(room.code).emit('fxEvent', { type: 'radar', board: 'right', cells: scanned, label: `📡 ${foundTraces} SEÑAL(ES)` });
    io.to(room.code).emit('stateUpdate', getPublicState(room));
    return;
  }

  let coords = [[r, c]];
  let fxKind = null;
  if (tool === 'bomb') {
    if (!abilities || abilities.bomb <= 0) return;
    abilities.bomb -= 1;
    fxKind = 'bomb';
    coords = [[r, c], [r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]];
  } else if (tool === 'tractor') {
    if (!abilities || abilities.tractor <= 0) return;
    abilities.tractor -= 1;
    fxKind = 'tractor';
    coords = [[r, c], [r, c + 1], [r, c + 2]];
  }

  const results = [];
  coords.forEach(([tr, tc]) => {
    const res = hitCell(targetObj, tr, tc);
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
    const reward = grantRandomReward(abilities);
    rewardMsg = `🎁 ${reward.label}`;
    if (reward.kind === 'extra') extraTurn = true;
    addLog(g, `🎁 ¡${actor.name} abrió un Cofre Dorado y ganó ${reward.label}!`);
  }
  if (completedSheep > 0) {
    const bonus = grantRandomReward(abilities);
    addLog(g, `🎉 ¡${actor.name} rescató una oveja completa! Bono: ${bonus.label}`);
    if (!rewardMsg) rewardMsg = `🐑 ¡COMPLETA! ${bonus.label}`;
  }

  if (g.mode === 'coop') {
    g.shotsLeft -= 1;
    if (muds > 0) g.shotsLeft = Math.max(0, g.shotsLeft - 2);
  } else if (muds > 0) {
    actor.skipTurn = true;
  }

  if (fxKind === 'bomb') addLog(g, `💣 ${actor.name} lanzó BOMBA en ${targetObj.name} (${coordLabel(r, c)}).`);
  else if (fxKind === 'tractor') addLog(g, `🚜 ${actor.name} pasó TRACTOR en ${targetObj.name} (${coordLabel(r, c)}).`);
  else if (shieldsBroken > 0) addLog(g, `🛡️ ¡Una Cerca Escudo bloqueó a ${actor.name} en ${coordLabel(r, c)}!`);
  else if (hits > 0) addLog(g, `🐑 ${actor.name} encontró una oveja de ${targetObj.name} en ${coordLabel(r, c)}!`);
  else if (muds > 0) addLog(g, `🟤 ${actor.name} pisó lodo en ${coordLabel(r, c)}!`);
  else if (chests === 0) addLog(g, `🌿 ${actor.name} buscó en ${targetObj.name} (${coordLabel(r, c)}): solo pasto.`);

  const endFx = checkGameEnd(room);
  const finalFx = endFx || fxKind || (shieldsBroken > 0 ? 'shield_break' : (chests > 0 ? 'chest' : (hits > 0 ? 'hit' : (muds > 0 ? 'mud' : 'miss'))));

  io.to(room.code).emit('fxEvent', {
    type: finalFx,
    board: 'right',
    cells: results.map(x => [x.r, x.c]),
    label: rewardMsg || (shieldsBroken > 0 ? '🛡️ ¡ESCUDO ROTO!' : null),
    confetti: completedSheep > 0 || endFx === 'win'
  });

  if (g.phase === 'playing') {
    if (!extraTurn) advanceTurn(room);
    else g.turnSecondsLeft = TURN_DURATION;

    io.to(room.code).emit('stateUpdate', getPublicState(room));
    io.to(room.code).emit('timerTick', { seconds: g.turnSecondsLeft });

    if (g.players[g.turnIdx]?.isBot) {
      setTimeout(() => runBotTurn(room), 1150);
    }
  } else {
    io.to(room.code).emit('stateUpdate', getPublicState(room));
  }
}

function runBotTurn(room) {
  const g = room.game;
  if (!g || g.phase !== 'playing') return;
  const bot = g.players[g.turnIdx];
  if (!bot || !bot.isBot) return;

  const target = g.players[0];
  const size = g.gridSize;
  let chosen = null;

  while (g.botTargets.length > 0 && !chosen) {
    const [tr, tc] = g.botTargets.shift();
    if (tr >= 0 && tr < size && tc >= 0 && tc < size) {
      const v = target.grid[tr][tc];
      if (v === 0 || v === 1 || v === 4 || v === 6) chosen = [tr, tc];
    }
  }

  if (!chosen) {
    const cands = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const v = target.grid[r][c];
        if (v === 0 || v === 1 || v === 4 || v === 6) cands.push([r, c]);
      }
    }
    if (cands.length === 0) return;
    chosen = cands[Math.floor(Math.random() * cands.length)];
  }

  const [r, c] = chosen;
  const res = hitCell(target, r, c);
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
        const v = target.grid[nr][nc];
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
    board: 'left',
    cells: [[r, c]],
    label: res.type === 'shield_break' ? '🛡️ ¡BLOQUEADO!' : (res.type === 'chest' ? '🎁 ¡COFRE BOT!' : null)
  });

  if (g.phase === 'playing') {
    if (!extraTurn) advanceTurn(room);
    io.to(room.code).emit('stateUpdate', getPublicState(room));
    io.to(room.code).emit('timerTick', { seconds: g.turnSecondsLeft });
    if (g.players[g.turnIdx]?.isBot) setTimeout(() => runBotTurn(room), 1150);
  } else {
    io.to(room.code).emit('stateUpdate', getPublicState(room));
  }
}

function getPublicState(room) {
  const g = room.game;
  const hideSecrets = (grid) => grid.map(row => row.map(v => (v === 1 || v === 4 || v === 6 ? 0 : v)));

  return {
    code: room.code,
    hostId: room.hostSessionId,
    spectatorCount: room.spectators.size,
    game: {
      mode: g.mode,
      level: g.level,
      gridSize: g.gridSize,
      sheepSizes: g.sheepSizes,
      title: g.title,
      phase: g.phase,
      weather: g.weather,
      turnIdx: g.turnIdx,
      turnSecondsLeft: g.turnSecondsLeft,
      currentTurnId: g.players[g.turnIdx]?.id || null,
      shotsLeft: g.shotsLeft,
      sharedAbilities: g.sharedAbilities,
      winnerText: g.winnerText,
      logs: g.logs,
      players: g.players.map(p => ({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        team: p.team,
        ready: p.ready,
        alive: p.alive,
        connected: p.connected,
        hitsDealt: p.hitsDealt,
        abilities: p.abilities,
        radarMarks: p.radarMarks,
        shields: p.shields,
        foundCount: p.sheep.filter(s => s.found).length,
        totalSheep: p.sheep.length || g.sheepSizes.length,
        ownGrid: p.grid,
        publicGrid: hideSecrets(p.grid)
      })),
      enemy: g.enemy
        ? {
            name: g.enemy.name,
            ownGrid: g.enemy.grid,
            publicGrid: hideSecrets(g.enemy.grid),
            radarMarks: g.enemy.radarMarks,
            shields: [],
            foundCount: g.enemy.sheep.filter(s => s.found).length,
            totalSheep: g.enemy.sheep.length
          }
        : null
    }
  };
}

function findPlayerBySocketOrSession(room, socketId, sessionId) {
  return room.game.players.find(p => (sessionId && p.id === sessionId) || p.socketId === socketId);
}

io.on('connection', (socket) => {
  socket.on('createRoom', ({ mode, level, gridSize, nickname, sessionId }) => {
    const sid = sessionId || socket.id;
    const code = generateCode();
    const room = {
      code,
      hostSessionId: sid,
      spectators: new Set(),
      timerInterval: null,
      cleanupTimeout: null,
      game: createInitialGame(mode, level, gridSize, sid, socket.id, nickname)
    };
    rooms.set(code, room);
    socket.join(code);
    socket.emit('joinedRoom', { myId: sid, role: 'player', state: getPublicState(room) });
  });

  socket.on('joinRoom', ({ code, asSpectator, nickname, sessionId }) => {
    const sid = sessionId || socket.id;
    const clean = (code || '').trim().toUpperCase();
    const room = rooms.get(clean);
    if (!room) return socket.emit('errorMsg', 'No existe esa sala.');

    if (room.cleanupTimeout) {
      clearTimeout(room.cleanupTimeout);
      room.cleanupTimeout = null;
    }

    socket.join(clean);

    // Reconexión automática si la sesión ya estaba en la sala
    const existing = room.game.players.find(p => p.id === sid);
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
      addLog(room.game, `🔄 ${existing.name} se reconectó a la sala.`);
      socket.emit('joinedRoom', { myId: sid, role: 'player', state: getPublicState(room) });
      io.to(clean).emit('stateUpdate', getPublicState(room));
      return;
    }

    if (asSpectator) {
      room.spectators.add(socket.id);
      addLog(room.game, `👁️ ${nickname || 'Un espectador'} entró a ver la partida.`);
      socket.emit('joinedRoom', { myId: sid, role: 'spectator', state: getPublicState(room) });
      io.to(clean).emit('stateUpdate', getPublicState(room));
      return;
    }

    const g = room.game;
    if (g.mode === 'solo') return socket.emit('errorMsg', 'Sala Individual vs Bot. Entra como Espectador.');
    if (g.phase !== 'lobby') return socket.emit('errorMsg', 'La partida ya empezó. Entra como Espectador.');
    if (g.players.length >= 4) return socket.emit('errorMsg', 'Sala llena (máx. 4). Entra como Espectador.');

    let team = null;
    if (g.mode === 'teams') {
      const blues = g.players.filter(p => p.team === 'blue').length;
      const reds = g.players.filter(p => p.team === 'red').length;
      team = blues <= reds ? 'blue' : 'red';
    }

    const newPlayer = createPlayerObj(sid, socket.id, nickname || `Pastor ${g.players.length + 1}`, g.gridSize, false, team);
    g.players.push(newPlayer);
    addLog(g, `🐑 ${newPlayer.name} se unió a la sala (${g.players.length}/4).`);
    socket.emit('joinedRoom', { myId: sid, role: 'player', state: getPublicState(room) });
    io.to(clean).emit('stateUpdate', getPublicState(room));
  });

  socket.on('switchTeam', ({ code, team, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.mode !== 'teams' || room.game.phase !== 'lobby') return;
    const p = findPlayerBySocketOrSession(room, socket.id, sessionId);
    if (!p || (team !== 'blue' && team !== 'red')) return;
    p.team = team;
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('sendEmote', ({ code, emoji, senderName }) => {
    const room = rooms.get(code);
    if (!room) return;
    io.to(code).emit('emoteEvent', { emoji, senderName: senderName || 'Alguien' });
  });

  socket.on('startMatch', ({ code, sessionId }) => {
    const room = rooms.get(code);
    if (!room) return;
    const caller = findPlayerBySocketOrSession(room, socket.id, sessionId);
    if (!caller || caller.id !== room.hostSessionId) return;

    const g = room.game;
    if (g.players.length < 2) return socket.emit('errorMsg', 'Necesitan al menos 2 jugadores.');

    if (g.mode === 'teams') {
      const hasBlue = g.players.some(p => p.team === 'blue');
      const hasRed = g.players.some(p => p.team === 'red');
      if (!hasBlue || !hasRed) return socket.emit('errorMsg', 'Debe haber al menos 1 jugador en cada equipo.');
    }

    if (g.mode === 'coop') {
      g.phase = 'playing';
      addLog(g, '🌿 ¡Comienza la búsqueda cooperativa!');
      startRoomTimer(room);
    } else {
      g.phase = 'setup';
      addLog(g, `🐑 ¡Fase de preparación! Acomoden sus ${g.sheepSizes.length} ovejas.`);
    }
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('submitPlacement', ({ code, sheepPlacements, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'setup') return;
    const g = room.game;
    const p = findPlayerBySocketOrSession(room, socket.id, sessionId);
    if (!p || p.ready) return;

    const grid = createEmptyGrid(g.gridSize);
    const sheep = [];
    for (const coords of sheepPlacements) {
      for (const [r, c] of coords) {
        if (r < 0 || r >= g.gridSize || c < 0 || c >= g.gridSize || grid[r][c] !== 0) {
          return socket.emit('errorMsg', 'Colocación inválida.');
        }
        grid[r][c] = 1;
      }
      sheep.push({ size: coords.length, coords, found: false });
    }

    populateExtras(grid, g.mudCount, g.chestCount);
    p.grid = grid;
    p.sheep = sheep;
    p.ready = true;
    addLog(g, `✅ ${p.name} ya acomodó su rebaño.`);

    if (g.players.every(pl => pl.ready)) {
      g.phase = 'playing';
      g.turnIdx = 0;
      addLog(g, '🚀 ¡Todos listos! Comienza la batalla.');
      startRoomTimer(room);
    }
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('placeShield', ({ code, targetId, r, c, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'playing') return;
    const g = room.game;
    const actor = g.players[g.turnIdx];
    const caller = findPlayerBySocketOrSession(room, socket.id, sessionId);
    if (!actor || !caller || actor.id !== caller.id || g.mode === 'coop') return;

    const target = g.players.find(pl => pl.id === targetId && pl.alive);
    if (!target) return;
    const isAlly = target.id === actor.id || (g.mode === 'teams' && target.team === actor.team);
    if (!isAlly || actor.abilities.shield <= 0) return;

    const val = target.grid[r]?.[c];
    if (val === undefined || val === 2 || val === 3 || val === 5 || val === 7) return;

    const key = `${r},${c}`;
    if (target.shields.includes(key)) return;
    actor.abilities.shield -= 1;
    target.shields.push(key);
    addLog(g, `🛡️ ${actor.name} puso Cerca Escudo en ${target.name} (${coordLabel(r, c)}).`);

    io.to(code).emit('fxEvent', { type: 'shield', board: 'left', cells: [[r, c]], label: '🛡️ ¡ESCUDO!' });
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('useAction', ({ code, targetId, r, c, tool, sessionId }) => {
    const room = rooms.get(code);
    if (!room || room.game.phase !== 'playing') return;

    const g = room.game;
    const actor = g.players[g.turnIdx];
    const caller = findPlayerBySocketOrSession(room, socket.id, sessionId);
    if (!actor || !caller || actor.id !== caller.id) return;

    let targetObj = null;
    if (g.mode === 'coop') {
      targetObj = g.enemy;
    } else {
      targetObj = g.players.find(pl => {
        if (pl.id !== targetId || pl.id === actor.id || !pl.alive) return false;
        if (g.mode === 'teams' && pl.team === actor.team) return false;
        return true;
      });
      if (!targetObj) {
        targetObj = g.players.find(pl => {
          if (pl.id === actor.id || !pl.alive) return false;
          if (g.mode === 'teams' && pl.team === actor.team) return false;
          return true;
        });
      }
    }

    if (!targetObj) return;
    performAttack(room, actor, targetObj, r, c, tool);
  });

  socket.on('restartGame', ({ code, nextLevel, sessionId }) => {
    const room = rooms.get(code);
    if (!room) return;
    const caller = findPlayerBySocketOrSession(room, socket.id, sessionId);
    if (!caller || caller.id !== room.hostSessionId) return;

    stopRoomTimer(room);
    const oldG = room.game;
    const lvl = nextLevel ? Number(nextLevel) : oldG.level;
    const fresh = createInitialGame(oldG.mode, lvl, oldG.gridSize, room.hostSessionId, socket.id, oldG.players[0]?.name);

    if (oldG.mode !== 'solo') {
      fresh.players = oldG.players.map(p => createPlayerObj(p.id, p.socketId, p.name, oldG.gridSize, false, p.team));
      fresh.phase = oldG.mode === 'coop' ? 'playing' : 'setup';
    }
    room.game = fresh;
    if (fresh.phase === 'playing') startRoomTimer(room);
    io.to(code).emit('stateUpdate', getPublicState(room));
  });

  socket.on('disconnect', () => {
    rooms.forEach((room, code) => {
      if (room.spectators.has(socket.id)) {
        room.spectators.delete(socket.id);
        io.to(code).emit('stateUpdate', getPublicState(room));
      } else {
        const p = room.game.players.find(pl => pl.socketId === socket.id);
        if (p) {
          p.connected = false;
          addLog(room.game, `⚠️ ${p.name} perdió conexión (puede volver con el código).`);
          io.to(code).emit('stateUpdate', getPublicState(room));
        }
      }

      const humansOnline = room.game.players.some(p => !p.isBot && p.connected);
      if (!humansOnline && room.spectators.size === 0 && !room.cleanupTimeout) {
        // Espera 2 minutos antes de borrar la sala por si alguien recarga en celular
        room.cleanupTimeout = setTimeout(() => {
          const stillEmpty = !room.game.players.some(p => !p.isBot && p.connected) && room.spectators.size === 0;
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
  console.log(`🐑 Ovejas al Rescate v5 (Sesiones + PvP) en puerto ${PORT}`);
});