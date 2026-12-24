import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ENEMY,
  PLAYER,
  SCORE,
  applyDamage,
  calculateAchievements,
  calculateScore,
  enemyHp,
  enemyRadius,
  enemySpeed,
  isEliteSpawnIndex,
  levelForScore,
  maxEliteKillsFor,
  scoreForKill,
  spawnIntervalMs,
  validateRunResult,
  validateRunResultShape,
} from '../public/js/game-rules.js';

const RUN_TOKEN = 'a'.repeat(64);

describe('Unit: levelForScore — уровни и граничные значения', () => {
  it('0–79 очков соответствуют 1-му уровню, включая отрицательные значения и NaN', () => {
    assert.equal(levelForScore(0), 1);
    assert.equal(levelForScore(79), 1);
    assert.equal(levelForScore(-100), 1);
    assert.equal(levelForScore(Number.NaN), 1);
  });

  it('граница 80 очков повышает уровень до 2-го (шаг 80)', () => {
    assert.equal(levelForScore(80), 2);
    assert.equal(levelForScore(81), 2);
  });

  it('границы 160, 240 и 720 очков дают уровни 3, 4 и 10', () => {
    assert.equal(levelForScore(159), 2);
    assert.equal(levelForScore(160), 3);
    assert.equal(levelForScore(240), 4);
    assert.equal(levelForScore(719), 9);
    assert.equal(levelForScore(720), 10);
  });

  it('уровень ограничен десятым', () => {
    assert.equal(levelForScore(5000), SCORE.maxLevel);
    assert.equal(levelForScore(1_000_000), 10);
  });
});

describe('Unit: начисление очков', () => {
  it('обычный агент даёт 10 очков, элитный — 25', () => {
    assert.equal(scoreForKill(false), 10);
    assert.equal(scoreForKill(true), 25);
  });

  it('calculateScore суммирует очки обычных и элитных убийств', () => {
    assert.equal(calculateScore(0, 0), 0);
    assert.equal(calculateScore(1, 0), 10);
    assert.equal(calculateScore(1, 1), 25);
    assert.equal(calculateScore(7, 2), 100);
    assert.equal(calculateScore(40, 10), 550);
  });

  it('максимально допустимое число элитных агентов растёт с числом убийств', () => {
    assert.equal(maxEliteKillsFor(0), 0);
    assert.equal(maxEliteKillsFor(1), 1);
    assert.equal(maxEliteKillsFor(3), 2);
    assert.equal(maxEliteKillsFor(10), 4);
  });
});

describe('Unit: сложность и параметры врагов', () => {
  it('интервал появления агентов уменьшается с уровнем и не опускается ниже 360 мс', () => {
    assert.equal(spawnIntervalMs(1), 1400);
    assert.equal(spawnIntervalMs(2), 1290);
    assert.equal(spawnIntervalMs(10), 410);
    assert.equal(spawnIntervalMs(50), 410);
    assert.equal(spawnIntervalMs(0), 1400);
    assert.ok(spawnIntervalMs(10) >= 360);
  });

  it('скорость обычного агента растёт до 185, элитный агент медленнее обычного', () => {
    assert.equal(enemySpeed(1, false), 80);
    assert.equal(enemySpeed(10, false), 185);
    assert.equal(enemySpeed(10, true), 138.8);
    assert.ok(enemySpeed(5, true) < enemySpeed(5, false));
  });

  it('характеристики обычного и элитного агентов различаются', () => {
    assert.equal(enemyHp(false), ENEMY.regularHp);
    assert.equal(enemyHp(true), ENEMY.eliteHp);
    assert.equal(enemyHp(false), 40);
    assert.equal(enemyHp(true), 100);
    assert.equal(enemyRadius(false), 15);
    assert.equal(enemyRadius(true), 22);
    assert.equal(PLAYER.maxHp, 100);
  });

  it('каждый пятый появившийся агент — элитный', () => {
    const eliteIndexes = [];
    for (let index = 1; index <= 20; index += 1) {
      if (isEliteSpawnIndex(index)) eliteIndexes.push(index);
    }
    assert.deepEqual(eliteIndexes, [5, 10, 15, 20]);
    assert.equal(isEliteSpawnIndex(0), false);
    assert.equal(isEliteSpawnIndex(-5), false);
    assert.equal(isEliteSpawnIndex(5.5), false);
  });

  it('applyDamage не допускает отрицательную целостность и игнорирует некорректный урон', () => {
    assert.equal(applyDamage(100, 12), 88);
    assert.equal(applyDamage(5, 12), 0);
    assert.equal(applyDamage(50, -10), 50);
    assert.equal(applyDamage(50, 0), 50);
    assert.equal(applyDamage(Number.NaN, 10), 0);
  });
});

describe('Unit: серверная валидация результата забега', () => {
  const valid = { runToken: RUN_TOKEN, kills: 5, eliteKills: 1, score: 65, durationMs: 6000, serverElapsedMs: 6500 };

  it('корректный результат проходит проверку и нормализуется', () => {
    const result = validateRunResult(valid);
    assert.equal(result.ok, true);
    assert.deepEqual(result.value, {
      runToken: RUN_TOKEN,
      kills: 5,
      eliteKills: 1,
      score: 65,
      durationMs: 6000,
    });
  });

  it('нулевой результат (0 убийств, 0 очков) допустим', () => {
    const result = validateRunResult({ ...valid, kills: 0, eliteKills: 0, score: 0, durationMs: 1000 });
    assert.equal(result.ok, true);
  });

  it('отклоняет завышенный счёт, не соответствующий числу убийств', () => {
    const result = validateRunResult({ ...valid, score: 999_999 });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.field === 'score'));
  });

  it('отклоняет невозможную плотность убийств по времени сервера', () => {
    const result = validateRunResult({ ...valid, serverElapsedMs: 1000 });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.field === 'kills'));
  });

  it('разрешает граничное число убийств: floor(elapsed / 500) + 1', () => {
    const allowed = validateRunResult({
      ...valid,
      kills: 3,
      eliteKills: 0,
      score: 30,
      durationMs: 1000,
      serverElapsedMs: 1000,
    });
    assert.equal(allowed.ok, true);
    const tooMany = validateRunResult({
      ...valid,
      kills: 4,
      eliteKills: 0,
      score: 40,
      durationMs: 1000,
      serverElapsedMs: 1000,
    });
    assert.equal(tooMany.ok, false);
  });

  it('отклоняет длительность больше времени, прошедшего с начала забега (+допуск 1500 мс)', () => {
    assert.equal(validateRunResult({ ...valid, durationMs: 8000, serverElapsedMs: 6500 }).ok, true);
    const result = validateRunResult({ ...valid, durationMs: 8001, serverElapsedMs: 6500 });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.field === 'durationMs'));
  });

  it('отклоняет элитных агентов, если их больше общего числа убийств или недопустимо много', () => {
    const moreThanKills = validateRunResult({ ...valid, kills: 1, eliteKills: 2, score: 40, serverElapsedMs: 5000 });
    assert.equal(moreThanKills.ok, false);
    assert.ok(moreThanKills.errors.some((error) => error.field === 'eliteKills'));

    const tooManyElites = validateRunResult({ ...valid, kills: 3, eliteKills: 3, score: 75, serverElapsedMs: 5000 });
    assert.equal(tooManyElites.ok, false);
    assert.ok(tooManyElites.errors.some((error) => error.field === 'eliteKills'));
  });

  it('отклоняет отрицательные, дробные и отсутствующие поля', () => {
    for (const patch of [
      { kills: -1, score: 0 },
      { kills: 1.5, score: 15 },
      { eliteKills: -1 },
      { durationMs: -10 },
      { score: '65' },
      { kills: '5' },
      { runToken: 'not-a-token' },
      { runToken: undefined },
    ]) {
      const result = validateRunResult({ ...valid, ...patch });
      assert.equal(result.ok, false, `patch ${JSON.stringify(patch)} должен отклоняться`);
    }
    assert.equal(validateRunResult(null).ok, false);
    assert.equal(validateRunResult([]).ok, false);
  });

  it('validateRunResultShape проверяет только структуру и пропускает несогласованный счёт', () => {
    const shape = validateRunResultShape({ ...valid, score: 999_999 });
    assert.equal(shape.ok, true);
    const consistency = validateRunResult({ ...valid, score: 999_999 });
    assert.equal(consistency.ok, false);
  });
});

describe('Unit: достижения', () => {
  it('для пустого прогресса все достижения закрыты', () => {
    const achievements = calculateAchievements({ bestScore: 0, totalGames: 0, totalKills: 0 });
    assert.equal(achievements.length, 5);
    assert.equal(achievements.every((item) => item.unlocked === false), true);
  });

  it('достижения открываются на граничных значениях', () => {
    const achievements = calculateAchievements({ bestScore: 80, totalGames: 1, totalKills: 25 });
    const unlockedIds = achievements.filter((item) => item.unlocked).map((item) => item.id);
    assert.deepEqual(unlockedIds, ['first_run', 'red_pill', 'agent_hunter']);

    const legend = calculateAchievements({ bestScore: 800, totalGames: 10, totalKills: 100 });
    assert.equal(legend.every((item) => item.unlocked), true);
  });
});
