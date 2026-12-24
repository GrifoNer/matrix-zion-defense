/**
 * Игровой движок «Матрица: Защита Зиона» (HTML5 Canvas 2D).
 * Вся логика начисления очков и уровней использует общие правила из game-rules.js.
 */

import {
  ENEMY,
  FIELD,
  PLAYER,
  applyDamage,
  calculateScore,
  enemyHp,
  enemyRadius,
  enemySpeed,
  isEliteSpawnIndex,
  levelForScore,
  scoreForKill,
  spawnIntervalMs,
} from './game-rules.js';

const TAU = Math.PI * 2;
const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const PAUSE_KEYS = new Set(['KeyP', 'Escape']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function randomRange(min, max) {
  return min + Math.random() * (max - min);
}

function formatClock(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Детерминированный генератор для статичного фона (без мерцания). */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class MatrixGame {
  constructor({ canvas, onGameOver, onStateChange }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onGameOver = onGameOver;
    this.onStateChange = onStateChange;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.hud = {
      score: document.getElementById('hud-score'),
      level: document.getElementById('hud-level'),
      kills: document.getElementById('hud-kills'),
      time: document.getElementById('hud-time'),
      best: document.getElementById('hud-best'),
      hp: document.getElementById('hud-hp'),
      hpText: document.getElementById('hud-hp-text'),
      pauseBtn: document.getElementById('pause-btn'),
    };
    this.pauseOverlay = document.getElementById('overlay-pause');

    this.state = 'idle';
    this.best = 0;
    this.runToken = null;
    this.scaleX = 1;
    this.scaleY = 1;
    this.rafId = null;
    this.lastFrameAt = 0;
    this.lastHudAt = 0;

    this.player = { x: FIELD.width / 2, y: FIELD.height / 2, r: PLAYER.radius, hp: PLAYER.maxHp, aimAngle: -Math.PI / 2, hitFlash: 0 };
    this.enemies = [];
    this.bullets = [];
    this.particles = [];
    this.floaters = [];
    this.score = 0;
    this.kills = 0;
    this.eliteKills = 0;
    this.level = 1;
    this.elapsedMs = 0;
    this.spawnIndex = 0;
    this.spawnTimer = 0;
    this.fireCooldown = 0;
    this.shake = 0;

    this.keys = new Set();
    this.pointer = { active: false, id: null, x: 0, y: 0 };

    this.background = document.createElement('canvas');
    this.background.width = FIELD.width;
    this.background.height = FIELD.height;
    this.drawBackground();

    this.frame = this.frame.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.handlePointerMove = this.handlePointerMove.bind(this);
    this.handlePointerUp = this.handlePointerUp.bind(this);
    this.handleVisibility = this.handleVisibility.bind(this);

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', this.handleVisibility);

    canvas.addEventListener('pointerdown', this.handlePointerDown);
    canvas.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('pointerup', this.handlePointerUp);
    canvas.addEventListener('pointercancel', this.handlePointerUp);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  // ------------------------------------------------------------------ Публичные методы

  setBest(value) {
    this.best = Number.isFinite(value) ? value : 0;
    if (this.hud.best) this.hud.best.textContent = String(this.best);
  }

  start({ runToken }) {
    this.cancelLoop();
    this.runToken = runToken;
    this.enemies = [];
    this.bullets = [];
    this.particles = [];
    this.floaters = [];
    this.keys.clear();
    this.pointer = { active: false, id: null, x: 0, y: 0 };
    this.player = { x: FIELD.width / 2, y: FIELD.height / 2, r: PLAYER.radius, hp: PLAYER.maxHp, aimAngle: -Math.PI / 2, hitFlash: 0 };
    this.score = 0;
    this.kills = 0;
    this.eliteKills = 0;
    this.level = 1;
    this.elapsedMs = 0;
    this.spawnIndex = 0;
    this.spawnTimer = 0.7;
    this.fireCooldown = 0;
    this.shake = 0;

    this.state = 'playing';
    this.hidePause();
    this.setPauseButton(false);
    this.resize();
    this.updateHud(true);
    this.onStateChange?.('playing');
    this.lastFrameAt = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  /** Останавливает игру и очищает поле (например, при выходе из аккаунта). */
  reset() {
    this.cancelLoop();
    this.state = 'idle';
    this.runToken = null;
    this.enemies = [];
    this.bullets = [];
    this.particles = [];
    this.floaters = [];
    this.keys.clear();
    this.pointer.active = false;
    this.shake = 0;
    this.hidePause();
    this.setPauseButton(false);
    this.render(performance.now());
    this.onStateChange?.('idle');
  }

  togglePause() {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.cancelLoop();
    this.keys.clear();
    this.pointer.active = false;
    this.showPause();
    this.setPauseButton(true);
    this.render(performance.now());
    this.onStateChange?.('paused');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.hidePause();
    this.setPauseButton(false);
    this.lastFrameAt = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
    this.onStateChange?.('playing');
  }

  /** Завершает забег (поражение или добровольное завершение из паузы) и отдаёт результат приложению. */
  finish(reason = 'destroyed') {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.cancelLoop();
    this.hidePause();
    this.state = 'over';
    this.keys.clear();
    this.pointer.active = false;
    this.setPauseButton(false);
    this.hud.pauseBtn.disabled = true;
    this.onStateChange?.('over');
    this.onGameOver?.({
      runToken: this.runToken,
      score: this.score,
      level: this.level,
      kills: this.kills,
      eliteKills: this.eliteKills,
      durationMs: Math.max(0, Math.round(this.elapsedMs)),
      reason,
    });
  }

  // ------------------------------------------------------------------ Управление и события

  handleKeyDown(event) {
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
      return;
    }
    if (MOVE_KEYS.has(event.code)) {
      if (this.state === 'playing') {
        this.keys.add(event.code);
        event.preventDefault();
      }
      return;
    }
    if (PAUSE_KEYS.has(event.code) && !event.repeat) {
      if (this.state === 'playing') {
        event.preventDefault();
        this.pause();
      } else if (this.state === 'paused') {
        event.preventDefault();
        this.resume();
      }
    }
  }

  handleKeyUp(event) {
    if (MOVE_KEYS.has(event.code)) this.keys.delete(event.code);
  }

  eventToField(event) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: this.player.x, y: this.player.y };
    return {
      x: ((event.clientX - rect.left) / rect.width) * FIELD.width,
      y: ((event.clientY - rect.top) / rect.height) * FIELD.height,
    };
  }

  handlePointerDown(event) {
    if (this.state !== 'playing') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const pos = this.eventToField(event);
    this.pointer = { active: true, id: event.pointerId, x: pos.x, y: pos.y };
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Синтетические события Playwright могут не поддерживать захват указателя.
    }
    event.preventDefault();
  }

  handlePointerMove(event) {
    if (!this.pointer.active || event.pointerId !== this.pointer.id) return;
    const pos = this.eventToField(event);
    this.pointer.x = pos.x;
    this.pointer.y = pos.y;
  }

  handlePointerUp(event) {
    if (event.pointerId !== this.pointer.id) return;
    this.pointer.active = false;
    this.pointer.id = null;
    try {
      if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Игнорируем: указатель уже освобождён.
    }
  }

  handleVisibility() {
    if (document.hidden && this.state === 'playing') this.pause();
  }

  // ------------------------------------------------------------------ HUD и разметка

  setPauseButton(paused) {
    if (!this.hud.pauseBtn) return;
    this.hud.pauseBtn.textContent = paused ? 'Продолжить' : 'Пауза';
    // Кнопка блокируется только после завершения забега и снова доступна при старте нового.
    this.hud.pauseBtn.disabled = this.state === 'over';
  }

  showPause() {
    if (this.pauseOverlay) this.pauseOverlay.hidden = false;
  }

  hidePause() {
    if (this.pauseOverlay) this.pauseOverlay.hidden = true;
  }

  updateHud(force = false) {
    const now = performance.now();
    if (!force && now - this.lastHudAt < 80) return;
    this.lastHudAt = now;
    const hp = Math.max(0, Math.round(this.player.hp));
    if (this.hud.score) this.hud.score.textContent = String(this.score);
    if (this.hud.level) this.hud.level.textContent = String(this.level);
    if (this.hud.kills) this.hud.kills.textContent = String(this.kills);
    if (this.hud.time) this.hud.time.textContent = formatClock(this.elapsedMs);
    if (this.hud.best) this.hud.best.textContent = String(Math.max(this.best, this.score));
    if (this.hud.hp) {
      this.hud.hp.max = PLAYER.maxHp;
      this.hud.hp.value = hp;
      this.hud.hp.classList.toggle('hp-low', hp <= 30);
    }
    if (this.hud.hpText) this.hud.hpText.textContent = String(hp);
  }

  // ------------------------------------------------------------------ Игровой цикл

  cancelLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  frame(now) {
    if (this.state !== 'playing') return;
    const dt = clamp((now - this.lastFrameAt) / 1000, 0, 0.05);
    this.lastFrameAt = now;
    this.update(dt);
    if (this.state !== 'playing') return;
    this.render(now);
    this.updateHud();
    this.rafId = requestAnimationFrame(this.frame);
  }

  update(dt) {
    const player = this.player;
    this.elapsedMs += dt * 1000;

    // Перемещение игрока: зажатая мышь/палец имеет приоритет над клавиатурой.
    if (this.pointer.active) {
      const dx = this.pointer.x - player.x;
      const dy = this.pointer.y - player.y;
      const distance = Math.hypot(dx, dy);
      if (distance > 2) {
        const step = Math.min(PLAYER.speed * dt, distance);
        player.x += (dx / distance) * step;
        player.y += (dy / distance) * step;
      }
    } else {
      let moveX = 0;
      let moveY = 0;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY += 1;
      if (moveX !== 0 || moveY !== 0) {
        const length = Math.hypot(moveX, moveY);
        player.x += (moveX / length) * PLAYER.speed * dt;
        player.y += (moveY / length) * PLAYER.speed * dt;
      }
    }
    player.x = clamp(player.x, player.r, FIELD.width - player.r);
    player.y = clamp(player.y, player.r, FIELD.height - player.r);

    // Появление агентов.
    this.spawnTimer -= dt;
    while (this.spawnTimer <= 0) {
      if (this.enemies.length >= ENEMY.maxCount) {
        this.spawnTimer = 0.15;
        break;
      }
      this.spawnEnemy();
      this.spawnTimer += spawnIntervalMs(this.level) / 1000;
    }

    // Движение агентов к игроку.
    for (const enemy of this.enemies) {
      const dx = player.x - enemy.x;
      const dy = player.y - enemy.y;
      const angle = Math.atan2(dy, dx) + Math.sin(this.elapsedMs / 650 + enemy.wobble) * 0.1;
      const speed = enemySpeed(this.level, enemy.elite);
      enemy.x += Math.cos(angle) * speed * dt;
      enemy.y += Math.sin(angle) * speed * dt;
      if (enemy.hitCooldown > 0) enemy.hitCooldown -= dt;
      if (enemy.flash > 0) enemy.flash -= dt;
    }

    // Мягкое расталкивание агентов, чтобы они не сливались в одну точку.
    for (let i = 0; i < this.enemies.length; i += 1) {
      for (let j = i + 1; j < this.enemies.length; j += 1) {
        const a = this.enemies[i];
        const b = this.enemies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy) || 0.001;
        const minDistance = (a.r + b.r) * 0.85;
        if (distance < minDistance) {
          const push = (minDistance - distance) * 0.5;
          const nx = dx / distance;
          const ny = dy / distance;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }

    // Контакт с игроком.
    for (const enemy of this.enemies) {
      const dx = player.x - enemy.x;
      const dy = player.y - enemy.y;
      const distance = Math.hypot(dx, dy) || 0.001;
      if (distance < player.r + enemy.r - 2 && enemy.hitCooldown <= 0) {
        enemy.hitCooldown = ENEMY.hitCooldownMs / 1000;
        player.hp = applyDamage(player.hp, ENEMY.contactDamage);
        player.hitFlash = 0.3;
        this.shake = Math.max(this.shake, 0.22);
        this.spawnParticles(player.x, player.y, 8, '#ff5464', 130);
        enemy.x -= (dx / distance) * 20;
        enemy.y -= (dy / distance) * 20;
        if (player.hp <= 0) {
          this.finish('destroyed');
          return;
        }
      }
    }

    // Автоматическая стрельба по ближайшему агенту в радиусе.
    this.fireCooldown -= dt;
    if (this.fireCooldown <= 0) {
      let target = null;
      let bestDistanceSq = PLAYER.aimRange * PLAYER.aimRange;
      for (const enemy of this.enemies) {
        const dx = enemy.x - player.x;
        const dy = enemy.y - player.y;
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq < bestDistanceSq) {
          bestDistanceSq = distanceSq;
          target = enemy;
        }
      }
      if (target) {
        const angle = Math.atan2(target.y - player.y, target.x - player.x);
        player.aimAngle = angle;
        this.bullets.push({
          x: player.x + Math.cos(angle) * (player.r + 6),
          y: player.y + Math.sin(angle) * (player.r + 6),
          vx: Math.cos(angle) * PLAYER.bulletSpeed,
          vy: Math.sin(angle) * PLAYER.bulletSpeed,
          life: PLAYER.bulletLifeMs / 1000,
          dead: false,
        });
        this.fireCooldown = PLAYER.fireIntervalMs / 1000;
      } else {
        this.fireCooldown = 0;
      }
    }

    // Пули и попадания.
    for (const bullet of this.bullets) {
      bullet.x += bullet.vx * dt;
      bullet.y += bullet.vy * dt;
      bullet.life -= dt;
      if (bullet.life <= 0 || bullet.x < -30 || bullet.x > FIELD.width + 30 || bullet.y < -30 || bullet.y > FIELD.height + 30) {
        bullet.dead = true;
        continue;
      }
      for (const enemy of this.enemies) {
        if (enemy.dead) continue;
        const dx = enemy.x - bullet.x;
        const dy = enemy.y - bullet.y;
        const radius = enemy.r + PLAYER.bulletRadius;
        if (dx * dx + dy * dy <= radius * radius) {
          bullet.dead = true;
          enemy.hp -= PLAYER.bulletDamage;
          enemy.flash = 0.12;
          this.spawnParticles(bullet.x, bullet.y, 3, '#b8ffd6', 70);
          if (enemy.hp <= 0) this.killEnemy(enemy);
          break;
        }
      }
    }
    this.bullets = this.bullets.filter((bullet) => !bullet.dead);
    this.enemies = this.enemies.filter((enemy) => !enemy.dead);

    // Частицы и всплывающий текст.
    for (const particle of this.particles) {
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= 0.98;
      particle.vy *= 0.98;
      particle.life -= dt;
    }
    this.particles = this.particles.filter((particle) => particle.life > 0);

    for (const floater of this.floaters) {
      floater.y -= 26 * dt;
      floater.life -= dt;
    }
    this.floaters = this.floaters.filter((floater) => floater.life > 0);

    if (player.hitFlash > 0) player.hitFlash -= dt;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);
  }

  spawnEnemy() {
    this.spawnIndex += 1;
    const elite = isEliteSpawnIndex(this.spawnIndex);
    const radius = enemyRadius(elite);
    const margin = radius + 18;
    const side = Math.floor(Math.random() * 4);
    let x;
    let y;
    if (side === 0) {
      x = randomRange(30, FIELD.width - 30);
      y = -margin;
    } else if (side === 1) {
      x = FIELD.width + margin;
      y = randomRange(30, FIELD.height - 30);
    } else if (side === 2) {
      x = randomRange(30, FIELD.width - 30);
      y = FIELD.height + margin;
    } else {
      x = -margin;
      y = randomRange(30, FIELD.height - 30);
    }
    const hp = enemyHp(elite);
    this.enemies.push({
      x,
      y,
      r: radius,
      hp,
      maxHp: hp,
      elite,
      hitCooldown: 0,
      flash: 0,
      wobble: Math.random() * TAU,
      dead: false,
    });
  }

  killEnemy(enemy) {
    enemy.dead = true;
    this.kills += 1;
    if (enemy.elite) this.eliteKills += 1;
    this.score = calculateScore(this.kills, this.eliteKills);
    const points = scoreForKill(enemy.elite);
    this.floaters.push({
      x: enemy.x,
      y: enemy.y - enemy.r,
      text: `+${points}`,
      life: 0.75,
      maxLife: 0.75,
      color: enemy.elite ? '#ffd0d5' : '#9dffc4',
    });
    this.spawnParticles(enemy.x, enemy.y, enemy.elite ? 26 : 14, enemy.elite ? '#ff8a96' : '#ff5464', enemy.elite ? 220 : 160);

    const newLevel = levelForScore(this.score);
    if (newLevel > this.level) {
      this.level = newLevel;
      this.player.hp = Math.min(PLAYER.maxHp, this.player.hp + PLAYER.levelUpHeal);
      this.shake = Math.max(this.shake, 0.12);
      this.floaters.push({
        x: this.player.x,
        y: this.player.y - 34,
        text: `УРОВЕНЬ ${this.level}`,
        life: 1.2,
        maxLife: 1.2,
        color: '#66f2ff',
      });
      this.spawnParticles(this.player.x, this.player.y, 18, '#66f2ff', 180);
    }
  }

  spawnParticles(x, y, count, color, speed) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count && this.particles.length < 220; i += 1) {
      const angle = Math.random() * TAU;
      const velocity = randomRange(speed * 0.25, speed);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        life: randomRange(0.25, 0.55),
        maxLife: 0.55,
        size: randomRange(1.5, 3.6),
        color,
      });
    }
  }

  // ------------------------------------------------------------------ Отрисовка

  drawBackground() {
    const ctx = this.background.getContext('2d');
    ctx.fillStyle = '#020805';
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    // Вертикальные «потоки кода» — статичные полупрозрачные полосы.
    const rand = seededRandom(1337);
    for (let i = 0; i < 46; i += 1) {
      const x = Math.floor(rand() * FIELD.width);
      const width = 4 + Math.floor(rand() * 10);
      const top = rand() * FIELD.height * 0.7;
      const height = 60 + rand() * 260;
      const alpha = 0.025 + rand() * 0.05;
      const gradient = ctx.createLinearGradient(0, top, 0, top + height);
      gradient.addColorStop(0, 'rgba(61, 255, 139, 0)');
      gradient.addColorStop(0.45, `rgba(61, 255, 139, ${alpha})`);
      gradient.addColorStop(1, 'rgba(61, 255, 139, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, top, width, height);
    }

    // Сетка.
    ctx.strokeStyle = 'rgba(61, 255, 139, 0.055)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= FIELD.width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, FIELD.height);
      ctx.stroke();
    }
    for (let y = 0; y <= FIELD.height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(FIELD.width, y + 0.5);
      ctx.stroke();
    }

    // Виньетка по краям.
    const vignette = ctx.createRadialGradient(FIELD.width / 2, FIELD.height / 2, FIELD.height * 0.28, FIELD.width / 2, FIELD.height / 2, FIELD.width * 0.68);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(0, 0, 0, 0.62)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);

    // Центральная рамка-«прицел».
    ctx.strokeStyle = 'rgba(61, 255, 139, 0.1)';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, FIELD.width - 32, FIELD.height - 32);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.scaleX = width / FIELD.width;
    this.scaleY = height / FIELD.height;
    if (this.state !== 'playing') this.render(performance.now());
  }

  render(now = performance.now()) {
    const ctx = this.ctx;
    const canvas = this.canvas;
    if (!ctx || canvas.width === 0 || canvas.height === 0) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);

    ctx.save();
    if (this.shake > 0 && !this.reducedMotion && this.state === 'playing') {
      ctx.translate((Math.random() - 0.5) * this.shake * 22, (Math.random() - 0.5) * this.shake * 22);
    }
    ctx.drawImage(this.background, 0, 0, FIELD.width, FIELD.height);

    if (this.state === 'idle') {
      ctx.restore();
      return;
    }

    // Частицы.
    for (const particle of this.particles) {
      const alpha = clamp(particle.life / particle.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x - particle.size / 2, particle.y - particle.size / 2, particle.size, particle.size);
    }
    ctx.globalAlpha = 1;

    // Пули.
    ctx.lineCap = 'round';
    for (const bullet of this.bullets) {
      const tailLength = 0.024;
      const tx = bullet.x - bullet.vx * tailLength;
      const ty = bullet.y - bullet.vy * tailLength;
      ctx.strokeStyle = 'rgba(61, 255, 139, 0.25)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(bullet.x, bullet.y);
      ctx.stroke();
      ctx.strokeStyle = '#b6ffd5';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(bullet.x, bullet.y);
      ctx.stroke();
    }

    // Агенты.
    const time = now / 1000;
    for (const enemy of this.enemies) {
      ctx.save();
      ctx.translate(enemy.x, enemy.y);
      ctx.rotate(time * (enemy.elite ? 0.55 : 0.9) + enemy.wobble);
      const size = enemy.r;
      const isFlashing = enemy.flash > 0;

      if (enemy.elite) {
        ctx.strokeStyle = 'rgba(255, 84, 100, 0.28)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, size + 9 + Math.sin(time * 4 + enemy.wobble) * 1.5, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = isFlashing ? 'rgba(255, 220, 224, 0.9)' : 'rgba(255, 84, 100, 0.25)';
        ctx.strokeStyle = isFlashing ? '#ffffff' : '#ff8a96';
        ctx.lineWidth = 2.5;
        drawDiamond(ctx, 0, 0, size);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 210, 214, 0.75)';
        ctx.lineWidth = 1.5;
        drawDiamond(ctx, 0, 0, size * 0.52);
        ctx.stroke();
        ctx.fillStyle = '#ffe3e6';
        ctx.beginPath();
        ctx.arc(0, 0, 3.2, 0, TAU);
        ctx.fill();
      } else {
        ctx.fillStyle = isFlashing ? 'rgba(255, 220, 224, 0.92)' : 'rgba(255, 84, 100, 0.2)';
        ctx.strokeStyle = isFlashing ? '#ffffff' : '#ff5464';
        ctx.lineWidth = 2;
        drawDiamond(ctx, 0, 0, size);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ff9aa5';
        ctx.fillRect(-2, -2, 4, 4);
      }

      // Полоска здоровья над раненым элитным агентом.
      if (enemy.elite && enemy.hp < enemy.maxHp) {
        ctx.rotate(-(time * 0.55 + enemy.wobble));
        const barWidth = 48;
        const ratio = clamp(enemy.hp / enemy.maxHp, 0, 1);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(-barWidth / 2, -size - 18, barWidth, 5);
        ctx.fillStyle = '#ff8a96';
        ctx.fillRect(-barWidth / 2, -size - 18, barWidth * ratio, 5);
      }
      ctx.restore();
    }

    // Игрок.
    this.drawPlayer(ctx, time);

    // Всплывающие очки и уровни.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const floater of this.floaters) {
      const alpha = clamp(floater.life / floater.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.font = '700 17px Consolas, "Courier New", monospace';
      ctx.fillStyle = floater.color;
      ctx.fillText(floater.text, floater.x, floater.y);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  drawPlayer(ctx, time) {
    const player = this.player;
    ctx.save();
    ctx.translate(player.x, player.y);

    // Внешнее свечение.
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 46);
    glow.addColorStop(0, 'rgba(61, 255, 139, 0.24)');
    glow.addColorStop(1, 'rgba(61, 255, 139, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 46, 0, TAU);
    ctx.fill();

    ctx.rotate(player.aimAngle);
    // Корпус «Избранного» — вытянутый наконечник стрелы.
    ctx.beginPath();
    ctx.moveTo(player.r + 9, 0);
    ctx.lineTo(-player.r * 0.72, -player.r * 0.78);
    ctx.lineTo(-player.r * 0.32, 0);
    ctx.lineTo(-player.r * 0.72, player.r * 0.78);
    ctx.closePath();
    ctx.fillStyle = player.hitFlash > 0 ? '#ffd7dc' : '#7dffb2';
    ctx.fill();
    ctx.strokeStyle = player.hitFlash > 0 ? '#ff5464' : '#eafff2';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Ядро.
    ctx.fillStyle = '#02150a';
    ctx.beginPath();
    ctx.arc(-2, 0, 4.2, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Пульсирующее кольцо-«щит» и красная вспышка при уроне.
    const pulse = this.reducedMotion ? 0 : Math.sin(time * 3.2) * 1.5;
    ctx.strokeStyle = player.hitFlash > 0 ? 'rgba(255, 84, 100, 0.85)' : 'rgba(61, 255, 139, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(player.x, player.y, player.r + 9 + pulse, 0, TAU);
    ctx.stroke();
  }
}

function drawDiamond(ctx, x, y, size) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, y);
  ctx.closePath();
}
