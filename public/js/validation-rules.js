/**
 * Правила валидации логина и пароля. Общие для браузера и сервера,
 * чтобы клиент и API предъявляли одинаковые требования.
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const USERNAME_PATTERN = /^[A-Za-z0-9_]+$/;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;

export function usernameError(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'Введите логин';
  }
  if (value.length <= USERNAME_MIN) {
    return `Логин должен содержать от ${USERNAME_MIN} до ${USERNAME_MAX} символов`;
  }
  if (value.length > USERNAME_MAX) {
    return `Логин должен содержать от ${USERNAME_MIN} до ${USERNAME_MAX} символов`;
  }
  if (!USERNAME_PATTERN.test(value)) {
    return 'Логин может содержать только латинские буквы, цифры и символ _';
  }
  return null;
}

export function passwordError(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'Введите пароль';
  }
  if (value.length < PASSWORD_MIN) {
    return `Пароль должен содержать от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов`;
  }
  if (value.length > PASSWORD_MAX) {
    return `Пароль должен содержать от ${PASSWORD_MIN} до ${PASSWORD_MAX} символов`;
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    return 'Пароль должен содержать хотя бы одну латинскую букву и одну цифру';
  }
  return null;
}

/** Валидация тела запроса регистрации. Возвращает {ok, errors[]}. */
export function validateRegistration(body) {
  const errors = [];
  const input = typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};

  const uError = usernameError(input.username);
  if (uError) errors.push({ field: 'username', message: uError });

  const pError = passwordError(input.password);
  if (pError) errors.push({ field: 'password', message: pError });

  return { ok: errors.length === 0, errors };
}
