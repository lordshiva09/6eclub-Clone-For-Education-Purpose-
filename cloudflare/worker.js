import { DurableObject } from 'cloudflare:workers';
import {
  cloneJson,
  sanitizeSharedState,
  prepareNextSnapshot
} from '../lib/state-pure.mjs';
import { createCaptchaService } from '../lib/captcha-core.mjs';
import seedPayload from '../netlify/seed-state.json';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const WS_BACKUP_POLL_MS = 15000;

function corsHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    ...extra
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders()
  });
}

function getSeedDefaults() {
  const src = seedPayload && seedPayload.shared ? seedPayload.shared : seedPayload;
  return cloneJson(src || {});
}

export class ClubStateDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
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
    });

    const sql = this.ctx.storage.sql;
    this.captchaService = createCaptchaService({
      countRateEvents(bucketKey, sinceTs) {
        const row = sql.exec(
          'SELECT COUNT(*) AS cnt FROM captcha_rate_limits WHERE bucket_key = ? AND ts >= ?',
          bucketKey,
          sinceTs
        ).toArray()[0];
        return Number(row ? row.cnt : 0);
      },
      recordRateEvent(bucketKey, ts) {
        sql.exec('INSERT INTO captcha_rate_limits (bucket_key, ts) VALUES (?, ?)', bucketKey, ts);
      },
      pruneExpired(nowTs) {
        sql.exec('DELETE FROM captcha_rate_limits WHERE ts < ?', nowTs - 120000);
        sql.exec('DELETE FROM captcha_challenges WHERE expires_at < ?', nowTs - 300000);
        sql.exec('DELETE FROM captcha_tokens WHERE expires_at < ?', nowTs - 300000);
      },
      insertChallenge({ id, clientKey, targetX, targetY, createdAt, expiresAt }) {
        sql.exec(
          'INSERT INTO captcha_challenges (id, client_key, target_x, target_y, created_at, expires_at, used) VALUES (?, ?, ?, ?, ?, ?, 0)',
          id,
          clientKey,
          targetX,
          targetY,
          createdAt,
          expiresAt
        );
      },
      getChallenge(id) {
        const row = sql.exec(
          'SELECT id, client_key AS clientKey, target_x AS targetX, target_y AS targetY, created_at AS createdAt, expires_at AS expiresAt, used FROM captcha_challenges WHERE id = ?',
          id
        ).toArray()[0];
        return row ? { ...row, used: Number(row.used || 0) } : null;
      },
      markChallengeUsed(id) {
        const row = sql.exec('SELECT used FROM captcha_challenges WHERE id = ?', id).toArray()[0];
        if (!row || Number(row.used || 0) !== 0) return false;
        sql.exec('UPDATE captcha_challenges SET used = 1 WHERE id = ? AND used = 0', id);
        return true;
      },
      insertToken({ token, clientKey, mode, createdAt, expiresAt }) {
        sql.exec(
          'INSERT INTO captcha_tokens (token, client_key, mode, created_at, expires_at, used) VALUES (?, ?, ?, ?, ?, 0)',
          token,
          clientKey,
          mode,
          createdAt,
          expiresAt
        );
      },
      consumeToken(token, mode, nowTs) {
        const row = sql.exec(
          'SELECT token, mode, expires_at AS expiresAt, used FROM captcha_tokens WHERE token = ?',
          token
        ).toArray()[0];
        if (!row || Number(row.used || 0) !== 0 || row.mode !== mode || Number(row.expiresAt) < nowTs) {
          return false;
        }
        sql.exec('UPDATE captcha_tokens SET used = 1 WHERE token = ? AND used = 0', token);
        return true;
      },
      getClientHistory(clientKey) {
        return sql.exec(
          'SELECT scene_index AS sceneIndex, shape_index AS shapeIndex, target_x AS targetX, target_y AS targetY FROM captcha_client_history WHERE client_key = ?',
          clientKey
        ).toArray()[0] || null;
      },
      saveClientHistory(clientKey, { sceneIndex, shapeIndex, targetX, targetY }) {
        sql.exec(
          'INSERT OR REPLACE INTO captcha_client_history (client_key, scene_index, shape_index, target_x, target_y, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          clientKey,
          sceneIndex,
          shapeIndex,
          targetX,
          targetY,
          Date.now()
        );
      }
    });
  }

  getSnapshot() {
    const defaults = getSeedDefaults();
    const row = this.ctx.storage.sql
      .exec('SELECT version, data, updated_at FROM shared_state WHERE id = ?', 'global')
      .toArray()[0];

    if (!row) {
      const now = new Date().toISOString();
      this.ctx.storage.sql.exec(
        'INSERT INTO shared_state (id, version, data, updated_at) VALUES (?, ?, ?, ?)',
        'global',
        1,
        JSON.stringify(defaults),
        now
      );
      return {
        version: 1,
        shared: defaults,
        updatedAt: now
      };
    }

    let dataStr = row.data;
    if (dataStr.includes('8102318421')) {
      dataStr = dataStr.replaceAll('8102318421', '7681367915');
      this.ctx.storage.sql.exec(
        'UPDATE shared_state SET data = ? WHERE id = ?',
        dataStr,
        'global'
      );
    }

    const parsed = JSON.parse(dataStr);
    const prevSchema = Number(parsed && parsed.ledgerSchemaVersion || 0);
    const prevSettledCount = Array.isArray(parsed && parsed.settledReportDates) ? parsed.settledReportDates.length : 0;
    const sanitized = sanitizeSharedState(parsed, defaults);
    let version = Number(row.version || 1);
    let updatedAt = row.updated_at || new Date().toISOString();

    if (prevSchema < Number(sanitized.ledgerSchemaVersion || 0) || (sanitized.settledReportDates || []).length > prevSettledCount) {
      version += 1;
      updatedAt = new Date().toISOString();
      this.ctx.storage.sql.exec(
        'UPDATE shared_state SET version = ?, data = ?, updated_at = ? WHERE id = ?',
        version,
        JSON.stringify(sanitized),
        updatedAt,
        'global'
      );
    }

    return {
      version,
      shared: sanitized,
      updatedAt
    };
  }

  broadcastState(snapshot, clientId) {
    const msg = JSON.stringify({
      type: 'state',
      version: snapshot.version,
      clientId: clientId || '',
      shared: snapshot.shared,
      updatedAt: snapshot.updatedAt
    });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch (_) {}
    }
  }

  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/api/ws') {
      const upgrade = request.headers.get('Upgrade') || '';
      if (upgrade.toLowerCase() !== 'websocket') {
        return jsonResponse(426, { ok: false, error: 'Expected WebSocket upgrade' });
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      const snap = this.getSnapshot();
      try {
        server.send(JSON.stringify({
          type: 'state',
          version: snap.version,
          clientId: '',
          shared: snap.shared,
          updatedAt: snap.updatedAt
        }));
      } catch (_) {}
      return new Response(null, { status: 101, webSocket: client });
    }

    if (p === '/api/health' && request.method === 'GET') {
      const snap = this.getSnapshot();
      return jsonResponse(200, {
        ok: true,
        engine: 'cloudflare-do-sqlite',
        syncMode: 'ws',
        wsPath: '/api/ws',
        pollIntervalMs: WS_BACKUP_POLL_MS,
        version: snap.version,
        clients: this.ctx.getWebSockets().length,
        updatedAt: snap.updatedAt
      });
    }

    if (p === '/api/state' && request.method === 'GET') {
      const snap = this.getSnapshot();
      const sinceVer = Number(url.searchParams.get('since') || 0);
      if (Number.isFinite(sinceVer) && sinceVer > 0 && snap.version <= sinceVer) {
        return jsonResponse(200, {
          ok: true,
          syncMode: 'ws',
          wsPath: '/api/ws',
          pollIntervalMs: WS_BACKUP_POLL_MS,
          unchanged: true,
          version: snap.version,
          updatedAt: snap.updatedAt
        });
      }
      return jsonResponse(200, {
        ok: true,
        syncMode: 'ws',
        wsPath: '/api/ws',
        pollIntervalMs: WS_BACKUP_POLL_MS,
        ...snap
      });
    }

    if (p === '/api/state' && (request.method === 'POST' || request.method === 'PUT')) {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
        return jsonResponse(413, { ok: false, error: 'Payload too large' });
      }
      let body;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch (_) {
        return jsonResponse(400, { ok: false, error: 'Invalid JSON body' });
      }
      if (!body || typeof body.shared !== 'object' || !body.shared) {
        return jsonResponse(400, { ok: false, error: 'Missing shared state object' });
      }

      const current = this.getSnapshot();
      const result = prepareNextSnapshot(current, body.shared, {
        reason: body.reason || 'manual',
        baseVersion: body.baseVersion,
        period: body.period
      });

      if (result.conflict) {
        return jsonResponse(409, {
          ok: false,
          conflict: true,
          syncMode: 'ws',
          wsPath: '/api/ws',
          pollIntervalMs: WS_BACKUP_POLL_MS,
          ...result.snapshot
        });
      }

      this.ctx.storage.sql.exec(
        'UPDATE shared_state SET version = ?, data = ?, updated_at = ? WHERE id = ?',
        result.snapshot.version,
        JSON.stringify(result.snapshot.shared),
        result.snapshot.updatedAt,
        'global'
      );

      this.broadcastState(result.snapshot, body.clientId || '');
      return jsonResponse(200, {
        ok: true,
        syncMode: 'ws',
        wsPath: '/api/ws',
        pollIntervalMs: WS_BACKUP_POLL_MS,
        ...result.snapshot
      });
    }

    if (p === '/api/reset' && request.method === 'POST') {
      const current = this.getSnapshot();
      const next = {
        version: current.version + 1,
        shared: getSeedDefaults(),
        updatedAt: new Date().toISOString()
      };
      this.ctx.storage.sql.exec(
        'UPDATE shared_state SET version = ?, data = ?, updated_at = ? WHERE id = ?',
        next.version,
        JSON.stringify(next.shared),
        next.updatedAt,
        'global'
      );
      this.broadcastState(next, 'server-reset');
      return jsonResponse(200, {
        ok: true,
        syncMode: 'ws',
        wsPath: '/api/ws',
        pollIntervalMs: WS_BACKUP_POLL_MS,
        ...next
      });
    }

    if (p === '/api/captcha/new' && request.method === 'POST') {
      const clientIp = request.headers.get('CF-Connecting-IP')
        || (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
        || 'cf-client';
      const out = await this.captchaService.issueChallenge(clientIp);
      return jsonResponse(out.status, out.body);
    }

    if (p === '/api/captcha/verify' && request.method === 'POST') {
      const clientIp = request.headers.get('CF-Connecting-IP')
        || (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
        || 'cf-client';
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
        return jsonResponse(413, { ok: false, error: 'Payload too large' });
      }
      let body;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch (_) {
        return jsonResponse(400, { ok: false, error: 'Invalid JSON body' });
      }
      const out = await this.captchaService.verifyChallenge(clientIp, body);
      return jsonResponse(out.status, out.body);
    }

    if (p === '/api/auth/complete' && request.method === 'POST') {
      const clientIp = request.headers.get('CF-Connecting-IP')
        || (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
        || 'cf-client';
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
        return jsonResponse(413, { ok: false, error: 'Payload too large' });
      }
      let body;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch (_) {
        return jsonResponse(400, { ok: false, error: 'Invalid JSON body' });
      }
      const out = await this.captchaService.redeemAuthToken(clientIp, body);
      return jsonResponse(out.status, out.body);
    }

    if (p === '/api/events' && request.method === 'GET') {
      return jsonResponse(200, {
        ok: true,
        sse: false,
        syncMode: 'ws',
        wsPath: '/api/ws',
        pollIntervalMs: WS_BACKUP_POLL_MS
      });
    }

    return jsonResponse(404, { ok: false, error: 'Unknown API endpoint' });
  }

  async webSocketMessage(ws, message) {
    if (message === 'ping') {
      try { ws.send('pong'); } catch (_) {}
    }
  }

  async webSocketClose() {}
  async webSocketError() {}
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const id = env.CLUB_DO.idFromName('global');
      const stub = env.CLUB_DO.get(id);
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
