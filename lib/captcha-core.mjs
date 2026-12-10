/**
 * Shared Pure-JS Slider Puzzle CAPTCHA Engine (ESM)
 * Compatible with Node 20+ (node:sqlite / require / import) and Cloudflare Workers (Durable Objects).
 * Zero external dependencies; never exposes targetX to clients.
 */

export const CAPTCHA_CONFIG = {
  BG_WIDTH: 300,
  BG_HEIGHT: 165,
  BODY_SIZE: 44,
  TAB_R: 10,
  PAD: 3,
  PIECE_WIDTH: 50,  // BODY_SIZE + PAD * 2
  PIECE_HEIGHT: 60, // BODY_SIZE + TAB_R + PAD * 2
  START_X: 8,
  MIN_TARGET_X: 112,
  MAX_TARGET_X: 236, // BG_WIDTH - PIECE_WIDTH - 14
  MIN_TARGET_Y: 14,
  MAX_TARGET_Y: 93,  // BG_HEIGHT - PIECE_HEIGHT - 12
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
  const chunks = [];
  chunks.push(new Uint8Array([0x78, 0x01]));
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

async function compressDeflateZlib(rawBytes) {
  if (typeof CompressionStream === 'function') {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const writePromise = writer.write(rawBytes).then(() => writer.close());
    const reader = cs.readable.getReader();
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
  return deflateStoredFallback(rawBytes);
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

export async function encodeRgbaToPngDataUrl(rgba, width, height) {
  const rowBytes = width * 4;
  const raw = new Uint8Array((rowBytes + 1) * height);

  // PNG Filter type 1 (Sub): predicts pixel from left neighbor -> strong compression on gradients
  for (let y = 0; y < height; y++) {
    const srcOff = y * rowBytes;
    const dstOff = y * (rowBytes + 1);
    raw[dstOff] = 1;
    for (let x = 0; x < rowBytes; x++) {
      const cur = rgba[srcOff + x];
      const left = x >= 4 ? rgba[srcOff + x - 4] : 0;
      raw[dstOff + 1 + x] = (cur - left) & 0xff;
    }
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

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

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

const SCENES = [
  {
    name: 'highland_valley',
    skyTop: [108, 178, 232],
    skyMid: [170, 214, 244],
    skyHorizon: [219, 238, 246],
    cloudColor: [248, 252, 255],
    ridgeFar: [86, 134, 102],
    ridgeFarLit: [132, 174, 114],
    ridgeMid: [54, 106, 62],
    ridgeMidLit: [122, 168, 72],
    meadowBase: [112, 164, 52],
    meadowShadow: [32, 72, 40],
    hedgeDark: [22, 48, 24],
    waterHorizon: -1
  },
  {
    name: 'alpine_lake',
    skyTop: [82, 152, 224],
    skyMid: [152, 202, 240],
    skyHorizon: [212, 234, 246],
    cloudColor: [250, 253, 255],
    ridgeFar: [92, 122, 158],
    ridgeFarLit: [214, 228, 242],
    ridgeMid: [42, 82, 76],
    ridgeMidLit: [78, 126, 102],
    meadowBase: [38, 118, 122],
    meadowShadow: [18, 66, 78],
    hedgeDark: [18, 46, 36],
    waterHorizon: 112
  },
  {
    name: 'golden_sunset',
    skyTop: [78, 98, 156],
    skyMid: [198, 138, 128],
    skyHorizon: [248, 198, 118],
    cloudColor: [255, 224, 172],
    ridgeFar: [112, 86, 108],
    ridgeFarLit: [176, 126, 98],
    ridgeMid: [66, 62, 68],
    ridgeMidLit: [134, 106, 64],
    meadowBase: [118, 128, 48],
    meadowShadow: [38, 52, 34],
    hedgeDark: [26, 36, 22],
    waterHorizon: -1
  },
  {
    name: 'emerald_fjord',
    skyTop: [122, 172, 198],
    skyMid: [178, 210, 224],
    skyHorizon: [222, 236, 236],
    cloudColor: [245, 250, 252],
    ridgeFar: [84, 122, 124],
    ridgeFarLit: [128, 166, 154],
    ridgeMid: [34, 78, 72],
    ridgeMidLit: [74, 124, 96],
    meadowBase: [32, 94, 92],
    meadowShadow: [16, 54, 58],
    hedgeDark: [16, 44, 34],
    waterHorizon: 118
  },
  {
    name: 'coastal_hills',
    skyTop: [68, 148, 226],
    skyMid: [142, 200, 245],
    skyHorizon: [204, 234, 248],
    cloudColor: [252, 254, 255],
    ridgeFar: [88, 132, 138],
    ridgeFarLit: [138, 174, 158],
    ridgeMid: [46, 112, 74],
    ridgeMidLit: [116, 172, 78],
    meadowBase: [44, 124, 172],
    meadowShadow: [22, 76, 124],
    hedgeDark: [24, 58, 32],
    waterHorizon: 122
  }
];

function renderSceneRgba(width, height, sceneIndex, seed) {
  const rgba = new Uint8Array(width * height * 4);
  const rand = mulberry32(seed);
  const theme = SCENES[sceneIndex % SCENES.length];

  const sunX = width * (0.2 + rand() * 0.6);
  const sunY = height * (0.14 + rand() * 0.16);
  const phase1 = rand() * Math.PI * 2;
  const phase2 = rand() * Math.PI * 2;
  const phase3 = rand() * Math.PI * 2;
  const phase4 = rand() * Math.PI * 2;
  const amp1 = 10 + rand() * 14;
  const amp2 = 12 + rand() * 14;
  const baseFar = 34 + rand() * 14;
  const baseMid = 62 + rand() * 14;
  const baseNear = 96 + rand() * 12;

  const ridgeFarY = new Float32Array(width);
  const ridgeFarSlope = new Float32Array(width);
  const ridgeMidY = new Float32Array(width);
  const ridgeMidSlope = new Float32Array(width);
  const ridgeNearY = new Float32Array(width);
  const ridgeNearSlope = new Float32Array(width);
  const cloudDens = new Float32Array(width);

  for (let x = 0; x < width; x++) {
    const nx = x / width;
    ridgeFarY[x] = baseFar
      - Math.sin(nx * 5.2 + phase1) * amp1
      - Math.sin(nx * 13.7 + phase2) * 5.5
      - Math.cos(nx * 29.0 + phase3) * 2.1;

    ridgeMidY[x] = baseMid
      - Math.sin(nx * 4.4 + phase2) * amp2
      - Math.sin(nx * 11.3 + phase3) * 6.5
      - Math.cos(nx * 25.0 + phase1) * 2.4;

    ridgeNearY[x] = baseNear
      - Math.sin(nx * 3.8 + phase3) * 11
      - Math.sin(nx * 9.5 + phase4) * 5.2
      - Math.cos(nx * 22.0 + phase2) * 2.0;

    cloudDens[x] = Math.max(
      0,
      Math.sin(nx * 6.8 + phase4) * 0.55 + Math.cos(nx * 15.2 + phase1) * 0.45
    );
  }
  for (let x = 1; x < width - 1; x++) {
    ridgeFarSlope[x] = ridgeFarY[x + 1] - ridgeFarY[x - 1];
    ridgeMidSlope[x] = ridgeMidY[x + 1] - ridgeMidY[x - 1];
    ridgeNearSlope[x] = ridgeNearY[x + 1] - ridgeNearY[x - 1];
  }

  // Precompute soft field terraces and organic bush clusters per column for natural pasture detail
  const terraces = [];
  for (let i = 0; i < 4; i++) {
    terraces.push({
      base: 108 + i * 14 + rand() * 5,
      amp: 3 + rand() * 5,
      freq: 2.2 + rand() * 3.5,
      phase: rand() * Math.PI * 2,
      bright: (i % 2 === 0) ? 14 : -12
    });
  }
  const treeClusters = [];
  for (let i = 0; i < 18; i++) {
    treeClusters.push({
      cx: rand() * width,
      cy: 100 + rand() * 58,
      rx: 6 + rand() * 14,
      ry: 2.5 + rand() * 4.5,
      dark: rand() > 0.35
    });
  }

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const isWater = theme.waterHorizon > 0 && y >= theme.waterHorizon;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const hash = ((Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 24) / 255) - 0.5;
      let r, g, b;

      if (y < ridgeFarY[x] && y < ridgeMidY[x] && y < ridgeNearY[x]) {
        // Sky gradient with soft wispy horizon clouds
        if (ny < 0.25) {
          const t = smoothstep(ny / 0.25);
          r = lerp(theme.skyTop[0], theme.skyMid[0], t);
          g = lerp(theme.skyTop[1], theme.skyMid[1], t);
          b = lerp(theme.skyTop[2], theme.skyMid[2], t);
        } else {
          const t = smoothstep((ny - 0.25) / 0.45);
          r = lerp(theme.skyMid[0], theme.skyHorizon[0], t);
          g = lerp(theme.skyMid[1], theme.skyHorizon[1], t);
          b = lerp(theme.skyMid[2], theme.skyHorizon[2], t);
        }
        const cBand = Math.max(0, 1 - Math.abs(y - 24 - cloudDens[x] * 14) / 14);
        const cBlend = cBand * (0.3 + 0.45 * cloudDens[x]);
        r = lerp(r, theme.cloudColor[0], cBlend);
        g = lerp(g, theme.cloudColor[1], cBlend);
        b = lerp(b, theme.cloudColor[2], cBlend);

        const distSun = Math.hypot(x - sunX, y - sunY);
        if (distSun < 34) {
          const glow = Math.pow(1 - distSun / 34, 2) * (theme.name === 'golden_sunset' ? 0.85 : 0.48);
          r = lerp(r, 255, glow);
          g = lerp(g, 246, glow);
          b = lerp(b, theme.name === 'golden_sunset' ? 190 : 230, glow);
        }
      } else if (isWater && y >= ridgeNearY[x]) {
        const wave = Math.sin(x * 0.24 + y * 0.85 + phase1) * 0.5 + Math.cos(x * 0.14 - y * 0.45 + phase2) * 0.5;
        const depthT = smoothstep((y - theme.waterHorizon) / (height - theme.waterHorizon));
        const lit = 0.45 + 0.35 * wave + (sunX > width * 0.5 ? (x / width) * 0.2 : ((width - x) / width) * 0.2);
        r = lerp(theme.meadowBase[0], theme.meadowShadow[0], depthT) + wave * 12 + lit * 10;
        g = lerp(theme.meadowBase[1], theme.meadowShadow[1], depthT) + wave * 16 + lit * 14;
        b = lerp(theme.meadowBase[2], theme.meadowShadow[2], depthT) + wave * 18 + lit * 16;
      } else if (y < ridgeMidY[x] && y < ridgeNearY[x]) {
        const depthT = smoothstep((y - ridgeFarY[x]) / 36);
        const crease = Math.sin(x * 0.12 + y * 0.06 + phase2) * 0.5 + 0.5;
        const lit = smoothstep(0.5 - ridgeFarSlope[x] * 0.28 + (crease - 0.5) * 0.4);
        r = lerp(theme.ridgeFar[0], theme.ridgeFarLit[0], lit) * (1 - depthT * 0.1);
        g = lerp(theme.ridgeFar[1], theme.ridgeFarLit[1], lit) * (1 - depthT * 0.07);
        b = lerp(theme.ridgeFar[2], theme.ridgeFarLit[2], lit) * (1 - depthT * 0.07);
        if (theme.name === 'alpine_lake' && y - ridgeFarY[x] < 9 + crease * 6) {
          const snowT = smoothstep(1 - (y - ridgeFarY[x]) / (9 + crease * 6));
          r = lerp(r, 242, snowT * 0.78);
          g = lerp(g, 248, snowT * 0.78);
          b = lerp(b, 255, snowT * 0.78);
        }
      } else if (y < ridgeNearY[x]) {
        const depthT = smoothstep((y - ridgeMidY[x]) / 45);
        const fold = Math.sin(x * 0.1 - y * 0.06 + phase3) * 0.5 + 0.5;
        const lit = smoothstep(0.48 - ridgeMidSlope[x] * 0.34 + (fold - 0.5) * 0.5);
        r = lerp(theme.ridgeMid[0], theme.ridgeMidLit[0], lit) + depthT * 10;
        g = lerp(theme.ridgeMid[1], theme.ridgeMidLit[1], lit) + depthT * 14;
        b = lerp(theme.ridgeMid[2], theme.ridgeMidLit[2], lit) + depthT * 4;
      } else {
        // Sunlit rolling valley pastures with soft terraced fields & organic tree clusters
        const nx = x / width;
        const slope = 0.55 - ridgeNearSlope[x] * 0.24 + Math.sin(nx * 7.5 + y * 0.08 + phase4) * 0.3;
        const lit = smoothstep(slope);
        r = lerp(theme.meadowShadow[0], theme.meadowBase[0], lit);
        g = lerp(theme.meadowShadow[1], theme.meadowBase[1], lit);
        b = lerp(theme.meadowShadow[2], theme.meadowBase[2], lit);

        for (let i = 0; i < terraces.length; i++) {
          const tr = terraces[i];
          const boundaryY = tr.base + Math.sin(nx * tr.freq + tr.phase) * tr.amp;
          const distEdge = Math.abs(y - boundaryY);
          if (distEdge < 1.3) {
            r = lerp(r, theme.hedgeDark[0], 0.5);
            g = lerp(g, theme.hedgeDark[1], 0.5);
            b = lerp(b, theme.hedgeDark[2], 0.5);
          } else if (y > boundaryY && y < boundaryY + 11) {
            r += tr.bright * 0.6;
            g += tr.bright;
            b += tr.bright * 0.4;
          }
        }
        for (let i = 0; i < treeClusters.length; i++) {
          const tc = treeClusters[i];
          const dx = (x - tc.cx) / tc.rx;
          const dy = (y - tc.cy) / tc.ry;
          const d2 = dx * dx + dy * dy;
          if (d2 < 1.0) {
            const blend = (1 - d2) * 0.55;
            const cr = tc.dark ? theme.hedgeDark[0] : theme.meadowBase[0] + 18;
            const cg = tc.dark ? theme.hedgeDark[1] : theme.meadowBase[1] + 24;
            const cb = tc.dark ? theme.hedgeDark[2] : theme.meadowBase[2] + 8;
            r = lerp(r, cr, blend);
            g = lerp(g, cg, blend);
            b = lerp(b, cb, blend);
          }
        }
      }

      // Subtle photographic film micro-texture
      const grain = hash * 6;
      rgba[idx] = clampByte(r + grain);
      rgba[idx + 1] = clampByte(g + grain);
      rgba[idx + 2] = clampByte(b + grain);
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

/**
 * Signed distance to the exact slider jigsaw silhouette inside [0..PIECE_WIDTH) x [0..PIECE_HEIGHT).
 * Negative = inside shape; 0 = boundary; Positive = outside shape.
 * Matches reference silhouette: protruding top rounded tab, concave left & right notches, straight bottom edge.
 */
function jigsawSignedDistance(lx, ly) {
  const { BODY_SIZE, TAB_R, PAD } = CAPTCHA_CONFIG;
  const bx0 = PAD;
  const bx1 = PAD + BODY_SIZE;
  const by0 = PAD + TAB_R;
  const by1 = PAD + TAB_R + BODY_SIZE;
  const midX = bx0 + BODY_SIZE * 0.5;
  const midY = by0 + BODY_SIZE * 0.5;

  const dx = Math.max(bx0 - lx, 0, lx - bx1);
  const dy = Math.max(by0 - ly, 0, ly - by1);
  const boxSdf = (dx === 0 && dy === 0)
    ? Math.max(bx0 - lx, lx - bx1, by0 - ly, ly - by1)
    : Math.hypot(dx, dy);

  const tabR = 9.4;
  const topTabSdf = Math.hypot(lx - midX, ly - (by0 - 2.0)) - tabR;
  const u = Math.min(boxSdf, topTabSdf);

  const leftNotchSdf = Math.hypot(lx - (bx0 + 1.5), ly - midY) - tabR;
  const rightNotchSdf = Math.hypot(lx - (bx1 - 1.5), ly - midY) - tabR;
  return Math.max(u, -leftNotchSdf, -rightNotchSdf);
}

function buildPuzzleImages(bgRgba, targetX, targetY) {
  const { BG_WIDTH, BG_HEIGHT, PIECE_WIDTH, PIECE_HEIGHT, BODY_SIZE, TAB_R, PAD } = CAPTCHA_CONFIG;
  const pieceRgba = new Uint8Array(PIECE_WIDTH * PIECE_HEIGHT * 4);
  const by1 = PAD + TAB_R + BODY_SIZE;

  for (let ly = 0; ly < PIECE_HEIGHT; ly++) {
    const gx = targetX;
    const gy = targetY + ly;
    for (let lx = 0; lx < PIECE_WIDTH; lx++) {
      const px = gx + lx;
      const pIdx = (ly * PIECE_WIDTH + lx) * 4;
      if (px < 0 || px >= BG_WIDTH || gy < 0 || gy >= BG_HEIGHT) continue;

      const bgIdx = (gy * BG_WIDTH + px) * 4;
      const srcR = bgRgba[bgIdx];
      const srcG = bgRgba[bgIdx + 1];
      const srcB = bgRgba[bgIdx + 2];

      const sdf = jigsawSignedDistance(lx, ly);

      // 1. Floating Piece pixel (transparent exterior + crisp white outline + bottom specular gleam)
      if (sdf <= 0.45) {
        let r = Math.min(255, srcR * 1.05 + 4);
        let g = Math.min(255, srcG * 1.05 + 4);
        let b = Math.min(255, srcB * 1.05 + 4);

        // Crisp white jigsaw border (~1.4px inside edge)
        if (sdf >= -1.4) {
          const edgeMix = sdf <= -0.25 ? 0.94 : smoothstep(1 - (sdf + 0.25) / 0.7) * 0.94;
          r = lerp(r, 255, edgeMix);
          g = lerp(g, 255, edgeMix);
          b = lerp(b, 255, edgeMix);
        }
        // Subtle bright bottom edge shine like reference piece
        if (ly >= by1 - 2.0 && ly <= by1 + 0.4 && sdf <= 0) {
          r = lerp(r, 255, 0.42);
          g = lerp(g, 255, 0.42);
          b = lerp(b, 255, 0.42);
        }
        const alpha = sdf <= -0.35 ? 255 : clampByte(255 * smoothstep(1 - (sdf + 0.35) / 0.8));
        pieceRgba[pIdx] = clampByte(r);
        pieceRgba[pIdx + 1] = clampByte(g);
        pieceRgba[pIdx + 2] = clampByte(b);
        pieceRgba[pIdx + 3] = alpha;
      } else if (sdf <= 2.3) {
        // Soft drop shadow halo outside piece edge
        const shAlpha = (1 - (sdf - 0.45) / 1.85) * 85;
        pieceRgba[pIdx] = 0;
        pieceRgba[pIdx + 1] = 0;
        pieceRgba[pIdx + 2] = 0;
        pieceRgba[pIdx + 3] = clampByte(shAlpha);
      }

      // 2. Background Hole pixel (translucent dark interior + thin white border)
      if (sdf <= 0.8) {
        // Darkened semi-transparent mask with slight top-down inner shadow
        const innerDepth = smoothstep(Math.min(1, -sdf / 6));
        const darkFactor = 0.44 - innerDepth * 0.06;
        let hr = srcR * darkFactor + 10 * (1 - innerDepth);
        let hg = srcG * darkFactor + 10 * (1 - innerDepth);
        let hb = srcB * darkFactor + 12 * (1 - innerDepth);

        if (sdf >= -1.45 && sdf <= 0.65) {
          const borderAlpha = sdf <= 0
            ? smoothstep(1 - Math.abs(sdf + 0.5) / 1.1) * 0.88
            : smoothstep(1 - sdf / 0.65) * 0.55;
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

export async function renderCaptchaPair() {
  const {
    BG_WIDTH,
    BG_HEIGHT,
    PIECE_WIDTH,
    PIECE_HEIGHT,
    START_X,
    MIN_TARGET_X,
    MAX_TARGET_X,
    MIN_TARGET_Y,
    MAX_TARGET_Y
  } = CAPTCHA_CONFIG;

  const sceneIndex = cryptoRandomInt(0, SCENES.length - 1);
  const seed = cryptoRandomInt(1, 0x7fffffff);
  const targetX = cryptoRandomInt(MIN_TARGET_X, MAX_TARGET_X);
  const targetY = cryptoRandomInt(MIN_TARGET_Y, MAX_TARGET_Y);

  const rawBg = renderSceneRgba(BG_WIDTH, BG_HEIGHT, sceneIndex, seed);
  const { bgRgba, pieceRgba } = buildPuzzleImages(rawBg, targetX, targetY);

  const [bgImage, pieceImage] = await Promise.all([
    encodeRgbaToPngDataUrl(bgRgba, BG_WIDTH, BG_HEIGHT),
    encodeRgbaToPngDataUrl(pieceRgba, PIECE_WIDTH, PIECE_HEIGHT)
  ]);

  return {
    targetX,
    targetY,
    publicGeometry: {
      y: targetY,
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

/**
 * Factory wrapping a uniform DB adapter for Node (node:sqlite or fallback) and Cloudflare Durable Object SQL.
 * adapter methods (all synchronous or returning Promises):
 * - countRateEvents(bucketKey, sinceTs) -> number
 * - recordRateEvent(bucketKey, ts)
 * - pruneExpired(nowTs)
 * - insertChallenge({ id, clientKey, targetX, targetY, createdAt, expiresAt })
 * - getChallenge(id) -> { id, clientKey, targetX, targetY, createdAt, expiresAt, used } | null
 * - markChallengeUsed(id) -> boolean (true iff transitioned used 0 -> 1)
 * - insertToken({ token, clientKey, mode, createdAt, expiresAt })
 * - consumeToken(token, mode, nowTs) -> boolean (true iff valid unused unexpired token redeemed 0 -> 1)
 */
export function createCaptchaService(adapter) {
  const nowMs = () => Date.now();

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

    const rendered = await renderCaptchaPair();
    const challengeId = randomHex(16);
    const expiresAt = now + CAPTCHA_CONFIG.CHALLENGE_TTL_MS;

    await adapter.insertChallenge({
      id: challengeId,
      clientKey: String(clientKey || 'anon'),
      targetX: rendered.targetX,
      targetY: rendered.targetY,
      createdAt: now,
      expiresAt
    });

    return {
      status: 200,
      body: {
        ok: true,
        challengeId,
        bgImage: rendered.bgImage,
        pieceImage: rendered.pieceImage,
        ...rendered.publicGeometry,
        expiresInMs: CAPTCHA_CONFIG.CHALLENGE_TTL_MS
      }
    };
  }

  async function createFreshChallengeWithoutNewQuota(clientKey, now) {
    const rendered = await renderCaptchaPair();
    const challengeId = randomHex(16);
    const expiresAt = now + CAPTCHA_CONFIG.CHALLENGE_TTL_MS;
    await adapter.insertChallenge({
      id: challengeId,
      clientKey: String(clientKey || 'anon'),
      targetX: rendered.targetX,
      targetY: rendered.targetY,
      createdAt: now,
      expiresAt
    });
    return {
      challengeId,
      bgImage: rendered.bgImage,
      pieceImage: rendered.pieceImage,
      ...rendered.publicGeometry,
      expiresInMs: CAPTCHA_CONFIG.CHALLENGE_TTL_MS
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
      const nextChallenge = await createFreshChallengeWithoutNewQuota(clientKey, now);
      return {
        status: 400,
        body: {
          ok: false,
          verified: false,
          error: 'Invalid verification request.',
          nextChallenge
        }
      };
    }

    const row = await adapter.getChallenge(challengeId);
    if (!row || row.used) {
      const nextChallenge = await createFreshChallengeWithoutNewQuota(clientKey, now);
      return {
        status: 400,
        body: {
          ok: false,
          verified: false,
          error: 'CAPTCHA challenge expired or already used.',
          nextChallenge
        }
      };
    }

    // Consume immediately (single attempt per challenge: pass OR fail)
    const transitioned = await adapter.markChallengeUsed(challengeId);
    if (!transitioned) {
      const nextChallenge = await createFreshChallengeWithoutNewQuota(clientKey, now);
      return {
        status: 400,
        body: {
          ok: false,
          verified: false,
          error: 'CAPTCHA challenge already consumed.',
          nextChallenge
        }
      };
    }

    if (now > Number(row.expiresAt)) {
      const nextChallenge = await createFreshChallengeWithoutNewQuota(clientKey, now);
      return {
        status: 410,
        body: {
          ok: false,
          verified: false,
          error: 'CAPTCHA expired. Please solve the new puzzle.',
          nextChallenge
        }
      };
    }

    const diff = Math.abs(x - Number(row.targetX));
    if (diff > CAPTCHA_CONFIG.TOLERANCE_X) {
      const nextChallenge = await createFreshChallengeWithoutNewQuota(clientKey, now);
      return {
        status: 400,
        body: {
          ok: false,
          verified: false,
          error: 'Puzzle did not align. Try again.',
          nextChallenge
        }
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
      body: {
        ok: true,
        verified: true,
        captchaToken,
        expiresInMs: CAPTCHA_CONFIG.TOKEN_TTL_MS
      }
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
