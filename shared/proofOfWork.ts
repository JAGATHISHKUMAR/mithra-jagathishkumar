/**
 * The small sum a browser solves before a public form is accepted (spam protection without a third-party CAPTCHA):
 * find a number n such that SHA-256("<challenge>:<n>") starts with `bits` zero bits. A person never notices
 * (it runs while they type, about a second); a bot sending thousands of forms pays for every one.
 *
 * Plain JavaScript SHA-256, because the browser's crypto.subtle is missing on plain-http pages (LAN tests).
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** SHA-256 of a text (UTF-8), as 8 big-endian 32-bit words. */
export function sha256Words(text: string): Uint32Array {
  const bytes = new TextEncoder().encode(text)
  const len = bytes.length
  const blocks = Math.ceil((len + 9) / 64)
  const m = new Uint8Array(blocks * 64)
  m.set(bytes)
  m[len] = 0x80
  const bitLen = len * 8
  const view = new DataView(m.buffer)
  view.setUint32(m.length - 8, Math.floor(bitLen / 0x100000000))
  view.setUint32(m.length - 4, bitLen >>> 0)
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(b * 64 + i * 4)
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, bb, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & bb) ^ (a & c) ^ (bb & c)
      const t2 = (S0 + maj) >>> 0
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + bb) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0
  }
  return h
}

/** How many zero bits the hash starts with. */
export function leadingZeroBits(words: ArrayLike<number>): number {
  let n = 0
  for (let i = 0; i < words.length; i++) {
    const v = words[i] >>> 0
    if (v === 0) { n += 32; continue }
    return n + Math.clz32(v)
  }
  return n
}

export const powOk = (challenge: string, nonce: number, bits: number) => leadingZeroBits(sha256Words(`${challenge}:${nonce}`)) >= bits

/**
 * Solve in slices, yielding between them so the page stays responsive. Resolves with the number found.
 * `signal` stops it (the page asked for a new challenge).
 */
export async function solvePow(challenge: string, bits: number, signal?: AbortSignal): Promise<number> {
  for (let n = 0; ; n++) {
    if (powOk(challenge, n, bits)) return n
    if (n % 2000 === 1999) {
      await new Promise((r) => setTimeout(r, 0))
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError')
    }
  }
}
