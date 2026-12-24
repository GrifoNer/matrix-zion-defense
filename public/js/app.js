/**
 * UI-контроллер «Матрица: Защита Зиона»: экраны, формы, профиль, рекорды,
 * запуск/сохранение забега и обработка потери сети.
 */

import { api, ApiError, getStoredAuth, updateStoredUser } from './api.js';
import { MatrixGame } from './game.js';
import { levelForScore } from './game-rules.js';
import { validateRegistration } from './validation-rules.js';

const $ = (id) => document.getElementById(id);
const numberFormatter = new Intl.NumberFormat('ru-RU');
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const els = {
  loading: $('screen-loading'),
  auth: $('screen-auth'),
  app: $('screen-app'),
  tabLogin: $('tab-login'),
  tabRegister: $('tab-register'),
  authForm: $('auth-form'),
  authUsername: $('auth-username'),
  authPassword: $('auth-password'),
  authSubmit: $('auth-submit'),
  authError: $('auth-error'),
  authNotice: $('auth-notice'),
  authTop: $('auth-top'),
  passwordHint: $('password-hint'),
  brandHome: $('brand-home'),
  logoutBtn: $('logout-btn'),
  userName: $('user-name'),
  globalError: $('global-error'),
  navButtons: Array.from(document.querySelectorAll('.nav-btn')),
  views: {
    lobby: $('view-lobby'),
    game: $('view-game'),
    profile: $('view-profile'),
    leaderboard: $('view-leaderboard'),
  },
  lobbyBest: $('lobby-best'),
  lobbyLevel: $('lobby-level'),
  lobbyGames: $('lobby-games'),
  lobbyKills: $('lobby-kills'),
  startBtn: $('start-game-btn'),
  lobbyLeaderboardBtn: $('lobby-leaderboard-btn'),
  lobbyError: $('lobby-error'),
  gameCanvas: $('game-canvas'),
  pauseBtn: $('pause-btn'),
  overlayPause: $('overlay-pause'),
  resumeBtn: $('resume-btn'),
  finishBtn: $('finish-btn'),
  overlayResult: $('overlay-result'),
  resultCard: document.querySelector('#overlay-result .overlay-card'),
  resultTitle: $('result-title'),
  resultSubtitle: $('result-subtitle'),
  resultScore: $('result-score'),
  resultLevel: $('result-level'),
  resultKills: $('result-kills'),
  resultElite: $('result-elite'),
  resultTime: $('result-time'),
  resultStatus: $('result-status'),
  retrySaveBtn: $('retry-save-btn'),
  againBtn: $('again-btn'),
  menuBtn: $('menu-btn'),
  profileSince: $('profile-since'),
  profileUsername: $('profile-username'),
  profileRefreshBtn: $('profile-refresh-btn'),
  profileError: $('profile-error'),
  statBest: $('stat-best'),
  statLevel: $('stat-level'),
  statGames: $('stat-games'),
  statKills: $('stat-kills'),
  statElite: $('stat-elite'),
  statTime: $('stat-time'),
  achievementsSummary: $('achievements-summary'),
  achievementsList: $('achievements-list'),
  sessionsEmpty: $('sessions-empty'),
  sessionsList: $('sessions-list'),
  leaderboardRefreshBtn: $('leaderboard-refresh-btn'),
  leaderboardError: $('leaderboard-error'),
  leaderboardTable: $('leaderboard-table'),
  leaderboardBody: $('leaderboard-body'),
  leaderboardEmpty: $('leaderboard-empty'),
};

const state = {
  authMode: 'login',
  authBusy: false,
  view: 'lobby',
  progress: null,
  starting: false,
  gameLocked: false,
  currentRun: null,
  currentResult: null,
  saving: false,
  saved: false,
  wasPaused: false,
};

const EMPTY_PROGRESS = Object.freeze({
  bestScore: 0,
  bestLevel: 1,
  totalGames: 0,
  totalKills: 0,
  totalEliteKills: 0,
  totalTimeMs: 0,
  achievements: [],
});

const game = new MatrixGame({
  canvas: els.gameCanvas,
  onGameOver: handleGameOver,
  onStateChange: handleGameStateChange,
});

// ------------------------------------------------------------------ Вспомогательные функции

function formatNumber(value) {
  return numberFormatter.format(Number(value) || 0);
}

function formatClock(ms) {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSeconds < 60) return `${totalSeconds} с`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes} мин ${seconds} с`;
  const hours = Math.floor(minutes / 60);
  return `${hours} ч ${minutes % 60} мин`;
}

function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateFormatter.format(date);
}

function formatDateTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormatter.format(date);
}

function browserLabel(userAgent) {
  if (!userAgent) return 'Устройство не определено';
  if (/Edg\//.test(userAgent)) return 'Microsoft Edge';
  if (/OPR\//.test(userAgent)) return 'Opera';
  if (/Firefox\//.test(userAgent)) return 'Mozilla Firefox';
  if (/Chrome\//.test(userAgent)) return 'Google Chrome';
  if (/Safari\//.test(userAgent)) return 'Safari';
  return userAgent.slice(0, 70);
}

function errorText(error) {
  if (error instanceof ApiError) {
    if (error.details && error.details.length > 0) {
      return error.details.map((item) => item.message).join(' ');
    }
    return error.message;
  }
  return 'Произошла непредвиденная ошибка. Попробуйте ещё раз.';
}

function setBanner(element, message) {
  if (!message) {
    element.textContent = '';
    element.hidden = true;
    return;
  }
  element.textContent = message;
  element.hidden = false;
}

function showLoading() {
  els.loading.hidden = false;
  els.auth.hidden = true;
  els.app.hidden = true;
}

function showAuthScreen({ notice = '', error = '' } = {}) {
  els.loading.hidden = true;
  els.app.hidden = true;
  els.auth.hidden = false;
  setBanner(els.authNotice, notice);
  setBanner(els.authError, error);
  els.authUsername.setAttribute('aria-invalid', 'false');
  els.authPassword.setAttribute('aria-invalid', 'false');
  void loadAuthLeaderboard();
}

function showAppView(view) {
  els.loading.hidden = true;
  els.auth.hidden = true;
  els.app.hidden = false;
  navigate(view);
}

function lockNavigation(locked) {
  state.gameLocked = locked;
  els.brandHome.disabled = locked;
  els.logoutBtn.disabled = locked;
  for (const button of els.navButtons) button.disabled = locked;
}

function setCurrentUser(user) {
  updateStoredUser(user);
  const username = user?.username || 'Игрок';
  els.userName.textContent = username;
  els.profileUsername.textContent = username;
  els.profileSince.textContent = user?.createdAt
    ? `В Матрице с ${formatDate(user.createdAt)} · прогресс хранится на сервере`
    : 'Статистика сохраняется на сервере';
}

// ------------------------------------------------------------------ Авторизация

function setAuthMode(mode) {
  state.authMode = mode;
  const isRegister = mode === 'register';
  els.tabLogin.classList.toggle('is-active', !isRegister);
  els.tabRegister.classList.toggle('is-active', isRegister);
  els.tabLogin.setAttribute('aria-selected', String(!isRegister));
  els.tabRegister.setAttribute('aria-selected', String(isRegister));
  els.tabLogin.tabIndex = isRegister ? -1 : 0;
  els.tabRegister.tabIndex = isRegister ? 0 : -1;
  els.authSubmit.textContent = isRegister ? 'Создать аккаунт' : 'Войти';
  els.passwordHint.textContent = isRegister
    ? 'От 8 до 64 символов; хотя бы одна латинская буква и одна цифра.'
    : 'Пароль от аккаунта.';
  els.authPassword.setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');
  els.authUsername.setAttribute('aria-invalid', 'false');
  els.authPassword.setAttribute('aria-invalid', 'false');
  setBanner(els.authError, '');
  setBanner(els.authNotice, '');
}

function markAuthInvalid(errors) {
  els.authUsername.setAttribute('aria-invalid', String(errors.some((item) => item.field === 'username')));
  els.authPassword.setAttribute('aria-invalid', String(errors.some((item) => item.field === 'password')));
}

function setAuthBusy(busy) {
  state.authBusy = busy;
  els.authSubmit.disabled = busy;
  els.authSubmit.textContent = busy ? 'Подождите…' : state.authMode === 'register' ? 'Создать аккаунт' : 'Войти';
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (state.authBusy) return;
  setBanner(els.authNotice, '');
  const username = els.authUsername.value.trim();
  const password = els.authPassword.value;

  let errors = [];
  if (state.authMode === 'register') {
    const validation = validateRegistration({ username, password });
    if (!validation.ok) errors = validation.errors;
  } else {
    if (!username) errors.push({ field: 'username', message: 'Введите логин' });
    if (!password) errors.push({ field: 'password', message: 'Введите пароль' });
  }
  markAuthInvalid(errors);
  if (errors.length > 0) {
    setBanner(els.authError, errors.map((item) => item.message).join(' '));
    if (errors.some((item) => item.field === 'username')) els.authUsername.focus();
    else els.authPassword.focus();
    return;
  }

  setAuthBusy(true);
  setBanner(els.authError, '');
  try {
    if (state.authMode === 'register') await api.register(username, password);
    else await api.login(username, password);

    const stored = getStoredAuth();
    setCurrentUser(stored?.user);
    els.authForm.reset();
    try {
      const { progress } = await api.getProgress();
      applyProgress(progress);
    } catch {
      applyProgress(null);
    }
    showAppView('lobby');
  } catch (error) {
    if (error instanceof ApiError && error.details.length > 0) markAuthInvalid(error.details);
    setBanner(els.authError, errorText(error));
  } finally {
    setAuthBusy(false);
  }
}

async function loadAuthLeaderboard() {
  try {
    const { items } = await api.getLeaderboard(3);
    els.authTop.replaceChildren();
    if (!items || items.length === 0) {
      const item = document.createElement('li');
      item.className = 'muted';
      item.textContent = 'Рекордов пока нет — станьте первым.';
      els.authTop.append(item);
      return;
    }
    for (const entry of items) {
      const item = document.createElement('li');
      const name = document.createElement('span');
      const rank = document.createElement('span');
      rank.className = 'mini-rank';
      rank.textContent = `#${entry.rank}`;
      name.append(rank, document.createTextNode(entry.username));
      const score = document.createElement('span');
      score.className = 'mini-score';
      score.textContent = `${formatNumber(entry.bestScore)} очк.`;
      item.append(name, score);
      els.authTop.append(item);
    }
  } catch {
    els.authTop.replaceChildren();
    const item = document.createElement('li');
    item.className = 'muted';
    item.textContent = 'Рекорды временно недоступны.';
    els.authTop.append(item);
  }
}

async function handleLogout() {
  if (state.gameLocked) return;
  setBanner(els.globalError, '');
  els.logoutBtn.disabled = true;
  try {
    await api.logout();
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) {
      setBanner(els.globalError, `Не удалось выйти из аккаунта: ${errorText(error)}`);
    }
  } finally {
    if (!getStoredAuth()) els.logoutBtn.disabled = true;
    else els.logoutBtn.disabled = false;
  }
}

function handleAuthLost(detail = {}) {
  state.currentRun = null;
  state.currentResult = null;
  state.saving = false;
  state.saved = false;
  state.starting = false;
  lockNavigation(false);
  game.reset();
  hideResultOverlay();
  setBanner(els.globalError, '');
  showAuthScreen({ notice: detail.message || 'Вы вышли из аккаунта.' });
}

async function restoreSession() {
  showLoading();
  try {
    const user = await api.me();
    setCurrentUser(user);
    const { progress } = await api.getProgress();
    applyProgress(progress);
    showAppView('lobby');
  } catch (error) {
    if (error instanceof ApiError && error.status === 0) {
      showAuthScreen({ error: 'Нет соединения с сервером. Проверьте подключение и обновите страницу.' });
    } else if (error instanceof ApiError && error.status === 401) {
      showAuthScreen({ error: 'Сессия истекла. Войдите снова.' });
    } else {
      showAuthScreen({ error: errorText(error) });
    }
  }
}

// ------------------------------------------------------------------ Прогресс и навигация

function applyProgress(progress) {
  const data = progress || EMPTY_PROGRESS;
  state.progress = data;

  els.lobbyBest.textContent = formatNumber(data.bestScore);
  els.lobbyLevel.textContent = String(data.bestLevel ?? 1);
  els.lobbyGames.textContent = formatNumber(data.totalGames);
  els.lobbyKills.textContent = formatNumber(data.totalKills);

  els.statBest.textContent = formatNumber(data.bestScore);
  els.statLevel.textContent = String(data.bestLevel ?? 1);
  els.statGames.textContent = formatNumber(data.totalGames);
  els.statKills.textContent = formatNumber(data.totalKills);
  els.statElite.textContent = formatNumber(data.totalEliteKills);
  els.statTime.textContent = formatDuration(data.totalTimeMs);

  renderAchievements(Array.isArray(data.achievements) ? data.achievements : []);
  game.setBest(data.bestScore);
}

function renderAchievements(achievements) {
  els.achievementsList.replaceChildren();
  const unlocked = achievements.filter((item) => item.unlocked).length;
  els.achievementsSummary.textContent = `Открыто ${unlocked} из ${achievements.length}`;
  for (const achievement of achievements) {
    const card = document.createElement('article');
    card.className = `achievement${achievement.unlocked ? ' is-unlocked' : ''}`;

    const icon = document.createElement('span');
    icon.className = 'achievement-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = achievement.unlocked ? '✓' : '·';

    const body = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = achievement.title;
    const description = document.createElement('p');
    description.textContent = achievement.description;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = achievement.unlocked ? 'Получено' : 'Закрыто';

    body.append(title, description, badge);
    card.append(icon, body);
    els.achievementsList.append(card);
  }
}

async function loadProgress() {
  try {
    const { progress } = await api.getProgress();
    applyProgress(progress);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return;
    setBanner(els.globalError, `Не удалось обновить прогресс: ${errorText(error)}`);
  }
}

function navigate(view) {
  if (state.gameLocked && view !== 'game') return;
  state.view = view;
  for (const [name, element] of Object.entries(els.views)) element.hidden = name !== view;
  for (const button of els.navButtons) {
    const active = button.dataset.nav === view;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (view !== 'game') setBanner(els.globalError, '');
  window.scrollTo(0, 0);
  if (view === 'profile') void refreshProfile();
  else if (view === 'leaderboard') void loadLeaderboard();
  else if (view === 'lobby') void loadProgress();
}

// ------------------------------------------------------------------ Профиль и сессии

function renderSessions(sessions) {
  els.sessionsList.replaceChildren();
  const list = Array.isArray(sessions) ? sessions : [];
  els.sessionsEmpty.hidden = list.length > 0;

  for (const session of list) {
    const item = document.createElement('li');
    item.className = `session-item${session.current ? ' is-current' : ''}`;

    const info = document.createElement('div');
    const title = document.createElement('p');
    title.className = 'session-title';
    title.textContent = `${session.current ? 'Текущая сессия' : 'Сессия'} · ${browserLabel(session.userAgent)}`;
    const meta = document.createElement('p');
    meta.className = 'session-meta';
    meta.textContent = `Создана ${formatDateTime(session.createdAt)} · действует до ${formatDateTime(session.expiresAt)}`;
    info.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'session-actions';
    if (session.current) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'Эта вкладка';
      actions.append(badge);
    } else {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn--small btn--danger-ghost';
      button.textContent = 'Завершить';
      button.setAttribute('aria-label', `Завершить сессию: ${browserLabel(session.userAgent)}`);
      button.addEventListener('click', async () => {
        button.disabled = true;
        button.textContent = 'Завершаем…';
        setBanner(els.profileError, '');
        try {
          await api.revokeSession(session.id);
          await refreshProfile();
        } catch (error) {
          if (!(error instanceof ApiError && error.status === 401)) {
            setBanner(els.profileError, `Не удалось завершить сессию: ${errorText(error)}`);
            button.disabled = false;
            button.textContent = 'Завершить';
          }
        }
      });
      actions.append(button);
    }

    item.append(info, actions);
    els.sessionsList.append(item);
  }
}

async function refreshProfile() {
  setBanner(els.profileError, '');
  try {
    const [progressResponse, sessionsResponse] = await Promise.all([api.getProgress(), api.getSessions()]);
    applyProgress(progressResponse.progress);
    renderSessions(sessionsResponse.sessions);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return;
    setBanner(els.profileError, `Не удалось загрузить профиль: ${errorText(error)}`);
  }
}

// ------------------------------------------------------------------ Таблица лидеров

function renderLeaderboard(items) {
  els.leaderboardBody.replaceChildren();
  const list = Array.isArray(items) ? items : [];
  els.leaderboardTable.hidden = list.length === 0;
  els.leaderboardEmpty.hidden = list.length > 0;

  const myName = getStoredAuth()?.user?.username?.toLowerCase();
  for (const item of list) {
    const row = document.createElement('tr');
    if (myName && item.username.toLowerCase() === myName) row.classList.add('is-me');

    const cells = [
      { text: String(item.rank), className: 'col-rank' },
      { text: item.username },
      { text: formatNumber(item.bestScore), className: 'col-score' },
      { text: String(item.bestLevel), className: 'col-num' },
      { text: formatNumber(item.totalGames), className: 'col-num' },
      { text: formatNumber(item.totalKills), className: 'col-num' },
    ];
    for (const cellData of cells) {
      const cell = document.createElement('td');
      if (cellData.className) cell.className = cellData.className;
      cell.textContent = cellData.text;
      row.append(cell);
    }
    els.leaderboardBody.append(row);
  }
}

async function loadLeaderboard() {
  setBanner(els.leaderboardError, '');
  try {
    const { items } = await api.getLeaderboard(20);
    renderLeaderboard(items);
  } catch (error) {
    setBanner(els.leaderboardError, `Не удалось загрузить таблицу лидеров: ${errorText(error)}`);
  }
}

// ------------------------------------------------------------------ Игровой процесс

function handleGameStateChange(gameState) {
  if (gameState === 'paused') {
    state.wasPaused = true;
    window.setTimeout(() => els.resumeBtn.focus(), 0);
  } else if (gameState === 'playing') {
    if (state.wasPaused) {
      state.wasPaused = false;
      els.pauseBtn.focus();
    }
  } else {
    state.wasPaused = false;
  }
}

function hideResultOverlay() {
  els.overlayResult.hidden = true;
  els.retrySaveBtn.hidden = true;
}

function setResultStatus(kind, message) {
  els.resultStatus.dataset.state = kind;
  els.resultStatus.textContent = message;
}

function openResultOverlay(result) {
  els.resultTitle.textContent = 'Забег завершён';
  els.resultSubtitle.textContent = result.reason === 'surrender'
    ? 'Забег завершён досрочно — набранные очки отправлены на сервер.'
    : 'Целостность достигла нуля — агенты прорвались.';
  els.resultScore.textContent = formatNumber(result.score);
  els.resultLevel.textContent = String(levelForScore(result.score));
  els.resultKills.textContent = formatNumber(result.kills);
  els.resultElite.textContent = formatNumber(result.eliteKills);
  els.resultTime.textContent = formatClock(result.durationMs);
  setResultStatus('saving', 'Сохраняем результат…');
  els.retrySaveBtn.hidden = true;
  els.againBtn.disabled = true;
  els.menuBtn.disabled = false;
  els.overlayResult.hidden = false;
  els.resultCard.tabIndex = -1;
  els.resultCard.focus();
}

function markResultSaved(message) {
  state.saved = true;
  setResultStatus('success', message);
  els.retrySaveBtn.hidden = true;
  els.againBtn.disabled = false;
  els.againBtn.focus();
}

async function saveCurrentResult() {
  const result = state.currentResult;
  if (!result || state.saving || state.saved) return;
  state.saving = true;
  setResultStatus('saving', 'Сохраняем результат…');
  els.retrySaveBtn.hidden = true;
  try {
    const response = await api.saveResult({
      runToken: result.runToken,
      score: result.score,
      kills: result.kills,
      eliteKills: result.eliteKills,
      durationMs: result.durationMs,
    });
    state.saving = false;
    applyProgress(response.progress);
    const recordMessage = response.result.isNewRecord ? 'Новый рекорд сохранён!' : 'Результат сохранён.';
    markResultSaved(recordMessage);
  } catch (error) {
    state.saving = false;
    if (error instanceof ApiError && error.status === 401) return;

    // Ответ мог потеряться по сети, хотя сервер уже принял результат.
    if (error instanceof ApiError && error.code === 'RUN_ALREADY_USED') {
      try {
        const { progress } = await api.getProgress();
        applyProgress(progress);
        markResultSaved('Результат уже был сохранён на сервере.');
        return;
      } catch (syncError) {
        if (syncError instanceof ApiError && syncError.status === 401) return;
        setResultStatus('error', 'Результат уже сохранён, но прогресс не удалось обновить. Проверьте соединение.');
        els.retrySaveBtn.hidden = false;
        return;
      }
    }

    const retryable = error instanceof ApiError && (error.status === 0 || error.status >= 500);
    setResultStatus(
      'error',
      error instanceof ApiError && error.status === 0
        ? 'Нет соединения. Результат не сохранён — восстановите сеть и нажмите «Повторить сохранение».'
        : `Не удалось сохранить результат: ${errorText(error)}`,
    );
    if (retryable) els.retrySaveBtn.hidden = false;
  }
}

function handleGameOver(result) {
  state.currentResult = { ...result };
  state.saved = false;
  state.saving = false;
  openResultOverlay(result);
  void saveCurrentResult();
}

async function startGame() {
  if (state.starting) return;
  state.starting = true;
  setBanner(els.lobbyError, '');
  setBanner(els.globalError, '');
  hideResultOverlay();
  els.startBtn.disabled = true;
  els.startBtn.textContent = 'Подготовка…';
  try {
    const run = await api.startRun();
    state.currentRun = run;
    state.currentResult = null;
    state.saved = false;
    state.saving = false;
    lockNavigation(true);
    navigate('game');
    game.setBest(state.progress?.bestScore ?? 0);
    game.start({ runToken: run.runToken });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return;
    const wasInGameView = state.view === 'game';
    lockNavigation(false);
    game.reset();
    hideResultOverlay();
    if (wasInGameView) navigate('lobby');
    setBanner(els.lobbyError, `Не удалось начать забег: ${errorText(error)}`);
  } finally {
    state.starting = false;
    els.startBtn.disabled = false;
    els.startBtn.textContent = 'Начать забег';
  }
}

function leaveGameToLobby() {
  hideResultOverlay();
  game.reset();
  state.currentRun = null;
  state.currentResult = null;
  state.saved = false;
  state.saving = false;
  lockNavigation(false);
  navigate('lobby');
}

// ------------------------------------------------------------------ Привязка событий

function bindEvents() {
  els.tabLogin.addEventListener('click', () => setAuthMode('login'));
  els.tabRegister.addEventListener('click', () => setAuthMode('register'));
  for (const tab of [els.tabLogin, els.tabRegister]) {
    tab.addEventListener('keydown', (event) => {
      if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return;
      event.preventDefault();
      const nextMode = state.authMode === 'login' ? 'register' : 'login';
      setAuthMode(nextMode);
      (nextMode === 'login' ? els.tabLogin : els.tabRegister).focus();
    });
  }
  els.authForm.addEventListener('submit', handleAuthSubmit);
  els.authUsername.addEventListener('input', () => {
    els.authUsername.setAttribute('aria-invalid', 'false');
    setBanner(els.authError, '');
  });
  els.authPassword.addEventListener('input', () => {
    els.authPassword.setAttribute('aria-invalid', 'false');
    setBanner(els.authError, '');
  });

  els.logoutBtn.addEventListener('click', handleLogout);
  els.brandHome.addEventListener('click', () => navigate('lobby'));
  for (const button of els.navButtons) {
    button.addEventListener('click', () => navigate(button.dataset.nav));
  }

  els.startBtn.addEventListener('click', startGame);
  els.lobbyLeaderboardBtn.addEventListener('click', () => navigate('leaderboard'));
  els.pauseBtn.addEventListener('click', () => game.togglePause());
  els.resumeBtn.addEventListener('click', () => game.resume());
  els.finishBtn.addEventListener('click', () => game.finish('surrender'));
  els.retrySaveBtn.addEventListener('click', saveCurrentResult);
  els.againBtn.addEventListener('click', startGame);
  els.menuBtn.addEventListener('click', leaveGameToLobby);

  els.profileRefreshBtn.addEventListener('click', () => void refreshProfile());
  els.leaderboardRefreshBtn.addEventListener('click', () => void loadLeaderboard());

  window.addEventListener('matrix:logout', (event) => handleAuthLost(event.detail || {}));
}

async function boot() {
  bindEvents();
  setAuthMode('login');
  if (!getStoredAuth()) {
    showAuthScreen();
    return;
  }
  await restoreSession();
}

void boot();
