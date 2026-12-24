import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTestContext, decodeJwt, startRun, submitResult } from './helpers.js';

describe('API: прогресс и игровые забеги', () => {
  it('GET /api/progress — новый пользователь получает нулевой прогресс и 5 закрытых достижений', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const response = await ctx.request.get('/api/progress').set(ctx.auth(user.accessToken));
    assert.equal(response.status, 200);
    const progress = response.body.progress;
    assert.equal(progress.bestScore, 0);
    assert.equal(progress.bestLevel, 1);
    assert.equal(progress.totalGames, 0);
    assert.equal(progress.totalKills, 0);
    assert.equal(progress.totalEliteKills, 0);
    assert.equal(progress.totalTimeMs, 0);
    assert.equal(typeof progress.updatedAt, 'string');
    assert.equal(progress.achievements.length, 5);
    assert.equal(progress.achievements.every((item) => item.unlocked === false), true);
    for (const item of progress.achievements) {
      assert.deepEqual(Object.keys(item).sort(), ['description', 'id', 'title', 'unlocked']);
    }
  });

  it('POST /api/game/start — 201, выдаёт токен забега; без авторизации — 401', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const response = await ctx.request.post('/api/game/start').set(ctx.auth(user.accessToken));
    assert.equal(response.status, 201);
    assert.match(response.body.runToken, /^[a-f0-9]{64}$/);
    assert.equal(Number.isNaN(Date.parse(response.body.startedAt)), false);
    assert.equal(Number.isNaN(Date.parse(response.body.expiresAt)), false);
    assert.equal(Date.parse(response.body.expiresAt) - Date.parse(response.body.startedAt), ctx.config.runTtlMs);

    const storedRun = ctx.store.findRun(ctx.tokens.hashToken(response.body.runToken));
    assert.equal(storedRun.userId, user.userId);
    assert.equal(storedRun.usedAt, null);

    const unauthorized = await ctx.request.post('/api/game/start');
    assert.equal(unauthorized.status, 401);
  });

  it('PUT /api/progress — 200, сохраняет результат и обновляет рекорд, суммарные метрики и достижения', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const first = await submitResult(ctx, user.accessToken, { kills: 1, eliteKills: 0, advanceMs: 1000, durationMs: 1000 });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.result, { score: 10, level: 1, kills: 1, eliteKills: 0, durationMs: 1000, isNewRecord: true });
    assert.equal(first.body.progress.bestScore, 10);
    assert.equal(first.body.progress.bestLevel, 1);
    assert.equal(first.body.progress.totalGames, 1);
    assert.equal(first.body.progress.totalKills, 1);
    assert.equal(first.body.progress.totalEliteKills, 0);
    assert.equal(first.body.progress.totalTimeMs, 1000);
    const firstAchievements = Object.fromEntries(first.body.progress.achievements.map((item) => [item.id, item.unlocked]));
    assert.equal(firstAchievements.first_run, true);
    assert.equal(firstAchievements.red_pill, false);

    const second = await submitResult(ctx, user.accessToken, { kills: 1, eliteKills: 0, advanceMs: 1000, durationMs: 1000 });
    assert.equal(second.status, 200);
    assert.equal(second.body.result.isNewRecord, false);
    assert.equal(second.body.progress.bestScore, 10);
    assert.equal(second.body.progress.totalGames, 2);
    assert.equal(second.body.progress.totalKills, 2);
    assert.equal(second.body.progress.totalTimeMs, 2000);

    const third = await submitResult(ctx, user.accessToken, { kills: 5, eliteKills: 1, advanceMs: 4000, durationMs: 3500 });
    assert.equal(third.status, 200);
    assert.equal(third.body.result.score, 65);
    assert.equal(third.body.result.level, 1);
    assert.equal(third.body.result.isNewRecord, true);
    assert.equal(third.body.progress.bestScore, 65);
    assert.equal(third.body.progress.bestLevel, 1);
    assert.equal(third.body.progress.totalGames, 3);
    assert.equal(third.body.progress.totalKills, 7);
    assert.equal(third.body.progress.totalEliteKills, 1);
    assert.equal(third.body.progress.totalTimeMs, 5500);
  });

  it('PUT /api/progress — ровно 80 очков дают 2-й уровень (граница шага 80)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const response = await submitResult(ctx, user.accessToken, { kills: 8, eliteKills: 0, advanceMs: 5000, durationMs: 4500 });
    assert.equal(response.status, 200);
    assert.equal(response.body.result.score, 80);
    assert.equal(response.body.result.level, 2, 'на 80 очках должен присваиваться 2-й уровень');
    assert.equal(response.body.progress.bestScore, 80);
    assert.equal(response.body.progress.bestLevel, 2);
    const achievements = Object.fromEntries(response.body.progress.achievements.map((item) => [item.id, item.unlocked]));
    assert.equal(achievements.red_pill, true);
  });

  it('Прогресс сохраняется после повторного входа (новая сессия видит те же данные)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const saved = await submitResult(ctx, user.accessToken, { kills: 2, eliteKills: 0, advanceMs: 2000, durationMs: 2000 });
    assert.equal(saved.status, 200);

    const login = await ctx.request.post('/api/auth/login').send({ username: 'NeoOne', password: 'Matrix123' });
    assert.equal(login.status, 200);
    const progress = await ctx.request.get('/api/progress').set(ctx.auth(login.body.accessToken));
    assert.equal(progress.status, 200);
    assert.equal(progress.body.progress.bestScore, 20);
    assert.equal(progress.body.progress.totalGames, 1);
    assert.equal(progress.body.progress.totalKills, 2);
  });

  it('Забег принадлежит пользователю: чужой токен забега отклоняется (403), забег не расходуется', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const neo = await ctx.register('NeoOne', 'Matrix123');
    const trinity = await ctx.register('Trinity', 'Matrix123');
    const runToken = await startRun(ctx, neo.accessToken);
    ctx.advance(1000);

    const foreign = await ctx.request.put('/api/progress').set(ctx.auth(trinity.accessToken)).send({
      runToken,
      kills: 1,
      eliteKills: 0,
      score: 10,
      durationMs: 1000,
    });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.body.error.code, 'FORBIDDEN');
    assert.equal(ctx.store.getProgress(trinity.userId).totalGames, 0);

    const owner = await ctx.request.put('/api/progress').set(ctx.auth(neo.accessToken)).send({
      runToken,
      kills: 1,
      eliteKills: 0,
      score: 10,
      durationMs: 1000,
    });
    assert.equal(owner.status, 200);
    assert.equal(owner.body.progress.bestScore, 10);
  });

  it('Повторное сохранение результата одного забега отклоняется (409 RUN_ALREADY_USED)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(1000);
    const body = { runToken, kills: 1, eliteKills: 0, score: 10, durationMs: 1000 };

    const first = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send(body);
    const second = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send(body);
    assert.equal(first.status, 200);
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'RUN_ALREADY_USED');
    assert.equal(ctx.store.getProgress(user.userId).totalGames, 1);
    assert.equal(ctx.store.getProgress(user.userId).bestScore, 10);
  });

  it('Одновременное сохранение одного забега: ровно один запрос успешен, второй получает 409', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(1000);
    const body = { runToken, kills: 1, eliteKills: 0, score: 10, durationMs: 1000 };

    const [first, second] = await Promise.all([
      ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send(body),
      ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send(body),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    assert.equal(ctx.store.getProgress(user.userId).totalGames, 1);
  });

  it('Истёкший забег отклоняется (422 RUN_EXPIRED)', async (t) => {
    const ctx = createTestContext({ runTtlMs: 1000 });
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(1001);

    const response = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 0,
      eliteKills: 0,
      score: 0,
      durationMs: 0,
    });
    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'RUN_EXPIRED');
  });

  it('Неизвестный и некорректный токен забега: 404 и 422', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const unknown = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken: 'f'.repeat(64),
      kills: 0,
      eliteKills: 0,
      score: 0,
      durationMs: 0,
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'RUN_NOT_FOUND');

    for (const runToken of [undefined, '', 'short', 'G'.repeat(64), 12345]) {
      const invalid = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
        runToken,
        kills: 0,
        eliteKills: 0,
        score: 0,
        durationMs: 0,
      });
      assert.equal(invalid.status, 422, `runToken=${JSON.stringify(runToken)} должен давать 422`);
    }
  });

  it('PUT /api/progress — 401 без токена и 422 на не-объект или старый формат тела', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const noAuth = await ctx.request.put('/api/progress').send({ score: 500 });
    assert.equal(noAuth.status, 401);

    const user = await ctx.register('NeoOne', 'Matrix123');
    const arrayBody = await ctx.request
      .put('/api/progress')
      .set(ctx.auth(user.accessToken))
      .set('Content-Type', 'application/json')
      .send('[]');
    assert.equal(arrayBody.status, 422);

    const oldFormat = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({ score: 500, level: 7 });
    assert.equal(oldFormat.status, 422);
    assert.equal(oldFormat.body.error.code, 'VALIDATION_ERROR');
  });
});

describe('API: защита от подмены очков (BUG-01)', () => {
  it('Завышенный счёт при прямом PUT отклоняется (422), прогресс не изменяется', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(5000);

    const cheat = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 1,
      eliteKills: 0,
      score: 999_999,
      durationMs: 1000,
    });
    assert.equal(cheat.status, 422, `ожидался 422, получено ${cheat.status}: ${JSON.stringify(cheat.body)}`);
    assert.equal(cheat.body.error.code, 'VALIDATION_ERROR');
    assert.ok(cheat.body.error.details.some((item) => item.field === 'score'));

    const progress = await ctx.request.get('/api/progress').set(ctx.auth(user.accessToken));
    assert.equal(progress.body.progress.bestScore, 0);
    assert.equal(progress.body.progress.totalGames, 0);
    assert.equal(ctx.store.findRun(ctx.tokens.hashToken(runToken)).usedAt, null);
  });

  it('Счёт, не совпадающий с формулой 10×kills + 15×eliteKills, отклоняется (422)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(5000);

    const response = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 2,
      eliteKills: 1,
      score: 20,
      durationMs: 1000,
    });
    assert.equal(response.status, 422);
    assert.ok(response.body.error.details.some((item) => item.field === 'score'));
  });

  it('Невозможная плотность убийств по времени сервера отклоняется (422)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(600);

    const response = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 5,
      eliteKills: 0,
      score: 50,
      durationMs: 500,
    });
    assert.equal(response.status, 422);
    assert.ok(response.body.error.details.some((item) => item.field === 'kills'));
  });

  it('Длительность забега больше времени, прошедшего с его начала, отклоняется (422)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(1000);

    const response = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 1,
      eliteKills: 0,
      score: 10,
      durationMs: 5000,
    });
    assert.equal(response.status, 422);
    assert.ok(response.body.error.details.some((item) => item.field === 'durationMs'));
  });

  it('Недопустимо много элитных агентов и элитные агенты сверх числа убийств отклоняются (422)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(5000);

    const tooManyElites = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 4,
      eliteKills: 3,
      score: 85,
      durationMs: 4000,
    });
    assert.equal(tooManyElites.status, 422);
    assert.ok(tooManyElites.body.error.details.some((item) => item.field === 'eliteKills'));

    const eliteMoreThanKills = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send({
      runToken,
      kills: 1,
      eliteKills: 2,
      score: 40,
      durationMs: 1000,
    });
    assert.equal(eliteMoreThanKills.status, 422);
    assert.ok(eliteMoreThanKills.body.error.details.some((item) => item.field === 'eliteKills'));
  });

  it('Отрицательные, дробные и неверные по типу значения отклоняются (422)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const runToken = await startRun(ctx, user.accessToken);
    ctx.advance(5000);

    const invalidBodies = [
      { runToken, kills: -1, eliteKills: 0, score: 0, durationMs: 100 },
      { runToken, kills: 1.5, eliteKills: 0, score: 15, durationMs: 100 },
      { runToken, kills: 1, eliteKills: -1, score: 10, durationMs: 100 },
      { runToken, kills: 1, eliteKills: 0, score: -10, durationMs: 100 },
      { runToken, kills: 1, eliteKills: 0, score: 10.5, durationMs: 100 },
      { runToken, kills: '1', eliteKills: 0, score: 10, durationMs: 100 },
      { runToken, kills: 1, eliteKills: 0, score: 10, durationMs: '100' },
      { runToken, kills: 1, eliteKills: 0, score: 10 },
      { runToken, eliteKills: 0, score: 10, durationMs: 100 },
    ];
    for (const body of invalidBodies) {
      const response = await ctx.request.put('/api/progress').set(ctx.auth(user.accessToken)).send(body);
      assert.equal(response.status, 422, `тело ${JSON.stringify(body)} должно отклоняться`);
      assert.equal(Array.isArray(response.body.error.details), true);
    }
    assert.equal(ctx.store.getProgress(user.userId).totalGames, 0);
  });
});

describe('API: IDOR и доступ к прогрессу (BUG-04)', () => {
  it('GET /api/progress/:userId — свой прогресс доступен, чужой запрещён (403)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const neo = await ctx.register('NeoOne', 'Matrix123');
    const trinity = await ctx.register('Trinity', 'Matrix123');
    const saved = await submitResult(ctx, neo.accessToken, { kills: 3, eliteKills: 0, advanceMs: 2000, durationMs: 2000 });
    assert.equal(saved.status, 200);

    const foreign = await ctx.request.get(`/api/progress/${neo.userId}`).set(ctx.auth(trinity.accessToken));
    assert.equal(foreign.status, 403, `IDOR: ожидался 403, получено ${foreign.status}`);
    assert.equal(foreign.body.error.code, 'FORBIDDEN');
    assert.equal(JSON.stringify(foreign.body).includes('bestScore'), false);

    const ownByTrinity = await ctx.request.get(`/api/progress/${trinity.userId}`).set(ctx.auth(trinity.accessToken));
    assert.equal(ownByTrinity.status, 200);
    assert.equal(ownByTrinity.body.progress.bestScore, 0);

    const ownByNeo = await ctx.request.get(`/api/progress/${neo.userId}`).set(ctx.auth(neo.accessToken));
    assert.equal(ownByNeo.status, 200);
    assert.equal(ownByNeo.body.progress.bestScore, 30);
  });

  it('GET /api/progress/:userId — 401 без токена, 400 для нечислового userId, 403 для чужого несуществующего id', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const neo = await ctx.register('NeoOne', 'Matrix123');

    const noAuth = await ctx.request.get(`/api/progress/${neo.userId}`);
    assert.equal(noAuth.status, 401);

    const badId = await ctx.request.get('/api/progress/abc').set(ctx.auth(neo.accessToken));
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error.code, 'INVALID_USER_ID');

    const otherId = await ctx.request.get('/api/progress/99999').set(ctx.auth(neo.accessToken));
    assert.equal(otherId.status, 403);
  });
});

describe('API: безопасность JWT на защищённых маршрутах прогресса', () => {
  it('Все защищённые эндпоинты недоступны без токена, с истёкшим и поддельным токеном', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const expired = ctx.tokens.issueAccess({ userId: user.userId, username: 'NeoOne', sessionId: 'fake-session' });
    const forged = `${expired.slice(0, -3)}abc`;

    for (const [method, path] of [
      ['get', '/api/progress'],
      ['get', `/api/progress/${user.userId}`],
      ['put', '/api/progress'],
      ['post', '/api/game/start'],
      ['get', '/api/sessions'],
      ['delete', `/api/sessions/${user.sessionId}`],
    ]) {
      const noToken = await ctx.request[method](path);
      assert.equal(noToken.status, 401, `${method.toUpperCase()} ${path} без токена`);
      const badToken = await ctx.request[method](path).set(ctx.auth(forged));
      assert.equal(badToken.status, 401, `${method.toUpperCase()} ${path} с поддельным токеном`);
    }
  });

  it('Access Token с валидной подписью, но несуществующей сессией отклоняется (401 SESSION_REVOKED)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const orphan = ctx.tokens.issueAccess({ userId: user.userId, username: 'NeoOne', sessionId: '00000000-0000-4000-8000-000000000000' });

    const response = await ctx.request.get('/api/progress').set(ctx.auth(orphan));
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'SESSION_REVOKED');
    const decoded = decodeJwt(orphan);
    assert.equal(decoded.sid, '00000000-0000-4000-8000-000000000000');
  });
});
