/**
 * Чистые правила игры «Матрица: Защита Зиона».
 * Модуль не зависит от DOM и сервера, поэтому используется одновременно
 * фронтендом, backend-валидацией и автотестами.
 */

export const FIELD = Object.freeze({ width: 960, height: 540 });

export const PLAYER = Object.freeze({
  radius: 16,
  maxHp: 100,
  speed: 240,
  fireIntervalMs: 250,
  bulletSpeed: 580,
  bulletRadius: 4,
  bulletDamage: 20,
  bulletLifeMs: 1100,
  aimRange: 560,
  levelUpHeal: 15,
});

export const ENEMY = Object.freeze({
  regularHp: 40,
  eliteHp: 100,
  regularRadius: 15,
  eliteRadius: 22,
  contactDamage: 12,
  hitCooldownMs: 900,
  maxCount: 36,
  eliteEvery: 5,
});

export const SCORE = Object.freeze({
  regularKill: 10,
  eliteKill: 25,
  eliteBonus: 15,
  levelStep: 80,
  maxLevel: 10,
});

export const RUN = Object.freeze({
  ttlMs: 2 * 60 * 60 * 1000,
  maxKills: 5000,
  maxDurationMs: 2 * 60 * 60 * 1000,
  maxScore: 10_000_000,
  minKillIntervalMs: 500,
  killAllowance: 1,
  durationToleranceMs: 1500,
  eliteDivisor: 3,
});

/** Уровень по набранным очкам: 0–79 → 1, 80–159 → 2, …, 720+ → 10. */
export function levelForScore(score) {
  const safe = Number.isFinite(score) && score > 0 ? score : 0;
  return Math.min(SCORE.maxLevel, Math.max(1, Math.ceil(safe / SCORE.levelStep)));
}

/** Очки за одного уничтоженного агента (обычного или элитного). */
export function scoreForKill(isElite) {
  return isElite ? SCORE.eliteKill : SCORE.regularKill;
}

/** Итоговый счёт по числу убийств: kills — все убийства, eliteKills — из них элитные. */
export function calculateScore(kills, eliteKills) {
  return kills * SCORE.regularKill + eliteKills * SCORE.eliteBonus;
}

/** Максимально правдоподобное число элитных агентов среди kills убийств. */
export function maxEliteKillsFor(kills) {
  if (!Number.isInteger(kills) || kills <= 0) return 0;
  return Math.floor(kills / RUN.eliteDivisor) + 1;
}

/** Интервал появления агентов (мс) на уровне 1..10. */
export function spawnIntervalMs(level) {
  const l = Math.min(SCORE.maxLevel, Math.max(1, Math.trunc(level) || 1));
  return Math.max(360, 1400 - 110 * (l - 1));
}

/** Скорость агента (единиц поля в секунду); элитный агент медленнее обычного. */
export function enemySpeed(level, isElite = false) {
  const l = Math.min(SCORE.maxLevel, Math.max(1, Math.trunc(level) || 1));
  const regular = Math.min(185, 80 + 12 * (l - 1));
  return isElite ? Math.round(regular * 0.75 * 10) / 10 : regular;
}

export function enemyHp(isElite) {
  return isElite ? ENEMY.eliteHp : ENEMY.regularHp;
}

export function enemyRadius(isElite) {
  return isElite ? ENEMY.eliteRadius : ENEMY.regularRadius;
}

/** Каждый пятый появившийся агент — элитный (Агент Смит). */
export function isEliteSpawnIndex(spawnIndex) {
  return Number.isInteger(spawnIndex) && spawnIndex > 0 && spawnIndex % ENEMY.eliteEvery === 0;
}

export function applyDamage(hp, damage) {
  const safeHp = Number.isFinite(hp) ? hp : 0;
  const safeDamage = Number.isFinite(damage) && damage > 0 ? damage : 0;
  return Math.max(0, safeHp - safeDamage);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntegerInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Проверка только структуры и диапазонов полей результата забега.
 * Используется на раннем этапе валидации и в негативных API-тестах.
 */
export function validateRunResultShape(input) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ field: 'body', message: 'Тело запроса должно быть JSON-объектом' }] };
  }
  if (typeof input.runToken !== 'string' || !/^[a-f0-9]{64}$/.test(input.runToken)) {
    errors.push({ field: 'runToken', message: 'Некорректный токен забега' });
  }
  if (!isIntegerInRange(input.kills, 0, RUN.maxKills)) {
    errors.push({ field: 'kills', message: `kills должно быть целым числом от 0 до ${RUN.maxKills}` });
  }
  if (!isIntegerInRange(input.eliteKills, 0, RUN.maxKills)) {
    errors.push({ field: 'eliteKills', message: `eliteKills должно быть целым числом от 0 до ${RUN.maxKills}` });
  }
  if (!isIntegerInRange(input.durationMs, 0, RUN.maxDurationMs)) {
    errors.push({ field: 'durationMs', message: 'durationMs должно быть целым числом от 0 до 7200000' });
  }
  if (!isIntegerInRange(input.score, 0, RUN.maxScore)) {
    errors.push({ field: 'score', message: `score должно быть целым числом от 0 до ${RUN.maxScore}` });
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Полная серверная проверка результата забега:
 * структура + согласованность очков с убийствами + правдоподобность по времени сервера.
 */
export function validateRunResult(input) {
  const shape = validateRunResultShape(input);
  if (!shape.ok) return shape;

  const errors = [];
  const { kills, eliteKills, durationMs, score } = input;
  const serverElapsedMs = Number.isFinite(input.serverElapsedMs) && input.serverElapsedMs > 0
    ? input.serverElapsedMs
    : 0;

  if (eliteKills > kills) {
    errors.push({ field: 'eliteKills', message: 'Элитных агентов не может быть больше общего числа убийств' });
  }
  if (eliteKills > maxEliteKillsFor(kills)) {
    errors.push({ field: 'eliteKills', message: 'Слишком много элитных агентов для указанного числа убийств' });
  }

  const maxKillsByTime = Math.floor(serverElapsedMs / RUN.minKillIntervalMs) + RUN.killAllowance;
  if (kills > maxKillsByTime) {
    errors.push({ field: 'kills', message: 'Невозможная плотность убийств для указанного времени забега' });
  }
  if (durationMs > serverElapsedMs + RUN.durationToleranceMs) {
    errors.push({ field: 'durationMs', message: 'Длительность забега превышает время, прошедшее с его начала' });
  }

  const expectedScore = calculateScore(kills, eliteKills);
  if (score !== expectedScore) {
    errors.push({ field: 'score', message: 'Счёт не соответствует числу уничтоженных агентов' });
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { runToken: input.runToken, kills, eliteKills, durationMs, score },
  };
}

const ACHIEVEMENTS = Object.freeze([
  { id: 'first_run', title: 'Первый забег', description: 'Завершить первую партию', test: (p) => p.totalGames >= 1 },
  { id: 'red_pill', title: 'Красная таблетка', description: 'Достичь 2-го уровня (80 очков)', test: (p) => p.bestScore >= 80 },
  { id: 'agent_hunter', title: 'Охотник на агентов', description: 'Уничтожить 25 агентов', test: (p) => p.totalKills >= 25 },
  { id: 'the_one', title: 'Избранный', description: 'Набрать 400 очков за забег', test: (p) => p.bestScore >= 400 },
  { id: 'zion_legend', title: 'Легенда Зиона', description: 'Набрать 800 очков за забег', test: (p) => p.bestScore >= 800 },
]);

/** Список достижений с признаком unlocked для текущего прогресса. */
export function calculateAchievements(progress) {
  const p = {
    bestScore: Number(progress?.bestScore) || 0,
    totalGames: Number(progress?.totalGames) || 0,
    totalKills: Number(progress?.totalKills) || 0,
  };
  return ACHIEVEMENTS.map(({ id, title, description, test }) => ({
    id,
    title,
    description,
    unlocked: Boolean(test(p)),
  }));
}
