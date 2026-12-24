import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const ALGORITHM = 'HS256';

/**
 * Сервис выпуска и проверки JWT (Access + Refresh), а также
 * генерации случайных идентификаторов и токенов забега.
 */
export class TokenService {
  constructor({ jwtSecret, accessTtlSec, refreshTtlSec }) {
    this.secret = jwtSecret;
    this.accessTtlSec = accessTtlSec;
    this.refreshTtlSec = refreshTtlSec;
  }

  newSessionId() {
    return crypto.randomUUID();
  }

  /** Opaque-токен забега: 32 случайных байта в hex (64 символа). */
  newRunToken() {
    return crypto.randomBytes(32).toString('hex');
  }

  /** SHA-256 хэш строки в hex. Используется для refresh-токенов и токенов забега. */
  hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
  }

  /** Сравнение хэшей за постоянное время. */
  safeEqualHex(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  }

  issueAccess({ userId, username, sessionId }) {
    return jwt.sign({ sub: String(userId), username, sid: sessionId, typ: 'access' }, this.secret, {
      algorithm: ALGORITHM,
      expiresIn: this.accessTtlSec,
      jwtid: crypto.randomUUID(),
    });
  }

  issueRefresh({ userId, sessionId }) {
    const jti = crypto.randomUUID();
    const token = jwt.sign({ sub: String(userId), sid: sessionId, typ: 'refresh' }, this.secret, {
      algorithm: ALGORITHM,
      expiresIn: this.refreshTtlSec,
      jwtid: jti,
    });
    return { token, jti };
  }

  verifyAccess(token) {
    return this.#verify(token, 'access', 'TOKEN_INVALID', 'TOKEN_EXPIRED');
  }

  verifyRefresh(token) {
    return this.#verify(token, 'refresh', 'INVALID_REFRESH_TOKEN', 'REFRESH_EXPIRED');
  }

  #verify(token, expectedType, invalidCode, expiredCode) {
    if (typeof token !== 'string' || token.length === 0) {
      return { ok: false, code: invalidCode };
    }
    try {
      const payload = jwt.verify(token, this.secret, { algorithms: [ALGORITHM] });
      if (
        !payload ||
        typeof payload !== 'object' ||
        payload.typ !== expectedType ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        typeof payload.jti !== 'string'
      ) {
        return { ok: false, code: invalidCode };
      }
      return { ok: true, payload };
    } catch (error) {
      return { ok: false, code: error?.name === 'TokenExpiredError' ? expiredCode : invalidCode };
    }
  }
}
