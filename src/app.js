import express from 'express';
import bcrypt from 'bcryptjs';
import { validateRegistration } from '../public/js/validation-rules.js';
import {
  calculateAchievements,
  levelForScore,
  validateRunResult,
} from '../public/js/game-rules.js';
import { isPlainObject, parseLeaderboardLimit, validateLogin, validateRefreshBody } from './validation.js';

const DUMMY_HASH = bcrypt.hashSync('matrix-dummy-password-1', 10);

function sendError(res, status, code, message, details) {
  const error = { code, message };
  if (details && details.length > 0) error.details = details;
  return res.status(status).json({ error });
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    createdAt: new Date(user.createdAt).toISOString(),
  };
}

function serializeProgress(row) {
  return {
    bestScore: row.bestScore,
    bestLevel: row.bestLevel,
    totalGames: row.totalGames,
    totalKills: row.totalKills,
    totalEliteKills: row.totalEliteKills,
    totalTimeMs: row.totalTimeMs,
    updatedAt: new Date(row.updatedAt).toISOString(),
    achievements: calculateAchievements(row),
  };
}

function clientIp(req) {
  return (req.ip || req.socket?.remoteAddress || '').slice(0, 64) || null;
}

function clientUserAgent(req) {
  return (req.get('user-agent') || '').slice(0, 250) || null;
}

/**
 * Создаёт Express-приложение. Зависимости передаются снаружи,
 * что позволяет подменять БД, часы и секреты в автотестах.
 */
export function createApp({ store, config, tokens }) {
  const now = typeof config.now === 'function' ? config.now : Date.now;
  const app = express();
  app.disable('x-powered-by');

  // Базовые заголовки безопасности. CSP не разрешает inline-скрипты и внешние ресурсы.
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    next();
  });

  if (config.staticDir) {
    app.use(
      express.static(config.staticDir, {
        index: 'index.html',
        etag: true,
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
  }

  app.use(express.json({ limit: '16kb', type: ['application/json', 'application/*+json'] }));

  const api = express.Router();

  function requireAuth(req, res, next) {
    const match = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
    if (!match) {
      return sendError(res, 401, 'TOKEN_MISSING', 'Требуется заголовок Authorization: Bearer <accessToken>');
    }
    const verified = tokens.verifyAccess(match[1]);
    if (!verified.ok) {
      const message = verified.code === 'TOKEN_EXPIRED'
        ? 'Срок действия Access Token истёк'
        : 'Access Token недействителен';
      return sendError(res, 401, verified.code, message);
    }
    const { sub, sid } = verified.payload;
    const userId = Number(sub);
    const session = store.findSessionById(sid);
    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt !== null ||
      session.expiresAt <= now()
    ) {
      return sendError(res, 401, 'SESSION_REVOKED', 'Сессия не найдена или отозвана');
    }
    req.auth = { userId, sessionId: sid, username: verified.payload.username };
    return next();
  }

  async function issueSession(req, res, user, status) {
    const createdAt = now();
    const sessionId = tokens.newSessionId();
    const refresh = tokens.issueRefresh({ userId: user.id, sessionId });
    store.createSession({
      id: sessionId,
      userId: user.id,
      refreshJti: refresh.jti,
      refreshHash: tokens.hashToken(refresh.token),
      createdAt,
      expiresAt: createdAt + config.refreshTtlSec * 1000,
      ip: clientIp(req),
      userAgent: clientUserAgent(req),
    });
    const accessToken = tokens.issueAccess({ userId: user.id, username: user.username, sessionId });
    return res.status(status).json({
      user: publicUser(user),
      tokenType: 'Bearer',
      accessToken,
      refreshToken: refresh.token,
      expiresIn: config.accessTtlSec,
    });
  }

  // --- Служебные маршруты -------------------------------------------------

  api.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'matrix-defense-api', timestamp: new Date(now()).toISOString() });
  });

  // --- Аутентификация -----------------------------------------------------

  api.post('/auth/register', async (req, res) => {
    const validation = validateRegistration(req.body);
    if (!validation.ok) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Проверьте правильность заполненных полей', validation.errors);
    }
    const { username, password } = req.body;
    if (store.findUserByUsername(username)) {
      return sendError(res, 409, 'USERNAME_TAKEN', 'Логин уже занят');
    }
    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    let user;
    try {
      user = store.createUser({ username, passwordHash, now: now() });
    } catch (error) {
      if (String(error?.message || '').includes('UNIQUE constraint failed')) {
        return sendError(res, 409, 'USERNAME_TAKEN', 'Логин уже занят');
      }
      throw error;
    }
    return issueSession(req, res, user, 201);
  });

  api.post('/auth/login', async (req, res) => {
    const validation = validateLogin(req.body);
    if (!validation.ok) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Проверьте правильность заполненных полей', validation.errors);
    }
    const { username, password } = req.body;
    const user = store.findUserByUsername(username);
    // Сравнение с фиктивным хэшем выравнивает время ответа для несуществующих логинов.
    const passwordOk = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
    if (!user || !passwordOk) {
      return sendError(res, 401, 'INVALID_CREDENTIALS', 'Неверный логин или пароль');
    }
    return issueSession(req, res, user, 200);
  });

  api.post('/auth/refresh', (req, res) => {
    const validation = validateRefreshBody(req.body);
    if (!validation.ok) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Проверьте правильность заполненных полей', validation.errors);
    }
    const refreshToken = req.body.refreshToken;
    const verified = tokens.verifyRefresh(refreshToken);
    if (!verified.ok) {
      const message = verified.code === 'REFRESH_EXPIRED'
        ? 'Срок действия Refresh Token истёк'
        : 'Refresh Token недействителен';
      return sendError(res, 401, verified.code, message);
    }
    const { sub, sid } = verified.payload;
    const session = store.findSessionById(sid);
    if (!session || session.userId !== Number(sub)) {
      return sendError(res, 401, 'INVALID_REFRESH_TOKEN', 'Refresh Token недействителен');
    }
    if (session.revokedAt !== null) {
      return sendError(res, 401, 'SESSION_REVOKED', 'Сессия отозвана');
    }
    if (session.expiresAt <= now()) {
      return sendError(res, 401, 'SESSION_EXPIRED', 'Срок действия сессии истёк');
    }
    const presentedHash = tokens.hashToken(refreshToken);
    if (!tokens.safeEqualHex(presentedHash, session.refreshHash)) {
      // Предъявлен ранее выданный (уже ротированный) токен активной сессии —
      // это признак компрометации, поэтому отзываем всю сессию.
      store.markSessionRevoked(sid, now());
      return sendError(res, 401, 'REFRESH_REUSE_DETECTED', 'Обнаружено повторное использование Refresh Token. Сессия отозвана.');
    }
    const user = store.findUserById(session.userId);
    if (!user) {
      return sendError(res, 401, 'INVALID_REFRESH_TOKEN', 'Пользователь не найден');
    }
    const rotatedAt = now();
    const newRefresh = tokens.issueRefresh({ userId: user.id, sessionId: sid });
    store.updateSessionRefresh({
      id: sid,
      refreshJti: newRefresh.jti,
      refreshHash: tokens.hashToken(newRefresh.token),
      expiresAt: rotatedAt + config.refreshTtlSec * 1000,
      lastUsedAt: rotatedAt,
    });
    const accessToken = tokens.issueAccess({ userId: user.id, username: user.username, sessionId: sid });
    return res.json({
      tokenType: 'Bearer',
      accessToken,
      refreshToken: newRefresh.token,
      expiresIn: config.accessTtlSec,
    });
  });

  api.post('/auth/logout', requireAuth, (req, res) => {
    store.markSessionRevoked(req.auth.sessionId, now());
    return res.status(204).end();
  });

  api.get('/auth/me', requireAuth, (req, res) => {
    const user = store.findUserById(req.auth.userId);
    if (!user) return sendError(res, 404, 'USER_NOT_FOUND', 'Пользователь не найден');
    return res.json({ user: publicUser(user) });
  });

  // --- Сессии -------------------------------------------------------------

  api.get('/sessions', requireAuth, (req, res) => {
    const sessions = store.listActiveSessions(req.auth.userId, now()).map((session) => ({
      id: session.id,
      createdAt: new Date(session.createdAt).toISOString(),
      lastUsedAt: session.lastUsedAt === null ? null : new Date(session.lastUsedAt).toISOString(),
      expiresAt: new Date(session.expiresAt).toISOString(),
      current: session.id === req.auth.sessionId,
      userAgent: session.userAgent,
    }));
    return res.json({ sessions });
  });

  api.delete('/sessions/:id', requireAuth, (req, res) => {
    const sessionId = req.params.id;
    const session = store.findSessionById(sessionId);
    if (!session) return sendError(res, 404, 'SESSION_NOT_FOUND', 'Сессия не найдена');
    if (session.userId !== req.auth.userId) {
      return sendError(res, 403, 'FORBIDDEN', 'Нельзя завершить чужую сессию');
    }
    store.markSessionRevoked(sessionId, now());
    return res.status(204).end();
  });

  // --- Игровые забеги и прогресс -----------------------------------------

  api.post('/game/start', requireAuth, (req, res) => {
    const runToken = tokens.newRunToken();
    const runId = tokens.hashToken(runToken);
    const startedAt = now();
    const expiresAt = startedAt + config.runTtlMs;
    store.createRun({ id: runId, userId: req.auth.userId, startedAt, expiresAt });
    return res.status(201).json({
      runToken,
      startedAt: new Date(startedAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
    });
  });

  api.get('/progress', requireAuth, (req, res) => {
    const progress = store.getProgress(req.auth.userId);
    if (!progress) return sendError(res, 404, 'PROGRESS_NOT_FOUND', 'Прогресс не найден');
    return res.json({ progress: serializeProgress(progress) });
  });

  api.get('/progress/:userId', requireAuth, (req, res) => {
    const raw = req.params.userId;
    if (!/^\d+$/.test(raw) || Number(raw) <= 0 || !Number.isSafeInteger(Number(raw))) {
      return sendError(res, 400, 'INVALID_USER_ID', 'userId должен быть положительным целым числом');
    }
    const userId = Number(raw);
    if (userId !== req.auth.userId) {
      return sendError(res, 403, 'FORBIDDEN', 'Доступ к прогрессу другого пользователя запрещён');
    }
    const progress = store.getProgress(userId);
    if (!progress) return sendError(res, 404, 'PROGRESS_NOT_FOUND', 'Прогресс не найден');
    return res.json({ progress: serializeProgress(progress) });
  });

  api.put('/progress', requireAuth, (req, res) => {
    if (!isPlainObject(req.body)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Результат забега не прошёл проверку', [
        { field: 'body', message: 'Тело запроса должно быть JSON-объектом' },
      ]);
    }
    const { runToken } = req.body;
    if (typeof runToken !== 'string' || !/^[a-f0-9]{64}$/.test(runToken)) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Результат забега не прошёл проверку', [
        { field: 'runToken', message: 'Некорректный токен забега' },
      ]);
    }
    const runId = tokens.hashToken(runToken);
    const run = store.findRun(runId);
    if (!run) return sendError(res, 404, 'RUN_NOT_FOUND', 'Игровой забег не найден');
    if (run.userId !== req.auth.userId) {
      return sendError(res, 403, 'FORBIDDEN', 'Нельзя сохранить результат чужого забега');
    }
    if (run.usedAt !== null) {
      return sendError(res, 409, 'RUN_ALREADY_USED', 'Результат этого забега уже сохранён');
    }
    const submittedAt = now();
    if (run.expiresAt <= submittedAt) {
      return sendError(res, 422, 'RUN_EXPIRED', 'Время забега истекло');
    }

    const serverElapsedMs = Math.max(0, submittedAt - run.startedAt);
    const validation = validateRunResult({ ...req.body, serverElapsedMs });
    if (!validation.ok) {
      return sendError(res, 422, 'VALIDATION_ERROR', 'Результат забега не прошёл проверку', validation.errors);
    }
    const { kills, eliteKills, durationMs, score } = validation.value;
    const level = levelForScore(score);
    const commit = store.commitRunResult({
      runId,
      userId: req.auth.userId,
      score,
      level,
      kills,
      eliteKills,
      durationMs,
      now: submittedAt,
    });
    if (!commit.ok) {
      const actual = store.findRun(runId);
      if (actual && actual.usedAt !== null) {
        return sendError(res, 409, 'RUN_ALREADY_USED', 'Результат этого забега уже сохранён');
      }
      return sendError(res, 422, 'RUN_EXPIRED', 'Время забега истекло');
    }
    return res.json({
      progress: serializeProgress(commit.progress),
      result: { score, level, kills, eliteKills, durationMs, isNewRecord: commit.isNewRecord },
    });
  });

  // --- Таблица лидеров ----------------------------------------------------

  api.get('/leaderboard', (req, res) => {
    const limit = parseLeaderboardLimit(req.query.limit);
    if (!limit.ok) {
      return sendError(res, 400, 'INVALID_LIMIT', 'Некорректный параметр limit', limit.errors);
    }
    return res.json({ items: store.getLeaderboard(limit.value), limit: limit.value });
  });

  // Подключаем API-маршруты до обработчиков 404/405.
  app.use('/api', api);

  // --- Обработка неверных методов и неизвестных маршрутов -----------------

  const ROUTES = [
    [/^\/api\/health$/, ['GET']],
    [/^\/api\/auth\/register$/, ['POST']],
    [/^\/api\/auth\/login$/, ['POST']],
    [/^\/api\/auth\/refresh$/, ['POST']],
    [/^\/api\/auth\/logout$/, ['POST']],
    [/^\/api\/auth\/me$/, ['GET']],
    [/^\/api\/sessions$/, ['GET']],
    [/^\/api\/sessions\/[^/]+$/, ['DELETE']],
    [/^\/api\/game\/start$/, ['POST']],
    [/^\/api\/progress$/, ['GET', 'PUT']],
    [/^\/api\/progress\/[^/]+$/, ['GET']],
    [/^\/api\/leaderboard$/, ['GET']],
  ];

  app.use('/api', (req, res) => {
    const fullPath = `${req.baseUrl}${req.path}`;
    const known = ROUTES.find(([pattern]) => pattern.test(fullPath));
    if (known && !known[1].includes(req.method)) {
      res.setHeader('Allow', known[1].join(', '));
      return sendError(res, 405, 'METHOD_NOT_ALLOWED', `Метод ${req.method} не поддерживается для ${fullPath}`);
    }
    return sendError(res, 404, 'NOT_FOUND', 'Маршрут не найден');
  });

  app.use((req, res) => sendError(res, 404, 'NOT_FOUND', 'Ресурс не найден'));

  // Централизованный обработчик ошибок: клиент никогда не получает стек вызовов.
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error?.type === 'entity.parse.failed') {
      return sendError(res, 400, 'BAD_JSON', 'Некорректный JSON в теле запроса');
    }
    if (error?.type === 'entity.too.large') {
      return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Тело запроса слишком большое');
    }
    if (error?.status === 415) {
      return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Неподдерживаемый тип данных');
    }
    console.error('[api] Внутренняя ошибка:', error);
    return sendError(res, 500, 'INTERNAL_ERROR', 'Внутренняя ошибка сервера');
  });

  return app;
}
