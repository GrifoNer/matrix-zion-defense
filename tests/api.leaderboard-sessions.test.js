import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTestContext, submitResult } from './helpers.js';

describe('API: таблица лидеров', () => {
  it('GET /api/leaderboard — публичный, сортирует по лучшему счёту и исключает игроков без забегов (BUG-06)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const neo = await ctx.register('NeoOne', 'Matrix123');
    const trinity = await ctx.register('Trinity', 'Matrix123');
    const morpheus = await ctx.register('Morpheus', 'Matrix123');
    await ctx.register('ZeroPlayer', 'Matrix123');

    assert.equal((await submitResult(ctx, trinity.accessToken, { kills: 5, eliteKills: 1, advanceMs: 4000, durationMs: 3500 })).status, 200);
    assert.equal((await submitResult(ctx, neo.accessToken, { kills: 8, eliteKills: 0, advanceMs: 5000, durationMs: 4000 })).status, 200);
    assert.equal((await submitResult(ctx, morpheus.accessToken, { kills: 2, eliteKills: 0, advanceMs: 2000, durationMs: 2000 })).status, 200);

    const response = await ctx.request.get('/api/leaderboard');
    assert.equal(response.status, 200);
    assert.equal(response.body.limit, 10);
    assert.deepEqual(
      response.body.items.map((item) => [item.rank, item.username, item.bestScore, item.bestLevel, item.totalGames, item.totalKills]),
      [
        [1, 'NeoOne', 80, 2, 1, 8],
        [2, 'Trinity', 65, 1, 1, 5],
        [3, 'Morpheus', 20, 1, 1, 2],
      ],
    );
    for (const item of response.body.items) {
      assert.deepEqual(Object.keys(item).sort(), ['bestLevel', 'bestScore', 'rank', 'totalEliteKills', 'totalGames', 'totalKills', 'username']);
    }
    assert.equal(response.body.items.some((item) => item.username === 'ZeroPlayer'), false, 'игрок без завершённых забегов не должен попадать в рейтинг');
  });

  it('GET /api/leaderboard — при равном счёте выше тот, кто раньше установил рекорд, затем по алфавиту', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const alpha = await ctx.register('Alpha', 'Matrix123');
    const beta = await ctx.register('Beta', 'Matrix123');
    const gamma = await ctx.register('Gamma', 'Matrix123');

    assert.equal((await submitResult(ctx, alpha.accessToken, { kills: 3, eliteKills: 0, advanceMs: 1000, durationMs: 1000 })).status, 200);
    assert.equal((await submitResult(ctx, beta.accessToken, { kills: 3, eliteKills: 0, advanceMs: 1000, durationMs: 1000 })).status, 200);
    ctx.advance(5000);
    assert.equal((await submitResult(ctx, gamma.accessToken, { kills: 3, eliteKills: 0, advanceMs: 1000, durationMs: 1000 })).status, 200);

    const response = await ctx.request.get('/api/leaderboard');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.items.map((item) => item.username), ['Alpha', 'Beta', 'Gamma']);
  });

  it('GET /api/leaderboard — limit работает в диапазоне 1..50, по умолчанию 10', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    for (let index = 1; index <= 3; index += 1) {
      const user = await ctx.register(`player_${index}`, 'Matrix123');
      const saved = await submitResult(ctx, user.accessToken, { kills: index, eliteKills: 0, advanceMs: 2000, durationMs: 1500 });
      assert.equal(saved.status, 200);
    }

    const limited = await ctx.request.get('/api/leaderboard?limit=2');
    assert.equal(limited.status, 200);
    assert.equal(limited.body.limit, 2);
    assert.deepEqual(limited.body.items.map((item) => item.username), ['player_3', 'player_2']);

    const minimal = await ctx.request.get('/api/leaderboard?limit=1');
    assert.equal(minimal.status, 200);
    assert.equal(minimal.body.items.length, 1);

    const maximal = await ctx.request.get('/api/leaderboard?limit=50');
    assert.equal(maximal.status, 200);
    assert.equal(maximal.body.limit, 50);
    assert.equal(maximal.body.items.length, 3);
  });

  it('GET /api/leaderboard — 400 при некорректном limit', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    for (const query of ['limit=0', 'limit=51', 'limit=-1', 'limit=abc', 'limit=1.5', 'limit=2&limit=3', 'limit=']) {
      const response = await ctx.request.get(`/api/leaderboard?${query}`);
      assert.equal(response.status, 400, `запрос ?${query} должен давать 400`);
      assert.equal(response.body.error.code, 'INVALID_LIMIT');
      assert.ok(Array.isArray(response.body.error.details));
    }
  });

  it('GET /api/leaderboard — пустой список, если никто не завершил ни одного забега', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    await ctx.register('NeoOne', 'Matrix123');

    const response = await ctx.request.get('/api/leaderboard');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.items, []);
  });
});

describe('API: серверные сессии', () => {
  it('GET /api/sessions — возвращает только активные сессии пользователя и помечает текущую', async (t) => {
    const ctx = createTestContext({ refreshTtlSec: 100 });
    t.after(() => ctx.close());

    await ctx.register('NeoOne', 'Matrix123');
    ctx.advance(60_000);
    const second = await ctx.request.post('/api/auth/login').send({ username: 'NeoOne', password: 'Matrix123' });
    assert.equal(second.status, 200);
    ctx.advance(60_000);
    const third = await ctx.request
      .post('/api/auth/login')
      .set('User-Agent', 'MatrixTest/1.0')
      .send({ username: 'NeoOne', password: 'Matrix123' });
    assert.equal(third.status, 200);

    const response = await ctx.request.get('/api/sessions').set(ctx.auth(third.body.accessToken));
    assert.equal(response.status, 200);
    assert.equal(response.body.sessions.length, 2, 'первая сессия истекла по TTL и не должна возвращаться');
    assert.equal(response.body.sessions.filter((item) => item.current).length, 1);
    const current = response.body.sessions.find((item) => item.current);
    assert.equal(current.userAgent, 'MatrixTest/1.0');
    assert.equal(current.lastUsedAt, null);
    assert.equal(Number.isNaN(Date.parse(current.createdAt)), false);
    assert.equal(Number.isNaN(Date.parse(current.expiresAt)), false);
    assert.equal('refreshHash' in current, false);
    assert.equal('refreshJti' in current, false);
    assert.equal(JSON.stringify(response.body).includes('refresh'), false);
  });

  it('GET /api/sessions — 401 без токена; другой пользователь не видит чужие сессии', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const neo = await ctx.register('NeoOne', 'Matrix123');
    const trinity = await ctx.register('Trinity', 'Matrix123');

    assert.equal((await ctx.request.get('/api/sessions')).status, 401);
    const list = await ctx.request.get('/api/sessions').set(ctx.auth(trinity.accessToken));
    assert.equal(list.status, 200);
    assert.equal(list.body.sessions.length, 1);
    assert.notEqual(list.body.sessions[0].id, neo.sessionId);
  });

  it('DELETE /api/sessions/:id — своя другая сессия отзывается (204) и перестаёт работать', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const first = await ctx.register('NeoOne', 'Matrix123');
    const second = await ctx.request.post('/api/auth/login').send({ username: 'NeoOne', password: 'Matrix123' });
    assert.equal(second.status, 200);

    const revoke = await ctx.request.delete(`/api/sessions/${first.sessionId}`).set(ctx.auth(second.body.accessToken));
    assert.equal(revoke.status, 204);
    assert.equal(revoke.text, '');

    const revokedAccess = await ctx.request.get('/api/auth/me').set(ctx.auth(first.accessToken));
    assert.equal(revokedAccess.status, 401);
    assert.equal(revokedAccess.body.error.code, 'SESSION_REVOKED');
    const revokedRefresh = await ctx.request.post('/api/auth/refresh').send({ refreshToken: first.refreshToken });
    assert.equal(revokedRefresh.status, 401);
    assert.equal(revokedRefresh.body.error.code, 'SESSION_REVOKED');

    const survivor = await ctx.request.get('/api/auth/me').set(ctx.auth(second.body.accessToken));
    assert.equal(survivor.status, 200);
    const sessions = await ctx.request.get('/api/sessions').set(ctx.auth(second.body.accessToken));
    assert.equal(sessions.body.sessions.length, 1);
    assert.equal(sessions.body.sessions[0].current, true);
  });

  it('DELETE /api/sessions/:id — нельзя завершить чужую сессию (403) или несуществующую (404)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const neo = await ctx.register('NeoOne', 'Matrix123');
    const trinity = await ctx.register('Trinity', 'Matrix123');

    const foreign = await ctx.request.delete(`/api/sessions/${neo.sessionId}`).set(ctx.auth(trinity.accessToken));
    assert.equal(foreign.status, 403);
    assert.equal(foreign.body.error.code, 'FORBIDDEN');
    assert.equal(ctx.store.findSessionById(neo.sessionId).revokedAt, null, 'чужая сессия не должна отзываться');
    assert.equal((await ctx.request.get('/api/auth/me').set(ctx.auth(neo.accessToken))).status, 200);

    const missing = await ctx.request.delete('/api/sessions/00000000-0000-4000-8000-000000000000').set(ctx.auth(trinity.accessToken));
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'SESSION_NOT_FOUND');

    const noAuth = await ctx.request.delete(`/api/sessions/${neo.sessionId}`);
    assert.equal(noAuth.status, 401);
  });

  it('DELETE /api/sessions/:id — текущая сессия тоже может быть завершена (204), после чего токен недействителен', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const revoke = await ctx.request.delete(`/api/sessions/${user.sessionId}`).set(ctx.auth(user.accessToken));
    assert.equal(revoke.status, 204);
    const me = await ctx.request.get('/api/auth/me').set(ctx.auth(user.accessToken));
    assert.equal(me.status, 401);
    assert.equal(me.body.error.code, 'SESSION_REVOKED');
  });

  it('Истёкшая сессия не возвращается в списке и не даёт доступ к API', async (t) => {
    const ctx = createTestContext({ refreshTtlSec: 30 });
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    ctx.advance(30_000);

    const me = await ctx.request.get('/api/auth/me').set(ctx.auth(user.accessToken));
    assert.equal(me.status, 401);
    assert.equal(me.body.error.code, 'SESSION_REVOKED');

    const login = await ctx.request.post('/api/auth/login').send({ username: 'NeoOne', password: 'Matrix123' });
    const sessions = await ctx.request.get('/api/sessions').set(ctx.auth(login.body.accessToken));
    assert.equal(sessions.status, 200);
    assert.equal(sessions.body.sessions.length, 1);
  });
});

describe('API: общие HTTP-контракты и безопасность', () => {
  it('GET /api/health — 200 и статус ok, ответы содержат заголовки безопасности', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const response = await ctx.request.get('/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.body.status, 'ok');
    assert.equal(response.headers['x-powered-by'], undefined);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.match(response.headers['content-security-policy'], /default-src 'self'/);
    assert.match(response.headers['content-security-policy'], /script-src 'self'/);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
  });

  it('Неизвестный маршрут API — 404 NOT_FOUND, неверный метод — 405 с заголовком Allow', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const unknown = await ctx.request.get('/api/unknown').set(ctx.auth(user.accessToken));
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'NOT_FOUND');

    const unknownNested = await ctx.request.post('/api/auth/unknown/deep').send({});
    assert.equal(unknownNested.status, 404);

    const wrongMethod = await ctx.request.post('/api/leaderboard').send({});
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.body.error.code, 'METHOD_NOT_ALLOWED');
    assert.equal(wrongMethod.headers.allow, 'GET');

    const wrongAuthMethod = await ctx.request.put('/api/auth/login').send({ username: 'NeoOne', password: 'Matrix123' });
    assert.equal(wrongAuthMethod.status, 405);
    assert.equal(wrongAuthMethod.headers.allow, 'POST');

    const wrongProgressMethod = await ctx.request.delete('/api/progress').set(ctx.auth(user.accessToken));
    assert.equal(wrongProgressMethod.status, 405);
    assert.equal(wrongProgressMethod.headers.allow, 'GET, PUT');

    const wrongSessionMethod = await ctx.request.post('/api/sessions/abc').set(ctx.auth(user.accessToken)).send({});
    assert.equal(wrongSessionMethod.status, 405);
    assert.equal(wrongSessionMethod.headers.allow, 'DELETE');
  });

  it('Тело запроса больше 16 КБ отклоняется с кодом 413', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const bigBody = JSON.stringify({ username: 'a'.repeat(20_000), password: 'Matrix123' });
    const response = await ctx.request
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send(bigBody);
    assert.equal(response.status, 413);
    assert.equal(response.body.error.code, 'PAYLOAD_TOO_LARGE');
  });

  it('Неподдерживаемая Content-Type / кодировка тела отклоняется с кодом 415', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const response = await ctx.request
      .post('/api/auth/login')
      .set('Content-Type', 'application/json; charset=iso-8859-1')
      .send('{"username":"NeoOne","password":"Matrix123"}');
    assert.equal(response.status, 415);
    assert.equal(response.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(JSON.stringify(response.body).includes('stack'), false);
  });

  it('Ошибки API не раскрывают стек вызовов и внутренние детали', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const responses = await Promise.all([
      ctx.request.post('/api/auth/login').send({ username: '', password: '' }),
      ctx.request.get('/api/auth/me').set('Authorization', 'Bearer broken'),
      ctx.request.get('/api/progress/abc').set('Authorization', 'Bearer broken'),
      ctx.request.get('/api/unknown'),
      ctx.request.post('/api/leaderboard').send({}),
    ]);
    for (const response of responses) {
      assert.ok(response.status >= 400);
      const raw = JSON.stringify(response.body);
      assert.equal(raw.includes('at '), false);
      assert.equal(/node_modules|sqlite|Error:/i.test(raw), false);
      assert.equal(typeof response.body.error.code, 'string');
      assert.equal(typeof response.body.error.message, 'string');
    }
  });
});
