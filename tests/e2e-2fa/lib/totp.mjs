import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function decodeBase32(secret) {
  const clean = String(secret || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  if (!clean) {
    throw new Error('Empty Base32 TOTP secret');
  }
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) {
      throw new Error(`Invalid Base32 character in TOTP secret: ${ch}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buffer) {
    value = (value << 8) | (b & 0xff);
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >> bits) & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

export function stepForTimestamp(nowMs = Date.now(), periodSeconds = 30) {
  return Math.floor(nowMs / (periodSeconds * 1000));
}

export function generateTotpAtStep(secret, step, digits = 6) {
  const key = decodeBase32(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto.createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, '0');
}

export function generateTotp(secret, { nowMs = Date.now(), stepOffset = 0, digits = 6, periodSeconds = 30 } = {}) {
  const step = stepForTimestamp(nowMs, periodSeconds) + stepOffset;
  return {
    step,
    code: generateTotpAtStep(secret, step, digits),
  };
}

export function parseOtpAuthUri(uri) {
  const parsed = new URL(uri);
  if (parsed.protocol !== 'otpauth:' || parsed.hostname !== 'totp') {
    throw new Error(`Invalid otpauth TOTP URI: ${uri}`);
  }
  return {
    label: decodeURIComponent(parsed.pathname.replace(/^\/+/, '')),
    secret: parsed.searchParams.get('secret') || '',
    issuer: parsed.searchParams.get('issuer') || '',
    algorithm: parsed.searchParams.get('algorithm') || 'SHA1',
    digits: Number(parsed.searchParams.get('digits') || '6'),
    period: Number(parsed.searchParams.get('period') || '30'),
  };
}

export function normalizeRecoveryCode(code) {
  return String(code || '')
    .replace(/-/g, '')
    .trim()
    .toUpperCase();
}

/**
 * Tracks the highest accepted TOTP time step for a given secret so consecutive
 * operations in fast E2E tests do not collide on Totp.match (step > lastStep).
 *
 * Humite's Totp.match checks [current+1, current, current-1] in descending order.
 * We can safely consume up to 3 steps in a single 30s window:
 *   current - 1 -> current -> current + 1
 * Only if lastUsedStep >= current + 1 do we wait for the next 30s boundary.
 */
export class TotpStepCursor {
  constructor(secret, initialLastStep = -1) {
    this.secret = secret;
    this.lastStep = initialLastStep;
  }

  async nextCode({ maxWaitMs = 35_000 } = {}) {
    const start = Date.now();
    while (true) {
      const nowMs = Date.now();
      const current = stepForTimestamp(nowMs);
      const remainingMs = 30_000 - (nowMs % 30_000);
      const candidates = remainingMs > 2000 ? [current - 1, current, current + 1] : [current, current + 1];
      const targetStep = candidates.find((step) => step > this.lastStep && step >= 0);
      if (targetStep !== undefined) {
        this.lastStep = targetStep;
        return {
          step: targetStep,
          code: generateTotpAtStep(this.secret, targetStep, 6),
        };
      }
      if (Date.now() - start > maxWaitMs) {
        throw new Error('Timed out waiting for next TOTP 30-second window');
      }
      const nextBoundaryMs = (current + 1) * 30_000;
      const sleepMs = Math.max(50, Math.min(1000, nextBoundaryMs - Date.now() + 25));
      await new Promise((r) => setTimeout(r, sleepMs));
    }
  }

  sameStepCode() {
    const step = this.lastStep >= 0 ? this.lastStep : stepForTimestamp(Date.now());
    return {
      step,
      code: generateTotpAtStep(this.secret, step, 6),
    };
  }

  expiredCode(offsetSteps = -10) {
    const step = Math.max(0, stepForTimestamp(Date.now()) + offsetSteps);
    return {
      step,
      code: generateTotpAtStep(this.secret, step, 6),
    };
  }

  wrongCode() {
    const step = stepForTimestamp(Date.now());
    const validCodes = new Set(
      [-1, 0, 1]
        .filter((d) => step + d >= 0)
        .map((d) => generateTotpAtStep(this.secret, step + d, 6)),
    );
    let candidate = (Number(generateTotpAtStep(this.secret, step, 6)) + 123456) % 1_000_000;
    for (let attempts = 0; attempts < 10; attempts += 1) {
      const formatted = String(candidate).padStart(6, '0');
      if (!validCodes.has(formatted)) {
        return formatted;
      }
      candidate = (candidate + 1) % 1_000_000;
    }
    throw new Error('Failed to generate non-matching wrong TOTP code');
  }
}
