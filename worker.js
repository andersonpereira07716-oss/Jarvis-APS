const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const BASE_DIR = __dirname;
const ENV_PATH = path.join(BASE_DIR, '.env');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function loadEnvKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  if (!fs.existsSync(ENV_PATH)) return '';
  const content = fs.readFileSync(ENV_PATH, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    if (key === 'GEMINI_API_KEY') return val;
  }
  return '';
}

function saveEnvKey(newKey) {
  const clean = String(newKey || '').trim().replace(/^["']|["']$/g, '');
  fs.writeFileSync(ENV_PATH, `GEMINI_API_KEY=${clean}\n`, 'utf8');
  try {
    fs.chmodSync(ENV_PATH, 0o600);
  } catch {}
}

function runTermuxCmd(args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(args[0], args.slice(1), { timeout: timeoutMs, maxBuffer: 1024 * 512 }, (err, stdout, stderr) => {
      const out = String(stdout || '').trim();
      const errOut = String(stderr || '').trim();
      if (out.includes('not yet available on Google Play')) {
        resolve({ ok: false, error: 'Termux:API indisponível na Play Store' });
        return;
      }
      if (err) {
        if (err.code === 'ENOENT') {
          resolve({ ok: false, error: 'Comando Termux não encontrado' });
        } else {
          resolve({ ok: false, error: err.message || errOut || 'Falha ao executar comando Termux' });
        }
        return;
      }
      resolve({ ok: true, stdout: out, stderr: errOut });
    });
  });
}

async function callGemini(apiKey, promptText, history, mode) {
  const cleanPrompt = String(promptText || '').trim().slice(0, 3000);
  const modeInstructions = {
    pessoal: 'Você é o JARVIS APS no modo Pessoal: direto, prático, útil e objetivo no dia a dia.',
    android: 'Você é o JARVIS APS no modo Android Ops: técnico, rápido e focado em automação, comandos e produtividade mobile.',
    comercial: 'Você é o JARVIS APS no modo Atendimento/Comercial: cordial, claro, persuasivo e pronto para enviar no WhatsApp e fechar negócios.'
  }[mode] || 'Você é o JARVIS APS, um assistente direto e útil.';

  const contents = [];
  if (Array.isArray(history)) {
    for (const item of history.slice(-10)) {
      if (!item || typeof item !== 'object') continue;
      const role = item.role === 'user' ? 'user' : 'model';
      const text = String(item.text || '').trim().slice(0, 1500);
      if (text) {
        contents.push({ role, parts: [{ text }] });
      }
    }
  }
  contents.push({ role: 'user', parts: [{ text: cleanPrompt }] });

  const payload = {
    system_instruction: {
      parts: [
        {
          text: `${modeInstructions} Responda em português do Brasil em até 2 ou 3 frases curtas, em texto puro, sem asteriscos ou marcações.`
        }
      ]
    },
    contents
  };

  let lastError = null;
  for (const modelName of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);

      const rawText = await res.text();
      if (!res.ok) {
        const errObj = new Error(`Falha na API (${res.status}): ${rawText.slice(0, 180)}`);
        errObj.statusCode = res.status;
        lastError = errObj;
        if (res.status === 404 && modelName !== 'gemini-3.8-flash') {
          continue;
        }
        throw errObj;
      }

      const data = JSON.parse(rawText);
      const reply = (
        data?.candidates?.[0]?.content?.parts?.[0]?.text || ''
      ).replace(/[*#`]/g, '').trim();

      return reply || 'Sem resposta.';
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (err.statusCode === 404 && modelName !== 'gemini-3.8-flash') {
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error('Sem resposta da IA.');
}

function setSecurityHeaders(res, reqOrigin = '') {
  const allowOrigin = reqOrigin && /^https?:\/\//i.test(reqOrigin) ? reqOrigin : '*';
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self' https://generativelanguage.googleapis.com https://wa.me https://www.google.com https://youtube.com https://github.com; " +
    "img-src 'self' data: blob:; " +
    "media-src 'self' blob:; " +
    "style-src 'self' 'unsafe-inline'; " +
    "script-src 'self' 'unsafe-inline'"
  );
}

function sendJson(res, code, payload, reqOrigin = '') {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  setSecurityHeaders(res, req.headers.origin || '');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 262144) {
        reject(Object.assign(new Error('Requisição muito grande'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, reqPath) {
  const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(BASE_DIR, cleanRel);
  if (!resolved.startsWith(BASE_DIR + path.sep) && resolved !== BASE_DIR) {
    sendJson(res, 403, { ok: false, error: 'Acesso negado' });
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendJson(res, 404, { ok: false, error: 'Arquivo não encontrado' });
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(resolved);
  setSecurityHeaders(res, req.headers.origin || '');
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': content.length
  });
  res.end(content);
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const pathname = parsedUrl.pathname;

  if (req.method === 'OPTIONS') {
    setSecurityHeaders(res, req.headers.origin || '');
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET') {
    if (pathname === '/favicon.ico') {
      setSecurityHeaders(res, req.headers.origin || '');
      res.writeHead(204);
      res.end();
      return;
    }
    if (pathname === '/api/status' || pathname === '/api/health') {
      const key = loadEnvKey();
      sendJson(res, 200, {
        ok: true,
        runtime: 'node-worker',
        has_key: Boolean(key),
        models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash']
      });
      return;
    }
    if (pathname === '/api/device/battery') {
      const out = await runTermuxCmd(['termux-battery-status']);
      sendJson(res, out.ok ? 200 : 400, out);
      return;
    }
    if (pathname === '/api/device/clipboard') {
      const out = await runTermuxCmd(['termux-clipboard-get']);
      sendJson(res, out.ok ? 200 : 400, out);
      return;
    }
    serveStaticFile(res, pathname);
    return;
  }

  if (req.method === 'POST') {
    let data;
    try {
      data = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message || 'Requisição inválida' });
      return;
    }

    if (pathname === '/api/key') {
      saveEnvKey(data.key || '');
      sendJson(res, 200, { ok: true, has_key: Boolean(loadEnvKey()) });
      return;
    }

    if (pathname === '/api/chat') {
      const msg = String(data.message || '').trim();
      if (!msg) {
        sendJson(res, 400, { ok: false, error: 'Mensagem vazia.' });
        return;
      }
      const apiKey = loadEnvKey();
      if (!apiKey) {
        sendJson(res, 400, { ok: false, error: 'Configure sua chave Gemini em Key para usar a IA.' });
        return;
      }
      try {
        const reply = await callGemini(apiKey, msg, data.history || [], data.mode || 'pessoal');
        sendJson(res, 200, { ok: true, reply });
      } catch (err) {
        const code = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
        sendJson(res, code, { ok: false, error: err.message || 'Erro interno no worker.' });
      }
      return;
    }

    if (pathname === '/api/device/notify') {
      const title = String(data.title || 'JARVIS APS').trim().slice(0, 80);
      const content = String(data.content || 'Alerta disparado').trim().slice(0, 240);
      const out = await runTermuxCmd(['termux-notification', '-t', title, '-c', content]);
      sendJson(res, out.ok ? 200 : 400, out);
      return;
    }

    if (pathname === '/api/device/torch') {
      const state = data.on ? 'on' : 'off';
      const out = await runTermuxCmd(['termux-torch', state]);
      sendJson(res, out.ok ? 200 : 400, out);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Rota não encontrada' });
    return;
  }

  sendJson(res, 405, { ok: false, error: 'Método não permitido' });
});

server.listen(PORT, HOST, () => {
  console.log(`JARVIS APS worker rodando em http://${HOST}:${PORT}`);
});
