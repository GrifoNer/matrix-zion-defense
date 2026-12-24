/**
 * Тестовая сборка проекта: очищает dist/, копирует public/ и src/,
 * проверяет синтаксис всех JS-файлов и наличие обязательных ассетов.
 * Запускается в CI после линтера и тестов.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function collectJsFiles(dir) {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...collectJsFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) result.push(full);
  }
  return result;
}

function fail(message) {
  console.error(`[build] ОШИБКА: ${message}`);
  process.exit(1);
}

const requiredFiles = [
  'src/server.js',
  'src/app.js',
  'src/schema.sql',
  'public/index.html',
  'public/css/styles.css',
  'public/js/app.js',
  'public/js/api.js',
  'public/js/game.js',
  'public/js/game-rules.js',
  'public/js/validation-rules.js',
  'public/favicon.svg',
];

for (const relative of requiredFiles) {
  if (!fs.existsSync(path.join(root, relative))) fail(`не найден обязательный файл ${relative}`);
}

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
fs.cpSync(path.join(root, 'public'), path.join(dist, 'public'), { recursive: true });
fs.cpSync(path.join(root, 'src'), path.join(dist, 'src'), { recursive: true });

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const distPkg = {
  name: pkg.name,
  version: pkg.version,
  private: true,
  description: pkg.description,
  type: pkg.type,
  engines: pkg.engines,
  scripts: { start: 'node src/server.js' },
  dependencies: pkg.dependencies,
};
fs.writeFileSync(path.join(dist, 'package.json'), `${JSON.stringify(distPkg, null, 2)}\n`);

const jsFiles = [...collectJsFiles(path.join(root, 'src')), ...collectJsFiles(path.join(root, 'public', 'js'))];
for (const file of jsFiles) {
  const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (check.status !== 0) {
    fail(`синтаксическая ошибка в ${path.relative(root, file)}:\n${check.stderr}`);
  }
}

const copiedJs = collectJsFiles(path.join(dist, 'public', 'js')).length + collectJsFiles(path.join(dist, 'src')).length;
console.log('[build] Проверка обязательных файлов: OK');
console.log(`[build] Проверка синтаксиса JS: OK (${jsFiles.length} файлов)`);
console.log(`[build] dist/ готова: public + src + package.json (${copiedJs} JS-файлов скопировано)`);
