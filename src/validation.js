import { USERNAME_MAX } from '../public/js/validation-rules.js';

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Валидация тела входа: важны типы и непустые значения, сложность пароля проверяет регистрация. */
export function validateLogin(body) {
  const errors = [];
  const input = isPlainObject(body) ? body : {};
  if (typeof input.username !== 'string' || input.username.length === 0) {
    errors.push({ field: 'username', message: 'Введите логин' });
  } else if (input.username.length > USERNAME_MAX + 44) {
    errors.push({ field: 'username', message: 'Слишком длинный логин' });
  }
  if (typeof input.password !== 'string' || input.password.length === 0) {
    errors.push({ field: 'password', message: 'Введите пароль' });
  } else if (input.password.length > 128) {
    errors.push({ field: 'password', message: 'Слишком длинный пароль' });
  }
  return { ok: errors.length === 0, errors };
}

/** Валидация refresh-токена в теле запроса. */
export function validateRefreshBody(body) {
  const input = isPlainObject(body) ? body : {};
  if (typeof input.refreshToken !== 'string' || input.refreshToken.length === 0) {
    return { ok: false, errors: [{ field: 'refreshToken', message: 'Введите refreshToken' }] };
  }
  if (input.refreshToken.length > 4096) {
    return { ok: false, errors: [{ field: 'refreshToken', message: 'Слишком длинный refreshToken' }] };
  }
  return { ok: true, errors: [] };
}

/** Валидация query-параметра limit для таблицы лидеров. */
export function parseLeaderboardLimit(raw) {
  if (raw === undefined) return { ok: true, value: 10 };
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return { ok: false, errors: [{ field: 'limit', message: 'limit должен быть целым числом от 1 до 50' }] };
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 50) {
    return { ok: false, errors: [{ field: 'limit', message: 'limit должен быть целым числом от 1 до 50' }] };
  }
  return { ok: true, value };
}
