import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  USERNAME_MAX,
  USERNAME_MIN,
  passwordError,
  usernameError,
  validateRegistration,
} from '../public/js/validation-rules.js';

describe('Unit: валидация логина (граничные значения 3–20)', () => {
  it('логин из 3 символов (минимум) допустим', () => {
    assert.equal(USERNAME_MIN, 3);
    assert.equal(usernameError('neo'), null);
  });

  it('логин из 2 символов (min − 1) отклоняется', () => {
    assert.match(usernameError('ab'), /от 3 до 20 символов/);
  });

  it('логин из 20 символов (максимум) допустим', () => {
    assert.equal(usernameError('a'.repeat(USERNAME_MAX)), null);
  });

  it('логин из 21 символа (max + 1) отклоняется', () => {
    assert.match(usernameError('a'.repeat(USERNAME_MAX + 1)), /от 3 до 20 символов/);
  });

  it('пустой логин, пробелы и недопустимые символы отклоняются', () => {
    assert.equal(usernameError(''), 'Введите логин');
    assert.match(usernameError('   '), /латинские буквы/);
    assert.match(usernameError('neo matrix'), /только латинские буквы/);
    assert.match(usernameError('Нео'), /только латинские буквы/);
    assert.match(usernameError('<script>'), /только латинские буквы/);
    assert.match(usernameError('neo;DROP'), /только латинские буквы/);
  });

  it('нестроковые значения отклоняются без исключений', () => {
    for (const value of [null, undefined, 123, {}, []]) {
      assert.equal(typeof usernameError(value), 'string');
    }
  });
});

describe('Unit: валидация пароля (8–64, буква + цифра)', () => {
  it('пароль из 8 символов (минимум) с буквой и цифрой допустим', () => {
    assert.equal(passwordError('Matrix12'), null);
  });

  it('пароль из 7 символов (min − 1) отклоняется', () => {
    assert.match(passwordError('Matri12'), /от 8 до 64 символов/);
  });

  it('пароль из 64 символов (максимум) допустим, из 65 — отклоняется', () => {
    const valid = `A1${'x'.repeat(62)}`;
    assert.equal(valid.length, 64);
    assert.equal(passwordError(valid), null);
    assert.match(passwordError(`${valid}x`), /от 8 до 64 символов/);
  });

  it('пароль без цифры или без латинской буквы отклоняется', () => {
    assert.match(passwordError('OnlyLetters'), /хотя бы одну латинскую букву и одну цифру/);
    assert.match(passwordError('12345678'), /хотя бы одну латинскую букву и одну цифру/);
    assert.match(passwordError('Пароль123'), /хотя бы одну латинскую букву и одну цифру/);
  });

  it('пустой пароль и нестроковые значения отклоняются', () => {
    assert.equal(passwordError(''), 'Введите пароль');
    for (const value of [null, undefined, 12345678, {}, []]) {
      assert.equal(typeof passwordError(value), 'string');
    }
  });
});

describe('Unit: validateRegistration', () => {
  it('возвращает ok=true для корректной пары', () => {
    assert.deepEqual(validateRegistration({ username: 'Trinity_01', password: 'Zion2026' }), { ok: true, errors: [] });
  });

  it('собирает ошибки по обоим полям', () => {
    const result = validateRegistration({ username: 'x', password: 'short' });
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors.map((error) => error.field).sort(), ['password', 'username']);
  });

  it('обрабатывает null, массив и строку как пустое тело', () => {
    for (const body of [null, undefined, [], 'neo']) {
      const result = validateRegistration(body);
      assert.equal(result.ok, false);
      assert.equal(result.errors.length, 2);
    }
  });
});
