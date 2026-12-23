'use strict';
// Controlo de frota: servidor HTTP + SQLite. Configuração por variáveis de ambiente (ver .env.exemplo).
process.env.TZ ||= 'Europe/Lisbon';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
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
CREATE TABLE IF NOT EXISTS sent(key TEXT PRIMARY KEY, at TEXT NOT NULL);`);
const q = (sql, ...a) => db.prepare(sql).all(...a), one = (sql, ...a) => db.prepare(sql).get(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
let rev = Date.now();

const p2 = n => String(n).padStart(2, '0');
const now = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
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
function checkKm(vid, id, o) {
  const v = JSON.parse(one('SELECT data FROM vehicles WHERE id=?', vid).data), ls = logsOf(vid).filter(e => e.id !== id), rs = [];
  for (const e of ls) { if (e.km != null) rs.push([e.at, e.km]); if (e.backKm != null) rs.push([e.backAt, e.backKm]); }
  for (const [at, k] of [[o.at, o.km], [o.backAt, o.backKm]]) {
    if (k == null) continue;
    const lo = Math.max(v.km0, ...rs.filter(r => r[0] <= at).map(r => r[1])), hi = Math.min(...rs.filter(r => r[0] > at).map(r => r[1]));
    if (k < lo) throw new Err(409, `Já existe um registo anterior com ${lo} km. Confirme o valor.`);
    if (k > hi) throw new Err(409, `Já existe um registo posterior com ${hi} km. Confirme o valor.`);
  }
  if (o.t === 'loan' && !o.backAt && ls.some(e => e.t === 'loan' && !e.backAt)) throw new Err(409, 'Esta viatura já está emprestada.');
}
const audit = (u, action, item, before) => run('INSERT INTO audit(at,user,action,item,before) VALUES(?,?,?,?,?)', now(), u.login, action, item, before ?? null);
const tx = f => { db.exec('BEGIN IMMEDIATE'); try { const r = f(); db.exec('COMMIT'); rev++; return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

/* ---- API ---- */
const pub = u => ({ id: u.id, login: u.login, name: u.name, role: u.role, active: !!u.active, must: !!u.must });
const manager = u => { if (u.role !== 'gestor') throw new Err(403, 'Só um gestor pode fazer isto.'); };
const ID = /^[A-Za-z0-9-]{1,60}$/;
async function api(req, res, url) {
  const m = req.method, p = url.pathname.slice(5).split('/').map(decodeURIComponent), send = (o, s = 200, h = {}) => { res.writeHead(s, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h }); res.end(JSON.stringify(o)); };
  if (m !== 'GET' && req.headers['x-frota'] !== '1') throw new Err(403, 'Pedido recusado.'); // proteção contra pedidos de outros sites
  const b = m === 'GET' ? {} : await body(req);
  if (p[0] === 'entrar' && m === 'POST') {
    const login = String(b.login || '').trim().toLowerCase().slice(0, 60), pw = String(b.password || '').slice(0, 200);
    const ip = (PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress, k = ip + '|' + login;
    if (blocked(k, 8) || blocked(ip, 40)) throw new Err(429, 'Demasiadas tentativas. Espere 15 minutos.');
    fail(k); fail(ip); // conta antes de verificar, para que pedidos em paralelo não escapem ao limite
    const u = one('SELECT * FROM users WHERE login=? AND active=1', login), ok = await checkPw(pw, u?.hash || DUMMY);
    if (!u || !ok) throw new Err(401, 'Utilizador ou palavra-passe incorretos.');
    tries.delete(k); if (tries.has(ip)) tries.get(ip).n--;
    return send(pub(u), 200, { 'set-cookie': newSession(u.id) });
  }
  const me = userOf(req); if (!me) throw new Err(401, 'Inicie sessão.');
  if (p[0] === 'sair' && m === 'POST') { run('DELETE FROM sessions WHERE token=?', sha(tokenOf(req))); return send({}, 200, { 'set-cookie': cookie('', 0) }); }
  if (p[0] === 'eu' && m === 'GET') return send(pub(me));
  if (p[0] === 'password' && m === 'POST') {
    const n = String(b.nova || ''), k = 'pw|' + me.id; if (blocked(k, 8)) throw new Err(429, 'Demasiadas tentativas. Espere 15 minutos.');
    if (n.length < 10 || n.length > 200) bad('A nova palavra-passe precisa de pelo menos 10 caracteres.');
    fail(k); if (!await checkPw(String(b.atual || '').slice(0, 200), me.hash)) bad('A palavra-passe atual não está correta.');
    if (n === b.atual) bad('Escolha uma palavra-passe diferente da atual.');
    tries.delete(k); run('UPDATE users SET hash=?,must=0 WHERE id=?', await hashPw(n), me.id); run('DELETE FROM sessions WHERE user=?', me.id);
    return send({}, 200, { 'set-cookie': newSession(me.id) });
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
      let o = cleanLog(b.e || {});
      if (old) { const w = JSON.parse(old.data); if (w.t !== o.t) bad('O tipo de registo não pode mudar.');
        if (!own) { if (w.t !== 'loan' || w.backAt || !o.backAt) throw new Err(403, 'Só pode alterar os seus próprios registos.'); o = { ...w, backAt: o.backAt, backKm: o.backKm, note: o.note }; } } // qualquer condutor pode registar uma devolução
      tx(() => { checkKm(vid, id, o); if (old) run('UPDATE logs SET data=? WHERE id=?', JSON.stringify(o), id); else run('INSERT INTO logs VALUES(?,?,?,?,?)', id, vid, JSON.stringify(o), me.id, now()); audit(me, old ? 'editar registo' : 'criar registo', id, old?.data); });
      return send({});
    }
    if (m === 'DELETE') { if (!own) throw new Err(403, 'Só pode apagar os seus próprios registos.'); tx(() => { if (old) audit(me, 'apagar registo', id, old.data); run('DELETE FROM logs WHERE id=?', id); }); return send({}); }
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
    const url = new URL(req.url, 'http://x');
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
