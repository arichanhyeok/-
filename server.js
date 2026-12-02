const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;

// ==========================================
// 윷놀이 보드 그래프 & 룰 엔진
// ==========================================
const GOAL = 99;
const MAX_TEAMS = 4;
const MAX_PER_TEAM = 3;
const TEAM_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b'];
const TEAM_NAMES = ['빨강 팀', '파랑 팀', '초록 팀', '노랑 팀'];

const RESULT_META = {
  nak:    { key: 'nak',    name: '낙',   steps: 0,  extra: false },
  backdo: { key: 'backdo', name: '빽도', steps: -1, extra: false },
  do:     { key: 'do',     name: '도',   steps: 1,  extra: false },
  gae:    { key: 'gae',    name: '개',   steps: 2,  extra: false },
  geol:   { key: 'geol',   name: '걸',   steps: 3,  extra: false },
  yut:    { key: 'yut',    name: '윷',   steps: 4,  extra: true  },
  mo:     { key: 'mo',     name: '모',   steps: 5,  extra: true  }
};

const DIST_TO_GOAL = {
  [-1]: 21, 0: 1,
  1: 20, 2: 19, 3: 18, 4: 17, 5: 12,
  6: 15, 7: 14, 8: 13, 9: 12, 10: 7,
  11: 10, 12: 9, 13: 8, 14: 7, 15: 6,
  16: 5, 17: 4, 18: 3, 19: 2,
  20: 11, 21: 10, 22: 4, 23: 8, 24: 7,
  25: 6, 26: 5, 27: 3, 28: 2,
  99: 0
};

function rollYut(options) {
  const { enableBackdo = true, enableNak = true } = options || {};
  if (enableNak && Math.random() < 0.05) {
    return {
      ...RESULT_META.nak,
      sticks: [0, 1, 0, 1],
      isNak: true
    };
  }
  const sticks = [0, 1, 2, 3].map(() => (Math.random() < 0.54 ? 1 : 0));
  const flatCount = sticks.reduce((a, b) => a + b, 0);

  let key = 'do';
  if (flatCount === 0) key = 'mo';
  else if (flatCount === 1) {
    key = (enableBackdo && sticks[0] === 1) ? 'backdo' : 'do';
  } else if (flatCount === 2) key = 'gae';
  else if (flatCount === 3) key = 'geol';
  else if (flatCount === 4) key = 'yut';

  return {
    ...RESULT_META[key],
    sticks,
    isNak: false
  };
}

function stepForward(cur, prev, isFirstStep) {
  if (cur === GOAL) return GOAL;
  if (cur === -1) return 1;
  if (cur === 0) return GOAL;

  if (isFirstStep) {
    if (cur === 5) return 20;
    if (cur === 10) return 25;
    if (cur === 22) return 27;
  }

  if (cur === 20) return 21;
  if (cur === 21) return 22;
  if (cur === 22) {
    if (prev === 21) return 23;
    if (prev === 26) return 27;
    return 27;
  }
  if (cur === 23) return 24;
  if (cur === 24) return 15;
  if (cur === 25) return 26;
  if (cur === 26) return 22;
  if (cur === 27) return 28;
  if (cur === 28) return 0;
  if (cur === 19) return 0;
  return cur + 1;
}

function stepBackward(cur, prevPos) {
  if (cur === -1 || cur === GOAL) return null;
  if (cur === 1) return 0;
  if (cur === 0) return prevPos === 28 ? 28 : 19;
  if (cur === 15) return prevPos === 24 ? 24 : 14;
  if (cur === 20) return 5;
  if (cur === 21) return 20;
  if (cur === 22) return prevPos === 26 ? 26 : 21;
  if (cur === 23) return 22;
  if (cur === 24) return 23;
  if (cur === 25) return 10;
  if (cur === 26) return 25;
  if (cur === 27) return 22;
  if (cur === 28) return 27;
  return cur - 1;
}

function simulateMove(piece, steps) {
  if (piece.pos === GOAL) return null;
  if (steps === 0) return null;

  if (steps < 0) {
    if (piece.pos === -1) return null;
    const dest = stepBackward(piece.pos, piece.prevPos);
    if (dest === null) return null;
    let newPrev = null;
    if (dest === 0) newPrev = 19;
    else if (dest === 22) newPrev = (piece.pos === 27 || piece.pos === 26) ? 26 : 21;
    else if (dest === 15) newPrev = 14;
    else if (dest > 1 && dest <= 19) newPrev = dest - 1;
    return { dest, path: [piece.pos, dest], newPrev };
  }

  let cur = piece.pos;
  let prev = piece.prevPos;
  const path = [cur];

  for (let i = 0; i < steps; i++) {
    const next = stepForward(cur, prev, i === 0);
    prev = cur;
    cur = next;
    path.push(cur);
    if (cur === GOAL) break;
  }

  return { dest: cur, path, newPrev: prev };
}

// ==========================================
// 방(Room) & 팀(Team) 상태 관리
// ==========================================
const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function createPieces(teamIndex) {
  return [0, 1, 2, 3].map((i) => ({
    id: `t${teamIndex}_${i}`,
    index: i,
    pos: -1,
    prevPos: null
  }));
}

function createTeams() {
  return [0, 1, 2, 3].map((idx) => ({
    index: idx,
    name: TEAM_NAMES[idx],
    color: TEAM_COLORS[idx],
    pieces: createPieces(idx),
    memberCursor: 0
  }));
}

function getTeamMembers(room, teamIndex) {
  return room.players.filter((p) => p.teamIndex === teamIndex);
}

function getActiveTeamIndices(room) {
  const active = [];
  for (let i = 0; i < MAX_TEAMS; i++) {
    if (getTeamMembers(room, i).length > 0) active.push(i);
  }
  return active;
}

function getTeamDisplayName(room, teamIndex) {
  const members = getTeamMembers(room, teamIndex);
  if (room.mode === 'solo' && members[0]) return members[0].name;
  return TEAM_NAMES[teamIndex];
}

function pickDefaultTeamForJoin(room) {
  if (room.mode === 'solo') {
    for (let i = 0; i < MAX_TEAMS; i++) {
      if (getTeamMembers(room, i).length === 0) return i;
    }
    return -1;
  }
  // 팀전: 우선 2개 팀 이상이 채워지도록 0, 1번 팀 중 빈 팀 우선 배정, 그다음 인원 적은 팀
  for (let i = 0; i < 2; i++) {
    if (getTeamMembers(room, i).length === 0) return i;
  }
  let bestTeam = -1;
  let minCount = Infinity;
  for (let i = 0; i < MAX_TEAMS; i++) {
    const cnt = getTeamMembers(room, i).length;
    if (cnt < MAX_PER_TEAM && cnt < minCount) {
      minCount = cnt;
      bestTeam = i;
    }
  }
  return bestTeam;
}

function createRoom(hostSocket, hostName, mode = 'solo', options = {}) {
  const code = generateRoomCode();
  const cleanMode = mode === 'team' ? 'team' : 'solo';
  const room = {
    code,
    hostId: hostSocket.id,
    mode: cleanMode, // 'solo' | 'team'
    status: 'waiting', // waiting | playing | finished
    options: {
      enableBackdo: options.enableBackdo !== false,
      enableNak: options.enableNak !== false
    },
    teams: createTeams(),
    players: [
      {
        id: hostSocket.id,
        name: (hostName || '플레이어 1').trim().slice(0, 12),
        isAI: false,
        teamIndex: 0,
        connected: true
      }
    ],
    activeTeamIndices: [],
    turnOrderIdx: 0,
    currentTeamIndex: 0,
    currentPlayerId: null,
    throwsLeft: 0,
    pendingResults: [],
    lastThrow: null,
    lastMove: null,
    winnerTeamIndex: null,
    logs: [],
    aiTimer: null
  };
  rooms.set(code, room);
  addLog(room, `${room.players[0].name}님이 ${cleanMode === 'team' ? '팀전' : '개인전'} 방(${code})을 만들었습니다.`);
  return room;
}

function addLog(room, text) {
  room.logs.push({
    id: Date.now() + Math.random(),
    time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    text
  });
  if (room.logs.length > 80) room.logs.shift();
}

function getValidMovesForTeam(room, teamIndex) {
  const team = room.teams[teamIndex];
  if (!team) return [];
  const moves = [];

  room.pendingResults.forEach((res, resIdx) => {
    for (const piece of team.pieces) {
      if (piece.pos === GOAL) continue;
      const sim = simulateMove(piece, res.steps);
      if (sim) {
        moves.push({
          resUid: res.uid,
          resIdx,
          pieceId: piece.id,
          from: piece.pos,
          dest: sim.dest,
          path: sim.path,
          steps: res.steps
        });
      }
    }
  });
  return moves;
}

function serializeRoom(room) {
  const validMoves = room.status === 'playing' ? getValidMovesForTeam(room, room.currentTeamIndex) : [];
  const activeIndices = room.status === 'waiting' ? [0, 1, 2, 3] : room.activeTeamIndices;

  return {
    code: room.code,
    hostId: room.hostId,
    mode: room.mode,
    status: room.status,
    options: room.options,
    maxPerTeam: room.mode === 'team' ? MAX_PER_TEAM : 1,
    maxPlayers: room.mode === 'team' ? MAX_TEAMS * MAX_PER_TEAM : MAX_TEAMS,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      isAI: p.isAI,
      teamIndex: p.teamIndex,
      color: TEAM_COLORS[p.teamIndex],
      connected: p.connected
    })),
    teams: activeIndices.map((tIdx) => {
      const t = room.teams[tIdx];
      const members = getTeamMembers(room, tIdx);
      return {
        index: t.index,
        name: getTeamDisplayName(room, tIdx),
        teamLabel: t.name,
        color: t.color,
        pieces: t.pieces,
        finishedCount: t.pieces.filter((pc) => pc.pos === GOAL).length,
        members: members.map((m) => ({
          id: m.id,
          name: m.name,
          isAI: m.isAI,
          connected: m.connected
        }))
      };
    }),
    currentTeamIndex: room.currentTeamIndex,
    currentPlayerId: room.currentPlayerId,
    throwsLeft: room.throwsLeft,
    pendingResults: room.pendingResults,
    lastThrow: room.lastThrow,
    lastMove: room.lastMove,
    winnerTeamIndex: room.winnerTeamIndex,
    validMoves,
    logs: room.logs
  };
}

function broadcastRoom(room) {
  io.to(room.code).emit('roomState', serializeRoom(room));
}

function clearAiTimer(room) {
  if (room.aiTimer) {
    clearTimeout(room.aiTimer);
    room.aiTimer = null;
  }
}

function assignCurrentPlayerForTeam(room, teamIndex) {
  const team = room.teams[teamIndex];
  const members = getTeamMembers(room, teamIndex);
  if (members.length === 0) {
    room.currentPlayerId = null;
    return null;
  }
  const idx = team.memberCursor % members.length;
  const chosen = members[idx];
  team.memberCursor = (idx + 1) % members.length;
  room.currentPlayerId = chosen.id;
  return chosen;
}

function startGame(room) {
  clearAiTimer(room);
  if (room.mode === 'solo') {
    room.players.forEach((p, i) => { p.teamIndex = i; });
  }
  const active = getActiveTeamIndices(room);
  if (active.length < 2) return false;

  room.status = 'playing';
  room.winnerTeamIndex = null;
  room.activeTeamIndices = active;
  room.turnOrderIdx = 0;
  room.currentTeamIndex = active[0];
  room.throwsLeft = 1;
  room.pendingResults = [];
  room.lastThrow = null;
  room.lastMove = null;

  room.teams.forEach((t, idx) => {
    t.pieces = createPieces(idx);
    t.memberCursor = 0;
  });

  const firstPlayer = assignCurrentPlayerForTeam(room, room.currentTeamIndex);
  const label = room.mode === 'team'
    ? `${TEAM_NAMES[room.currentTeamIndex]} (${firstPlayer.name})`
    : firstPlayer.name;
  addLog(room, `게임 시작! ${label}님의 차례입니다.`);
  broadcastRoom(room);
  scheduleAiIfNeeded(room);
  return true;
}

function advanceTurn(room) {
  room.pendingResults = [];
  room.throwsLeft = 1;
  room.turnOrderIdx = (room.turnOrderIdx + 1) % room.activeTeamIndices.length;
  room.currentTeamIndex = room.activeTeamIndices[room.turnOrderIdx];
  const nextP = assignCurrentPlayerForTeam(room, room.currentTeamIndex);
  const label = room.mode === 'team'
    ? `${TEAM_NAMES[room.currentTeamIndex]} (${nextP.name})`
    : nextP.name;
  addLog(room, `${label}님의 차례입니다.`);
}

function checkNoValidMovesAndAutoPass(room) {
  if (room.status !== 'playing') return;
  if (room.throwsLeft > 0) return;

  if (room.pendingResults.length === 0) {
    advanceTurn(room);
    return;
  }

  const validMoves = getValidMovesForTeam(room, room.currentTeamIndex);
  if (validMoves.length === 0) {
    const curP = room.players.find((p) => p.id === room.currentPlayerId);
    addLog(room, `${curP ? curP.name : '플레이어'}님: 판 위에 말이 없어 빽도를 사용할 수 없습니다. 차례가 넘어갑니다.`);
    advanceTurn(room);
  }
}

function handleThrow(room, actorId) {
  if (room.status !== 'playing') return { error: '진행 중인 게임이 아닙니다.' };
  if (room.currentPlayerId !== actorId) return { error: '당신의 차례가 아닙니다.' };
  if (room.throwsLeft <= 0) return { error: '더 이상 던질 수 없습니다. 말을 이동하세요.' };

  const actor = room.players.find((p) => p.id === actorId);
  if (!actor) return { error: '플레이어를 찾을 수 없습니다.' };

  room.throwsLeft -= 1;
  const rolled = rollYut(room.options);
  const actorLabel = room.mode === 'team' ? `[${TEAM_NAMES[actor.teamIndex]}] ${actor.name}` : actor.name;

  room.lastThrow = {
    teamIndex: actor.teamIndex,
    playerName: actorLabel,
    ...rolled,
    ts: Date.now()
  };

  if (rolled.isNak) {
    addLog(room, `💨 ${actorLabel}: 낙! (무효)`);
  } else {
    const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    room.pendingResults.push({
      uid,
      key: rolled.key,
      name: rolled.name,
      steps: rolled.steps,
      extra: rolled.extra
    });
    if (rolled.extra) {
      room.throwsLeft += 1;
      addLog(room, `🔥 ${actorLabel}: ${rolled.name}! 한 번 더 던질 수 있습니다.`);
    } else {
      addLog(room, `🎲 ${actorLabel}: ${rolled.name} (${rolled.steps > 0 ? '+' + rolled.steps : rolled.steps}칸)`);
    }
  }

  checkNoValidMovesAndAutoPass(room);
  broadcastRoom(room);
  scheduleAiIfNeeded(room);
  return { ok: true };
}

function handleMove(room, actorId, resUid, pieceId) {
  if (room.status !== 'playing') return { error: '진행 중인 게임이 아닙니다.' };
  if (room.currentPlayerId !== actorId) return { error: '당신의 차례가 아닙니다.' };

  const resIdx = room.pendingResults.findIndex((r) => r.uid === resUid);
  if (resIdx === -1) return { error: '유효하지 않은 윷 결과입니다.' };
  const result = room.pendingResults[resIdx];

  const actor = room.players.find((p) => p.id === actorId);
  const teamIndex = room.currentTeamIndex;
  const team = room.teams[teamIndex];
  const targetPiece = team.pieces.find((pc) => pc.id === pieceId);
  if (!targetPiece) return { error: '말을 찾을 수 없습니다.' };

  const sim = simulateMove(targetPiece, result.steps);
  if (!sim) return { error: '해당 말은 이 결과로 이동할 수 없습니다.' };

  const movingPieces = targetPiece.pos === -1
    ? [targetPiece]
    : team.pieces.filter((pc) => pc.pos === targetPiece.pos);

  const fromPos = targetPiece.pos;
  const destPos = sim.dest;

  movingPieces.forEach((pc) => {
    pc.pos = destPos;
    pc.prevPos = sim.newPrev;
  });

  room.pendingResults.splice(resIdx, 1);

  const actorLabel = room.mode === 'team' ? `[${TEAM_NAMES[teamIndex]}] ${actor.name}` : actor.name;
  let capturedNames = [];
  let stackedCount = 0;

  if (destPos === GOAL) {
    addLog(room, `🏁 ${actorLabel}: 말 ${movingPieces.length}개 완주!`);
  } else {
    room.activeTeamIndices.forEach((otherIdx) => {
      if (otherIdx === teamIndex) return;
      const otherTeam = room.teams[otherIdx];
      const enemiesAtDest = otherTeam.pieces.filter((pc) => pc.pos === destPos);
      if (enemiesAtDest.length > 0) {
        enemiesAtDest.forEach((epc) => {
          epc.pos = -1;
          epc.prevPos = null;
        });
        capturedNames.push(`${getTeamDisplayName(room, otherIdx)}(${enemiesAtDest.length}개)`);
      }
    });

    if (capturedNames.length > 0) {
      room.throwsLeft += 1;
      addLog(room, `💥 ${actorLabel}: ${capturedNames.join(', ')} 말을 잡았습니다! 한 번 더!`);
    } else {
      const sameSpotCount = team.pieces.filter((pc) => pc.pos === destPos).length;
      if (sameSpotCount > movingPieces.length) {
        stackedCount = sameSpotCount;
        addLog(room, `🤝 ${actorLabel}: 말 ${sameSpotCount}개 업기!`);
      } else {
        addLog(room, `➡️ ${actorLabel}: ${result.name} 이동 (${movingPieces.length}개)`);
      }
    }
  }

  room.lastMove = {
    teamIndex,
    from: fromPos,
    dest: destPos,
    path: sim.path,
    count: movingPieces.length,
    captured: capturedNames.length > 0,
    stacked: stackedCount > 0,
    goal: destPos === GOAL,
    ts: Date.now()
  };

  if (team.pieces.every((pc) => pc.pos === GOAL)) {
    room.status = 'finished';
    room.winnerTeamIndex = teamIndex;
    room.throwsLeft = 0;
    room.pendingResults = [];
    clearAiTimer(room);
    addLog(room, `🏆 ${getTeamDisplayName(room, teamIndex)} 최종 승리!`);
    broadcastRoom(room);
    return { ok: true };
  }

  checkNoValidMovesAndAutoPass(room);
  broadcastRoom(room);
  scheduleAiIfNeeded(room);
  return { ok: true };
}

// ==========================================
// AI 의사결정 로직
// ==========================================
function chooseBestAiMove(room, teamIndex) {
  const team = room.teams[teamIndex];
  const validMoves = getValidMovesForTeam(room, teamIndex);
  if (validMoves.length === 0) return null;

  let best = validMoves[0];
  let bestScore = -Infinity;
  const seen = new Set();

  for (const m of validMoves) {
    const key = `${m.resUid}_${m.from}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let score = 0;
    const movingStack = m.from === -1
      ? 1
      : team.pieces.filter((pc) => pc.pos === m.from).length;

    if (m.dest === GOAL) {
      score += 120 * movingStack;
    } else {
      let enemyCount = 0;
      room.activeTeamIndices.forEach((otherIdx) => {
        if (otherIdx === teamIndex) return;
        enemyCount += room.teams[otherIdx].pieces.filter((pc) => pc.pos === m.dest).length;
      });
      if (enemyCount > 0) score += 95 * enemyCount + 20;

      const friendlyCount = team.pieces.filter((pc) => pc.pos === m.dest && pc.pos !== m.from).length;
      if (friendlyCount > 0) score += 38 * (friendlyCount + movingStack);

      if (m.dest === 22) score += 36;
      else if (m.dest === 10) score += 32;
      else if (m.dest === 5) score += 26;
      else if (m.dest === 0) score += 25;

      const beforeDist = DIST_TO_GOAL[m.from] ?? 20;
      const afterDist = DIST_TO_GOAL[m.dest] ?? 20;
      score += (beforeDist - afterDist) * 4 * movingStack;

      const onBoard = team.pieces.filter((pc) => pc.pos >= 0 && pc.pos !== GOAL).length;
      if (m.from === -1 && onBoard < 2) score += 18;

      if (m.steps < 0 && m.dest === 0) score += 90 * movingStack;
    }

    score += Math.random() * 3;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

function scheduleAiIfNeeded(room) {
  clearAiTimer(room);
  if (room.status !== 'playing') return;
  const current = room.players.find((p) => p.id === room.currentPlayerId);
  if (!current || !current.isAI) return;

  room.aiTimer = setTimeout(() => {
    if (room.status !== 'playing') return;
    if (room.currentPlayerId !== current.id) return;

    if (room.throwsLeft > 0) {
      handleThrow(room, current.id);
    } else if (room.pendingResults.length > 0) {
      const move = chooseBestAiMove(room, room.currentTeamIndex);
      if (move) {
        handleMove(room, current.id, move.resUid, move.pieceId);
      } else {
        checkNoValidMovesAndAutoPass(room);
        broadcastRoom(room);
        scheduleAiIfNeeded(room);
      }
    }
  }, 780);
}

// ==========================================
// Socket.io 이벤트
// ==========================================
io.on('connection', (socket) => {
  let currentRoomCode = null;

  function leaveCurrentRoom() {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    socket.leave(currentRoomCode);
    currentRoomCode = null;
    if (!room) return;

    const idx = room.players.findIndex((p) => p.id === socket.id);
    if (idx === -1) return;
    const leavingPlayer = room.players[idx];

    if (room.status === 'waiting') {
      room.players.splice(idx, 1);
      if (room.mode === 'solo') {
        room.players.forEach((p, i) => { p.teamIndex = i; });
      }
      addLog(room, `${leavingPlayer.name}님이 방을 나갔습니다.`);
    } else {
      leavingPlayer.isAI = true;
      leavingPlayer.connected = false;
      leavingPlayer.name = `${leavingPlayer.name}(AI)`;
      addLog(room, `${leavingPlayer.name}으로 자동 전환되었습니다.`);
    }

    const humanPlayers = room.players.filter((p) => !p.isAI && p.connected);
    if (humanPlayers.length === 0) {
      clearAiTimer(room);
      rooms.delete(room.code);
      return;
    }

    if (room.hostId === socket.id) {
      room.hostId = humanPlayers[0].id;
      addLog(room, `방장이 ${humanPlayers[0].name}님으로 변경되었습니다.`);
    }

    broadcastRoom(room);
    scheduleAiIfNeeded(room);
  }

  socket.on('createRoom', ({ name, mode, options, quickPreset }, cb) => {
    leaveCurrentRoom();
    const effectiveMode = quickPreset === 'team3v3' ? 'team' : (mode === 'team' ? 'team' : 'solo');
    const room = createRoom(socket, name, effectiveMode, options);
    currentRoomCode = room.code;
    socket.join(room.code);

    if (quickPreset === 'ai1' || quickPreset === 'ai3') {
      const aiCount = quickPreset === 'ai3' ? 3 : 1;
      for (let i = 1; i <= aiCount; i++) {
        room.players.push({
          id: `AI_${Date.now()}_${i}`,
          name: `AI ${i}`,
          isAI: true,
          teamIndex: i,
          connected: true
        });
      }
      startGame(room);
    } else if (quickPreset === 'team3v3') {
      // 빨강 팀: 나 + AI 2명, 파랑 팀: AI 3명
      room.players.push(
        { id: `AI_${Date.now()}_r1`, name: '아군 AI 1', isAI: true, teamIndex: 0, connected: true },
        { id: `AI_${Date.now()}_r2`, name: '아군 AI 2', isAI: true, teamIndex: 0, connected: true },
        { id: `AI_${Date.now()}_b1`, name: '상대 AI 1', isAI: true, teamIndex: 1, connected: true },
        { id: `AI_${Date.now()}_b2`, name: '상대 AI 2', isAI: true, teamIndex: 1, connected: true },
        { id: `AI_${Date.now()}_b3`, name: '상대 AI 3', isAI: true, teamIndex: 1, connected: true }
      );
      startGame(room);
    } else {
      broadcastRoom(room);
    }

    if (typeof cb === 'function') cb({ ok: true, code: room.code });
  });

  socket.on('joinRoom', ({ code, name }, cb) => {
    const cleanCode = (code || '').trim().toUpperCase();
    const room = rooms.get(cleanCode);
    if (!room) return cb && cb({ error: '존재하지 않는 방 코드입니다.' });
    if (room.status !== 'waiting') return cb && cb({ error: '이미 게임이 시작된 방입니다.' });

    const maxPlayers = room.mode === 'team' ? MAX_TEAMS * MAX_PER_TEAM : MAX_TEAMS;
    if (room.players.length >= maxPlayers) {
      return cb && cb({ error: `방이 가득 찼습니다 (최대 ${maxPlayers}명).` });
    }

    const assignedTeam = pickDefaultTeamForJoin(room);
    if (assignedTeam === -1) return cb && cb({ error: '빈 자리가 없습니다.' });

    leaveCurrentRoom();
    currentRoomCode = room.code;
    socket.join(room.code);

    const newPlayer = {
      id: socket.id,
      name: (name || `플레이어 ${room.players.length + 1}`).trim().slice(0, 12),
      isAI: false,
      teamIndex: assignedTeam,
      connected: true
    };
    room.players.push(newPlayer);
    addLog(room, `${newPlayer.name}님이 입장했습니다.`);
    broadcastRoom(room);
    if (typeof cb === 'function') cb({ ok: true, code: room.code });
  });

  socket.on('changeMode', (newMode, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id || room.status !== 'waiting') return;
    const targetMode = newMode === 'team' ? 'team' : 'solo';
    if (targetMode === 'solo' && room.players.length > MAX_TEAMS) {
      return cb && cb({ error: '개인전은 최대 4명까지 가능합니다. AI를 먼저 제거해 주세요.' });
    }
    room.mode = targetMode;
    if (targetMode === 'solo') {
      room.players.forEach((p, i) => { p.teamIndex = i; });
    }
    addLog(room, `방 모드가 ${targetMode === 'team' ? '팀전 (최대 4팀×3명)' : '개인전 (2~4인)'}으로 변경되었습니다.`);
    broadcastRoom(room);
    if (typeof cb === 'function') cb({ ok: true });
  });

  socket.on('switchTeam', (targetTeamIndex, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.status !== 'waiting' || room.mode !== 'team') return;
    const tIdx = Number(targetTeamIndex);
    if (!Number.isInteger(tIdx) || tIdx < 0 || tIdx >= MAX_TEAMS) return;

    const player = room.players.find((p) => p.id === socket.id);
    if (!player || player.teamIndex === tIdx) return;

    if (getTeamMembers(room, tIdx).length >= MAX_PER_TEAM) {
      return cb && cb({ error: `${TEAM_NAMES[tIdx]}은(는) 이미 가득 찼습니다 (최대 ${MAX_PER_TEAM}명).` });
    }
    player.teamIndex = tIdx;
    broadcastRoom(room);
    if (typeof cb === 'function') cb({ ok: true });
  });

  socket.on('updateOptions', (options) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id || room.status !== 'waiting') return;
    room.options.enableBackdo = Boolean(options.enableBackdo);
    room.options.enableNak = Boolean(options.enableNak);
    broadcastRoom(room);
  });

  socket.on('addAI', (teamIndexParam, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id || room.status !== 'waiting') return;

    let targetTeam = -1;
    if (room.mode === 'solo') {
      if (room.players.length >= MAX_TEAMS) return cb && cb({ error: '개인전 최대 인원(4명)입니다.' });
      targetTeam = pickDefaultTeamForJoin(room);
    } else {
      const requested = Number(teamIndexParam);
      if (Number.isInteger(requested) && requested >= 0 && requested < MAX_TEAMS) {
        if (getTeamMembers(room, requested).length >= MAX_PER_TEAM) {
          return cb && cb({ error: `${TEAM_NAMES[requested]}은(는) 이미 3명입니다.` });
        }
        targetTeam = requested;
      } else {
        targetTeam = pickDefaultTeamForJoin(room);
      }
    }

    if (targetTeam === -1) return cb && cb({ error: '더 이상 AI를 추가할 수 없습니다.' });

    const aiNum = room.players.filter((p) => p.isAI).length + 1;
    room.players.push({
      id: `AI_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: `AI ${aiNum}`,
      isAI: true,
      teamIndex: targetTeam,
      connected: true
    });
    addLog(room, `AI ${aiNum}이(가) ${room.mode === 'team' ? TEAM_NAMES[targetTeam] + '에 ' : ''}참가했습니다.`);
    broadcastRoom(room);
    if (typeof cb === 'function') cb({ ok: true });
  });

  socket.on('removeAI', (aiId) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id || room.status !== 'waiting') return;
    const idx = room.players.findIndex((p) => p.id === aiId && p.isAI);
    if (idx === -1) return;
    const removed = room.players.splice(idx, 1)[0];
    if (room.mode === 'solo') {
      room.players.forEach((p, i) => { p.teamIndex = i; });
    }
    addLog(room, `${removed.name}을(를) 내보냈습니다.`);
    broadcastRoom(room);
  });

  socket.on('startGame', (_, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room) return cb && cb({ error: '방 정보가 없습니다.' });
    if (room.hostId !== socket.id) return cb && cb({ error: '방장만 시작할 수 있습니다.' });
    const activeTeams = getActiveTeamIndices(room);
    if (activeTeams.length < 2) {
      return cb && cb({
        error: room.mode === 'team'
          ? '최소 2개 이상의 팀에 참가자가 있어야 합니다.'
          : '최소 2명 이상 필요합니다. (AI를 추가해 보세요)'
      });
    }
    startGame(room);
    if (typeof cb === 'function') cb({ ok: true });
  });

  socket.on('restartGame', (_, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id) return;
    startGame(room);
    if (typeof cb === 'function') cb({ ok: true });
  });

  socket.on('throwYut', (_, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const res = handleThrow(room, socket.id);
    if (typeof cb === 'function') cb(res);
  });

  socket.on('movePiece', ({ resUid, pieceId }, cb) => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const res = handleMove(room, socket.id, resUid, pieceId);
    if (typeof cb === 'function') cb(res);
  });

  socket.on('chat', (msg) => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;
    const clean = String(msg || '').trim().slice(0, 120);
    if (!clean) return;
    io.to(room.code).emit('chatMessage', {
      sender: room.mode === 'team' ? `[${TEAM_NAMES[player.teamIndex].replace(' 팀', '')}] ${player.name}` : player.name,
      color: TEAM_COLORS[player.teamIndex],
      text: clean,
      time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
    });
  });

  socket.on('leaveRoom', () => leaveCurrentRoom());
  socket.on('disconnect', () => leaveCurrentRoom());
});

server.listen(PORT, () => {
  console.log(`Yutnori server running on http://localhost:${PORT}`);
});
