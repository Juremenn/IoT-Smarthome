/**
 * Rumah Joglo - Lightweight Offline QR Code Generator (Byte Mode, ECC-M, V1-V8)
 * Renders crisp inline SVG without external CDN dependencies.
 */
(() => {
  'use strict';

  const VERSIONS_M = [
    null,
    { size: 21, totalData: 16, ecPerBlock: 10, blocks: [1, 16, 0, 0], rem: 0, align: [] },
    { size: 25, totalData: 28, ecPerBlock: 16, blocks: [1, 28, 0, 0], rem: 7, align: [6, 18] },
    { size: 29, totalData: 44, ecPerBlock: 26, blocks: [1, 44, 0, 0], rem: 7, align: [6, 22] },
    { size: 33, totalData: 64, ecPerBlock: 18, blocks: [2, 32, 0, 0], rem: 7, align: [6, 26] },
    { size: 37, totalData: 86, ecPerBlock: 24, blocks: [2, 43, 0, 0], rem: 7, align: [6, 30] },
    { size: 41, totalData: 108, ecPerBlock: 16, blocks: [4, 27, 0, 0], rem: 7, align: [6, 34] },
    { size: 45, totalData: 124, ecPerBlock: 18, blocks: [4, 31, 0, 0], rem: 0, align: [6, 22, 38] },
    { size: 49, totalData: 154, ecPerBlock: 22, blocks: [2, 38, 2, 39], rem: 0, align: [6, 24, 42] },
  ];

  // GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i += 1) {
      const factor = [1, GF_EXP[i]];
      const next = new Array(poly.length + 1).fill(0);
      for (let p = 0; p < poly.length; p += 1) {
        for (let f = 0; f < factor.length; f += 1) {
          next[p + f] ^= gfMul(poly[p], factor[f]);
        }
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const work = new Uint8Array(data.length + ecCount);
    work.set(data, 0);
    for (let i = 0; i < data.length; i += 1) {
      const coef = work[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j += 1) {
          work[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return Array.from(work.slice(data.length));
  }

  function encodeUtf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(String(text || '')));
    }
    const s = unescape(encodeURIComponent(String(text || '')));
    const out = [];
    for (let i = 0; i < s.length; i += 1) out.push(s.charCodeAt(i));
    return out;
  }

  function pickVersion(byteLen) {
    const bitsNeeded = 4 + 8 + byteLen * 8;
    for (let v = 1; v < VERSIONS_M.length; v += 1) {
      if (bitsNeeded <= VERSIONS_M[v].totalData * 8) {
        return v;
      }
    }
    throw new Error('URL too long for QR V1-V8 M');
  }

  function buildCodewords(bytes, spec) {
    const bits = [];
    const pushBits = (val, count) => {
      for (let i = count - 1; i >= 0; i -= 1) {
        bits.push((val >>> i) & 1);
      }
    };

    // Byte mode = 0100, 8-bit length (valid for V1-V9)
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (let i = 0; i < bytes.length; i += 1) pushBits(bytes[i], 8);

    const maxBits = spec.totalData * 8;
    const terminator = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < terminator; i += 1) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byteVal = 0;
      for (let b = 0; b < 8; b += 1) byteVal = (byteVal << 1) | bits[i + b];
      dataBytes.push(byteVal);
    }

    const padPattern = [0xec, 0x11];
    let padIdx = 0;
    while (dataBytes.length < spec.totalData) {
      dataBytes.push(padPattern[padIdx % 2]);
      padIdx += 1;
    }

    const [g1Count, g1Len, g2Count, g2Len] = spec.blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (let i = 0; i < g1Count; i += 1) {
      const blk = dataBytes.slice(offset, offset + g1Len);
      offset += g1Len;
      dataBlocks.push(blk);
      ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
    }
    for (let i = 0; i < g2Count; i += 1) {
      const blk = dataBytes.slice(offset, offset + g2Len);
      offset += g2Len;
      dataBlocks.push(blk);
      ecBlocks.push(rsRemainder(blk, spec.ecPerBlock));
    }

    const interleaved = [];
    const maxDataLen = Math.max(g1Len, g2Len);
    for (let c = 0; c < maxDataLen; c += 1) {
      for (let b = 0; b < dataBlocks.length; b += 1) {
        if (c < dataBlocks[b].length) interleaved.push(dataBlocks[b][c]);
      }
    }
    for (let c = 0; c < spec.ecPerBlock; c += 1) {
      for (let b = 0; b < ecBlocks.length; b += 1) {
        interleaved.push(ecBlocks[b][c]);
      }
    }

    const bitStream = [];
    for (let i = 0; i < interleaved.length; i += 1) {
      const val = interleaved[i];
      for (let b = 7; b >= 0; b -= 1) bitStream.push((val >>> b) & 1);
    }
    for (let r = 0; r < spec.rem; r += 1) bitStream.push(0);
    return bitStream;
  }

  function createEmptyGrid(size) {
    const grid = [];
    const isFunc = [];
    for (let y = 0; y < size; y += 1) {
      grid.push(new Uint8Array(size));
      isFunc.push(new Uint8Array(size));
    }
    return { grid, isFunc, size };
  }

  function setFuncModule(state, x, y, dark) {
    state.grid[y][x] = dark ? 1 : 0;
    state.isFunc[y][x] = 1;
  }

  function drawFinder(state, ox, oy) {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= state.size || y >= state.size) continue;
        const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        const dark = dist !== 2 && dist <= 3;
        setFuncModule(state, x, y, dark);
      }
    }
  }

  function drawAlignment(state, cx, cy) {
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFuncModule(state, cx + dx, cy + dy, dist !== 1);
      }
    }
  }

  function drawFunctionPatterns(state, version, spec) {
    const n = state.size;
    drawFinder(state, 0, 0);
    drawFinder(state, n - 7, 0);
    drawFinder(state, 0, n - 7);

    // Timing strips
    for (let i = 8; i < n - 8; i += 1) {
      const dark = i % 2 === 0;
      setFuncModule(state, i, 6, dark);
      setFuncModule(state, 6, i, dark);
    }

    // Alignment patterns
    const pos = spec.align;
    for (let i = 0; i < pos.length; i += 1) {
      for (let j = 0; j < pos.length; j += 1) {
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) {
          continue;
        }
        drawAlignment(state, pos[i], pos[j]);
      }
    }

    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i += 1) {
      if (i !== 6) {
        setFuncModule(state, 8, i, false);
        setFuncModule(state, i, 8, false);
      }
    }
    for (let i = 0; i < 8; i += 1) {
      setFuncModule(state, n - 1 - i, 8, false);
      setFuncModule(state, 8, n - 1 - i, false);
    }
    setFuncModule(state, 8, n - 8, true);

    // Version info for V7+
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (version << 12) | rem;
      for (let i = 0; i < 18; i += 1) {
        const dark = ((bits >>> i) & 1) !== 0;
        const a = n - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFuncModule(state, a, b, dark);
        setFuncModule(state, b, a, dark);
      }
    }
  }

  function placeDataBits(state, bitStream) {
    const n = state.size;
    let bitIdx = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? n - 1 - vert : vert;
          if (!state.isFunc[y][x] && bitIdx < bitStream.length) {
            state.grid[y][x] = bitStream[bitIdx];
            bitIdx += 1;
          }
        }
      }
    }
  }

  function maskBit(maskId, x, y) {
    switch (maskId) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function drawFormatBits(grid, size, maskId) {
    // ECC M = 00
    const data = maskId & 7;
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;

    for (let i = 0; i <= 5; i += 1) grid[i][8] = (bits >>> i) & 1;
    grid[7][8] = (bits >>> 6) & 1;
    grid[8][8] = (bits >>> 7) & 1;
    grid[8][7] = (bits >>> 8) & 1;
    for (let i = 9; i < 15; i += 1) grid[8][14 - i] = (bits >>> i) & 1;

    for (let i = 0; i < 8; i += 1) grid[8][size - 1 - i] = (bits >>> i) & 1;
    for (let i = 8; i < 15; i += 1) grid[size - 15 + i][8] = (bits >>> i) & 1;
    grid[size - 8][8] = 1;
  }

  function applyMaskClone(state, maskId) {
    const n = state.size;
    const grid = state.grid.map((row, y) => {
      const next = new Uint8Array(n);
      for (let x = 0; x < n; x += 1) {
        next[x] = !state.isFunc[y][x] && maskBit(maskId, x, y) ? row[x] ^ 1 : row[x];
      }
      return next;
    });
    drawFormatBits(grid, n, maskId);
    return grid;
  }

  function scorePenalty(grid, n) {
    let penalty = 0;

    const scoreRun = len => (len >= 5 ? 3 + (len - 5) : 0);

    // Horizontal & vertical runs
    for (let y = 0; y < n; y += 1) {
      let rowRun = 1;
      let colRun = 1;
      for (let x = 1; x < n; x += 1) {
        if (grid[y][x] === grid[y][x - 1]) rowRun += 1;
        else {
          penalty += scoreRun(rowRun);
          rowRun = 1;
        }
        if (grid[x][y] === grid[x - 1][y]) colRun += 1;
        else {
          penalty += scoreRun(colRun);
          colRun = 1;
        }
      }
      penalty += scoreRun(rowRun) + scoreRun(colRun);
    }

    // 2x2 boxes
    for (let y = 0; y < n - 1; y += 1) {
      for (let x = 0; x < n - 1; x += 1) {
        const c = grid[y][x];
        if (c === grid[y][x + 1] && c === grid[y + 1][x] && c === grid[y + 1][x + 1]) {
          penalty += 3;
        }
      }
    }

    // Balance
    let darkCount = 0;
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        if (grid[y][x]) darkCount += 1;
      }
    }
    const percentDiff = Math.abs((darkCount * 100) / (n * n) - 50);
    penalty += Math.floor(percentDiff / 5) * 10;
    return penalty;
  }

  function encodeMatrix(text) {
    const bytes = encodeUtf8Bytes(text);
    const version = pickVersion(bytes.length);
    const spec = VERSIONS_M[version];
    const bitStream = buildCodewords(bytes, spec);
    const state = createEmptyGrid(spec.size);

    drawFunctionPatterns(state, version, spec);
    placeDataBits(state, bitStream);

    let bestGrid = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask += 1) {
      const candidate = applyMaskClone(state, mask);
      const score = scorePenalty(candidate, spec.size);
      if (score < bestScore) {
        bestScore = score;
        bestGrid = candidate;
      }
    }
    return bestGrid.map(row => Array.from(row));
  }

  function renderSvg(text, options) {
    const opts = options || {};
    const quiet = Number.isFinite(opts.quietZone) ? opts.quietZone : 3;
    const fg = opts.fg || '#111827';
    const label = opts.label || 'QR Code kendali jarak jauh Rumah Joglo';
    const matrix = encodeMatrix(text);
    const size = matrix.length;
    const full = size + quiet * 2;
    const paths = [];

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (matrix[y][x]) {
          paths.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
        }
      }
    }

    return `<svg viewBox="0 0 ${full} ${full}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#FFFFFF"/><path d="${paths.join('')}" fill="${fg}"/></svg>`;
  }

  (typeof window !== 'undefined' ? window : globalThis).JogloQR = {
    encodeMatrix,
    renderSvg,
  };
})();
