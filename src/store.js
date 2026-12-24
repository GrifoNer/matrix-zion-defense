/**
 * Слой доступа к данным. Все SQL-запросы параметризованы —
 * конкатенация пользовательского ввода в SQL не используется.
 */

function mapUser(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    username: row.username,
    passwordHash: row.password_hash,
    createdAt: Number(row.created_at),
  };
}

function mapSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: Number(row.user_id),
    refreshJti: row.refresh_jti,
    refreshHash: row.refresh_hash,
    createdAt: Number(row.created_at),
    expiresAt: Number(row.expires_at),
    lastUsedAt: row.last_used_at === null ? null : Number(row.last_used_at),
    revokedAt: row.revoked_at === null ? null : Number(row.revoked_at),
    ip: row.ip,
    userAgent: row.user_agent,
  };
}

function mapProgress(row) {
  if (!row) return null;
  return {
    userId: Number(row.user_id),
    bestScore: Number(row.best_score),
    bestLevel: Number(row.best_level),
    totalGames: Number(row.total_games),
    totalKills: Number(row.total_kills),
    totalEliteKills: Number(row.total_elite_kills),
    totalTimeMs: Number(row.total_time_ms),
    updatedAt: Number(row.updated_at),
  };
}

function mapRun(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: Number(row.user_id),
    startedAt: Number(row.started_at),
    expiresAt: Number(row.expires_at),
    usedAt: row.used_at === null ? null : Number(row.used_at),
  };
}

export function createStore(db) {
  const stmts = {
    insertUser: db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)'),
    insertProgress: db.prepare(
      'INSERT INTO progress (user_id, best_score, best_level, total_games, total_kills, total_elite_kills, total_time_ms, updated_at) VALUES (?, 0, 1, 0, 0, 0, 0, ?)',
    ),
    userByUsername: db.prepare('SELECT * FROM users WHERE username = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    insertSession: db.prepare(
      'INSERT INTO sessions (id, user_id, refresh_jti, refresh_hash, created_at, expires_at, last_used_at, revoked_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)',
    ),
    sessionById: db.prepare('SELECT * FROM sessions WHERE id = ?'),
    updateSessionRefresh: db.prepare(
      'UPDATE sessions SET refresh_jti = ?, refresh_hash = ?, expires_at = ?, last_used_at = ? WHERE id = ?',
    ),
    revokeSession: db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL'),
    activeSessionsByUser: db.prepare(
      'SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC, id DESC',
    ),
    progressByUser: db.prepare('SELECT * FROM progress WHERE user_id = ?'),
    insertRun: db.prepare('INSERT INTO game_runs (id, user_id, started_at, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)'),
    runById: db.prepare('SELECT * FROM game_runs WHERE id = ?'),
    useRun: db.prepare(
      'UPDATE game_runs SET used_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?',
    ),
    updateProgress: db.prepare(
      `UPDATE progress
          SET best_score = ?, best_level = ?, total_games = total_games + 1,
              total_kills = total_kills + ?, total_elite_kills = total_elite_kills + ?,
              total_time_ms = total_time_ms + ?, updated_at = ?
        WHERE user_id = ?`,
    ),
  };

  function inTransaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Исходная ошибка важнее ошибки отката.
      }
      throw error;
    }
  }

  return {
    /** Создаёт пользователя и пустую запись прогресса атомарно. */
    createUser({ username, passwordHash, now }) {
      return inTransaction(() => {
        const info = stmts.insertUser.run(username, passwordHash, now);
        const id = Number(info.lastInsertRowid);
        stmts.insertProgress.run(id, now);
        return mapUser(stmts.userById.get(id));
      });
    },

    findUserByUsername(username) {
      return mapUser(stmts.userByUsername.get(username));
    },

    findUserById(id) {
      return mapUser(stmts.userById.get(id));
    },

    createSession({ id, userId, refreshJti, refreshHash, createdAt, expiresAt, ip, userAgent }) {
      stmts.insertSession.run(id, userId, refreshJti, refreshHash, createdAt, expiresAt, ip ?? null, userAgent ?? null);
    },

    findSessionById(id) {
      return mapSession(stmts.sessionById.get(id));
    },

    updateSessionRefresh({ id, refreshJti, refreshHash, expiresAt, lastUsedAt }) {
      stmts.updateSessionRefresh.run(refreshJti, refreshHash, expiresAt, lastUsedAt, id);
    },

    revokeSessionById(id, now) {
      return Number(stmts.revokeSession.run(now, id).changes);
    },

    listActiveSessions(userId, now) {
      return stmts.activeSessionsByUser.all(userId, now).map(mapSession);
    },

    getProgress(userId) {
      return mapProgress(stmts.progressByUser.get(userId));
    },

    /** Удаляет (делает неактивной) сессию. Возвращает число изменённых строк. */
    markSessionRevoked(id, now) {
      return Number(stmts.revokeSession.run(now, id).changes);
    },

    createRun({ id, userId, startedAt, expiresAt }) {
      stmts.insertRun.run(id, userId, startedAt, expiresAt);
    },

    findRun(id) {
      return mapRun(stmts.runById.get(id));
    },

    /**
     * Атомарно помечает забег использованным и обновляет прогресс.
     * Если забег уже использован или истёк — возвращает {ok:false} без изменений.
     */
    commitRunResult({ runId, userId, score, level, kills, eliteKills, durationMs, now }) {
      return inTransaction(() => {
        const used = stmts.useRun.run(now, runId, userId, now);
        if (Number(used.changes) !== 1) {
          return { ok: false };
        }
        const previous = mapProgress(stmts.progressByUser.get(userId));
        const isNewRecord = score > previous.bestScore;
        const bestScore = Math.max(previous.bestScore, score);
        const bestLevel = Math.max(previous.bestLevel, level);
        stmts.updateProgress.run(bestScore, bestLevel, kills, eliteKills, durationMs, now, userId);
        return {
          ok: true,
          isNewRecord,
          progress: mapProgress(stmts.progressByUser.get(userId)),
        };
      });
    },

    /** Топ игроков по лучшему счёту (только завершившие хотя бы один забег). */
    getLeaderboard(limit) {
      return db
        .prepare(
          `SELECT u.username, p.best_score, p.best_level, p.total_games, p.total_kills, p.total_elite_kills
             FROM progress p
             JOIN users u ON u.id = p.user_id
            WHERE p.total_games > 0
            ORDER BY p.best_score DESC, p.best_level DESC, p.updated_at ASC, u.username ASC
            LIMIT ?`,
        )
        .all(limit)
        .map((row, index) => ({
          rank: index + 1,
          username: row.username,
          bestScore: Number(row.best_score),
          bestLevel: Number(row.best_level),
          totalGames: Number(row.total_games),
          totalKills: Number(row.total_kills),
          totalEliteKills: Number(row.total_elite_kills),
        }));
    },

    close() {
      db.close();
    },
  };
}
