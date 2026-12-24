import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN } from '../public/js/game-rules.js';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readInt(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Переменная окружения ${name} должна быть целым числом от ${min} до ${max}`);
  }
  return value;
}

function loadOrCreateSecret(secretFile) {
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  fs.mkdirSync(path.dirname(secretFile), { recursive: true });
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(secretFile, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
  return generated;
}

/**
 * Конфигурация приложения. В production JWT_SECRET обязателен;
 * локально секрет автоматически создаётся в data/.jwt-secret.
 */
export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const port = readInt(env, 'PORT', 3000, { min: 0, max: 65535 });
  const dbPath = env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(PROJECT_ROOT, 'data', 'matrix.db');
  const secretFile = env.SECRET_FILE ? path.resolve(env.SECRET_FILE) : path.join(PROJECT_ROOT, 'data', '.jwt-secret');

  let jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) {
    if (nodeEnv === 'production') {
      throw new Error('В production необходимо задать переменную окружения JWT_SECRET (не короче 32 символов)');
    }
    jwtSecret = loadOrCreateSecret(secretFile);
  }
  if (jwtSecret.length < 16) {
    throw new Error('JWT_SECRET должен содержать не менее 16 символов');
  }

  return {
    nodeEnv,
    port,
    dbPath,
    jwtSecret,
    accessTtlSec: readInt(env, 'ACCESS_TTL_SECONDS', 15 * 60, { min: 1, max: 24 * 60 * 60 }),
    refreshTtlSec: readInt(env, 'REFRESH_TTL_SECONDS', 7 * 24 * 60 * 60, { min: 1, max: 90 * 24 * 60 * 60 }),
    runTtlMs: readInt(env, 'RUN_TTL_SECONDS', Math.floor(RUN.ttlMs / 1000), { min: 1, max: 24 * 60 * 60 }) * 1000,
    bcryptRounds: readInt(env, 'BCRYPT_ROUNDS', 10, { min: 4, max: 15 }),
    staticDir: env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : path.join(PROJECT_ROOT, 'public'),
  };
}
