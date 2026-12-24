import supertest from 'supertest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { createStore } from '../src/store.js';
import { TokenService } from '../src/tokens.js';

export const TEST_SECRET = 'test-secret-0123456789abcdef-0123456789abcdef';

/** Декодирует payload JWT без проверки подписи (для тестовых утверждений). */
export function decodeJwt(token) {
  const parts = String(token).split('.');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

/**
 * Создаёт изолированное тестовое окружение: in-memory SQLite, управляемые часы,
 * приложение Express и вспомогательные методы.
 */
export function createTestContext(overrides = {}) {
  const db = createDatabase(':memory:');
  const store = createStore(db);
  const clock = { now: overrides.startAt ?? Date.UTC(2026, 0, 15, 12, 0, 0) };
  const config = {
    jwtSecret: TEST_SECRET,
    accessTtlSec: 900,
    refreshTtlSec: 3600,
    runTtlMs: 2 * 60 * 60 * 1000,
    bcryptRounds: 4,
    staticDir: null,
    ...overrides,
    now: () => clock.now,
  };
  const tokens = new TokenService(config);
  const app = createApp({ store, config, tokens });
  const request = supertest(app);

  return {
    app,
    store,
    tokens,
    config,
    clock,
    request,
    advance(ms) {
      clock.now += ms;
      return clock.now;
    },
    async register(username = 'NeoOne', password = 'Matrix123') {
      const response = await request.post('/api/auth/register').send({ username, password });
      if (response.status !== 201) {
        throw new Error(`register failed: ${response.status} ${JSON.stringify(response.body)}`);
      }
      const payload = decodeJwt(response.body.accessToken);
      return { ...response.body, sessionId: payload.sid, userId: response.body.user.id };
    },
    auth(token) {
      return { Authorization: `Bearer ${token}` };
    },
    close() {
      store.close();
    },
  };
}

/** Запускает забег и возвращает его токен. */
export async function startRun(ctx, accessToken) {
  const response = await ctx.request.post('/api/game/start').set(ctx.auth(accessToken));
  if (response.status !== 201) {
    throw new Error(`startRun failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body.runToken;
}

/** Формирует валидный результат забега с согласованными очками. */
export async function submitResult(ctx, accessToken, { kills = 0, eliteKills = 0, advanceMs = 0, durationMs = 0 } = {}) {
  const runToken = await startRun(ctx, accessToken);
  if (advanceMs > 0) ctx.advance(advanceMs);
  return ctx.request.put('/api/progress').set(ctx.auth(accessToken)).send({
    runToken,
    kills,
    eliteKills,
    score: kills * 10 + eliteKills * 15,
    durationMs,
  });
}
