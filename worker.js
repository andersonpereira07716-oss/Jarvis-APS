const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const BASE_DIR = __dirname;
const ENV_PATH = path.join(BASE_DIR, '.env');
const IS_CLOUD = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.NODE_ENV === 'production');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function getApiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  if (!fs.existsSync(ENV_PATH)) return '';
  for (const raw of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    if (line.slice(0, i).trim() === 'GEMINI_API_KEY') {
      return line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

function setHeaders(res, origin = '') {
  res.setHeader('Access-Control-Allow-Origin', origin && /^https?:\/\//i.test(origin) ? origin : '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendJson(res, code, data, origin = '') {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  setHeaders(res, origin);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 262144) {
        reject(Object.assign(new Error('Payload grande demais'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      parts.push(c);
    });
    req.on('end', () => {
      const txt = Buffer.concat(parts).toString('utf8').trim();
      if (!txt) return resolve({});
      try { resolve(JSON.parse(txt)); } catch { reject(Object.assign(new Error('JSON inválido'), { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function runTermux(args) {
  if (IS_CLOUD) return Promise.resolve({ ok: false, error: 'Disponível apenas no Android/Termux local' });
  return new Promise((resolve) => {
    execFile(args[0], args.slice(1), { timeout: 6000 }, (err, stdout) => {
      if (err) return resolve({ ok: false, error: err.message || 'Falha no comando Termux' });
      resolve({ ok: true, stdout: String(stdout || '').trim() });
    });
  });
}

async function askGemini(apiKey, message, history = [], mode = 'pessoal') {
  const sys = {
    pessoal: 'Você é o JARVIS APS no modo Pessoal: direto, prático e objetivo.',
    android: 'Você é o JARVIS APS no modo Android Ops: técnico e focado em automação.',
    comercial: 'Você é o JARVIS APS no modo Comercial: claro, cordial e pronto para vendas.'
  }[mode] || 'Você é o JARVIS APS.';

  const contents = [];
  if (Array.isArray(history)) {
    for (const h of history.slice(-10)) {
      if (h && typeof h.text === 'string' && h.text.trim()) {
        contents.push({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text.trim().slice(0, 1500) }] });
      }
    }
  }
  contents.push({ role: 'user', parts: [{ text: String(message).trim().slice(0, 3000) }] });

  const body = JSON.stringify({
    system_instruction: { parts: [{ text: `${sys} Nunca sugira agendar varreduras, reuniões ou demonstrações; responda apenas com ações técnicas diretas. Responda em português do Brasil em até 3 frases curtas, em texto puro.` }] },
    contents
  });

  for (const model of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 25000);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
      clearTimeout(t);
      const raw = await r.text();
      if (!r.ok) {
        if (r.status === 404 && model === 'gemini-3.5-flash-lite') continue;
        throw Object.assign(new Error(`Gemini ${r.status}: ${raw.slice(0, 160)}`), { statusCode: r.status });
      }
      const j = JSON.parse(raw);
      return (j?.candidates?.[0]?.content?.parts?.[0]?.text || '').replace(/[*#`]/g, '').trim() || 'Sem resposta.';
    } catch (e) {
      clearTimeout(t);
      if (e.statusCode === 404 && model === 'gemini-3.5-flash-lite') continue;
      throw e;
    }
  }
}

async function askSamaritano(apiKey, message, history = [], mode = 'pessoal') {
  const ctx = {
    pessoal: 'Foco em análise de exposição pessoal/contas e checklist de hardening.',
    android: 'Foco em superfície de ataque em Android/Termux, rede local, portas e permissões.',
    comercial: 'Foco técnico em segurança e operação web/API, sem tom comercial ou oferta de venda. Foco em auditoria ofensiva de aplicações web, APIs, headers e autenticação.'
  }[mode] || 'Foco em auditoria ofensiva autorizada e análise de vulnerabilidades.';

  const contents = [];
  if (Array.isArray(history)) {
    for (const h of history.slice(-10)) {
      if (h && typeof h.text === 'string' && h.text.trim()) {
        contents.push({ role: h.role === 'user' ? 'user' : 'model', parts: [{ text: h.text.trim().slice(0, 1500) }] });
      }
    }
  }
  contents.push({ role: 'user', parts: [{ text: String(message).trim().slice(0, 3000) }] });

  const sysPrompt = `Você é o SAMARITANO, IA de ataque e auditoria ofensiva (Red Team) do ecossistema APS. Atue apenas em cenários de teste autorizado, laboratório próprio ou defesa ofensiva para identificar falhas antes de serem exploradas. ${ctx} Seja direto, técnico e prático. Responda em português do Brasil em até 4 frases curtas, em texto puro.`;

  const body = JSON.stringify({
    system_instruction: { parts: [{ text: sysPrompt }] },
    contents
  });

  for (const model of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 25000);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal });
      clearTimeout(t);
      const raw = await r.text();
      if (!r.ok) {
        if (r.status === 404 && model === 'gemini-3.5-flash-lite') continue;
        throw Object.assign(new Error(`Gemini ${r.status}: ${raw.slice(0, 160)}`), { statusCode: r.status });
      }
      const j = JSON.parse(raw);
      return (j?.candidates?.[0]?.content?.parts?.[0]?.text || '').replace(/[*#`]/g, '').trim() || 'Sem resposta.';
    } catch (e) {
      clearTimeout(t);
      if (e.statusCode === 404 && model === 'gemini-3.5-flash-lite') continue;
      throw e;
    }
  }
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost:' + PORT}`);
  const p = url.pathname;

  if (req.method === 'OPTIONS') {
    setHeaders(res, origin);
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'GET') {
    if (p === '/favicon.ico') { setHeaders(res, origin); res.writeHead(204); return res.end(); }
    if (p === '/api/health' || p === '/api/status') {
      return sendJson(res, 200, { ok: true, cloud: IS_CLOUD, has_key: Boolean(getApiKey()) }, origin);
    }
    if (p === '/api/device/battery') {
      const out = await runTermux(['termux-battery-status']);
      return sendJson(res, out.ok ? 200 : 400, out, origin);
    }
    if (p === '/api/device/clipboard') {
      const out = await runTermux(['termux-clipboard-get']);
      return sendJson(res, out.ok ? 200 : 400, out, origin);
    }
    const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const file = path.resolve(BASE_DIR, rel);
    if (!file.startsWith(BASE_DIR + path.sep) && file !== BASE_DIR) return sendJson(res, 403, { ok: false, error: 'Proibido' }, origin);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return sendJson(res, 404, { ok: false, error: 'Não encontrado' }, origin);
    const buf = fs.readFileSync(file);
    setHeaders(res, origin);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': buf.length });
    return res.end(buf);
  }

  if (req.method === 'POST') {
    let data;
    try { data = await readBody(req); } catch (e) { return sendJson(res, e.statusCode || 400, { ok: false, error: e.message }, origin); }

    if (p === '/api/key') {
      if (IS_CLOUD) return sendJson(res, 403, { ok: false, error: 'Configure GEMINI_API_KEY no Render' }, origin);
      const clean = String(data.key || '').trim().replace(/^["']|["']$/g, '');
      fs.writeFileSync(ENV_PATH, `GEMINI_API_KEY=${clean}\n`, 'utf8');
      return sendJson(res, 200, { ok: true, has_key: Boolean(clean) }, origin);
    }

    if (p === '/api/samaritano') {
      const msg = String(data.message || '').trim();
      if (!msg) return sendJson(res, 400, { ok: false, error: 'Mensagem vazia' }, origin);
      const key = getApiKey();
      if (!key) return sendJson(res, 400, { ok: false, error: 'GEMINI_API_KEY ausente no servidor' }, origin);
      try {
        const reply = await askSamaritano(key, msg, data.history, data.mode);
        return sendJson(res, 200, { ok: true, agent: 'samaritano', reply }, origin);
      } catch (e) {
        return sendJson(res, e.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500, { ok: false, error: e.message }, origin);
      }
    }

    if (p === '/api/chat') {
      const msg = String(data.message || '').trim();
      if (!msg) return sendJson(res, 400, { ok: false, error: 'Mensagem vazia' }, origin);
      const key = getApiKey();
      if (!key) return sendJson(res, 400, { ok: false, error: 'GEMINI_API_KEY ausente no servidor' }, origin);
      try {
        const reply = await askGemini(key, msg, data.history, data.mode);
        return sendJson(res, 200, { ok: true, reply }, origin);
      } catch (e) {
        return sendJson(res, e.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500, { ok: false, error: e.message }, origin);
      }
    }

    if (p === '/api/device/notify') {
      const out = await runTermux(['termux-notification', '-t', String(data.title || 'JARVIS APS').slice(0, 80), '-c', String(data.content || 'Alerta').slice(0, 240)]);
      return sendJson(res, out.ok ? 200 : 400, out, origin);
    }

    if (p === '/api/device/torch') {
      const out = await runTermux(['termux-torch', data.on ? 'on' : 'off']);
      return sendJson(res, out.ok ? 200 : 400, out, origin);
    }

    return sendJson(res, 404, { ok: false, error: 'Rota não encontrada' }, origin);
  }

  return sendJson(res, 405, { ok: false, error: 'Método não permitido' }, origin);
});

server.listen(PORT, HOST, () => {
  console.log(`JARVIS APS worker ativo em ${HOST}:${PORT}`);
});
