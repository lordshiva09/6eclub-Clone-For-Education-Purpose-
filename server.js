'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  cloneJson,
  loadClubDataDefaults,
  sanitizeSharedState,
  prepareNextSnapshot
} = require('./lib/state-core');
const { createCaptchaService } = require('./lib/captcha-core.mjs');

const ROOT_DIR = __dirname;
const DB_DIR = path.join(ROOT_DIR, 'db');
const SQLITE_PATH = path.join(DB_DIR, 'club.db');
const JSON_FALLBACK_PATH = path.join(DB_DIR, 'shared-state.json');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

const BLOCKED_PREFIXES = ['/db/', '/extracted_raw/', '/lib/', '/netlify/', '/scripts/', '/dist/', '/node_modules/'];
const BLOCKED_FILES = new Set(['/server.js', '/package.json', '/package-lock.json', '/netlify.toml', '/.netlifyignore', '/.gitignore']);

function createStore(defaultShared) {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const nowIso = () => new Date().toISOString();

  // Prefer Node built-in SQLite (Node >= 22.5 / Node 24)
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(SQLITE_PATH);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS shared_state (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS captcha_challenges (
        id TEXT PRIMARY KEY,
        client_key TEXT NOT NULL,
        target_x INTEGER NOT NULL,
        target_y INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS captcha_tokens (
        token TEXT PRIMARY KEY,
        client_key TEXT NOT NULL,
        mode TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS captcha_rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bucket_key TEXT NOT NULL,
        ts INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_captcha_rl_bucket_ts ON captcha_rate_limits(bucket_key, ts);
      CREATE TABLE IF NOT EXISTS captcha_client_history (
        client_key TEXT PRIMARY KEY,
        scene_index INTEGER NOT NULL,
        shape_index INTEGER NOT NULL,
        target_x INTEGER NOT NULL,
        target_y INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const rlCountStmt = db.prepare('SELECT COUNT(*) AS cnt FROM captcha_rate_limits WHERE bucket_key = ? AND ts >= ?');
    const rlInsertStmt = db.prepare('INSERT INTO captcha_rate_limits (bucket_key, ts) VALUES (?, ?)');
    const rlPruneStmt = db.prepare('DELETE FROM captcha_rate_limits WHERE ts < ?');
    const chalInsertStmt = db.prepare('INSERT INTO captcha_challenges (id, client_key, target_x, target_y, created_at, expires_at, used) VALUES (?, ?, ?, ?, ?, ?, 0)');
    const chalGetStmt = db.prepare('SELECT id, client_key AS clientKey, target_x AS targetX, target_y AS targetY, created_at AS createdAt, expires_at AS expiresAt, used FROM captcha_challenges WHERE id = ?');
    const chalUseStmt = db.prepare('UPDATE captcha_challenges SET used = 1 WHERE id = ? AND used = 0');
    const chalPruneStmt = db.prepare('DELETE FROM captcha_challenges WHERE expires_at < ?');
    const tokInsertStmt = db.prepare('INSERT INTO captcha_tokens (token, client_key, mode, created_at, expires_at, used) VALUES (?, ?, ?, ?, ?, 0)');
    const tokConsumeStmt = db.prepare('UPDATE captcha_tokens SET used = 1 WHERE token = ? AND mode = ? AND used = 0 AND expires_at >= ?');
    const tokPruneStmt = db.prepare('DELETE FROM captcha_tokens WHERE expires_at < ?');
    const histGetStmt = db.prepare('SELECT scene_index AS sceneIndex, shape_index AS shapeIndex, target_x AS targetX, target_y AS targetY FROM captcha_client_history WHERE client_key = ?');
    const histSaveStmt = db.prepare('INSERT OR REPLACE INTO captcha_client_history (client_key, scene_index, shape_index, target_x, target_y, updated_at) VALUES (?, ?, ?, ?, ?, ?)');

    const captchaAdapter = {
      countRateEvents(bucketKey, sinceTs) {
        const row = rlCountStmt.get(bucketKey, sinceTs);
        return Number(row ? row.cnt : 0);
      },
      recordRateEvent(bucketKey, ts) {
        rlInsertStmt.run(bucketKey, ts);
      },
      pruneExpired(nowTs) {
        rlPruneStmt.run(nowTs - 120000);
        chalPruneStmt.run(nowTs - 300000);
        tokPruneStmt.run(nowTs - 300000);
      },
      insertChallenge({ id, clientKey, targetX, targetY, createdAt, expiresAt }) {
        chalInsertStmt.run(id, clientKey, targetX, targetY, createdAt, expiresAt);
      },
      getChallenge(id) {
        const row = chalGetStmt.get(id);
        return row ? { ...row, used: Number(row.used || 0) } : null;
      },
      markChallengeUsed(id) {
        const info = chalUseStmt.run(id);
        return Number(info && info.changes || 0) > 0;
      },
      insertToken({ token, clientKey, mode, createdAt, expiresAt }) {
        tokInsertStmt.run(token, clientKey, mode, createdAt, expiresAt);
      },
      consumeToken(token, mode, nowTs) {
        const info = tokConsumeStmt.run(token, mode, nowTs);
        return Number(info && info.changes || 0) > 0;
      },
      getClientHistory(clientKey) {
        return histGetStmt.get(clientKey) || null;
      },
      saveClientHistory(clientKey, { sceneIndex, shapeIndex, targetX, targetY }) {
        histSaveStmt.run(clientKey, sceneIndex, shapeIndex, targetX, targetY, Date.now());
      }
    };

    const selectStmt = db.prepare('SELECT version, data, updated_at FROM shared_state WHERE id = ?');
    const insertStmt = db.prepare('INSERT INTO shared_state (id, version, data, updated_at) VALUES (?, ?, ?, ?)');
    const updateStmt = db.prepare('UPDATE shared_state SET version = ?, data = ?, updated_at = ? WHERE id = ?');

    let row = selectStmt.get('global');
    if (!row) {
      let seedData = defaultShared;
      // Migrate JSON file state if it exists from an older runtime
      if (fs.existsSync(JSON_FALLBACK_PATH)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(JSON_FALLBACK_PATH, 'utf8'));
          if (parsed && parsed.shared) seedData = sanitizeSharedState(parsed.shared, defaultShared);
        } catch (_) {}
      }
      insertStmt.run('global', 1, JSON.stringify(seedData), nowIso());
      row = selectStmt.get('global');
    }

    const getSnapshot = () => {
      const r = selectStmt.get('global');
      const parsed = JSON.parse(r.data);
      const prevSchema = Number(parsed && parsed.ledgerSchemaVersion || 0);
      const prevSettledCount = Array.isArray(parsed && parsed.settledReportDates) ? parsed.settledReportDates.length : 0;
      const sanitized = sanitizeSharedState(parsed, defaultShared);
      let version = Number(r.version);
      let updatedAt = r.updated_at;
      if (prevSchema < Number(sanitized.ledgerSchemaVersion || 0) || (sanitized.settledReportDates || []).length > prevSettledCount) {
        version += 1;
        updatedAt = nowIso();
        updateStmt.run(version, JSON.stringify(sanitized), updatedAt, 'global');
      }
      return {
        version,
        shared: sanitized,
        updatedAt
      };
    };

    return {
      engine: 'sqlite',
      dbPath: SQLITE_PATH,
      captchaAdapter,
      getSnapshot,
      saveShared(incomingShared, opts = {}) {
        const current = getSnapshot();
        const result = prepareNextSnapshot(current, incomingShared, opts);
        if (result.conflict) return result;
        updateStmt.run(result.snapshot.version, JSON.stringify(result.snapshot.shared), result.snapshot.updatedAt, 'global');
        return result;
      },
      reset() {
        const current = getSnapshot();
        const nextVersion = current.version + 1;
        const ts = nowIso();
        const fresh = cloneJson(defaultShared);
        updateStmt.run(nextVersion, JSON.stringify(fresh), ts, 'global');
        return { version: nextVersion, shared: fresh, updatedAt: ts };
      },
      close() {
        db.close();
      }
    };
  } catch (err) {
    // Atomic JSON file fallback for Node 18/20 runtimes without node:sqlite
    const writeAtomic = (obj) => {
      const tmp = JSON_FALLBACK_PATH + '.tmp.' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
      fs.renameSync(tmp, JSON_FALLBACK_PATH);
    };
    if (!fs.existsSync(JSON_FALLBACK_PATH)) {
      writeAtomic({ version: 1, shared: cloneJson(defaultShared), updatedAt: nowIso() });
    }
    const getSnapshot = () => {
      const parsed = JSON.parse(fs.readFileSync(JSON_FALLBACK_PATH, 'utf8'));
      return {
        version: Number(parsed.version || 1),
        shared: sanitizeSharedState(parsed.shared, defaultShared),
        updatedAt: parsed.updatedAt || nowIso()
      };
    };
    const memChallenges = new Map();
    const memTokens = new Map();
    const memRates = new Map();
    const fallbackCaptchaAdapter = {
      countRateEvents(bucketKey, sinceTs) {
        const arr = (memRates.get(bucketKey) || []).filter((t) => t >= sinceTs);
        memRates.set(bucketKey, arr);
        return arr.length;
      },
      recordRateEvent(bucketKey, ts) {
        const arr = memRates.get(bucketKey) || [];
        arr.push(ts);
        memRates.set(bucketKey, arr);
      },
      pruneExpired(nowTs) {
        for (const [k, c] of memChallenges) {
          if (c.expiresAt < nowTs - 300000) memChallenges.delete(k);
        }
        for (const [k, t] of memTokens) {
          if (t.expiresAt < nowTs - 300000) memTokens.delete(k);
        }
      },
      insertChallenge(c) {
        memChallenges.set(c.id, { ...c, used: 0 });
      },
      getChallenge(id) {
        return memChallenges.get(id) || null;
      },
      markChallengeUsed(id) {
        const c = memChallenges.get(id);
        if (!c || c.used) return false;
        c.used = 1;
        return true;
      },
      insertToken(t) {
        memTokens.set(t.token, { ...t, used: 0 });
      },
      consumeToken(token, mode, nowTs) {
        const t = memTokens.get(token);
        if (!t || t.used || t.mode !== mode || t.expiresAt < nowTs) return false;
        t.used = 1;
        return true;
      }
    };

    return {
      engine: 'json-file (' + err.message + ')',
      dbPath: JSON_FALLBACK_PATH,
      captchaAdapter: fallbackCaptchaAdapter,
      getSnapshot,
      saveShared(incomingShared, opts = {}) {
        const current = getSnapshot();
        const result = prepareNextSnapshot(current, incomingShared, opts);
        if (result.conflict) return result;
        writeAtomic(result.snapshot);
        return result;
      },
      reset() {
        const current = getSnapshot();
        const next = {
          version: current.version + 1,
          shared: cloneJson(defaultShared),
          updatedAt: nowIso()
        };
        writeAtomic(next);
        return next;
      },
      close() {}
    };
  }
}

const defaultShared = loadClubDataDefaults(ROOT_DIR);
const store = createStore(defaultShared);
const captchaService = createCaptchaService(store.captchaAdapter);
const sseClients = new Set();

function getClientIp(req) {
  const raw = String(req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || '127.0.0.1');
  return raw.replace(/^::ffff:/, '');
}

function sendSsePayload(res, eventName, payload) {
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function broadcastState(snapshot, clientId) {
  const payload = {
    version: snapshot.version,
    clientId: clientId || '',
    shared: snapshot.shared,
    updatedAt: snapshot.updatedAt
  };
  for (const res of sseClients) {
    try {
      sendSsePayload(res, 'state', payload);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

function setCorsAndNoStore(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
}

function sendJson(res, status, obj) {
  setCorsAndNoStore(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (_) {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(req, res, urlPath) {
  let cleanPath = '/';
  try {
    cleanPath = decodeURIComponent(urlPath.split('?')[0] || '/');
  } catch (_) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  if (cleanPath === '/' || cleanPath === '') cleanPath = '/index.html';
  else if (/^\/admin\/?$/i.test(cleanPath)) cleanPath = '/admin.html';

  const lower = cleanPath.toLowerCase();
  if (
    lower.split('/').some((seg) => seg.startsWith('.')) ||
    BLOCKED_FILES.has(lower) ||
    BLOCKED_PREFIXES.some((prefix) => lower.startsWith(prefix))
  ) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let filePath = path.resolve(ROOT_DIR, '.' + cleanPath);
  if (!filePath.startsWith(ROOT_DIR + path.sep) && filePath !== path.join(ROOT_DIR, 'index.html')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback to index.html for routes without extension
    if (!path.extname(cleanPath)) {
      filePath = path.join(ROOT_DIR, 'index.html');
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheHeader = (ext === '.html' || ext === '.js' || ext === '.css')
    ? 'no-store, no-cache, must-revalidate'
    : 'public, max-age=604800';

  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': cacheHeader
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath.startsWith('/api/')) {
    if (req.method === 'OPTIONS') {
      setCorsAndNoStore(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (urlPath === '/api/health' && req.method === 'GET') {
      const snap = store.getSnapshot();
      sendJson(res, 200, {
        ok: true,
        engine: store.engine,
        syncMode: 'sse',
        version: snap.version,
        clients: sseClients.size,
        updatedAt: snap.updatedAt
      });
      return;
    }

    if (urlPath === '/api/state' && req.method === 'GET') {
      const snap = store.getSnapshot();
      const queryPart = (req.url || '').split('?')[1] || '';
      const sinceVer = Number(new URLSearchParams(queryPart).get('since') || 0);
      if (Number.isFinite(sinceVer) && sinceVer > 0 && snap.version <= sinceVer) {
        sendJson(res, 200, { ok: true, syncMode: 'sse', unchanged: true, version: snap.version, updatedAt: snap.updatedAt });
        return;
      }
      sendJson(res, 200, { ok: true, syncMode: 'sse', ...snap });
      return;
    }

    if (urlPath === '/api/state' && (req.method === 'POST' || req.method === 'PUT')) {
      try {
        const body = await readJsonBody(req);
        if (!body || typeof body.shared !== 'object' || !body.shared) {
          sendJson(res, 400, { ok: false, error: 'Missing shared state object' });
          return;
        }
        const result = store.saveShared(body.shared, {
          reason: body.reason || 'manual',
          baseVersion: body.baseVersion,
          period: body.period
        });
        if (result.conflict) {
          sendJson(res, 409, { ok: false, conflict: true, ...result.snapshot });
          return;
        }
        broadcastState(result.snapshot, body.clientId || '');
        sendJson(res, 200, { ok: true, ...result.snapshot });
      } catch (err) {
        sendJson(res, err.statusCode || 500, { ok: false, error: err.message });
      }
      return;
    }

    if (urlPath === '/api/reset' && req.method === 'POST') {
      const snap = store.reset();
      broadcastState(snap, 'server-reset');
      sendJson(res, 200, { ok: true, ...snap });
      return;
    }

    if (urlPath === '/api/captcha/new' && req.method === 'POST') {
      try {
        const out = await captchaService.issueChallenge(getClientIp(req));
        if (out.status === 429 && out.body?.retryAfterSec) {
          res.setHeader('Retry-After', String(out.body.retryAfterSec));
        }
        sendJson(res, out.status, out.body);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message || 'CAPTCHA error' });
      }
      return;
    }

    if (urlPath === '/api/captcha/verify' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const out = await captchaService.verifyChallenge(getClientIp(req), body);
        if (out.status === 429 && out.body?.retryAfterSec) {
          res.setHeader('Retry-After', String(out.body.retryAfterSec));
        }
        sendJson(res, out.status, out.body);
      } catch (err) {
        sendJson(res, err.statusCode || 500, { ok: false, error: err.message || 'Verification failed' });
      }
      return;
    }

    if (urlPath === '/api/auth/complete' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const out = await captchaService.redeemAuthToken(getClientIp(req), body);
        if (out.status === 429 && out.body?.retryAfterSec) {
          res.setHeader('Retry-After', String(out.body.retryAfterSec));
        }
        sendJson(res, out.status, out.body);
      } catch (err) {
        sendJson(res, err.statusCode || 500, { ok: false, error: err.message || 'Auth token verification failed' });
      }
      return;
    }

    if (urlPath === '/api/events' && req.method === 'GET') {
      setCorsAndNoStore(res);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(': connected\n\n');
      sseClients.add(res);
      sendSsePayload(res, 'state', { ...store.getSnapshot(), clientId: '' });

      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Unknown API endpoint' });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  serveStaticFile(req, res, req.url || '/');
});

const keepAliveTimer = setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      sseClients.delete(res);
    }
  }
}, 25000);
keepAliveTimer.unref();

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const info of nets[name] || []) {
      if (info && info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

server.listen(PORT, HOST, () => {
  const snap = store.getSnapshot();
  console.log(`\n6E.CLUB Server running (${store.engine})`);
  console.log(`Database : ${store.dbPath} (version ${snap.version})`);
  console.log(`Local    : http://127.0.0.1:${PORT}`);
  for (const lan of getLanUrls(PORT)) {
    console.log(`Mobile   : ${lan}`);
  }
  console.log('');
});

function shutdown() {
  clearInterval(keepAliveTimer);
  for (const res of sseClients) {
    try { res.end(); } catch (_) {}
  }
  sseClients.clear();
  server.close(() => {
    try { store.close(); } catch (_) {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
