/**
 * Клиент REST API.
 * - хранит пару Access/Refresh токенов в localStorage;
 * - при 401 автоматически обновляет Access Token через /api/auth/refresh;
 * - синхронизирует обновление токенов между вкладками (Web Locks + BroadcastChannel);
 * - преобразует сетевые ошибки и ошибки API в единый класс ApiError.
 */

const AUTH_KEY = 'matrix-defense.auth.v1';
const CHANNEL_NAME = 'matrix-defense-auth';
const REFRESH_LOCK = 'matrix-defense-refresh';

export class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = Array.isArray(details) ? details : [];
  }
}

let channel = null;
if (typeof BroadcastChannel !== 'undefined') {
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'logout') {
      window.dispatchEvent(new CustomEvent('matrix:logout', { detail: { reason: data.reason || 'logout', message: data.message || '' } }));
    } else if (data.type === 'login') {
      window.dispatchEvent(new CustomEvent('matrix:login'));
    }
  });
}

window.addEventListener('storage', (event) => {
  if (event.key !== AUTH_KEY || channel) return;
  if (!event.newValue) {
    window.dispatchEvent(new CustomEvent('matrix:logout', { detail: { reason: 'remote', message: 'Сессия завершена в другой вкладке.' } }));
  }
});

export function getStoredAuth() {
  try {
    const raw = window.localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.accessToken !== 'string' || typeof parsed.refreshToken !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistAuth(auth) {
  window.localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
}

/** Обновляет данные пользователя в сохранённой сессии, не затрагивая токены. */
export function updateStoredUser(user) {
  const stored = getStoredAuth();
  if (stored) persistAuth({ ...stored, user });
}

/** Очищает локальную сессию и уведомляет текущую и другие вкладки. */
export function clearStoredAuth(reason = 'logout', message = '', broadcast = true) {
  window.localStorage.removeItem(AUTH_KEY);
  if (broadcast && channel) channel.postMessage({ type: 'logout', reason, message });
  window.dispatchEvent(new CustomEvent('matrix:logout', { detail: { reason, message, local: true } }));
}

async function rawRequest(path, { method = 'GET', body, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Нет соединения с сервером. Проверьте подключение и попробуйте снова.');
  }

  if (response.status === 204) return null;

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const apiError = payload && typeof payload === 'object' ? payload.error : null;
    throw new ApiError(
      response.status,
      apiError?.code || 'HTTP_ERROR',
      apiError?.message || `Ошибка сервера (HTTP ${response.status})`,
      apiError?.details || [],
    );
  }
  return payload;
}

async function refreshUnderLock(failedAccessToken) {
  const current = getStoredAuth();
  if (!current?.refreshToken) {
    throw new ApiError(401, 'NO_REFRESH', 'Сессия не найдена, войдите снова.');
  }
  // Пока текущая вкладка ждала блокировку, другая вкладка могла уже обновить токены.
  if (failedAccessToken && current.accessToken !== failedAccessToken) {
    return current;
  }
  const data = await rawRequest('/api/auth/refresh', {
    method: 'POST',
    body: { refreshToken: current.refreshToken },
  });
  const updated = {
    ...current,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    expiresIn: data.expiresIn,
  };
  persistAuth(updated);
  return updated;
}

let refreshPromise = null;

async function refreshAuth(failedAccessToken) {
  if (window.navigator.locks && typeof window.navigator.locks.request === 'function') {
    return window.navigator.locks.request(REFRESH_LOCK, () => refreshUnderLock(failedAccessToken));
  }
  if (!refreshPromise) {
    refreshPromise = refreshUnderLock(failedAccessToken).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

async function request(path, { method = 'GET', body, auth = true, retry = true } = {}) {
  const stored = auth ? getStoredAuth() : null;
  const usedToken = stored?.accessToken;

  try {
    return await rawRequest(path, { method, body, token: usedToken });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || !auth || !retry) {
      throw error;
    }

    let refreshed;
    try {
      refreshed = await refreshAuth(usedToken);
    } catch (refreshError) {
      // 401 от /refresh означает, что сессия отозвана/истекла — выходим из аккаунта.
      // Сетевую ошибку не трактуем как потерю сессии: токены остаются на месте.
      if (refreshError instanceof ApiError && refreshError.status === 401) {
        clearStoredAuth('expired', 'Сессия истекла. Войдите снова.');
      }
      throw refreshError;
    }

    try {
      return await rawRequest(path, { method, body, token: refreshed.accessToken });
    } catch (retryError) {
      if (retryError instanceof ApiError && retryError.status === 401) {
        clearStoredAuth('expired', 'Сессия истекла. Войдите снова.');
      }
      throw retryError;
    }
  }
}

export const api = {
  async register(username, password) {
    const data = await request('/api/auth/register', {
      method: 'POST',
      body: { username, password },
      auth: false,
    });
    persistAuth({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken, expiresIn: data.expiresIn });
    if (channel) channel.postMessage({ type: 'login' });
    return data;
  },

  async login(username, password) {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: { username, password },
      auth: false,
    });
    persistAuth({ user: data.user, accessToken: data.accessToken, refreshToken: data.refreshToken, expiresIn: data.expiresIn });
    if (channel) channel.postMessage({ type: 'login' });
    return data;
  },

  async logout() {
    await request('/api/auth/logout', { method: 'POST', auth: true });
    clearStoredAuth('logout', 'Вы вышли из аккаунта.');
  },

  async me() {
    const data = await request('/api/auth/me');
    updateStoredUser(data.user);
    return data.user;
  },

  async getProgress() {
    return request('/api/progress');
  },

  async startRun() {
    return request('/api/game/start', { method: 'POST' });
  },

  async saveResult(result) {
    return request('/api/progress', { method: 'PUT', body: result });
  },

  async getSessions() {
    return request('/api/sessions');
  },

  async revokeSession(sessionId) {
    return request(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },

  async getLeaderboard(limit = 10) {
    return request(`/api/leaderboard?limit=${encodeURIComponent(limit)}`, { auth: false });
  },
};
