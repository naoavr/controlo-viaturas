'use strict';
// Controlo de frota: servidor HTTP + SQLite. Configuração por variáveis de ambiente (ver .env.exemplo).
process.env.TZ ||= 'Europe/Lisbon';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), net = require('node:net');
const { DatabaseSync } = require('node:sqlite');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const env = process.env, DATA = path.resolve(env.DADOS || path.join(__dirname, 'dados')), PUB = path.join(__dirname, 'public');
const PORT = +env.PORTA || 3000, HOST = env.ENDERECO || '127.0.0.1';
const SECURE = env.SEM_HTTPS !== '1', PROXY = env.ATRAS_DE_PROXY === '1', SESSION_DAYS = 60;
fs.mkdirSync(path.join(DATA, 'copias'), { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'frota.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('gestor','condutor')), hash TEXT NOT NULL, must INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vehicles(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS logs(id TEXT PRIMARY KEY, vehicle TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE, data TEXT NOT NULL, user INTEGER REFERENCES users(id), created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, user TEXT NOT NULL, action TEXT NOT NULL, item TEXT NOT NULL, before TEXT);
CREATE TABLE IF NOT EXISTS sent(key TEXT PRIMARY KEY, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
const q = (sql, ...a) => db.prepare(sql).all(...a), one = (sql, ...a) => db.prepare(sql).get(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
let rev = Date.now();

const p2 = n => String(n).padStart(2, '0');
const now = (ms = 0) => { const d = new Date(Date.now() + ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
class Err extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = m => { throw new Err(400, m); };

/* ---- palavras-passe e sessões ---- */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const OPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const hashPw = async pw => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + (await scrypt(pw, s, 32, OPT)).toString('hex'); };
const checkPw = async (pw, h) => { const [s, k] = h.split(':'); return crypto.timingSafeEqual(Buffer.from(k, 'hex'), await scrypt(pw, Buffer.from(s, 'hex'), 32, OPT)); };
const tempPw = () => { const c = 'abcdefghjkmnpqrstuvwxyz23456789'; return Array.from({ length: 12 }, () => c[crypto.randomInt(c.length)]).join('').replace(/(.{4})(?=.)/g, '$1-'); };
const cookie = (t, age) => `frota=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${SECURE ? '; Secure' : ''}`;
const newSession = u => { const t = crypto.randomBytes(32).toString('base64url'); run('DELETE FROM sessions WHERE exp<?', Date.now()); run('INSERT INTO sessions VALUES(?,?,?)', sha(t), u, Date.now() + SESSION_DAYS * 864e5); return cookie(t, SESSION_DAYS * 86400); };
const tokenOf = req => /(?:^|;\s*)frota=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const userOf = req => { const t = tokenOf(req); return t ? one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user WHERE s.token=? AND s.exp>? AND u.active=1', sha(t), Date.now()) : null; };
// Marca os aparelhos onde a pessoa já entrou, para que tentativas de estranhos no mesmo IP não lhes bloqueiem a entrada. Deixa de valer se a palavra-passe mudar.
run('INSERT OR IGNORE INTO meta VALUES(?,?)', 'aparelhos', crypto.randomBytes(32).toString('hex'));
const DEVKEY = one('SELECT value FROM meta WHERE key=?', 'aparelhos').value;
const devSig = (id, n, hash) => crypto.createHmac('sha256', DEVKEY).update(`${id}.${n}.${hash}`).digest('base64url');
const devCookie = (id, hash) => { const n = crypto.randomBytes(12).toString('base64url'); return `frota_d=${n}.${devSig(id, n, hash)}; Path=/api/entrar; HttpOnly; SameSite=Lax; Max-Age=31536000${SECURE ? '; Secure' : ''}`; };
const deviceOf = (req, u) => { const c = /(?:^|;\s*)frota_d=([\w-]{16})\.([\w-]{43})(?:;|$)/.exec(req.headers.cookie || ''); return u && c && crypto.timingSafeEqual(Buffer.from(c[2]), Buffer.from(devSig(u.id, c[1], u.hash))) ? c[1] : null; };
const ipOf = req => { const x = PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(); return (x && net.isIP(x) ? x : req.socket.remoteAddress || '').replace(/^::ffff:(?=\d+\.)/i, ''); };
// Em IPv6 conta a rede /64 inteira, porque uma só ligação tem milhões de endereços.
const ipGroup = ip => { if (!net.isIPv6(ip)) return ip; const [a, b] = ip.split('%')[0].split('::'), h = a ? a.split(':') : []; if (b !== undefined) { const t = b ? b.split(':') : []; while (h.length + t.length < 8) h.push('0'); h.push(...t); } return h.slice(0, 4).map(x => parseInt(x, 16).toString(16)).join(':') + '::/64'; };
const acesso = (txt, ip, login) => console.log(`[acesso] ${txt} ip=${ip} utilizador=${JSON.stringify(login)}`);
const COMUNS = new Set(['', 'password', 'passwd', 'pass', 'palavrapasse', 'palavrachave', 'senha', 'segredo', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'abc', 'abcdef', 'abcdefghij', 'admin', 'administrador', 'gestor', 'condutor', 'frota', 'viatura', 'viaturas', 'regviat', 'regviatnaoavr', 'naoavr', 'portugal', 'benfica', 'sporting', 'porto', 'iloveyou', 'welcome', 'bemvindo']);
const fraca = (pw, login) => { const x = pw.toLowerCase(), l = x.normalize('NFD').replace(/[^a-z]/g, ''); return new Set(x).size < 5 || !/[^\d\s]/.test(x) || COMUNS.has(l) && /^[\x20-\x7e\u00c0-\u017f]*$/.test(x) || login.length > 3 && x.includes(login); };
const tries = new Map();
const blocked = (k, max) => { const t = tries.get(k); return t && t.until > Date.now() && t.n >= max; };
const fail = k => { const t = tries.get(k); if (t && t.until > Date.now()) t.n++; else tries.set(k, { n: 1, until: Date.now() + 15 * 6e4 }); };
setInterval(() => { for (const [k, t] of tries) if (t.until < Date.now()) tries.delete(k); }, 6e4).unref();

/* ---- validação ---- */
const str = (x, max, req) => { if (x == null || x === '') return req ? bad('Falta preencher um campo obrigatório.') : null; if (typeof x !== 'string' || x.length > max) bad('Texto inválido ou demasiado longo.'); return x.trim() || (req ? bad('Falta preencher um campo obrigatório.') : null); };
const km = (x, req) => { if (x == null) return req ? bad('Faltam os quilómetros.') : null; if (!Number.isInteger(x) || x < 0 || x > 9999999) bad('Quilómetros inválidos.'); return x; };
const dec = (x, req) => { if (x == null) return req ? bad('Falta um valor.') : null; if (typeof x !== 'number' || !(x >= 0 && x < 1e7)) bad('Valor inválido.'); return x; };
const real = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number), t = new Date(y, m - 1, d); return t.getMonth() === m - 1 && t.getDate() === d; };
const date = (x, req) => { if (!x) return req ? bad('Falta uma data.') : null; if (typeof x !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(x) || !real(x)) bad('Data inválida.'); return x; };
const time = (x, req) => { if (!x) return req ? bad('Falta a data.') : null; if (typeof x !== 'string' || !/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(x) || !real(x)) bad('Data inválida.'); return x; };
const cleanVehicle = v => ({ plate: str(v.plate, 12, 1).toUpperCase(), name: str(v.name, 120, 1), km0: km(v.km0, 1), revNext: km(v.revNext), int: km(v.int), warn: km(v.warn, 1), inspNext: date(v.inspNext), galp: str(v.galp, 40), luso: str(v.luso, 40), made: time(v.made) || now() });
const TYPES = ['km', 'fuel', 'tyre', 'loan', 'serv', 'insp'];
function cleanLog(e) {
  if (!TYPES.includes(e.t)) bad('Tipo de registo inválido.');
  const o = { t: e.t, at: time(e.at, 1), km: km(e.km, e.t !== 'fuel' && e.t !== 'insp'), cost: dec(e.cost), note: str(e.note, 400), who: str(e.who, 120, e.t === 'loan') };
  if (e.t === 'km') { o.start = time(e.start); if (o.start && o.start > o.at) bad('O início do serviço é posterior ao fim.'); }
  if (e.t === 'fuel') { o.l = dec(e.l, 1); if (!o.l) bad('Indique os litros.'); o.full = !!e.full; }
  if (e.t === 'tyre') { o.pos = str(e.pos, 40, 1); o.spec = str(e.spec, 120); }
  if (e.t === 'serv') { o.next = km(e.next); if (o.next != null && o.next <= o.km) bad('A próxima revisão tem de ser superior aos km desta revisão.'); }
  if (e.t === 'insp') { o.res = str(e.res, 40, 1); o.nextD = date(e.nextD, 1); }
  if (e.t === 'loan') { o.tel = str(e.tel, 40); o.due = date(e.due); o.backAt = time(e.backAt); o.backKm = km(e.backKm, !!o.backAt); if (o.backAt && (o.backAt < o.at || o.backKm < o.km)) bad('A devolução é anterior à saída.'); if (!o.backAt) o.backKm = null; }
  return o;
}
const logsOf = v => q('SELECT id,data FROM logs WHERE vehicle=?', v).map(r => ({ id: r.id, ...JSON.parse(r.data) }));
// Segunda verificação no servidor, para o caso de duas pessoas registarem ao mesmo tempo.
const SALTO = 20000; // km de uma só vez que um condutor pode registar; acima disto só um gestor
function checkKm(vid, id, o, me, w = {}) {
  const v = JSON.parse(one('SELECT data FROM vehicles WHERE id=?', vid).data), ls = logsOf(vid).filter(e => e.id !== id), rs = [];
  for (const e of ls) { if (e.km != null) rs.push([e.at, e.km]); if (e.backKm != null) rs.push([e.backAt, e.backKm]); }
  for (const [at, k] of [[o.at, o.km], [o.backAt, o.backKm]]) {
    if (k == null) continue;
    const lo = Math.max(v.km0, ...rs.filter(r => r[0] <= at).map(r => r[1])), hi = Math.min(...rs.filter(r => r[0] > at).map(r => r[1]));
    if (k < lo) throw new Err(409, `Já existe um registo anterior com ${lo} km. Confirme o valor.`);
    if (k > hi) throw new Err(409, `Já existe um registo posterior com ${hi} km. Confirme o valor.`);
    if (me.role !== 'gestor' && k - lo > SALTO && k !== w.km && k !== w.backKm) throw new Err(409, `São ${k - lo} km a mais do que o registo anterior. Confirme o valor ou peça a um gestor para o registar.`);
  }
  if (o.t === 'loan' && !o.backAt && ls.some(e => e.t === 'loan' && !e.backAt)) throw new Err(409, 'Esta viatura já está emprestada.');
}
const audit = (u, action, item, before) => run('INSERT INTO audit(at,user,action,item,before) VALUES(?,?,?,?,?)', now(), u.login, action, item, before ?? null);
const tx = f => { db.exec('BEGIN IMMEDIATE'); try { const r = f(); db.exec('COMMIT'); rev++; return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

/* ---- API ---- */
const pub = u => ({ id: u.id, login: u.login, name: u.name, role: u.role, active: !!u.active, must: !!u.must });
const manager = u => { if (u.role !== 'gestor') throw new Err(403, 'Só um gestor pode fazer isto.'); };
const ID = /^[A-Za-z0-9-]{1,60}$/;
/* ---- histórico, para o gestor ---- */
const plateOf = id => { const r = one('SELECT data FROM vehicles WHERE id=?', id); return r ? JSON.parse(r.data).plate : null; };
const comMatricula = l => JSON.stringify({ ...JSON.parse(l.data), viatura: plateOf(l.vehicle) });
const NOMES = { km: 'fim de serviço', fuel: 'abastecimento', tyre: 'pneus', loan: 'empréstimo', serv: 'revisão', insp: 'inspeção' }, dt = s => fmtD(s.slice(0, 10)) + (s.length > 10 ? ' ' + s.slice(11, 16) : '');
const descLog = e => [NOMES[e.t], e.at && dt(e.at), e.km != null && `${e.km} km`, e.backAt && `devolução ${dt(e.backAt)}, ${e.backKm} km`, e.l != null && `${e.l} L`, e.cost != null && `${e.cost} €`, e.pos, e.res, e.next != null && `próxima aos ${e.next} km`, e.nextD && `próxima até ${dt(e.nextD)}`, e.who, e.note].filter(Boolean).join(', ');
const descVei = v => [v.name, `${v.km0} km iniciais`, v.revNext != null && `revisão aos ${v.revNext} km`, v.inspNext && `inspeção até ${dt(v.inspNext)}`].filter(Boolean).join(', ');
function historia(a) {
  const o = { id: a.id, at: a.at, user: a.user, action: a.action, item: '', antes: null, atual: null }; let b = null; try { b = JSON.parse(a.before); } catch { }
  if (a.action.endsWith('registo')) {
    const l = one('SELECT * FROM logs WHERE id=?', a.item); o.item = b?.viatura || (l && plateOf(l.vehicle)) || '';
    if (b) o.antes = descLog(b); if (l) o.atual = descLog(JSON.parse(l.data));
  } else if (a.action.endsWith('viatura')) {
    const v = one('SELECT data FROM vehicles WHERE id=?', a.item), w = b?.viatura || b, x = v && JSON.parse(v.data); o.item = w?.plate || x?.plate || '';
    if (w) o.antes = descVei(w) + (b.registos ? `, ${b.registos.length} registos` : ''); if (x) o.atual = descVei(x);
  } else { if (a.item !== a.user) o.item = a.item; if (b?.role) o.antes = b.role + (b.active ? '' : ', desativado'); }
  return o;
}
const partes = x => { try { return x.slice(5).split('/').map(decodeURIComponent); } catch { throw new Err(400, 'Endereço inválido.'); } };
async function api(req, res, url) {
  const m = req.method, p = partes(url.pathname), send = (o, s = 200, h = {}) => { res.writeHead(s, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h }); res.end(JSON.stringify(o)); };
  if (m !== 'GET' && req.headers['x-frota'] !== '1') throw new Err(403, 'Pedido recusado.'); // proteção contra pedidos de outros sites
  const b = m === 'GET' ? {} : await body(req);
  if (p[0] === 'entrar' && m === 'POST') {
    const login = String(b.login || '').trim().toLowerCase().slice(0, 60), pw = String(b.password || '').slice(0, 200);
    const u = one('SELECT * FROM users WHERE login=? AND active=1', login), ip = ipOf(req), g = ipGroup(ip), dev = deviceOf(req, u);
    const lim = dev ? [['d|' + dev, 8]] : [[g + '|' + login, 8], [g, 40], ['u|' + login, 60]];
    if (lim.some(([k, max]) => blocked(k, max))) { acesso('entrada bloqueada', ip, login); throw new Err(429, 'Demasiadas tentativas. Espere 15 minutos.'); }
    for (const [k] of lim) fail(k); // conta antes de verificar, para que pedidos em paralelo não escapem ao limite
    const ok = await checkPw(pw, u?.hash || DUMMY);
    if (!u || !ok) { acesso('entrada falhada', ip, login); throw new Err(401, 'Utilizador ou palavra-passe incorretos.'); }
    tries.delete(lim[0][0]); for (const [k] of lim.slice(1)) if (tries.has(k)) tries.get(k).n--;
    acesso('entrada', ip, login); audit(u, 'entrar', login);
    return send(pub(u), 200, { 'set-cookie': [newSession(u.id), devCookie(u.id, u.hash)] });
  }
  const me = userOf(req); if (!me) throw new Err(401, 'Inicie sessão.');
  if (p[0] === 'sair' && m === 'POST') { run('DELETE FROM sessions WHERE token=?', sha(tokenOf(req))); return send({}, 200, { 'set-cookie': cookie('', 0) }); }
  if (p[0] === 'eu' && m === 'GET') return send(pub(me));
  if (p[0] === 'password' && m === 'POST') {
    const n = String(b.nova || ''), k = 'pw|' + me.id; if (blocked(k, 8)) throw new Err(429, 'Demasiadas tentativas. Espere 15 minutos.');
    if (n.length < 10 || n.length > 200) bad('A nova palavra-passe precisa de pelo menos 10 caracteres.');
    if (fraca(n, me.login)) bad('Palavra-passe demasiado fácil de adivinhar. Misture letras com algarismos ou símbolos, sem usar o seu utilizador nem palavras comuns.');
    fail(k); if (!await checkPw(String(b.atual || '').slice(0, 200), me.hash)) bad('A palavra-passe atual não está correta.');
    if (n === b.atual) bad('Escolha uma palavra-passe diferente da atual.');
    tries.delete(k); const h = await hashPw(n); run('UPDATE users SET hash=?,must=0 WHERE id=?', h, me.id); audit(me, 'mudar palavra-passe', me.login); run('DELETE FROM sessions WHERE user=?', me.id);
    return send({}, 200, { 'set-cookie': [newSession(me.id), devCookie(me.id, h)] });
  }
  if (me.must) throw new Err(403, 'Defina primeiro uma nova palavra-passe.');
  if (p[0] === 'dados' && m === 'GET') {
    const tag = `${rev}-${me.id}-${me.role}`; if (url.searchParams.get('rev') === tag) { res.writeHead(204, { 'cache-control': 'no-store' }); return res.end(); }
    return send({ rev: tag, me: pub(me), vehicles: q('SELECT * FROM vehicles').map(r => ({ id: r.id, ...JSON.parse(r.data) })), logs: q('SELECT l.*,u.name FROM logs l LEFT JOIN users u ON u.id=l.user').map(r => ({ v: r.vehicle, id: r.id, e: { ...JSON.parse(r.data), by: r.name || null, mine: r.user === me.id } })) });
  }
  if (p[0] === 'viaturas' && p.length === 2) {
    manager(me); const id = p[1]; if (!ID.test(id)) bad('Identificador inválido.');
    const old = one('SELECT data FROM vehicles WHERE id=?', id);
    if (m === 'PUT') {
      const v = cleanVehicle(b); if (q('SELECT id,data FROM vehicles').some(r => r.id !== id && JSON.parse(r.data).plate === v.plate)) throw new Err(409, 'Já existe uma viatura com esta matrícula.');
      tx(() => { run('INSERT INTO vehicles VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data', id, JSON.stringify(v)); audit(me, old ? 'editar viatura' : 'criar viatura', id, old?.data); }); return send({});
    }
    if (m === 'DELETE') { tx(() => { if (old) audit(me, 'eliminar viatura', id, JSON.stringify({ viatura: JSON.parse(old.data), registos: logsOf(id) })); run('DELETE FROM vehicles WHERE id=?', id); }); return send({}); }
  }
  if (p[0] === 'registos' && p.length === 2) {
    const id = p[1]; if (!ID.test(id)) bad('Identificador inválido.');
    const old = one('SELECT * FROM logs WHERE id=?', id), own = !old || old.user === me.id || me.role === 'gestor';
    if (m === 'PUT') {
      const vid = old?.vehicle || String(b.v || ''); if (!one('SELECT 1 FROM vehicles WHERE id=?', vid)) throw new Err(404, 'Esta viatura já não existe.');
      let o = cleanLog(b.e || {}); const w = old ? JSON.parse(old.data) : {}, lim = now(72e5); // 2 h de folga, para relógios adiantados ou noutro fuso
      for (const f of ['at', 'start', 'backAt']) if (o[f] > lim && o[f] !== w[f]) bad('A data não pode ser no futuro.');
      if (old) { if (w.t !== o.t) bad('O tipo de registo não pode mudar.');
        if (!own) { if (w.t !== 'loan' || w.backAt || !o.backAt) throw new Err(403, 'Só pode alterar os seus próprios registos.'); o = { ...w, backAt: o.backAt, backKm: o.backKm, note: o.note }; } } // qualquer condutor pode registar uma devolução
      tx(() => { checkKm(vid, id, o, me, w); if (old) run('UPDATE logs SET data=? WHERE id=?', JSON.stringify(o), id); else run('INSERT INTO logs VALUES(?,?,?,?,?)', id, vid, JSON.stringify(o), me.id, now()); audit(me, old ? 'editar registo' : 'criar registo', id, old && comMatricula(old)); });
      return send({});
    }
    if (m === 'DELETE') { if (!own) throw new Err(403, 'Só pode apagar os seus próprios registos.'); tx(() => { if (old) audit(me, 'apagar registo', id, comMatricula(old)); run('DELETE FROM logs WHERE id=?', id); }); return send({}); }
  }
  if (p[0] === 'historico' && m === 'GET') {
    manager(me); const antes = Math.trunc(+url.searchParams.get('antes')) || Number.MAX_SAFE_INTEGER;
    return send(q('SELECT * FROM audit WHERE id<? ORDER BY id DESC LIMIT 50', antes).map(historia));
  }
  if (p[0] === 'utilizadores') {
    manager(me);
    if (m === 'GET') return send(q('SELECT * FROM users ORDER BY active DESC,name').map(pub));
    if (m === 'POST' && p.length === 1) {
      const login = String(b.login || '').trim().toLowerCase(); if (!/^[a-z0-9._-]{3,40}$/.test(login)) bad('O utilizador deve ter 3 a 40 letras sem acentos, números, pontos ou hífenes.');
      if (one('SELECT 1 FROM users WHERE login=?', login)) bad('Já existe um utilizador com esse nome.');
      const name = str(b.name, 80, 1), role = b.role === 'gestor' ? 'gestor' : 'condutor', pw = tempPw(), h = await hashPw(pw);
      run('INSERT INTO users(login,name,role,hash) VALUES(?,?,?,?)', login, name, role, h); audit(me, 'criar utilizador', login); return send({ password: pw });
    }
    const u = one('SELECT * FROM users WHERE id=?', +p[1] || 0); if (!u) throw new Err(404, 'Utilizador não encontrado.');
    if (m === 'POST' && p[2] === 'password') { const pw = tempPw(), h = await hashPw(pw); run('UPDATE users SET hash=?,must=1 WHERE id=?', h, u.id); run('DELETE FROM sessions WHERE user=?', u.id); audit(me, 'repor palavra-passe', u.login); return send({ password: pw }); }
    if (m === 'PUT') {
      if (u.id === me.id) bad('Não pode alterar o seu próprio perfil; peça a outro gestor.');
      const role = b.role === 'gestor' ? 'gestor' : 'condutor', active = b.active ? 1 : 0;
      run('UPDATE users SET role=?,active=? WHERE id=?', role, active, u.id); if (!active) run('DELETE FROM sessions WHERE user=?', u.id); audit(me, 'alterar utilizador', u.login, JSON.stringify({ role: u.role, active: u.active })); return send({});
    }
  }
  throw new Err(404, 'Não encontrado.');
}
const body = req => new Promise((ok, no) => { let n = 0; const c = []; req.on('data', d => { n += d.length; if (n > 65536) { no(new Err(413, 'Pedido demasiado grande.')); req.destroy(); } else c.push(d); }); req.on('error', no); req.on('end', () => { try { const o = JSON.parse(Buffer.concat(c).toString() || '{}'); ok(o && typeof o === 'object' ? o : {}); } catch { no(new Err(400, 'Pedido inválido.')); } }); });

/* ---- ficheiros ---- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const FILES = new Map(); (function scan(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) scan(p); else FILES.set('/' + path.relative(PUB, p).split(path.sep).join('/'), fs.readFileSync(p)); } })(PUB);
const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'same-origin'); res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (SECURE) res.setHeader('strict-transport-security', 'max-age=31536000');
  try {
    let url; try { url = new URL(req.url, 'http://x'); } catch { throw new Err(400, 'Endereço inválido.'); }
    if (url.pathname === '/saude') { one('SELECT 1'); return res.end('ok'); }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Err(405, 'Método não permitido.');
    let f = url.pathname === '/' ? '/index.html' : url.pathname; if (f === '/entrar' || f === '/conta') f += '.html';
    if (!FILES.has(f)) throw new Err(404, 'Página não encontrada.');
    if (f === '/index.html' || f === '/conta.html') { const u = userOf(req); if (!u || u.must) { res.writeHead(302, { location: '/entrar', 'cache-control': 'no-store' }); return res.end(); } }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': f.startsWith('/fonts/') ? 'public, max-age=31536000' : 'no-cache' }); res.end(FILES.get(f));
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) { res.writeHead(e.status || 500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify({ erro: e.status ? e.message : 'Erro no servidor. Tente de novo.' })); }
  }
});

/* ---- lembretes por email ---- */
const fmtD = s => s.split('-').reverse().join('/');
const monthBefore = d => { let [y, m, x] = d.split('-').map(Number); if (--m < 1) { m = 12; y--; } return `${y}-${p2(m)}-${p2(Math.min(x, new Date(y, m, 0).getDate()))}`; };
function alerts() {
  const out = [], today = now().slice(0, 10);
  for (const r of q('SELECT * FROM vehicles')) {
    const v = JSON.parse(r.data), ls = logsOf(r.id).sort((a, b) => a.at < b.at ? 1 : -1), k = Math.max(v.km0, ...ls.flatMap(e => [e.km ?? 0, e.backKm ?? 0]));
    const next = ls.find(e => e.t === 'serv')?.next ?? v.revNext, insp = ls.find(e => e.t === 'insp')?.nextD ?? v.inspNext, loan = ls.find(e => e.t === 'loan' && !e.backAt), n = `${v.plate} (${v.name})`;
    if (next != null && next - k <= v.warn) out.push([`${r.id}|rev|${next}|${k >= next}`, k >= next ? `${n}: revisão aos ${next} km atingida, a viatura tem ${k} km.` : `${n}: revisão daqui a ${next - k} km, aos ${next} km.`]);
    if (insp && today >= monthBefore(insp)) out.push([`${r.id}|insp|${insp}|${today > insp}`, today > insp ? `${n}: inspeção fora de prazo desde ${fmtD(insp)}.` : `${n}: inspeção até ${fmtD(insp)}.`]);
    if (loan?.due && loan.due < today) out.push([`${r.id}|loan|${loan.id}|${loan.due}`, `${n}: emprestada a ${loan.who}, devolução prevista para ${fmtD(loan.due)}.`]);
  }
  return out;
}
const mailOn = env.SMTP_SERVIDOR && env.EMAIL_PARA;
const mailer = () => require('nodemailer').createTransport({ host: env.SMTP_SERVIDOR, port: +env.SMTP_PORTA || 587, secure: +env.SMTP_PORTA === 465, requireTLS: env.SMTP_SEM_TLS !== '1' && +env.SMTP_PORTA !== 465, auth: env.SMTP_UTILIZADOR ? { user: env.SMTP_UTILIZADOR, pass: env.SMTP_PASSWORD } : undefined });
const mail = (subject, text) => mailer().sendMail({ from: env.EMAIL_DE || env.SMTP_UTILIZADOR, to: env.EMAIL_PARA, subject, text });
async function remind() {
  if (!mailOn) return; const fresh = alerts().filter(a => !one('SELECT 1 FROM sent WHERE key=?', a[0])); if (!fresh.length) return;
  try { await mail(`REGVIAT NAO AVR: ${fresh.length} ${fresh.length === 1 ? 'alerta' : 'alertas'}`, fresh.map(a => '- ' + a[1]).join('\n') + (env.URL_APP ? `\n\n${env.URL_APP}` : '')); for (const a of fresh) run('INSERT OR IGNORE INTO sent VALUES(?,?)', a[0], now()); } catch (e) { console.error('Falha ao enviar email:', e.message); }
}

/* ---- cópias de segurança diárias ---- */
function backup() {
  try {
    const dir = path.join(DATA, 'copias'), f = path.join(dir, `frota-${now().slice(0, 10)}.db`);
    if (!fs.existsSync(f)) { fs.rmSync(f + '.tmp', { force: true }); db.exec(`VACUUM INTO '${(f + '.tmp').replace(/'/g, "''")}'`); fs.renameSync(f + '.tmp', f); }
    for (const x of fs.readdirSync(dir).filter(x => /^frota-\d{4}-\d\d-\d\d\.db$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(dir, x));
  } catch (e) { console.error('Falha na cópia de segurança:', e.message); }
}

/* ---- arranque ---- */
let DUMMY;
(async () => {
  const [, , cmd, arg] = process.argv;
  if (cmd === 'repor') { const u = one('SELECT * FROM users WHERE login=?', arg || ''); if (!u) { console.error('Utilizador não encontrado.'); process.exit(1); } const pw = tempPw(); run('UPDATE users SET hash=?,must=1,active=1 WHERE id=?', await hashPw(pw), u.id); run('DELETE FROM sessions WHERE user=?', u.id); console.log(`Nova palavra-passe temporária de ${u.login}: ${pw}`); return; }
  if (cmd === 'testar-email') { if (!mailOn) { console.error('Defina SMTP_SERVIDOR e EMAIL_PARA no ficheiro .env.'); process.exit(1); } await mail('REGVIAT NAO AVR: teste de email', 'Os lembretes por email estão a funcionar.'); console.log('Email de teste enviado.'); return; }
  if (cmd) { console.error('Comandos: repor <utilizador>, testar-email'); process.exit(1); }
  DUMMY = await hashPw(crypto.randomBytes(12).toString('hex'));
  if (!one('SELECT 1 FROM users')) { const pw = tempPw(); run('INSERT INTO users(login,name,role,hash) VALUES(?,?,?,?)', 'gestor', 'Gestor', 'gestor', await hashPw(pw)); console.log(`\n=== Primeiro acesso ===\nUtilizador: gestor\nPalavra-passe temporária: ${pw}\n(terá de a mudar ao entrar)\n`); }
  const local = `http://localhost:${PORT}`, abrir = () => { if (env.ABRIR !== '1') return; const [c, a] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', local]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [local]]; require('node:child_process').spawn(c, a, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref(); };
  server.on('error', async e => {
    if (e.code !== 'EADDRINUSE') { console.error(e.message); process.exit(1); }
    const ja = await fetch(`http://127.0.0.1:${PORT}/saude`).then(r => r.text()).catch(() => '');
    if (ja === 'ok') { console.log(`A aplicação já está aberta em ${local}`); abrir(); setTimeout(() => process.exit(0), 1000); } else { console.error(`A porta ${PORT} está ocupada por outro programa.`); process.exit(1); }
  });
  server.listen(PORT, HOST, () => { console.log(`REGVIAT NAO AVR a funcionar em ${env.ABRIR === '1' ? local : `http://${HOST}:${PORT}`}`); abrir(); });
  const tick = () => { backup(); remind(); }; tick(); setInterval(tick, 36e5).unref();
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { server.close(() => { db.close(); process.exit(0); }); server.closeAllConnections(); });
})().catch(e => { console.error(e.message); process.exit(1); });
