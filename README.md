# Матрица: Защита Зиона (game)

Браузерная аркада (top-down шутер) на HTML5 Canvas с серверной частью на Node.js 24 + Express 5 + `node:sqlite`.
Клиент — vanilla ES modules без внешних библиотек и ресурсов (CSP `default-src 'self'`).

Репозиторий: https://github.com/GrifoNer/matrix-zion-defense (ветка `main`, тег `v0.1.0`).

## Запуск

```powershell
npm ci
npm start              # node src/server.js, по умолчанию http://127.0.0.1:3000
npm run dev            # с --watch
npm run lint           # ESLint 9 (flat config)
npm test               # node --test --test-concurrency=1 "tests/*.test.js"
npm run test:coverage  # покрытие (node --test --experimental-test-coverage)
npm run build          # scripts/build.js: проверка файлов и синтаксиса, сборка dist/
npm run ci             # lint + test + build (локальный аналог GitHub Actions)
```

Переменные окружения: `PORT` (3000), `NODE_ENV`, `DB_PATH` (`data/matrix.db`), `JWT_SECRET` (обязателен
при `NODE_ENV=production`, ≥ 32 символов; в development создаётся `data/.jwt-secret`), `SECRET_FILE`,
`ACCESS_TTL_SECONDS` (900), `REFRESH_TTL_SECONDS` (604800), `RUN_TTL_SECONDS` (7200), `BCRYPT_ROUNDS` (10),
`STATIC_DIR`. Пример — `.env.example`.

## Игра

- Поле 960×540 px, арена масштабируется под экран; игрок — «Избранный» (100 HP, 240 px/с), движение WASD/стрелками
  или зажатием мыши/пальца, авто-прицел и авто-огонь по ближайшему агенту (радиус 560 px, выстрел каждые 250 мс, урон 20).
- Обычный агент — 40 HP (2 попадания), 10 очков; элитный «Агент Смит» (каждый 5-й спавн) — 100 HP (5 попаданий), 25 очков.
- `score = 10 × kills + 15 × eliteKills`, `level = min(10, 1 + floor(score / 80))`, при новом уровне +15 HP.
- Контактный урон 12 HP с кулдауном 0.9 с на агента; при HP 0 — поражение. Из паузы (P/Escape) можно
  «Завершить и сохранить забег». Авто-пауза при скрытии вкладки.
- Правила вынесены в общий модуль `public/js/game-rules.js` и используются клиентом, сервером и тестами.

## REST API

| Метод | Маршрут | Доступ | Назначение |
|---|---|---|---|
| GET | `/api/health` | публичный | статус сервиса |
| POST | `/api/auth/register` | публичный | регистрация (201), bcrypt-хэш пароля |
| POST | `/api/auth/login` | публичный | вход, создание серверной сессии, пара Access + Refresh |
| POST | `/api/auth/refresh` | Refresh в теле | ротация Refresh; повторное использование старого токена отзывает сессию |
| POST | `/api/auth/logout` | Access | отзыв текущей сессии (204) |
| GET | `/api/auth/me` | Access | профиль пользователя |
| GET | `/api/sessions` | Access | активные серверные сессии, текущая помечена |
| DELETE | `/api/sessions/:id` | Access | отзыв своей сессии (204); чужая — 403, несуществующая — 404 |
| POST | `/api/game/start` | Access | выдача одноразового токена забега (201, SHA-256 в `game_runs.id`) |
| GET | `/api/progress` | Access | прогресс, достижения |
| PUT | `/api/progress` | Access | сохранение результата забега с серверной проверкой (200) |
| GET | `/api/progress/:userId` | Access | свой прогресс (200); чужой — 403 (IDOR) |
| GET | `/api/leaderboard` | публичный | таблица лидеров (`limit` 1…50, по умолчанию 10) |

Формат ошибок: `{ "error": { "code", "message", "details"? } }`. Коды: 200, 201, 204, 400, 401, 403, 404, 405,
409, 413, 415, 422 (500 — только для необработанных исключений). JWT: HS256, Access 15 мин, Refresh 7 дней,
`typ: access|refresh`, `sub`, `sid`, `jti`; Refresh Token хранится в БД как SHA-256 + `jti`. Выход отзывает сессию
немедленно (Access и Refresh отклоняются с 401 `SESSION_REVOKED`).

Античит: `POST /api/game/start` выдаёт `runToken` (32 случайных байта hex); `PUT /api/progress` проверяет
формулу счёта, число элитных агентов, плотность убийств по серверному времени и длительность забега;
повторное использование забега — 409 `RUN_ALREADY_USED`, истёкший — 422 `RUN_EXPIRED`, чужой — 403, неизвестный — 404.

## Структура

```
src/        server.js, app.js, routes/*, store.js, db.js, tokens.js, validation*.js, schema.sql
public/     index.html, css/styles.css, js/{api.js,app.js,game.js,game-rules.js,...}
tests/      Unit (правила, достижения, валидация) и Integration (HTTP, JWT, сессии, прогресс, античит, IDOR)
scripts/    build.js
report/     итоговый отчёт по практике: Отчет_УП_841_Матрица.docx и .pdf
.github/workflows/ci.yml   workflow GitHub Actions: npm ci, lint, test, build
```

## Отчёт по практике

Итоговый отчёт (91 страница; титульный лист, содержание, введение, разделы 1–5, заключение, список
источников, приложения А–Г) находится в каталоге `report/`:

- `report/Отчет_УП_841_Матрица.docx`
- `report/Отчет_УП_841_Матрица.pdf`

Титульный лист содержит прочерки в полях «Выполнил», «Ф.И.О.», «Руководитель», «Оценка» — их нужно
заполнить вручную. Исходники сборки отчёта и полный комплект артефактов тестирования хранятся вне
репозитория (каталоги `report/` и `testing/` проекта).

## История версий

Коммит `de0feaf` (тег `v0.1.0`) — исходная версия с 8 дефектами; исправления — отдельными коммитами
`d5cc7ef`, `05e9c54`, `c178c8a`, `89920c7`, `3dcee81`, `92ac0c6`, `d192603`, `bf01739` (BUG-01…BUG-08),
затем `c3c3260` (workflow CI), `7a195c1` (автотест ответа 415). Последним добавлен коммит `docs` с README и
итоговыми файлами отчёта в `report/`. Подробности — в отчёте по практике (раздел 5).
