import { createServer } from "node:http";
import { Server } from "socket.io";

const port = Number(process.env.PORT ?? 3001);
const host = process.env.HOST ?? "0.0.0.0";
const clientUrl = process.env.CLIENT_URL;
const maxPlayers = 6;
const avatars = ["🦊", "🐸", "🐼", "🐯", "🐵", "🐨"];
const portugueseWords = [
  "saudade", "alvorada", "labirinto", "fagulha", "miragem", "serenata", "zelo", "ímpeto",
  "cascata", "efêmero", "paradoxo", "nostalgia", "resiliência", "alvoroço", "sussurro",
  "brisa", "horizonte", "enigma", "aconchego", "destino", "relâmpago", "melodia",
  "travessia", "lembrança", "esplendor", "silêncio", "coragem", "ternura", "mistério",
  "euforia", "equilíbrio", "vertigem", "esperança", "abismo", "caminho", "refúgio",
  "encanto", "alegria", "fresta", "folia", "fascínio", "sutileza", "infinito",
  "alicerce", "tempestade", "paciência", "devaneio", "vínculo", "desafio", "harmonia",
  "liberdade", "raiz", "rumo", "faísca", "memória", "fôlego", "vagalume",
  "cumplicidade", "labuta", "singelo", "firmeza", "conquista", "abrigo", "maré",
  "acaso", "clareza", "essência", "fervor", "gentileza", "vontade", "poente",
  "acuidade", "atávico", "alcunha", "ambivalente", "anacronismo", "apologia", "aquiescer",
  "arcano", "arrojado", "ascese", "autóctone", "beligerante", "benevolência", "caótica",
  "ceticismo", "circunspecto", "colóquio", "conciso", "contumaz", "corolário", "deleitar",
  "diletante", "diatribe", "dicotomia", "díspar", "efêmera", "elucubrar", "eminente",
  "enaltecer", "epifania", "equânime", "escarnecedor", "esdrúxulo", "exegese", "exímio",
  "extemporâneo", "facínora", "filantropo", "flagrante", "genuíno", "hermenêutica",
  "heurística", "hibridismo", "idiossincrasia", "ignaro", "inócuo", "inusitado",
  "itinerante", "jactância", "lancinante", "laureado", "liturgia", "longânimo",
  "maledicência", "morbidez", "nefasto", "oblíquo", "obnubilar", "onírico",
  "opróbrio", "ortodoxo", "panacéia", "pecuniário", "perfunctório", "peripatético",
  "perspicaz", "petulante", "prolixo", "pueril", "querela", "reticência", "salutar",
  "sagaz", "seara", "sibilino", "sincrético", "sub-reptício", "taciturno", "tênue",
  "tergiversar", "ubíquo", "verossímil", "vesânico", "volúpia", "vindouro",
  "abnegado", "acrônimo", "admoestar", "aludido", "amálgama", "antinomia", "apócrifo",
  "arremedar", "auspício", "baluarte", "cândido", "carismático", "casuística",
  "clamorosamente", "contenda", "demagogia", "dissonante", "ecletismo", "enigmático",
  "epitáfio", "espúrio", "estória", "exacerbar", "fímbria", "fuscante", "galimatias",
  "hedonismo", "hiato", "hiperbólico", "iconoclasta", "infringir", "insólito",
  "interstício", "jurisdicionar", "labiríntico", "lacônico", "lenitivo", "majestoso",
  "mendaz", "misógino", "nomenclatura", "obiter", "opulento", "palimpsesto",
  "pândego", "pernicioso", "procrastinar", "propedêutico", "quimérico", "recalcitrante",
  "refulgente", "remissivo", "rescindir", "subterfúgio", "soturno", "temperança",
  "transcendência", "unívoco", "vacuidade", "vernáculo", "vitupério", "zeugma"
];
const rooms = new Map();
const httpServer = createServer();
const io = new Server(httpServer, {
  cors: clientUrl ? { origin: clientUrl, methods: ["GET", "POST"] } : undefined
});

function respond(callback, result) {
  if (typeof callback === "function") callback(result);
}

function fail(callback, message) {
  respond(callback, { ok: false, error: message });
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function roomFor(socket, callback) {
  const room = rooms.get(socket.data.roomCode);
  if (!room || !room.players.has(socket.id)) {
    fail(callback, "Você não está em uma sala ativa.");
    return null;
  }
  return room;
}

function clearPhaseTimer(room) {
  clearTimeout(room.phaseTimeout);
  room.phaseTimeout = null;
  room.phaseDeadline = null;
}

function clearRoundContent(room) {
  room.question = "";
  room.word = "";
  room.truth = "";
  room.house = "";
  room.answers = [];
  room.votes = new Map();
  room.roundGains = {};
  room.players.forEach((player) => { player.response = ""; });
}

function pickSurpriseWord(room) {
  let availableWords = portugueseWords.filter((word) => !room.usedWords.has(word));
  if (!availableWords.length) {
    room.usedWords.clear();
    availableWords = portugueseWords;
  }

  const word = availableWords[Math.floor(Math.random() * availableWords.length)];
  room.usedWords.add(word);
  return word;
}

function advanceRound(room, notice = "") {
  clearPhaseTimer(room);
  clearRoundContent(room);

  if (room.round >= room.maxRounds) {
    room.phase = "game_over";
    room.notice = notice || "Todas as rodadas terminaram.";
    return;
  }

  const playerIds = [...room.players.keys()];
  const ownerIndex = playerIds.indexOf(room.ownerId);
  room.round += 1;
  room.ownerId = playerIds[(ownerIndex + 1) % playerIds.length];
  room.notice = notice;
  beginRoundSetup(room);
}

function beginRoundSetup(room) {
  clearPhaseTimer(room);
  clearRoundContent(room);
  room.notice = "";
  if (room.mode === "word") {
    room.word = pickSurpriseWord(room);
    room.question = `Qual é o significado da palavra "${room.word}"?`;
  }
  room.phase = "owner_setup";
  startPhaseTimer(room);
}

function openVoting(room, notice = "") {
  for (let index = room.answers.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [room.answers[index], room.answers[other]] = [room.answers[other], room.answers[index]];
  }
  room.notice = notice;
  room.phase = "voting";
  startPhaseTimer(room);
}

function finishRound(room, notice = "") {
  clearPhaseTimer(room);
  const gains = Object.fromEntries([...room.players.keys()].map((id) => [id, 0]));
  room.votes.forEach((answerId, voterId) => {
    const votedAnswer = room.answers.find((candidate) => candidate.id === answerId);
    if (voterId !== room.ownerId && votedAnswer?.kind === "truth") gains[voterId] += 3;
    if (votedAnswer?.kind === "bluff" && votedAnswer.authorId !== room.ownerId) gains[votedAnswer.authorId] += 2;
  });
  gains[room.ownerId] = 0;
  room.roundGains = gains;
  room.players.forEach((player) => { player.score += gains[player.id]; });
  room.notice = notice;
  room.phase = "result";
}

function startPhaseTimer(room) {
  clearPhaseTimer(room);
  if (!["owner_setup", "bluff", "voting"].includes(room.phase)) return;

  const phase = room.phase;
  const round = room.round;
  const durationMs = room.timeLimit * 1000;
  room.phaseDeadline = Date.now() + durationMs;
  room.phaseTimeout = setTimeout(() => {
    if (room.round !== round || room.phase !== phase) return;
    if (phase === "owner_setup") {
      advanceRound(room, "O tempo acabou. A próxima rodada começou automaticamente.");
    } else if (phase === "bluff") {
      openVoting(room, "O tempo para enviar blefes acabou. A votação começou com as respostas recebidas.");
    } else {
      finishRound(room, "O tempo de votação acabou. Os votos recebidos foram contabilizados.");
      advanceRound(room, "O tempo de votação acabou. O jogo avançou automaticamente.");
    }
    publish(room);
  }, durationMs);
}

function snapshot(room, viewerId) {
  const reveal = room.phase === "result";
  const showAnswers = room.phase === "voting" || reveal;
  return {
    code: room.code,
    hostId: room.hostId,
    currentPlayerId: viewerId,
    ownerId: room.ownerId,
    mode: room.mode,
    phase: room.phase,
    round: room.round,
    maxRounds: room.maxRounds,
    timeLimit: room.timeLimit,
    phaseDeadline: room.phaseDeadline,
    settingsLocked: room.round > 1,
    notice: room.notice,
    players: [...room.players.values()].map((player) => ({
      id: player.id,
      name: player.name,
      avatar: player.avatar,
      score: player.score,
      hasResponded: Boolean(player.response),
      hasVoted: room.votes.has(player.id),
      response: reveal ? player.response : null
    })),
    question: ["bluff", "voting", "result"].includes(room.phase)
      || (room.phase === "owner_setup" && viewerId === room.ownerId) ? room.question : "",
    word: room.phase === "owner_setup" && viewerId === room.ownerId ? room.word : "",
    truth: reveal ? room.truth : "",
    house: reveal ? room.house : "",
    answers: showAnswers ? room.answers.map((answer) => ({
      id: answer.id,
      text: answer.text,
      isMine: answer.authorId === viewerId,
      ...(reveal ? { authorId: answer.authorId, kind: answer.kind } : {})
    })) : [],
    votes: reveal ? [...room.votes.entries()].map(([voterId, answerId]) => ({ voterId, answerId })) : [],
    roundGains: reveal ? room.roundGains : {}
  };
}

function publish(room) {
  room.players.forEach((player) => {
    io.to(player.id).emit("room:state", snapshot(room, player.id));
  });
}

function createCode() {
  let code;
  do {
    code = String(Math.floor(1000 + Math.random() * 9000));
  } while (rooms.has(code));
  return code;
}

function resetRound(room) {
  clearPhaseTimer(room);
  room.phase = "lobby";
  room.ownerId = null;
  room.usedWords.clear();
  clearRoundContent(room);
  room.notice = "";
}

function removePlayer(socket) {
  const code = socket.data.roomCode;
  const room = rooms.get(code);
  if (!room || !room.players.has(socket.id)) return;

  const wasHost = room.hostId === socket.id;
  room.players.delete(socket.id);
  socket.data.roomCode = null;

  if (!room.players.size) {
    clearPhaseTimer(room);
    rooms.delete(code);
    return;
  }

  if (room.phase !== "lobby" && room.phase !== "game_over") resetRound(room);
  if (wasHost) room.hostId = room.players.keys().next().value;
  if (!room.players.has(room.ownerId)) room.ownerId = null;
  publish(room);
}

io.on("connection", (socket) => {
  socket.on("room:create", (payload, callback) => {
    const name = cleanText(payload?.name, 20);
    if (!name) return fail(callback, "Digite seu apelido.");
    if (socket.data.roomCode) return fail(callback, "Saia da sala atual antes de criar outra.");

    const code = createCode();
    const room = {
      code,
      hostId: socket.id,
      players: new Map([[socket.id, {
        id: socket.id,
        name,
        avatar: avatars[0],
        score: 0,
        response: ""
      }]]),
      phase: "lobby",
      round: 1,
      ownerId: null,
      mode: "question",
      timeLimit: 60,
      maxRounds: 5,
      phaseDeadline: null,
      phaseTimeout: null,
      notice: "",
      question: "",
      word: "",
      truth: "",
      house: "",
      answers: [],
      votes: new Map(),
      roundGains: {},
      usedWords: new Set()
    };
    rooms.set(code, room);
    socket.data.roomCode = code;
    socket.join(code);
    publish(room);
    respond(callback, { ok: true, code });
  });

  socket.on("room:join", (payload, callback) => {
    const name = cleanText(payload?.name, 20);
    const code = cleanText(payload?.code, 6).toUpperCase();
    if (!name) return fail(callback, "Digite seu apelido.");
    if (!/^[A-Z0-9]{4,6}$/.test(code)) return fail(callback, "Digite um código de sala válido.");
    if (socket.data.roomCode) return fail(callback, "Saia da sala atual antes de entrar em outra.");

    const room = rooms.get(code);
    if (!room) return fail(callback, "Não encontramos essa sala. Confira o código ou o convite.");
    if (room.phase !== "lobby") return fail(callback, "A partida já começou. Peça ao anfitrião para abrir uma nova sala.");
    if (room.players.size >= maxPlayers) return fail(callback, "Essa sala já está cheia.");
    if ([...room.players.values()].some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return fail(callback, "Esse apelido já está sendo usado na sala.");
    }

    const player = {
      id: socket.id,
      name,
      avatar: avatars[room.players.size],
      score: 0,
      response: ""
    };
    room.players.set(player.id, player);
    socket.data.roomCode = code;
    socket.join(code);
    publish(room);
    respond(callback, { ok: true, code });
  });

  socket.on("room:owner", (payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (room.phase !== "lobby") return fail(callback, "O dono só pode ser escolhido no lobby.");
    if (!room.players.has(payload?.playerId)) return fail(callback, "Esse jogador não está mais na sala.");
    room.ownerId = payload.playerId;
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("room:mode", (payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (socket.id !== room.hostId) return fail(callback, "Somente quem criou a sala pode escolher o modo.");
    if (room.phase !== "lobby" || room.round !== 1) return fail(callback, "O modo só pode ser escolhido antes da primeira rodada.");
    if (!["question", "word"].includes(payload?.mode)) return fail(callback, "Escolha um modo de jogo válido.");
    room.mode = payload.mode;
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("room:settings", (payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (room.phase !== "lobby" || room.round !== 1) return fail(callback, "As regras só podem ser alteradas antes da primeira rodada.");
    const timeLimit = Number(payload?.timeLimit);
    const maxRounds = Number(payload?.maxRounds);
    if (!Number.isInteger(timeLimit) || timeLimit < 15 || timeLimit > 300) {
      return fail(callback, "O tempo por etapa deve ser entre 15 e 300 segundos.");
    }
    if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 99) {
      return fail(callback, "A partida deve ter entre 1 e 99 rodadas.");
    }
    room.timeLimit = timeLimit;
    room.maxRounds = maxRounds;
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("round:start", (_payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (socket.id !== room.hostId) return fail(callback, "Somente quem criou a sala pode iniciar a rodada.");
    if (room.phase !== "lobby") return fail(callback, "A rodada já foi iniciada.");
    if (room.players.size < 3) return fail(callback, "A partida precisa de pelo menos 3 jogadores.");
    if (!room.ownerId || !room.players.has(room.ownerId)) return fail(callback, "Escolham o dono da rodada primeiro.");
    if (room.round > room.maxRounds) return fail(callback, "O número de rodadas escolhido já foi concluído.");
    beginRoundSetup(room);
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("round:setup", (payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (room.phase !== "owner_setup" || socket.id !== room.ownerId) return fail(callback, "Somente o dono da mesa pode cadastrar a pergunta.");
    const question = room.mode === "word" ? room.question : cleanText(payload?.question, 140);
    const truth = cleanText(payload?.truth, 90);
    const house = cleanText(payload?.house, 90);
    if (!question || !truth || !house) {
      return fail(callback, room.mode === "word" ? "Preencha os dois significados." : "Preencha a pergunta e as duas respostas.");
    }
    if (truth.toLocaleLowerCase() === house.toLocaleLowerCase()) return fail(callback, "A resposta verdadeira e a falsa precisam ser diferentes.");

    room.question = question;
    room.truth = truth;
    room.house = house;
    room.answers = [
      { id: "truth", text: truth, authorId: room.ownerId, kind: "truth" },
      { id: "house", text: house, authorId: room.ownerId, kind: "house" }
    ];
    room.players.forEach((player) => { player.response = ""; });
    room.votes = new Map();
    room.phase = "bluff";
    startPhaseTimer(room);
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("round:bluff", (payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (room.phase !== "bluff" || socket.id === room.ownerId) return fail(callback, "Você não pode enviar um blefe nesta etapa.");
    const player = room.players.get(socket.id);
    const response = cleanText(payload?.response, 90);
    if (!response) return fail(callback, "Digite seu blefe.");
    if (player.response) return fail(callback, "Você já enviou sua resposta.");

    player.response = response;
    room.answers.push({
      id: `bluff-${socket.id}`,
      text: response,
      authorId: socket.id,
      kind: "bluff"
    });

    const allResponded = [...room.players.values()].every((candidate) =>
      candidate.id === room.ownerId || Boolean(candidate.response)
    );
    if (allResponded) openVoting(room);
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("round:vote", (payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (room.phase !== "voting") return fail(callback, "A votação não está aberta.");
    if (socket.id === room.ownerId) return fail(callback, "O dono da mesa não vota nesta rodada.");
    if (room.votes.has(socket.id)) return fail(callback, "Você já votou nesta rodada.");
    const answer = room.answers.find((candidate) => candidate.id === payload?.answerId);
    if (!answer) return fail(callback, "Essa resposta não está disponível.");
    if (answer.authorId === socket.id) return fail(callback, "Você não pode votar na sua própria resposta.");
    room.votes.set(socket.id, answer.id);

    if (room.votes.size === room.players.size - 1) finishRound(room);

    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("round:next", (_payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (socket.id !== room.hostId) return fail(callback, "Somente quem criou a sala pode avançar para a próxima rodada.");
    if (room.phase !== "result") return fail(callback, "A rodada ainda não terminou.");
    advanceRound(room);
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("round:restart", (_payload, callback) => {
    const room = roomFor(socket, callback);
    if (!room) return;
    if (socket.id !== room.hostId) return fail(callback, "Somente quem criou a sala pode iniciar uma nova partida.");
    if (room.phase !== "game_over") return fail(callback, "A partida ainda não terminou.");
    room.players.forEach((player) => { player.score = 0; });
    room.round = 1;
    resetRound(room);
    publish(room);
    respond(callback, { ok: true });
  });

  socket.on("room:leave", (_payload, callback) => {
    const roomCode = socket.data.roomCode;
    removePlayer(socket);
    if (roomCode) socket.leave(roomCode);
    respond(callback, { ok: true });
  });

  socket.on("disconnect", () => removePlayer(socket));
});

httpServer.listen(port, host, () => {
  console.log(`Realtime room server listening on ${host}:${port}`);
});
