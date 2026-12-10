import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, unlinkSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(SERVER_DIR, 'public');
const DATA_DIR = join(SERVER_DIR, 'data');
const UPLOAD_DIR = join(DATA_DIR, 'uploads');
const APPLICATION_DIR = join(DATA_DIR, 'applications');
const STATE_FILE = join(DATA_DIR, 'state.json');
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const PERSISTENT_STORAGE_REQUIRED = process.env.PERSISTENT_STORAGE_REQUIRED === 'true';
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || 'sasfc-fighter-images';
const SUPABASE_ENABLED = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 4173);

if (SUPABASE_URL && !SUPABASE_URL.startsWith('https://')) throw new Error('SUPABASE_URL must use HTTPS.');
if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(SUPABASE_BUCKET)) throw new Error('Invalid SUPABASE_BUCKET name.');

const rosterData = JSON.parse(readFileSync(join(DATA_DIR, 'roster.json'), 'utf8'));
const divisions = rosterData.divisions;
const sessions = new Map();
const loginAttempts = new Map();
const applicationAttempts = new Map();
let overrides = {};
let storeLoadedAt = 0;

function safeSlug(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90) || 'fighter';
}

const seedFighters = divisions.flatMap((division) => division.fighters.map((name) => ({
  id: `${division.id}-${safeSlug(name)}`,
  name,
  divisionId: division.id,
  divisionName: division.name,
  gameDivision: division.label,
  gender: division.gender,
})));

if (!SUPABASE_ENABLED && existsSync(STATE_FILE)) {
  try {
    const saved = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    overrides = saved && typeof saved.fighters === 'object' && saved.fighters ? saved.fighters : {};
  } catch (error) {
    console.error('Could not read server/data/state.json; starting from the bundled roster.', error.message);
  }
}

async function supabaseRequest(path, { method = 'GET', headers = {}, body } = {}) {
  if (!SUPABASE_ENABLED) {
    const error = new Error('Supabase is not configured.');
    error.status = 503;
    throw error;
  }
  const payload = body === undefined || Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body);
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      ...(payload !== undefined && !Buffer.isBuffer(payload) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: payload,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`Supabase request failed: ${method} ${path.split('?')[0]} (${response.status})`);
    const error = new Error(`Постоянное хранилище ответило ошибкой ${response.status}. Проверь SQL-схему и настройки Supabase.`);
    error.status = 503;
    throw error;
  }
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function ensureStoreLoaded(force = false) {
  if (!SUPABASE_ENABLED) return;
  if (!force && storeLoadedAt && Date.now() - storeLoadedAt < 5_000) return;
  const rows = await supabaseRequest('/rest/v1/sasfc_fighters?select=id,status,owner,note,photo');
  const loaded = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!findFighter(row.id)) continue;
    loaded[row.id] = {
      status: row.status === 'busy' ? 'busy' : 'free',
      owner: typeof row.owner === 'string' ? row.owner : '',
      note: typeof row.note === 'string' ? row.note : '',
      photo: typeof row.photo === 'string' ? row.photo : '',
    };
  }
  overrides = loaded;
  storeLoadedAt = Date.now();
}

function ensurePersistentStorage() {
  if (PERSISTENT_STORAGE_REQUIRED && !SUPABASE_ENABLED) {
    const error = new Error('Постоянное хранилище не настроено. Администратор должен подключить Supabase.');
    error.status = 503;
    throw error;
  }
}

function allFighters() {
  return seedFighters.map((fighter) => {
    const saved = overrides[fighter.id] || {};
    return {
      ...fighter,
      status: saved.status === 'busy' ? 'busy' : 'free',
      owner: typeof saved.owner === 'string' ? saved.owner : '',
      note: typeof saved.note === 'string' ? saved.note : '',
      photo: typeof saved.photo === 'string' ? saved.photo : '',
    };
  });
}

function persistLocalState() {
  mkdirSync(DATA_DIR, { recursive: true });
  const tempFile = `${STATE_FILE}.tmp`;
  writeFileSync(tempFile, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), fighters: overrides }, null, 2));
  renameSync(tempFile, STATE_FILE);
}

async function saveFighterOverride(id, override) {
  ensurePersistentStorage();
  if (SUPABASE_ENABLED) {
    await supabaseRequest('/rest/v1/sasfc_fighters?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: { id, ...override, updated_at: new Date().toISOString() },
    });
    overrides[id] = override;
    storeLoadedAt = Date.now();
    return;
  }
  overrides[id] = override;
  persistLocalState();
}

function json(res, status, payload, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(payload));
}

function getCookie(req, key) {
  const cookie = req.headers.cookie || '';
  for (const part of cookie.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === key) return decodeURIComponent(value.join('='));
  }
  return '';
}

function isSecureRequest(req) {
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function sessionCookie(token, req, maxAge = 60 * 60 * 8) {
  return `sasfc_admin=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecureRequest(req) ? '; Secure' : ''}`;
}

function requireAdmin(req, res) {
  const token = getCookie(req, 'sasfc_admin');
  const expiry = token ? sessions.get(token) : 0;
  if (!expiry || expiry <= Date.now()) {
    if (token) sessions.delete(token);
    json(res, 401, { error: 'Сессия завершилась. Войди в админ-панель ещё раз.' });
    return false;
  }
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return true;
}

function timingSafePasswordMatch(candidate) {
  const expected = Buffer.from(ADMIN_PASSWORD);
  const supplied = Buffer.from(String(candidate ?? ''));
  if (expected.length === supplied.length) return timingSafeEqual(expected, supplied);
  const dummy = Buffer.alloc(expected.length);
  timingSafeEqual(expected, dummy);
  return false;
}

function remoteAddress(req) {
  return req.socket.remoteAddress || 'unknown';
}

function limitedLogin(req) {
  const now = Date.now();
  const address = remoteAddress(req);
  const recent = (loginAttempts.get(address) || []).filter((stamp) => now - stamp < 15 * 60 * 1000);
  if (recent.length >= 5) {
    loginAttempts.set(address, recent);
    return true;
  }
  recent.push(now);
  loginAttempts.set(address, recent);
  return false;
}

function limitedApplication(req) {
  const now = Date.now();
  const address = remoteAddress(req);
  const recent = (applicationAttempts.get(address) || []).filter((stamp) => now - stamp < 60 * 60 * 1000);
  if (recent.length >= 5) {
    applicationAttempts.set(address, recent);
    return true;
  }
  recent.push(now);
  applicationAttempts.set(address, recent);
  return false;
}

async function readJsonBody(req, maxBytes = 3 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('Размер запроса превышает допустимый лимит.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Неверный JSON в запросе.');
    error.status = 400;
    throw error;
  }
}

function safeId(value) {
  return /^[a-z0-9-]{1,120}$/.test(value);
}

function findFighter(id) {
  return seedFighters.find((fighter) => fighter.id === id);
}

function publicFighters() {
  return allFighters().map(({ note, ...fighter }) => fighter);
}

function normalizeText(value, maxLength) {
  return String(value ?? '').replace(/[<>\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
}

function imageDetails(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_IMAGE_BYTES * 1.5) {
    const error = new Error('Изображение слишком большое или имеет неверный формат.');
    error.status = 413;
    throw error;
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    const error = new Error('Поддерживаются только PNG, JPG и WebP.');
    error.status = 415;
    throw error;
  }
  const mimeSubtype = match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    const error = new Error('Файл изображения должен быть не больше 2 МБ.');
    error.status = 413;
    throw error;
  }
  const signatureOk = mimeSubtype === 'png'
    ? buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : mimeSubtype === 'jpeg'
      ? buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
      : buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (!signatureOk) {
    const error = new Error('Содержимое файла не совпадает с форматом изображения.');
    error.status = 415;
    throw error;
  }
  const extension = mimeSubtype === 'jpeg' ? 'jpg' : mimeSubtype;
  const contentType = mimeSubtype === 'jpeg' ? 'image/jpeg' : `image/${mimeSubtype}`;
  return { buffer, extension, contentType };
}

async function saveApplication(id, content) {
  ensurePersistentStorage();
  if (SUPABASE_ENABLED) {
    await supabaseRequest('/rest/v1/sasfc_applications', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: { id, content },
    });
    return;
  }
  mkdirSync(APPLICATION_DIR, { recursive: true });
  writeFileSync(join(APPLICATION_DIR, `SASFC-${id}.txt`), `\uFEFF${content}\n`, { flag: 'wx' });
}

async function listApplications() {
  if (SUPABASE_ENABLED) {
    const rows = await supabaseRequest('/rest/v1/sasfc_applications?select=id,created_at,content&order=created_at.desc');
    return (Array.isArray(rows) ? rows : []).map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      bytes: Buffer.byteLength(row.content || '', 'utf8'),
    }));
  }
  if (!existsSync(APPLICATION_DIR)) return [];
  return readdirSync(APPLICATION_DIR)
    .filter((filename) => /^SASFC-\d{14}-[a-f0-9]{8}\.txt$/.test(filename))
    .map((filename) => {
      const stats = statSync(join(APPLICATION_DIR, filename));
      return { id: filename.slice('SASFC-'.length, -'.txt'.length), createdAt: stats.mtime.toISOString(), bytes: stats.size };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function readApplication(id) {
  if (SUPABASE_ENABLED) {
    const query = new URLSearchParams({ id: `eq.${id}`, select: 'content', limit: '1' });
    const rows = await supabaseRequest(`/rest/v1/sasfc_applications?${query}`);
    if (!Array.isArray(rows) || !rows.length) return null;
    return Buffer.from(`\uFEFF${String(rows[0].content || '').trimEnd()}\n`, 'utf8');
  }
  const filePath = join(APPLICATION_DIR, `SASFC-${id}.txt`);
  return existsSync(filePath) ? readFileSync(filePath) : null;
}

async function deleteApplication(id) {
  if (SUPABASE_ENABLED) {
    const query = new URLSearchParams({ id: `eq.${id}` });
    await supabaseRequest(`/rest/v1/sasfc_applications?${query}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    return;
  }
  const filePath = join(APPLICATION_DIR, `SASFC-${id}.txt`);
  if (existsSync(filePath)) unlinkSync(filePath);
}

async function storeFighterPhoto(id, buffer, extension, contentType) {
  if (!SUPABASE_ENABLED) {
    mkdirSync(UPLOAD_DIR, { recursive: true });
    const filename = `${id}.${extension}`;
    writeFileSync(join(UPLOAD_DIR, filename), buffer);
    return `/uploads/${filename}`;
  }
  const objectPath = `fighters/${id}.${extension}`;
  const encodedPath = objectPath.split('/').map(encodeURIComponent).join('/');
  await supabaseRequest(`/storage/v1/object/${encodeURIComponent(SUPABASE_BUCKET)}/${encodedPath}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'x-upsert': 'true' },
    body: buffer,
  });
  return `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(SUPABASE_BUCKET)}/${encodedPath}`;
}

async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const pathname = url.pathname;

  if (pathname === '/api/health' && method === 'GET') {
    return json(res, 200, { ok: true, app: 'SASFC', storage: SUPABASE_ENABLED ? 'supabase' : PERSISTENT_STORAGE_REQUIRED ? 'not-configured' : 'local' });
  }

  if (pathname === '/api/roster' && method === 'GET') {
    await ensureStoreLoaded();
    return json(res, 200, { divisions: divisions.map(({ id, name, label, gender }) => ({ id, name, label, gender })), fighters: publicFighters(), source: rosterData.source });
  }

  if (pathname === '/api/applications' && method === 'POST') {
    ensurePersistentStorage();
    if (limitedApplication(req)) return json(res, 429, { error: 'С этой сети отправлено слишком много заявок. Попробуй позже.' });
    const body = await readJsonBody(req, 32 * 1024);
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (body.consent !== true) return json(res, 400, { error: 'Нужно подтвердить сохранение заявки на сервере.' });
    if (content.length < 80 || content.length > 20_000 || !content.includes('ЗАЯВКА ПОМОЩНИКОМ')) {
      return json(res, 400, { error: 'Содержимое заявки неполное или слишком большое.' });
    }
    const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    const id = `${timestamp}-${randomBytes(4).toString('hex')}`;
    await saveApplication(id, content);
    return json(res, 201, { ok: true, id });
  }

  if (pathname === '/api/admin/login' && method === 'POST') {
    if (!ADMIN_PASSWORD) return json(res, 503, { error: 'Админ-панель ещё не настроена на сервере.' });
    ensurePersistentStorage();
    if (limitedLogin(req)) return json(res, 429, { error: 'Слишком много попыток. Подожди 15 минут и попробуй снова.' });
    const body = await readJsonBody(req, 16 * 1024);
    if (!timingSafePasswordMatch(body.password)) return json(res, 401, { error: 'Неверный пароль.' });
    loginAttempts.delete(remoteAddress(req));
    const token = randomBytes(32).toString('hex');
    sessions.set(token, Date.now() + SESSION_TTL_MS);
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token, req) });
  }

  if (pathname === '/api/admin/logout' && method === 'POST') {
    const token = getCookie(req, 'sasfc_admin');
    if (token) sessions.delete(token);
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', req, 0) });
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!requireAdmin(req, res)) return;
    if (pathname === '/api/admin/roster' && method === 'GET') {
      await ensureStoreLoaded();
      return json(res, 200, { divisions: divisions.map(({ id, name, label, gender }) => ({ id, name, label, gender })), fighters: allFighters() });
    }

    if (pathname === '/api/admin/applications' && method === 'GET') {
      ensurePersistentStorage();
      return json(res, 200, { applications: await listApplications() });
    }

    const applicationMatch = pathname.match(/^\/api\/admin\/applications\/(\d{14}-[a-f0-9]{8})$/);
    if (applicationMatch) {
      ensurePersistentStorage();
      const file = await readApplication(applicationMatch[1]);
      if (!file) return json(res, 404, { error: 'Файл заявки не найден или уже удалён.' });
      if (method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="SASFC-zayavka-${applicationMatch[1]}.txt"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(file);
      }
      if (method === 'DELETE') {
        await deleteApplication(applicationMatch[1]);
        return json(res, 200, { ok: true });
      }
    }

    const photoMatch = pathname.match(/^\/api\/admin\/fighters\/([a-z0-9-]+)\/photo$/);
    if (photoMatch && method === 'POST') {
      ensurePersistentStorage();
      await ensureStoreLoaded();
      const id = photoMatch[1];
      if (!safeId(id) || !findFighter(id)) return json(res, 404, { error: 'Боец не найден.' });
      const body = await readJsonBody(req, 3 * 1024 * 1024);
      const { buffer, extension, contentType } = imageDetails(body.imageData);
      const prior = overrides[id]?.photo || '';
      const photo = await storeFighterPhoto(id, buffer, extension, contentType);
      const updated = { ...(overrides[id] || {}), photo };
      await saveFighterOverride(id, updated);
      if (!SUPABASE_ENABLED && prior && prior !== photo && prior.startsWith('/uploads/')) {
        const previousName = prior.slice('/uploads/'.length);
        if (previousName === `${id}.${extname(previousName).slice(1)}` && safeId(previousName.replace(/\.[^.]+$/, ''))) {
          try { unlinkSync(join(UPLOAD_DIR, previousName)); } catch { /* old file may already be absent */ }
        }
      }
      return json(res, 200, { ok: true, photo });
    }

    const fighterMatch = pathname.match(/^\/api\/admin\/fighters\/([a-z0-9-]+)$/);
    if (fighterMatch && method === 'PATCH') {
      ensurePersistentStorage();
      await ensureStoreLoaded();
      const id = fighterMatch[1];
      if (!safeId(id) || !findFighter(id)) return json(res, 404, { error: 'Боец не найден.' });
      const body = await readJsonBody(req, 32 * 1024);
      if (body.status !== 'free' && body.status !== 'busy') return json(res, 400, { error: 'Выбери статус «Свободен» или «Занят».' });
      const owner = body.status === 'busy' ? normalizeText(body.owner, 80) : '';
      if (body.status === 'busy' && !owner) return json(res, 400, { error: 'Для занятого бойца укажи владельца.' });
      const updated = {
        ...(overrides[id] || {}),
        status: body.status,
        owner,
        note: normalizeText(body.note, 200),
      };
      await saveFighterOverride(id, updated);
      return json(res, 200, { ok: true, fighter: allFighters().find((fighter) => fighter.id === id) });
    }
    return json(res, 404, { error: 'Маршрут админ-панели не найден.' });
  }

  return json(res, 404, { error: 'API-маршрут не найден.' });
}

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function staticFile(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }
  let filePath;
  if (pathname.startsWith('/uploads/')) {
    const name = decodeURIComponent(pathname.slice('/uploads/'.length));
    if (!/^[a-z0-9-]{1,120}\.(?:jpg|png|webp)$/.test(name)) {
      res.writeHead(404); res.end('Not found'); return;
    }
    filePath = resolve(UPLOAD_DIR, name);
    if (!filePath.startsWith(`${resolve(UPLOAD_DIR)}${sep}`)) {
      res.writeHead(404); res.end('Not found'); return;
    }
  } else {
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { decoded = '/'; }
    const relativePath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    filePath = resolve(PUBLIC_DIR, relativePath);
    if (filePath !== resolve(PUBLIC_DIR) && !filePath.startsWith(`${resolve(PUBLIC_DIR)}${sep}`)) {
      res.writeHead(404); res.end('Not found'); return;
    }
    if (!extname(filePath)) filePath = join(PUBLIC_DIR, 'index.html');
  }
  if (!existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const headers = {
    'Content-Type': mimeTypes[extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else res.end(readFileSync(filePath));
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    staticFile(req, res, url.pathname);
  } catch (error) {
    console.error('Request failed:', error);
    if (!res.headersSent) json(res, error.status || 500, { error: error.status ? error.message : 'Внутренняя ошибка сервера.' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SASFC website listening on http://${HOST}:${PORT}`);
  if (!ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD is not set; admin sign-in is disabled until configured.');
});

setInterval(() => {
  const now = Date.now();
  for (const [token, expiry] of sessions) if (expiry <= now) sessions.delete(token);
  for (const [address, stamps] of loginAttempts) {
    const recent = stamps.filter((stamp) => now - stamp < 15 * 60 * 1000);
    if (recent.length) loginAttempts.set(address, recent);
    else loginAttempts.delete(address);
  }
  for (const [address, stamps] of applicationAttempts) {
    const recent = stamps.filter((stamp) => now - stamp < 60 * 60 * 1000);
    if (recent.length) applicationAttempts.set(address, recent);
    else applicationAttempts.delete(address);
  }
}, 10 * 60 * 1000).unref();
