// Servidor de salas do Daka: lista as salas públicas e repassa mensagens entre os jogadores.
const http = require("http");
const { WebSocketServer } = require("ws");

const MAX_JOGADORES = 4;
const SILENCIO_MAXIMO = 20000; // ms sem notícia: quem está numa sala manda várias por segundo
const salas = new Map(); // código -> { nome, publica, jogadores: Map(id -> ws), dono }
let proximoId = 1;

const web = http.createServer((req, res) => res.end("Servidor do Daka ligado\n"));
const wss = new WebSocketServer({ server: web, maxPayload: 64 * 1024 });
const enviar = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

function novoCodigo() {
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c;
  do c = Array.from({ length: 5 }, () => letras[Math.floor(Math.random() * letras.length)]).join("");
  while (salas.has(c));
  return c;
}

function entrar(ws, codigo) {
  const s = salas.get(codigo);
  if (!s) return enviar(ws, { t: "erro", m: "Sala não encontrada" });
  if (s.jogadores.size >= MAX_JOGADORES) return enviar(ws, { t: "erro", m: "Sala cheia" });
  ws.sala = codigo;
  s.jogadores.set(ws.id, ws);
  enviar(ws, { t: "sala", codigo, id: ws.id, dono: s.dono });
  for (const [id, outro] of s.jogadores) if (id !== ws.id) enviar(outro, { t: "entrou", id: ws.id });
}

function sair(ws) {
  const s = salas.get(ws.sala);
  ws.sala = null;
  if (!s) return;
  s.jogadores.delete(ws.id);
  if (s.jogadores.size === 0) return salas.delete([...salas].find(([, v]) => v === s)[0]);
  if (s.dono === ws.id) s.dono = s.jogadores.keys().next().value; // outro vira o dono
  for (const outro of s.jogadores.values()) enviar(outro, { t: "saiu", id: ws.id, dono: s.dono });
}

wss.on("connection", (ws) => {
  ws.id = proximoId++;
  ws.visto = Date.now();
  ws.on("error", () => {});
  ws.on("close", () => sair(ws));
  ws.on("message", (dados) => {
    ws.visto = Date.now();
    let m;
    try { m = JSON.parse(dados); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.t === "listar") {
      const lista = [...salas].filter(([, s]) => s.publica)
        .map(([codigo, s]) => ({ codigo, nome: s.nome, jogadores: s.jogadores.size }));
      enviar(ws, { t: "salas", lista });
    } else if (m.t === "criar" && !ws.sala) {
      const codigo = novoCodigo();
      salas.set(codigo, { nome: String(m.nome || "Sala").slice(0, 20), publica: !!m.publica, jogadores: new Map(), dono: ws.id });
      entrar(ws, codigo);
    } else if (m.t === "entrar" && !ws.sala) {
      entrar(ws, String(m.codigo || "").toUpperCase());
    } else if (m.t === "msg") {
      const s = salas.get(ws.sala);
      if (!s) return;
      for (const [id, outro] of s.jogadores)
        if (id !== ws.id && (!m.para || m.para === id)) enviar(outro, { t: "msg", de: ws.id, d: m.d });
    }
  });
});

// Tira quem fechou o jogo sem avisar, para não sobrar sala vazia na lista.
setInterval(() => {
  for (const ws of wss.clients)
    if (Date.now() - ws.visto > SILENCIO_MAXIMO) {
      sair(ws);
      ws.terminate();
    }
}, 5000);

web.listen(process.env.PORT || 8080, () => console.log("Servidor do Daka na porta " + (process.env.PORT || 8080)));
