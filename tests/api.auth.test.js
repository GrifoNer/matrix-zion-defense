import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { TEST_SECRET, createTestContext, decodeJwt } from './helpers.js';

describe('API: регистрация', () => {
  it('POST /api/auth/register — 201, выдаёт пару JWT и не раскрывает хэш пароля', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const response = await ctx.request.post('/api/auth/register').send({ username: 'NeoOne', password: 'Matrix123' });
    assert.equal(response.status, 201);
    assert.equal(response.body.tokenType, 'Bearer');
    assert.equal(response.body.expiresIn, 900);
    assert.equal(typeof response.body.accessToken, 'string');
    assert.equal(typeof response.body.refreshToken, 'string');
    assert.deepEqual(Object.keys(response.body.user).sort(), ['createdAt', 'id', 'username']);
    assert.equal(response.body.user.username, 'NeoOne');
    assert.equal(JSON.stringify(response.body).includes('passwordHash'), false);
    assert.equal(JSON.stringify(response.body).includes('Matrix123'), false);

    const accessPayload = decodeJwt(response.body.accessToken);
    const refreshPayload = decodeJwt(response.body.refreshToken);
    assert.equal(accessPayload.typ, 'access');
    assert.equal(refreshPayload.typ, 'refresh');
    assert.equal(accessPayload.sid, refreshPayload.sid);
    assert.equal(accessPayload.sub, String(response.body.user.id));

    const dbUser = ctx.store.findUserByUsername('NeoOne');
    assert.notEqual(dbUser.passwordHash, 'Matrix123');
    assert.match(dbUser.passwordHash, /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare('Matrix123', dbUser.passwordHash), true);

    const session = ctx.store.findSessionById(accessPayload.sid);
    assert.equal(session.userId, response.body.user.id);
    assert.equal(session.revokedAt, null);
    assert.notEqual(session.refreshHash, response.body.refreshToken);
    assert.match(session.refreshHash, /^[a-f0-9]{64}$/);
  });

  it('POST /api/auth/register — 409 при дубликате логина (без учёта регистра)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    await ctx.register('NeoOne', 'Matrix123');

    const duplicate = await ctx.request.post('/api/auth/register').send({ username: 'NeoOne', password: 'Another123' });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'USERNAME_TAKEN');

    const caseDuplicate = await ctx.request.post('/api/auth/register').send({ username: 'nEoOne', password: 'Another123' });
    assert.equal(caseDuplicate.status, 409);
    assert.equal(caseDuplicate.body.error.code, 'USERNAME_TAKEN');
  });

  it('POST /api/auth/register — логин из 3 символов (граница min) допускается', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const response = await ctx.request.post('/api/auth/register').send({ username: 'neo', password: 'Matrix123' });
    assert.equal(response.status, 201, `ожидался 201, получено ${response.status}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.user.username, 'neo');
  });

  it('POST /api/auth/register — логин из 20 символов допускается, из 2 и 21 — отклоняется (422)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const max = await ctx.request.post('/api/auth/register').send({ username: 'a'.repeat(20), password: 'Matrix123' });
    assert.equal(max.status, 201);

    for (const username of ['ab', 'a'.repeat(21)]) {
      const response = await ctx.request.post('/api/auth/register').send({ username, password: 'Matrix123' });
      assert.equal(response.status, 422, `логин длины ${username.length} должен отклоняться`);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.ok(response.body.error.details.some((item) => item.field === 'username'));
    }
  });

  it('POST /api/auth/register — 422 на пустые поля, отсутствующие поля и неверные типы', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const invalidBodies = [
      {},
      { username: '', password: '' },
      { username: 'neo' },
      { password: 'Matrix123' },
      { username: 12345, password: 'Matrix123' },
      { username: 'neo', password: 12345678 },
      { username: ['neo'], password: { a: 1 } },
      { username: 'neo matrix', password: 'Matrix123' },
      { username: 'neo', password: 'short1' },
      { username: 'neo', password: 'OnlyLetters' },
      { username: 'neo', password: '12345678' },
      { username: 'x'.repeat(500), password: 'Matrix123' },
    ];
    for (const body of invalidBodies) {
      const response = await ctx.request.post('/api/auth/register').send(body);
      assert.equal(response.status, 422, `тело ${JSON.stringify(body).slice(0, 80)} должно давать 422`);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.ok(Array.isArray(response.body.error.details));
      assert.ok(response.body.error.details.length > 0);
    }

    const arrayBody = await ctx.request.post('/api/auth/register').set('Content-Type', 'application/json').send('[]');
    assert.equal(arrayBody.status, 422);
  });

  it('POST /api/auth/register — некорректный JSON возвращает 400 Bad Request', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    const response = await ctx.request
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"username": "neo", ');
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'BAD_JSON');
  });
});

describe('API: вход, профиль и Access Token', () => {
  it('POST /api/auth/login — 200, создаёт новую сессию и возвращает токены', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const registered = await ctx.register('NeoOne', 'Matrix123');

    const login = await ctx.request.post('/api/auth/login').send({ username: 'neoone', password: 'Matrix123' });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.id, registered.userId);
    assert.notEqual(login.body.refreshToken, registered.refreshToken);
    const newSessionId = decodeJwt(login.body.accessToken).sid;
    assert.notEqual(newSessionId, registered.sessionId);
    assert.equal(ctx.store.listActiveSessions(registered.userId, ctx.clock.now).length, 2);

    const me = await ctx.request.get('/api/auth/me').set(ctx.auth(login.body.accessToken));
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, 'NeoOne');
  });

  it('POST /api/auth/login — 401 при неверном пароле и несуществующем пользователе', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    await ctx.register('NeoOne', 'Matrix123');

    const wrongPassword = await ctx.request.post('/api/auth/login').send({ username: 'NeoOne', password: 'Wrong12345' });
    const unknownUser = await ctx.request.post('/api/auth/login').send({ username: 'Ghost', password: 'Matrix123' });
    for (const response of [wrongPassword, unknownUser]) {
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'INVALID_CREDENTIALS');
      assert.equal(response.body.accessToken, undefined);
    }
    assert.equal(ctx.store.listActiveSessions(1, ctx.clock.now).length, 1);
  });

  it('POST /api/auth/login — 422 на пустые поля и неверные типы', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    for (const body of [{}, { username: '', password: '' }, { username: 42, password: [] }, { username: 'neo' }]) {
      const response = await ctx.request.post('/api/auth/login').send(body);
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    }
  });

  it('GET /api/auth/me — 401 без токена, с некорректной схемой и мусорным токеном', async (t) => {
    const ctx = createTestContext({ staticDir: null });
    t.after(() => ctx.close());

    const noHeader = await ctx.request.get('/api/auth/me');
    assert.equal(noHeader.status, 401);
    assert.equal(noHeader.body.error.code, 'TOKEN_MISSING');

    const wrongScheme = await ctx.request.get('/api/auth/me').set('Authorization', 'Basic abc');
    assert.equal(wrongScheme.status, 401);
    assert.equal(wrongScheme.body.error.code, 'TOKEN_MISSING');

    const garbage = await ctx.request.get('/api/auth/me').set('Authorization', 'Bearer not.a.jwt');
    assert.equal(garbage.status, 401);
    assert.equal(garbage.body.error.code, 'TOKEN_INVALID');
  });

  it('Access Token с изменённым payload или подписью отклоняется (401 TOKEN_INVALID)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const [header, payload, signature] = user.accessToken.split('.');
    const decoded = decodeJwt(user.accessToken);

    const forgedPayload = Buffer.from(JSON.stringify({ ...decoded, sub: '999', username: 'Admin' })).toString('base64url');
    const payloadTampered = `${header}.${forgedPayload}.${signature}`;
    const lastChar = signature.at(-1) === 'A' ? 'B' : 'A';
    const signatureTampered = `${header}.${payload}.${signature.slice(0, -1)}${lastChar}`;
    const noneAlgorithm = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${payload}.`;

    for (const token of [payloadTampered, signatureTampered, noneAlgorithm]) {
      const response = await ctx.request.get('/api/auth/me').set(ctx.auth(token));
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'TOKEN_INVALID');
    }
  });

  it('Access Token с истёкшим сроком действия отклоняется (401 TOKEN_EXPIRED)', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    const expired = jwt.sign(
      { sub: String(user.userId), username: 'NeoOne', sid: user.sessionId, typ: 'access' },
      TEST_SECRET,
      { algorithm: 'HS256', expiresIn: -10, jwtid: 'expired-test-jti' },
    );

    const response = await ctx.request.get('/api/auth/me').set(ctx.auth(expired));
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'TOKEN_EXPIRED');
  });

  it('Refresh Token нельзя использовать как Access Token и наоборот', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const refreshAsAccess = await ctx.request.get('/api/auth/me').set(ctx.auth(user.refreshToken));
    assert.equal(refreshAsAccess.status, 401);
    assert.equal(refreshAsAccess.body.error.code, 'TOKEN_INVALID');

    const accessAsRefresh = await ctx.request.post('/api/auth/refresh').send({ refreshToken: user.accessToken });
    assert.equal(accessAsRefresh.status, 401);
    assert.equal(accessAsRefresh.body.error.code, 'INVALID_REFRESH_TOKEN');
  });
});

describe('API: Refresh-поток и отзыв сессий', () => {
  it('POST /api/auth/refresh — 200, ротация Refresh Token; повторное использование старого токена отзывает сессию', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const refreshed = await ctx.request.post('/api/auth/refresh').send({ refreshToken: user.refreshToken });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.tokenType, 'Bearer');
    assert.notEqual(refreshed.body.refreshToken, user.refreshToken);
    assert.notEqual(refreshed.body.accessToken, user.accessToken);
    assert.equal(decodeJwt(refreshed.body.accessToken).sid, user.sessionId);

    const meWithNewAccess = await ctx.request.get('/api/auth/me').set(ctx.auth(refreshed.body.accessToken));
    assert.equal(meWithNewAccess.status, 200);

    // Старый (уже ротированный) Refresh Token — признак повторного использования.
    const reuse = await ctx.request.post('/api/auth/refresh').send({ refreshToken: user.refreshToken });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.body.error.code, 'REFRESH_REUSE_DETECTED');
    assert.notEqual(ctx.store.findSessionById(user.sessionId).revokedAt, null);

    // После отзыва сессии не работает даже новый Refresh Token.
    const newRefreshAfterReuse = await ctx.request.post('/api/auth/refresh').send({ refreshToken: refreshed.body.refreshToken });
    assert.equal(newRefreshAfterReuse.status, 401);
    assert.equal(newRefreshAfterReuse.body.error.code, 'SESSION_REVOKED');
  });

  it('POST /api/auth/refresh — 422 без refreshToken, 401 с некорректным токеном', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());

    for (const body of [{}, { refreshToken: '' }, { refreshToken: 123 }]) {
      const response = await ctx.request.post('/api/auth/refresh').send(body);
      assert.equal(response.status, 422);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    }
    const invalid = await ctx.request.post('/api/auth/refresh').send({ refreshToken: 'not-a-valid-token' });
    assert.equal(invalid.status, 401);
    assert.equal(invalid.body.error.code, 'INVALID_REFRESH_TOKEN');
  });

  it('POST /api/auth/logout — 204; после выхода Refresh Token отклоняется (401), Access Token тоже', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');

    const logout = await ctx.request.post('/api/auth/logout').set(ctx.auth(user.accessToken));
    assert.equal(logout.status, 204);
    assert.equal(logout.text, '');
    assert.notEqual(ctx.store.findSessionById(user.sessionId).revokedAt, null);

    const refreshAfterLogout = await ctx.request.post('/api/auth/refresh').send({ refreshToken: user.refreshToken });
    assert.equal(
      refreshAfterLogout.status,
      401,
      `после logout /refresh должен вернуть 401, получено ${refreshAfterLogout.status}`,
    );
    assert.equal(refreshAfterLogout.body.error.code, 'SESSION_REVOKED');
    assert.equal(refreshAfterLogout.body.accessToken, undefined);

    const meAfterLogout = await ctx.request.get('/api/auth/me').set(ctx.auth(user.accessToken));
    assert.equal(meAfterLogout.status, 401);
    assert.equal(meAfterLogout.body.error.code, 'SESSION_REVOKED');

    const repeatedLogout = await ctx.request.post('/api/auth/logout').set(ctx.auth(user.accessToken));
    assert.equal(repeatedLogout.status, 401);
  });

  it('POST /api/auth/logout — 401 без токена', async (t) => {
    const ctx = createTestContext();
    t.after(() => ctx.close());
    const response = await ctx.request.post('/api/auth/logout');
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'TOKEN_MISSING');
  });

  it('Сессия с истёкшим сроком действия не обновляется (401 SESSION_EXPIRED) и не даёт доступ к API', async (t) => {
    const ctx = createTestContext({ refreshTtlSec: 10 });
    t.after(() => ctx.close());
    const user = await ctx.register('NeoOne', 'Matrix123');
    ctx.advance(11_000);

    const refresh = await ctx.request.post('/api/auth/refresh').send({ refreshToken: user.refreshToken });
    assert.equal(refresh.status, 401);
    assert.equal(refresh.body.error.code, 'SESSION_EXPIRED');

    const me = await ctx.request.get('/api/auth/me').set(ctx.auth(user.accessToken));
    assert.equal(me.status, 401);
    assert.equal(me.body.error.code, 'SESSION_REVOKED');
  });
});
