/**
 * Shared Pure-JS Slider Puzzle CAPTCHA Engine (ESM)
 * Compatible with Node 20+ (node:sqlite / require / import) and Cloudflare Workers (Durable Objects).
 * Uses real scenic photos with randomized jigsaw shapes and guaranteed per-attempt variation.
 * Never exposes targetX to clients.
 */

import { PHOTO_WIDTH, PHOTO_HEIGHT, CAPTCHA_PHOTOS_B64 } from './captcha-photos.mjs';

export const CAPTCHA_CONFIG = {
  BG_WIDTH: PHOTO_WIDTH,   // 300
  BG_HEIGHT: PHOTO_HEIGHT, // 165
  BODY_SIZE: 44,
  TAB_MARGIN: 11,
  PIECE_WIDTH: 66,         // BODY_SIZE + TAB_MARGIN * 2
  PIECE_HEIGHT: 66,        // BODY_SIZE + TAB_MARGIN * 2
  START_X: 2,              // Left body edge starts at 2 + 11 = 13px from left border
  MIN_TARGET_X: 112,
  MAX_TARGET_X: 222,       // BG_WIDTH - PIECE_WIDTH - 12
  MIN_TARGET_Y: 14,
  MAX_TARGET_Y: 88,        // BG_HEIGHT - PIECE_HEIGHT - 11
  TOLERANCE_X: 6,
  CHALLENGE_TTL_MS: 120 * 1000,
  TOKEN_TTL_MS: 90 * 1000,
  RATE_WINDOW_MS: 60 * 1000,
  RATE_LIMITS: {
    new: 25,
    verify: 25,
    complete: 20
  }
};

// Randomized jigsaw edge patterns: 0 = flat, +1 = outward tab, -1 = inward notch
const PUZZLE_PATTERNS = [
  { top: 0, right: -1, bottom: -1, left: 0 },   // Classic corner notches (bottom/right inward)
  { top: 1, right: -1, bottom: 0, left: -1 },   // Top tab + side notches
  { top: 0, right: 1, bottom: -1, left: 0 },    // Right tab + bottom notch
  { top: -1, right: 1, bottom: 0, left: -1 },   // Top/left notches + right tab
  { top: 1, right: 0, bottom: -1, left: 0 },    // Top tab + bottom notch
  { top: -1, right: -1, bottom: 1, left: 0 }    // Top/right notches + bottom tab
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUint32BE(buf, offset, value) {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function makePngChunk(typeStr, data) {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeUint32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function adler32(bytes) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function deflateStoredFallback(raw) {
  const chunks = [new Uint8Array([0x78, 0x01])];
  let offset = 0;
  while (offset < raw.length || offset === 0) {
    const len = Math.min(65535, raw.length - offset);
    const isLast = offset + len >= raw.length ? 1 : 0;
    const hdr = new Uint8Array(5);
    hdr[0] = isLast;
    hdr[1] = len & 0xff;
    hdr[2] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    hdr[3] = nlen & 0xff;
    hdr[4] = (nlen >>> 8) & 0xff;
    chunks.push(hdr);
    if (len > 0) chunks.push(raw.subarray(offset, offset + len));
    offset += len;
    if (raw.length === 0) break;
  }
  const adler = new Uint8Array(4);
  writeUint32BE(adler, 0, adler32(raw));
  chunks.push(adler);
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

async function runWebStream(kind, format, inputBytes) {
  const StreamCtor = kind === 'compress' ? globalThis.CompressionStream : globalThis.DecompressionStream;
  const stream = new StreamCtor(format);
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(inputBytes).then(() => writer.close());
  const reader = stream.readable.getReader();
  const parts = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.length) {
      parts.push(value);
      total += value.length;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

async function compressDeflateZlib(rawBytes) {
  if (typeof globalThis.CompressionStream === 'function') {
    return runWebStream('compress', 'deflate', rawBytes);
  }
  return deflateStoredFallback(rawBytes);
}

async function decompressDeflateZlib(compressedBytes) {
  if (typeof globalThis.DecompressionStream === 'function') {
    return runWebStream('decompress', 'deflate', compressedBytes);
  }
  throw new Error('DecompressionStream is required to decode photo assets');
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function uint8ToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    out += B64_CHARS[b0 >> 2];
    out += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < len ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < len ? B64_CHARS[b2 & 63] : '=';
  }
  return out;
}

function base64ToUint8(b64) {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encodeRgbaToPngDataUrl(rgba, width, height) {
  const rowBytes = width * 4;
  const raw = new Uint8Array((rowBytes + 1) * height);

  for (let y = 0; y < height; y++) {
    const srcOff = y * rowBytes;
    const dstOff = y * (rowBytes + 1);
    raw[dstOff] = 1; // PNG Sub filter
    for (let x = 0; x < rowBytes; x++) {
      const cur = rgba[srcOff + x];
      const left = x >= 4 ? rgba[srcOff + x - 4] : 0;
      raw[dstOff + 1 + x] = (cur - left) & 0xff;
    }
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const compressed = await compressDeflateZlib(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let p = 0;
  png.set(sig, p); p += sig.length;
  png.set(ihdrChunk, p); p += ihdrChunk.length;
  png.set(idatChunk, p); p += idatChunk.length;
  png.set(iendChunk, p);

  return 'data:image/png;base64,' + uint8ToBase64(png);
}

function randomBytes(n) {
  const buf = new Uint8Array(n);
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < n; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return buf;
}

export function randomHex(byteLen = 16) {
  const b = randomBytes(byteLen);
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

function cryptoRandomInt(minInclusive, maxInclusive) {
  const span = maxInclusive - minInclusive + 1;
  if (span <= 1) return minInclusive;
  const maxUnbiased = Math.floor(0x100000000 / span) * span;
  const buf = new Uint32Array(1);
  while (true) {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(buf);
    } else {
      buf[0] = (Math.random() * 0x100000000) >>> 0;
    }
    if (buf[0] < maxUnbiased) return minInclusive + (buf[0] % span);
  }
}

function clampByte(v) {
  return v < 0 ? 0 : (v > 255 ? 255 : (v | 0));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

async function decodePhotoToRgba(sceneIndex, flipX) {
  const { BG_WIDTH, BG_HEIGHT } = CAPTCHA_CONFIG;
  const b64 = CAPTCHA_PHOTOS_B64[sceneIndex % CAPTCHA_PHOTOS_B64.length];
  const compressed = base64ToUint8(b64);
  const filt = await decompressDeflateZlib(compressed);

  const rowRgb = BG_WIDTH * 3;
  const rgba = new Uint8Array(BG_WIDTH * BG_HEIGHT * 4);
  const rowBuf = new Uint8Array(rowRgb);

  for (let y = 0; y < BG_HEIGHT; y++) {
    const srcOff = y * rowRgb;
    for (let i = 0; i < rowRgb; i++) {
      const left = i >= 3 ? rowBuf[i - 3] : 0;
      rowBuf[i] = (filt[srcOff + i] + left) & 0xff;
    }
    const rowOut = y * BG_WIDTH * 4;
    if (flipX) {
      for (let x = 0; x < BG_WIDTH; x++) {
        const si = (BG_WIDTH - 1 - x) * 3;
        const di = rowOut + x * 4;
        rgba[di] = rowBuf[si];
        rgba[di + 1] = rowBuf[si + 1];
        rgba[di + 2] = rowBuf[si + 2];
        rgba[di + 3] = 255;
      }
    } else {
      for (let x = 0; x < BG_WIDTH; x++) {
        const si = x * 3;
        const di = rowOut + x * 4;
        rgba[di] = rowBuf[si];
        rgba[di + 1] = rowBuf[si + 1];
        rgba[di + 2] = rowBuf[si + 2];
        rgba[di + 3] = 255;
      }
    }
  }
  return rgba;
}

/**
 * Signed distance for any 4-edge jigsaw pattern inside [0..PIECE_WIDTH) x [0..PIECE_HEIGHT).
 * Pattern edges: 0 = straight, +1 = outward circular tab, -1 = inward circular notch.
 */
function jigsawSignedDistance(lx, ly, pattern) {
  const { BODY_SIZE, TAB_MARGIN } = CAPTCHA_CONFIG;
  const bx0 = TAB_MARGIN;
  const bx1 = TAB_MARGIN + BODY_SIZE;
  const by0 = TAB_MARGIN;
  const by1 = TAB_MARGIN + BODY_SIZE;
  const midX = bx0 + BODY_SIZE * 0.5;
  const midY = by0 + BODY_SIZE * 0.5;

  const dx = Math.max(bx0 - lx, 0, lx - bx1);
  const dy = Math.max(by0 - ly, 0, ly - by1);
  let d = (dx === 0 && dy === 0)
    ? Math.max(bx0 - lx, lx - bx1, by0 - ly, ly - by1)
    : Math.hypot(dx, dy);

  const r = 8.8;
  const offset = 1.6;

  if (pattern.top !== 0) {
    const cy = pattern.top > 0 ? by0 - offset : by0 + offset;
    const cSdf = Math.hypot(lx - midX, ly - cy) - r;
    d = pattern.top > 0 ? Math.min(d, cSdf) : Math.max(d, -cSdf);
  }
  if (pattern.right !== 0) {
    const cx = pattern.right > 0 ? bx1 + offset : bx1 - offset;
    const cSdf = Math.hypot(lx - cx, ly - midY) - r;
    d = pattern.right > 0 ? Math.min(d, cSdf) : Math.max(d, -cSdf);
  }
  if (pattern.bottom !== 0) {
    const cy = pattern.bottom > 0 ? by1 + offset : by1 - offset;
    const cSdf = Math.hypot(lx - midX, ly - cy) - r;
    d = pattern.bottom > 0 ? Math.min(d, cSdf) : Math.max(d, -cSdf);
  }
  if (pattern.left !== 0) {
    const cx = pattern.left > 0 ? bx0 - offset : bx0 + offset;
    const cSdf = Math.hypot(lx - cx, ly - midY) - r;
    d = pattern.left > 0 ? Math.min(d, cSdf) : Math.max(d, -cSdf);
  }

  return d;
}

function buildPuzzleImages(bgRgba, targetX, targetY, pattern) {
  const { BG_WIDTH, BG_HEIGHT, PIECE_WIDTH, PIECE_HEIGHT } = CAPTCHA_CONFIG;
  const pieceRgba = new Uint8Array(PIECE_WIDTH * PIECE_HEIGHT * 4);

  for (let ly = 0; ly < PIECE_HEIGHT; ly++) {
    const gy = targetY + ly;
    for (let lx = 0; lx < PIECE_WIDTH; lx++) {
      const px = targetX + lx;
      const pIdx = (ly * PIECE_WIDTH + lx) * 4;
      if (px < 0 || px >= BG_WIDTH || gy < 0 || gy >= BG_HEIGHT) continue;

      const bgIdx = (gy * BG_WIDTH + px) * 4;
      const srcR = bgRgba[bgIdx];
      const srcG = bgRgba[bgIdx + 1];
      const srcB = bgRgba[bgIdx + 2];
      const sdf = jigsawSignedDistance(lx, ly, pattern);

      // 1. Floating puzzle piece (crisp white outline + subtle outer glow shadow)
      if (sdf <= 0.4) {
        let r = Math.min(255, srcR * 1.04 + 4);
        let g = Math.min(255, srcG * 1.04 + 4);
        let b = Math.min(255, srcB * 1.04 + 4);

        if (sdf >= -1.45) {
          const edgeMix = sdf <= -0.2 ? 0.94 : smoothstep(1 - (sdf + 0.2) / 0.65) * 0.94;
          r = lerp(r, 255, edgeMix);
          g = lerp(g, 255, edgeMix);
          b = lerp(b, 255, edgeMix);
        }
        const alpha = sdf <= -0.3 ? 255 : clampByte(255 * smoothstep(1 - (sdf + 0.3) / 0.75));
        pieceRgba[pIdx] = clampByte(r);
        pieceRgba[pIdx + 1] = clampByte(g);
        pieceRgba[pIdx + 2] = clampByte(b);
        pieceRgba[pIdx + 3] = alpha;
      } else if (sdf <= 2.6) {
        // Subtle glowing white-tinted halo + shadow around floating piece like reference screenshot
        const halo = 1 - (sdf - 0.4) / 2.2;
        pieceRgba[pIdx] = 225;
        pieceRgba[pIdx + 1] = 236;
        pieceRgba[pIdx + 2] = 250;
        pieceRgba[pIdx + 3] = clampByte(halo * 115);
      }

      // 2. Cutout hole on background image (translucent charcoal mask + thin crisp white outline)
      if (sdf <= 0.7) {
        const innerDepth = smoothstep(Math.min(1, -sdf / 6));
        const darkFactor = 0.46 - innerDepth * 0.04;
        let hr = srcR * darkFactor + 18 * (1 - innerDepth * 0.4);
        let hg = srcG * darkFactor + 18 * (1 - innerDepth * 0.4);
        let hb = srcB * darkFactor + 20 * (1 - innerDepth * 0.4);

        if (sdf >= -1.35 && sdf <= 0.55) {
          const borderAlpha = sdf <= 0
            ? smoothstep(1 - Math.abs(sdf + 0.45) / 1.0) * 0.90
            : smoothstep(1 - sdf / 0.55) * 0.50;
          hr = lerp(hr, 248, borderAlpha);
          hg = lerp(hg, 250, borderAlpha);
          hb = lerp(hb, 255, borderAlpha);
        }
        bgRgba[bgIdx] = clampByte(hr);
        bgRgba[bgIdx + 1] = clampByte(hg);
        bgRgba[bgIdx + 2] = clampByte(hb);
      }
    }
  }

  return { bgRgba, pieceRgba };
}

function pickNonRepeatingParams(prev) {
  const { MIN_TARGET_X, MAX_TARGET_X, MIN_TARGET_Y, MAX_TARGET_Y } = CAPTCHA_CONFIG;
  const numScenes = CAPTCHA_PHOTOS_B64.length;
  const numShapes = PUZZLE_PATTERNS.length;

  let sceneIndex = cryptoRandomInt(0, numScenes - 1);
  if (prev && numScenes > 1 && Number(prev.sceneIndex) === sceneIndex) {
    sceneIndex = (sceneIndex + cryptoRandomInt(1, numScenes - 1)) % numScenes;
  }

  let shapeIndex = cryptoRandomInt(0, numShapes - 1);
  if (prev && numShapes > 1 && Number(prev.shapeIndex) === shapeIndex) {
    shapeIndex = (shapeIndex + cryptoRandomInt(1, numShapes - 1)) % numShapes;
  }

  const flipX = cryptoRandomInt(0, 1) === 1;

  let targetX = cryptoRandomInt(MIN_TARGET_X, MAX_TARGET_X);
  if (prev && Number.isFinite(prev.targetX)) {
    for (let tries = 0; tries < 10; tries++) {
      if (Math.abs(targetX - prev.targetX) >= 24) break;
      targetX = cryptoRandomInt(MIN_TARGET_X, MAX_TARGET_X);
    }
  }

  let targetY = cryptoRandomInt(MIN_TARGET_Y, MAX_TARGET_Y);
  if (prev && Number.isFinite(prev.targetY)) {
    for (let tries = 0; tries < 10; tries++) {
      if (Math.abs(targetY - prev.targetY) >= 12) break;
      targetY = cryptoRandomInt(MIN_TARGET_Y, MAX_TARGET_Y);
    }
  }

  return { sceneIndex, flipX, shapeIndex, targetX, targetY };
}

export async function renderCaptchaPair(prev = null) {
  const { BG_WIDTH, BG_HEIGHT, PIECE_WIDTH, PIECE_HEIGHT, START_X } = CAPTCHA_CONFIG;
  const chosen = pickNonRepeatingParams(prev);
  const pattern = PUZZLE_PATTERNS[chosen.shapeIndex];

  const rawBg = await decodePhotoToRgba(chosen.sceneIndex, chosen.flipX);
  const { bgRgba, pieceRgba } = buildPuzzleImages(rawBg, chosen.targetX, chosen.targetY, pattern);

  const [bgImage, pieceImage] = await Promise.all([
    encodeRgbaToPngDataUrl(bgRgba, BG_WIDTH, BG_HEIGHT),
    encodeRgbaToPngDataUrl(pieceRgba, PIECE_WIDTH, PIECE_HEIGHT)
  ]);

  return {
    ...chosen,
    targetX: chosen.targetX,
    targetY: chosen.targetY,
    publicGeometry: {
      y: chosen.targetY,
      width: BG_WIDTH,
      height: BG_HEIGHT,
      pieceWidth: PIECE_WIDTH,
      pieceHeight: PIECE_HEIGHT,
      startX: START_X,
      maxX: BG_WIDTH - PIECE_WIDTH - 4
    },
    bgImage,
    pieceImage
  };
}

export function createCaptchaService(adapter) {
  const nowMs = () => Date.now();
  const fallbackHistory = new Map();

  async function readPrevHistory(clientKey) {
    const key = String(clientKey || 'anon');
    if (typeof adapter.getClientHistory === 'function') {
      const h = await adapter.getClientHistory(key);
      if (h) return h;
    }
    return fallbackHistory.get(key) || null;
  }

  async function writePrevHistory(clientKey, state) {
    const key = String(clientKey || 'anon');
    fallbackHistory.set(key, state);
    if (typeof adapter.saveClientHistory === 'function') {
      await adapter.saveClientHistory(key, state);
    }
  }

  async function generateAndStoreChallenge(clientKey, now) {
    const prev = await readPrevHistory(clientKey);
    const rendered = await renderCaptchaPair(prev);
    const challengeId = randomHex(16);
    const expiresAt = now + CAPTCHA_CONFIG.CHALLENGE_TTL_MS;

    await Promise.all([
      adapter.insertChallenge({
        id: challengeId,
        clientKey: String(clientKey || 'anon'),
        targetX: rendered.targetX,
        targetY: rendered.targetY,
        createdAt: now,
        expiresAt
      }),
      writePrevHistory(clientKey, {
        sceneIndex: rendered.sceneIndex,
        shapeIndex: rendered.shapeIndex,
        targetX: rendered.targetX,
        targetY: rendered.targetY
      })
    ]);

    return {
      challengeId,
      bgImage: rendered.bgImage,
      pieceImage: rendered.pieceImage,
      ...rendered.publicGeometry,
      expiresInMs: CAPTCHA_CONFIG.CHALLENGE_TTL_MS
    };
  }

  async function enforceRateLimit(action, clientKey) {
    const limit = CAPTCHA_CONFIG.RATE_LIMITS[action] || 20;
    const now = nowMs();
    const sinceTs = now - CAPTCHA_CONFIG.RATE_WINDOW_MS;
    const bucketKey = `${action}:${clientKey || 'anon'}`;
    const count = await adapter.countRateEvents(bucketKey, sinceTs);
    if (count >= limit) {
      return { allowed: false, retryAfterSec: 60 };
    }
    await adapter.recordRateEvent(bucketKey, now);
    return { allowed: true };
  }

  async function issueChallenge(clientKey) {
    const rl = await enforceRateLimit('new', clientKey);
    if (!rl.allowed) {
      return {
        status: 429,
        body: { ok: false, error: 'Too many CAPTCHA requests. Please wait a moment.', retryAfterSec: rl.retryAfterSec }
      };
    }

    const now = nowMs();
    await adapter.pruneExpired(now);
    const challenge = await generateAndStoreChallenge(clientKey, now);

    return {
      status: 200,
      body: { ok: true, ...challenge }
    };
  }

  async function verifyChallenge(clientKey, payload) {
    const rl = await enforceRateLimit('verify', clientKey);
    if (!rl.allowed) {
      return {
        status: 429,
        body: { ok: false, error: 'Too many verification attempts. Please wait a moment.', retryAfterSec: rl.retryAfterSec }
      };
    }

    const now = nowMs();
    await adapter.pruneExpired(now);

    const challengeId = String(payload?.challengeId || '').trim();
    const x = Number(payload?.x);
    const mode = payload?.mode === 'register' ? 'register' : 'login';

    if (!challengeId || !Number.isFinite(x)) {
      const nextChallenge = await generateAndStoreChallenge(clientKey, now);
      return {
        status: 400,
        body: { ok: false, verified: false, error: 'Invalid verification request.', nextChallenge }
      };
    }

    const row = await adapter.getChallenge(challengeId);
    if (!row || row.used) {
      const nextChallenge = await generateAndStoreChallenge(clientKey, now);
      return {
        status: 400,
        body: { ok: false, verified: false, error: 'CAPTCHA challenge expired or already used.', nextChallenge }
      };
    }

    const transitioned = await adapter.markChallengeUsed(challengeId);
    if (!transitioned) {
      const nextChallenge = await generateAndStoreChallenge(clientKey, now);
      return {
        status: 400,
        body: { ok: false, verified: false, error: 'CAPTCHA challenge already consumed.', nextChallenge }
      };
    }

    if (now > Number(row.expiresAt)) {
      const nextChallenge = await generateAndStoreChallenge(clientKey, now);
      return {
        status: 410,
        body: { ok: false, verified: false, error: 'CAPTCHA expired. Please solve the new puzzle.', nextChallenge }
      };
    }

    const diff = Math.abs(x - Number(row.targetX));
    if (diff > CAPTCHA_CONFIG.TOLERANCE_X) {
      const nextChallenge = await generateAndStoreChallenge(clientKey, now);
      return {
        status: 400,
        body: { ok: false, verified: false, error: 'Puzzle did not align. Try again.', nextChallenge }
      };
    }

    const captchaToken = randomHex(20);
    await adapter.insertToken({
      token: captchaToken,
      clientKey: String(clientKey || 'anon'),
      mode,
      createdAt: now,
      expiresAt: now + CAPTCHA_CONFIG.TOKEN_TTL_MS
    });

    return {
      status: 200,
      body: { ok: true, verified: true, captchaToken, expiresInMs: CAPTCHA_CONFIG.TOKEN_TTL_MS }
    };
  }

  async function redeemAuthToken(clientKey, payload) {
    const rl = await enforceRateLimit('complete', clientKey);
    if (!rl.allowed) {
      return {
        status: 429,
        body: { ok: false, error: 'Too many requests. Please wait a moment.', retryAfterSec: rl.retryAfterSec }
      };
    }

    const now = nowMs();
    await adapter.pruneExpired(now);

    const token = String(payload?.captchaToken || '').trim();
    const mode = payload?.mode === 'register' ? 'register' : (payload?.mode === 'login' ? 'login' : '');
    if (!token || !mode) {
      return {
        status: 403,
        body: { ok: false, error: 'Missing or invalid CAPTCHA verification token.' }
      };
    }

    const ok = await adapter.consumeToken(token, mode, now);
    if (!ok) {
      return {
        status: 403,
        body: { ok: false, error: 'CAPTCHA token expired, mismatched, or already used.' }
      };
    }

    return {
      status: 200,
      body: { ok: true, mode }
    };
  }

  return {
    issueChallenge,
    verifyChallenge,
    redeemAuthToken
  };
}
