const API = '/api';
const state = {
  divisions: [],
  fighters: [],
  selectedDivision: 'all',
  statusFilter: 'all',
  search: '',
  selectedFighter: null,
  adminFighters: [],
  adminApplications: [],
  adminSection: 'roster',
  adminDivision: 'all',
  adminSearch: '',
  quizStep: 0,
  quizDone: false,
  quizAnswers: {},
  rulesVisited: new Set(),
  toastTimer: null,
};

const quizQuestions = [
  {
    title: 'Что ты уже знаешь о лиговых «твиттерах»?',
    description: 'Так в SASFC называют короткие посты от лица бойца.',
    options: [
      ['know', 'Уже понимаю формат и могу писать сам'],
      ['example', 'Нужен пример — посмотрю и разберусь'],
      ['new', 'Пока не сталкивался с этим'],
    ],
  },
  {
    title: 'Готов регулярно вести выбранного бойца?',
    description: 'Активность поддерживает карьеру и историю персонажа в лиге.',
    options: [
      ['ready', 'Да, готов уделять этому время'],
      ['schedule', 'Да, но мне важно понимать темп и правила'],
      ['unsure', 'Пока не уверен — сначала хочу узнать больше'],
    ],
  },
  {
    title: 'Что тебе интереснее всего в лиге?',
    description: 'Здесь нет правильного ответа — выбери, что ближе.',
    options: [
      ['career', 'Развивать карьеру и историю своего бойца'],
      ['community', 'Общаться, писать посты и участвовать в движении'],
      ['sport', 'Следить за боями, рейтингами и кардами'],
    ],
  },
  {
    title: 'Прочитал правила лиги от начала до конца?',
    description: 'Перед заявкой на бойца важно понять формат и согласиться с условиями.',
    options: [
      ['yes', 'Да, прочитал все разделы и согласен'],
      ['notyet', 'Ещё нет — сначала хочу дочитать'],
    ],
  },
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

function showToast(message) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Ошибка запроса (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function loadRoster() {
  const summary = $('#rosterSummary');
  try {
    const data = await requestJson(`${API}/roster`, { headers: {} });
    state.divisions = data.divisions || [];
    state.fighters = data.fighters || [];
    $('#statRosterCount').textContent = String(state.fighters.length);
    renderDivisionTabs();
    renderRoster();
  } catch (error) {
    if (summary) summary.textContent = 'Не удалось загрузить ростер. Обнови страницу или попробуй позже.';
    $('#rosterGroups').innerHTML = '<div class="fighter-empty">Сервер ростера пока недоступен. Обнови страницу через несколько секунд.</div>';
    console.error(error);
  }
}

function renderDivisionTabs() {
  const counts = new Map(state.divisions.map((division) => [division.id, 0]));
  state.fighters.forEach((fighter) => counts.set(fighter.divisionId, (counts.get(fighter.divisionId) || 0) + 1));
  const all = `<button class="division-tab ${state.selectedDivision === 'all' ? 'active' : ''}" role="tab" aria-selected="${state.selectedDivision === 'all'}" data-division="all" type="button">Все веса <small>${state.fighters.length}</small></button>`;
  const divisions = state.divisions.map((division) => `<button class="division-tab ${state.selectedDivision === division.id ? 'active' : ''}" role="tab" aria-selected="${state.selectedDivision === division.id}" data-division="${escapeHtml(division.id)}" type="button">${escapeHtml(division.name)} <small>${counts.get(division.id) || 0}</small></button>`).join('');
  $('#divisionTabs').innerHTML = all + divisions;
}

function fighterMatches(fighter) {
  const query = state.search.trim().toLocaleLowerCase('ru');
  const matchesSearch = !query || fighter.name.toLocaleLowerCase('ru').includes(query) || fighter.divisionName.toLocaleLowerCase('ru').includes(query) || (fighter.owner || '').toLocaleLowerCase('ru').includes(query);
  const matchesDivision = state.selectedDivision === 'all' || fighter.divisionId === state.selectedDivision;
  const matchesStatus = state.statusFilter === 'all' || fighter.status === state.statusFilter;
  return matchesSearch && matchesDivision && matchesStatus;
}

function fighterCard(fighter) {
  const busy = fighter.status === 'busy';
  const portrait = fighter.photo
    ? `<img src="${escapeHtml(fighter.photo)}" alt="Фото ${escapeHtml(fighter.name)}" loading="lazy">`
    : `<div class="fighter-art-fallback" aria-hidden="true"><span class="fighter-art-code">${escapeHtml(initials(fighter.name))}</span></div>`;
  const status = busy ? 'Занят' : 'Свободен';
  const owner = busy
    ? (fighter.owner ? `Владелец: <strong>${escapeHtml(fighter.owner)}</strong>` : 'Владелец не указан')
    : '<span class="owner-empty">Можно запросить</span>';
  return `<article class="fighter-card ${busy ? 'is-busy' : ''}">
    <div class="fighter-top"><div class="fighter-art">${portrait}</div><span class="fighter-status"><i></i>${status}</span></div>
    <div class="fighter-content"><h4 class="fighter-name" title="${escapeHtml(fighter.name)}">${escapeHtml(fighter.name)}</h4><p class="fighter-owner">${owner}</p></div>
    <button class="fighter-action" type="button" data-claim="${escapeHtml(fighter.id)}" ${busy ? 'disabled aria-disabled="true"' : ''}>${busy ? 'Боец занят' : 'Запросить бойца'} <span aria-hidden="true">${busy ? '×' : '↗'}</span></button>
  </article>`;
}

function renderRoster() {
  if (!state.divisions.length) return;
  const visible = state.fighters.filter(fighterMatches);
  const freeCount = state.fighters.filter((fighter) => fighter.status === 'free').length;
  const busyCount = state.fighters.length - freeCount;
  $('#countAll').textContent = String(state.fighters.length);
  $('#countFree').textContent = String(freeCount);
  $('#countBusy').textContent = String(busyCount);
  const filterText = state.statusFilter === 'free' ? 'свободных' : state.statusFilter === 'busy' ? 'занятых' : 'бойцов';
  $('#rosterSummary').textContent = `Показано ${visible.length} ${filterText} из ${state.fighters.length} позиций`;
  const groups = state.divisions.map((division) => ({
    division,
    fighters: visible.filter((fighter) => fighter.divisionId === division.id),
    total: state.fighters.filter((fighter) => fighter.divisionId === division.id).length,
  })).filter((group) => group.fighters.length > 0);
  if (!visible.length) {
    $('#rosterGroups').innerHTML = '<div class="fighter-empty">Ничего не найдено. Попробуй изменить поиск или фильтр.</div>';
    return;
  }
  $('#rosterGroups').innerHTML = groups.map(({ division, fighters, total }) => `<section class="division-group" aria-label="${escapeHtml(division.name)}">
    <div class="division-group-heading"><h3>${escapeHtml(division.name)}</h3><span>${escapeHtml(division.label)} · ${escapeHtml(division.gender)}</span><small>${fighters.length}${fighters.length !== total ? ` / ${total}` : ''} бойцов</small></div>
    <div class="fighter-grid">${fighters.map(fighterCard).join('')}</div>
  </section>`).join('');
}

function updateFilterButtons() {
  $$('.filter-pill').forEach((button) => button.classList.toggle('active', button.dataset.status === state.statusFilter));
}

function openDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  document.body.classList.add('dialog-open');
}

function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
  if (!$('dialog[open]')) document.body.classList.remove('dialog-open');
}

function telegramText(fighter, contact = '') {
  const userLine = contact.trim() ? `Мой Telegram: ${contact.trim()}. ` : '';
  return `Привет! Хочу запросить бойца для лиги SASFC: ${fighter.name} (${fighter.divisionName}). ${userLine}Прикладываю карточку выбора с сайта. Понимаю, что заявка не подтверждает контракт — дождусь твоего ответа.`;
}

async function selectFighter(id) {
  try {
    await loadRoster();
    const fighter = state.fighters.find((entry) => entry.id === id);
    if (!fighter) return showToast('Боец не найден в актуальном ростере.');
    if (fighter.status !== 'free') return showToast(`Боец ${fighter.name} уже занят. Проверь актуальный статус.`);
    state.selectedFighter = fighter;
    const photo = fighter.photo
      ? `<img src="${escapeHtml(fighter.photo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:4px">`
      : escapeHtml(initials(fighter.name));
    $('#claimDetails').innerHTML = `<div class="claim-fighter-card"><div class="claim-avatar">${photo}</div><div><strong>${escapeHtml(fighter.name)}</strong><span>${escapeHtml(fighter.divisionName)} · СВОБОДЕН НА МОМЕНТ ВЫБОРА</span></div></div>`;
    $('#claimContact').value = '';
    openDialog($('#claimDialog'));
  } catch (error) {
    showToast('Не удалось проверить статус. Попробуй ещё раз.');
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function slugForFile(value) {
  return String(value).normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sasfc';
}

function drawClaimProof() {
  const fighter = state.selectedFighter;
  if (!fighter) return;
  const canvas = $('#proofCanvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const gradient = ctx.createLinearGradient(0, 0, w, h);
  gradient.addColorStop(0, '#101716');
  gradient.addColorStop(.56, '#0b0d0e');
  gradient.addColorStop(1, '#172117');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(199,250,80,.11)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 52) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 52) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(199,250,80,.3)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(840, 342, 330, 210, -.19, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(840, 342, 290, 172, .19, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#c7fa50';
  ctx.font = '800 24px Arial, sans-serif';
  ctx.fillText('SASFC', 74, 88);
  ctx.fillStyle = '#8b9690';
  ctx.font = '16px Arial, sans-serif';
  ctx.fillText('ВИРТУАЛЬНАЯ ЛИГА · EA SPORTS UFC 3', 74, 122);
  ctx.strokeStyle = 'rgba(240,243,236,.14)';
  ctx.beginPath(); ctx.moveTo(74, 152); ctx.lineTo(1126, 152); ctx.stroke();
  ctx.fillStyle = '#c7fa50';
  ctx.font = '14px Arial, sans-serif';
  ctx.fillText('ЗАЯВКА НА ВЫБОР БОЙЦА', 74, 218);
  ctx.fillStyle = '#f0f3ec';
  let fighterName = fighter.name;
  let fighterFontSize = 54;
  ctx.font = `700 ${fighterFontSize}px Arial, sans-serif`;
  while (ctx.measureText(fighterName).width > 780 && fighterFontSize > 34) {
    fighterFontSize -= 2;
    ctx.font = `700 ${fighterFontSize}px Arial, sans-serif`;
  }
  ctx.fillText(fighterName, 74, 310);
  ctx.fillStyle = '#9da5a0';
  ctx.font = '22px Arial, sans-serif';
  ctx.fillText(fighter.divisionName, 74, 355);
  ctx.fillStyle = '#c7fa50';
  ctx.font = '16px Arial, sans-serif';
  ctx.fillText('СТАТУС В РОСТЕРЕ: СВОБОДЕН НА МОМЕНТ ВЫБОРА', 74, 430);
  const contact = $('#claimContact').value.trim();
  if (contact) {
    ctx.fillStyle = '#c3cbc2';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText(`ЗАЯВИТЕЛЬ: ${contact.slice(0, 48)}`, 74, 472);
  }
  const now = new Date();
  const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short' }).format(now);
  const code = `SASFC-${fighter.id.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-8)}-${now.getTime().toString().slice(-5)}`;
  ctx.fillStyle = '#7f8a82';
  ctx.font = '15px Arial, sans-serif';
  ctx.fillText(`КОД ${code}  ·  ${date}`, 74, 563);
  ctx.fillStyle = '#ffbf8b';
  ctx.font = 'bold 17px Arial, sans-serif';
  ctx.fillText('Заявка не является подтверждённым контрактом.', 74, 621);
  ctx.fillStyle = '#7f8a82';
  ctx.font = '15px Arial, sans-serif';
  ctx.fillText('Для согласования напиши владельцу лиги: @sasnytg', 74, 654);
  canvas.toBlob((blob) => {
    if (!blob) return showToast('Не получилось создать PNG. Попробуй сохранить страницу скриншотом.');
    downloadBlob(blob, `SASFC-zayavka-${slugForFile(fighter.name)}.png`);
  }, 'image/png');
}

function renderQuiz() {
  const label = $('#quizStepLabel');
  const progress = $('#quizProgress');
  const content = $('#quizContent');
  const back = $('#quizBack');
  const next = $('#quizNext');
  const hint = $('#quizHint');
  if (state.quizDone) {
    label.textContent = 'ГОТОВО';
    progress.style.width = '100%';
    content.innerHTML = `<div class="quiz-complete"><span class="quiz-complete-icon">✓</span><h3>Ты знаком с форматом.</h3><p>Спасибо за ответы. Теперь открой ростер, проверь свободного бойца и полностью прочитай правила. <strong>Контракт оформляется только после согласования с владельцем @sasnytg.</strong></p><button type="button" class="quiz-restart" id="quizRestart">Пройти опрос ещё раз</button></div>`;
    back.hidden = true;
    next.hidden = true;
    hint.textContent = 'Ответы сохранены в этом браузере';
    hint.classList.remove('is-warning');
    return;
  }
  const question = quizQuestions[state.quizStep];
  label.textContent = `ШАГ ${String(state.quizStep + 1).padStart(2, '0')} / ${String(quizQuestions.length).padStart(2, '0')}`;
  progress.style.width = `${((state.quizStep + 1) / quizQuestions.length) * 100}%`;
  const currentAnswer = state.quizAnswers[state.quizStep];
  content.innerHTML = `<div class="quiz-content"><h3 class="quiz-question">${escapeHtml(question.title)}</h3><p class="quiz-description">${escapeHtml(question.description)}</p><div class="quiz-options">${question.options.map(([value, text]) => `<button type="button" class="quiz-option ${currentAnswer === value ? 'selected' : ''}" data-quiz-answer="${escapeHtml(value)}" aria-pressed="${currentAnswer === value}"><span class="quiz-radio" aria-hidden="true"></span>${escapeHtml(text)}</button>`).join('')}</div></div>`;
  back.hidden = state.quizStep === 0;
  next.hidden = false;
  next.innerHTML = state.quizStep === quizQuestions.length - 1 ? 'Завершить <span>✓</span>' : 'Дальше <span>→</span>';
  next.disabled = !currentAnswer;
  hint.textContent = 'Выбери один вариант, чтобы продолжить';
  hint.classList.remove('is-warning');
}

function initRulesGate() {
  try {
    const saved = JSON.parse(localStorage.getItem('sasfcRulesRead') || '[]');
    if (Array.isArray(saved)) state.rulesVisited = new Set(saved);
  } catch { /* ignore invalid browser storage */ }
  $$('.rule-item').forEach((detail, index) => {
    if (!detail.id) detail.id = `rule-${String(index + 1).padStart(2, '0')}`;
    if (detail.open) state.rulesVisited.add(detail.id);
    detail.addEventListener('toggle', () => {
      if (!detail.open) return;
      state.rulesVisited.add(detail.id);
      try { localStorage.setItem('sasfcRulesRead', JSON.stringify([...state.rulesVisited])); } catch { /* browser storage may be disabled */ }
    });
  });
  try { localStorage.setItem('sasfcRulesRead', JSON.stringify([...state.rulesVisited])); } catch { /* browser storage may be disabled */ }
}

function initQuiz() {
  try {
    const saved = JSON.parse(localStorage.getItem('sasfcQuiz') || 'null');
    if (saved && saved.done && saved.answers) {
      state.quizAnswers = saved.answers;
      state.quizDone = true;
    }
  } catch { /* ignore invalid browser storage */ }
  renderQuiz();
  $('#quizContent').addEventListener('click', (event) => {
    const option = event.target.closest('[data-quiz-answer]');
    if (!option) return;
    state.quizAnswers[state.quizStep] = option.dataset.quizAnswer;
    renderQuiz();
  });
  $('#quizNext').addEventListener('click', () => {
    if (!state.quizAnswers[state.quizStep]) return;
    if (state.quizStep < quizQuestions.length - 1) {
      state.quizStep += 1;
      renderQuiz();
      return;
    }
    if (state.quizAnswers[state.quizStep] !== 'yes') {
      const hint = $('#quizHint');
      hint.textContent = 'Сначала прочитай все разделы правил и вернись к этому вопросу.';
      hint.classList.add('is-warning');
      $('#rules').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const unreadRules = $$('.rule-item').filter((detail) => !state.rulesVisited.has(detail.id));
    if (unreadRules.length) {
      const hint = $('#quizHint');
      hint.textContent = `Открой каждый раздел правил 01–05 и прочитай его. Осталось: ${unreadRules.length}.`;
      hint.classList.add('is-warning');
      $('#rules').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    state.quizDone = true;
    try { localStorage.setItem('sasfcQuiz', JSON.stringify({ done: true, answers: state.quizAnswers })); } catch { /* browser storage may be disabled */ }
    renderQuiz();
  });
  $('#quizBack').addEventListener('click', () => {
    if (state.quizStep > 0) state.quizStep -= 1;
    renderQuiz();
  });
  $('#quizContent').addEventListener('click', (event) => {
    if (!event.target.closest('#quizRestart')) return;
    state.quizDone = false;
    state.quizAnswers = {};
    state.quizStep = 0;
    try { localStorage.removeItem('sasfcQuiz'); } catch { /* ignore */ }
    renderQuiz();
  });
}

function initRosterControls() {
  $('#divisionTabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-division]');
    if (!button) return;
    state.selectedDivision = button.dataset.division;
    renderDivisionTabs();
    renderRoster();
  });
  $('#fighterSearch').addEventListener('input', (event) => {
    state.search = event.target.value;
    renderRoster();
  });
  $$('.filter-pill').forEach((button) => button.addEventListener('click', () => {
    state.statusFilter = button.dataset.status;
    updateFilterButtons();
    renderRoster();
  }));
  $('#rosterGroups').addEventListener('click', (event) => {
    const button = event.target.closest('[data-claim]');
    if (!button || button.disabled) return;
    selectFighter(button.dataset.claim);
  });
}

function initClaimDialog() {
  $('#copyClaimText').addEventListener('click', async () => {
    if (!state.selectedFighter) return;
    try {
      await navigator.clipboard.writeText(telegramText(state.selectedFighter, $('#claimContact').value));
      showToast('Текст скопирован. Вставь его в личные сообщения @sasnytg.');
    } catch {
      showToast('Не удалось скопировать автоматически. Открой Telegram и напиши @sasnytg.');
    }
  });
  $('#downloadClaimProof').addEventListener('click', drawClaimProof);
}

function initTweetDemo() {
  const photoInput = $('#tweetPhotoInput');
  photoInput.addEventListener('change', () => {
    const file = photoInput.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      photoInput.value = '';
      return showToast('Выбери изображение в формате JPG, PNG или WebP.');
    }
    if (file.size > 3 * 1024 * 1024) {
      photoInput.value = '';
      return showToast('Для примера выбери фото меньше 3 МБ.');
    }
    const image = $('#tweetPhotoPreview');
    const old = image.dataset.objectUrl;
    if (old) URL.revokeObjectURL(old);
    const objectUrl = URL.createObjectURL(file);
    image.dataset.objectUrl = objectUrl;
    image.src = objectUrl;
    image.hidden = false;
    $('.photo-placeholder').hidden = true;
  });
  $('#copyTweet').addEventListener('click', async () => {
    const text = `${$('#tweetNamePreview').textContent}\n${$('#tweetTextPreview').textContent}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Пример твиттера скопирован.');
    } catch {
      showToast('Скопировать автоматически не удалось — выдели текст примера.');
    }
  });
}

function initHelperForm() {
  $('#helperForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const answers = [
      ['Твоё имя или Telegram-ник', $('#helperContact').value.trim()],
      ['1. Готов помогать в лиге?', form.elements.ready.value],
      ['2. Готов обновлять рейтинги после каждого карда?', form.elements.rankings.value],
      ['3. Готов переносить твиттеры из чата в канал лиги?', form.elements.tweets.value],
      ['4. Готов следить за порядком и сообщать о нарушениях?', form.elements.moderation.value],
      ['5. Победа бойца с 15-го места: нокаут, сабмишен или скучное решение — какие изменения в рейтинге и почему?', $('#helperRankingAnswer').value.trim()],
      ['6. Пример твиттера: фото и текст от лица бойца', $('#helperTweetAnswer').value.trim()],
      ['7. В чём суть виртуальной лиги SASFC?', $('#helperLeagueAnswer').value.trim()],
      ['8. Немного о себе и мотивация стать помощником', $('#helperAbout').value.trim()],
    ];
    const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short' }).format(new Date());
    const body = [
      'SASFC — ЗАЯВКА ПОМОЩНИКОМ',
      '========================================',
      `Сформировано: ${date}`,
      'Контакт владельца: @sasnytg (Telegram)',
      '',
      ...answers.flatMap(([question, answer]) => [`${question}`, `${answer}`, '']),
      '========================================',
      'Файл сформирован на сайте SASFC. Серверную копию сохраняем только после согласия заявителя.',
      'Пожалуйста, отправь скачанную копию владельцу лиги @sasnytg в личные сообщения.',
    ].join('\n');
    const submitButton = $('button[type="submit"]', form);
    const blob = new Blob(['\ufeff', body], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, `SASFC-zayavka-pomoshchnik-${slugForFile($('#helperContact').value)}.txt`);
    submitButton.disabled = true;
    const success = $('#helperSuccess');
    try {
      const saved = await requestJson(`${API}/applications`, {
        method: 'POST',
        body: JSON.stringify({ content: body, consent: $('#helperConsent').checked }),
      });
      success.innerHTML = `TXT скачан на устройство и сохранён на сервере (код <strong>${escapeHtml(saved.id)}</strong>). Теперь отправь копию владельцу в Telegram: <a href="https://t.me/sasnytg" target="_blank" rel="noopener noreferrer">@sasnytg ↗</a>`;
      showToast('Заявка сохранена на сервере и скачана. Отправь копию @sasnytg.');
    } catch (error) {
      success.innerHTML = `Копия TXT скачана на устройство, но сервер не подтвердил сохранение (${escapeHtml(error.message)}). Сохрани файл и отправь его владельцу: <a href="https://t.me/sasnytg" target="_blank" rel="noopener noreferrer">@sasnytg ↗</a>.`;
      showToast('Файл скачан; не удалось сохранить серверную копию.');
    } finally {
      success.hidden = false;
      submitButton.disabled = false;
    }
  });
}

function setAdminView(isLoggedIn) {
  $('#adminLoginState').hidden = isLoggedIn;
  $('#adminPanelState').hidden = !isLoggedIn;
  if (isLoggedIn) {
    $('#adminLoginError').hidden = true;
    $('#adminPassword').value = '';
  }
}

async function checkAdminSession() {
  try {
    const data = await requestJson(`${API}/admin/roster`, { headers: {} });
    state.adminFighters = data.fighters || [];
    setAdminView(true);
    populateAdminDivisionFilter();
    renderAdminRoster();
    updateAdminSummary();
    await loadAdminApplications();
    showAdminSection('roster');
  } catch {
    setAdminView(false);
  }
}

function populateAdminDivisionFilter() {
  const select = $('#adminDivisionFilter');
  const selected = state.adminDivision;
  select.innerHTML = '<option value="all">Все веса</option>' + state.divisions.map((division) => `<option value="${escapeHtml(division.id)}">${escapeHtml(division.name)}</option>`).join('');
  select.value = state.divisions.some((division) => division.id === selected) ? selected : 'all';
}

function updateAdminSummary() {
  const busy = state.adminFighters.filter((fighter) => fighter.status === 'busy').length;
  const free = state.adminFighters.length - busy;
  $('#adminSummary').textContent = `${state.adminFighters.length} позиций · свободны ${free} · заняты ${busy}`;
}

function renderAdminRoster() {
  const query = state.adminSearch.trim().toLocaleLowerCase('ru');
  const list = state.adminFighters.filter((fighter) => {
    const matchesDivision = state.adminDivision === 'all' || fighter.divisionId === state.adminDivision;
    const matchesQuery = !query || fighter.name.toLocaleLowerCase('ru').includes(query) || fighter.divisionName.toLocaleLowerCase('ru').includes(query) || (fighter.owner || '').toLocaleLowerCase('ru').includes(query);
    return matchesDivision && matchesQuery;
  });
  if (!list.length) {
    $('#adminRoster').innerHTML = '<div class="admin-roster-empty">Нет бойцов, подходящих под фильтр.</div>';
    return;
  }
  $('#adminRoster').innerHTML = list.map((fighter) => `<div class="admin-roster-row" data-admin-row="${escapeHtml(fighter.id)}">
    <div class="admin-row-name"><strong title="${escapeHtml(fighter.name)}">${escapeHtml(fighter.name)}</strong><small>${escapeHtml(fighter.divisionName)}</small></div>
    <select class="status-input" aria-label="Статус ${escapeHtml(fighter.name)}"><option value="free" ${fighter.status === 'free' ? 'selected' : ''}>Свободен</option><option value="busy" ${fighter.status === 'busy' ? 'selected' : ''}>Занят</option></select>
    <input class="owner-input" type="text" value="${escapeHtml(fighter.owner || '')}" placeholder="@владелец" maxlength="80" aria-label="Владелец бойца ${escapeHtml(fighter.name)}">
    <input class="admin-note-input" type="text" value="${escapeHtml(fighter.note || '')}" placeholder="Заметка администратора" maxlength="200" aria-label="Заметка для ${escapeHtml(fighter.name)}">
    <div class="admin-row-actions"><label class="admin-photo-label">${fighter.photo ? 'Заменить фото' : '+ Фото'}<input type="file" data-photo-upload="${escapeHtml(fighter.id)}" accept="image/png,image/jpeg,image/webp" aria-label="Добавить фото ${escapeHtml(fighter.name)}"></label><button class="admin-row-save" type="button" data-save-fighter="${escapeHtml(fighter.id)}">Сохранить</button></div>
  </div>`).join('');
}

async function loadAdminRoster() {
  const data = await requestJson(`${API}/admin/roster`, { headers: {} });
  state.adminFighters = data.fighters || [];
  populateAdminDivisionFilter();
  renderAdminRoster();
  updateAdminSummary();
}

function renderAdminApplications() {
  $('#adminApplicationCount').textContent = String(state.adminApplications.length);
  if (!state.adminApplications.length) {
    $('#adminApplications').innerHTML = '<div class="admin-roster-empty">Сохранённых заявок пока нет.</div>';
    return;
  }
  $('#adminApplications').innerHTML = state.adminApplications.map((application) => {
    const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(application.createdAt));
    const size = `${Math.max(1, Math.ceil(application.bytes / 1024))} КБ`;
    return `<article class="admin-application-row" data-application-id="${escapeHtml(application.id)}"><div class="admin-application-info"><strong>Заявка помощника · ${escapeHtml(application.id)}</strong><span>${escapeHtml(date)} · ${size}</span></div><div class="admin-application-actions"><button type="button" data-download-application="${escapeHtml(application.id)}">Скачать TXT</button><button type="button" class="delete-application" data-delete-application="${escapeHtml(application.id)}">Удалить</button></div></article>`;
  }).join('');
}

async function loadAdminApplications() {
  try {
    const data = await requestJson(`${API}/admin/applications`, { headers: {} });
    state.adminApplications = data.applications || [];
    renderAdminApplications();
  } catch (error) {
    $('#adminApplicationCount').textContent = '—';
    $('#adminApplications').innerHTML = `<div class="admin-roster-empty">Не удалось загрузить заявки: ${escapeHtml(error.message)}</div>`;
  }
}

function showAdminSection(section) {
  state.adminSection = section;
  $$('.admin-section-tab').forEach((button) => {
    const active = button.dataset.adminSection === section;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  $('#adminRosterPane').hidden = section !== 'roster';
  $('#adminApplicationsPane').hidden = section !== 'applications';
  if (section === 'applications') loadAdminApplications();
}

async function downloadAdminApplication(id) {
  try {
    const response = await fetch(`${API}/admin/applications/${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Не удалось скачать файл.');
    }
    const blob = await response.blob();
    downloadBlob(blob, `SASFC-zayavka-${slugForFile(id)}.txt`);
    showToast('TXT заявки скачан.');
  } catch (error) {
    showToast(error.message || 'Не удалось скачать файл заявки.');
  }
}

async function deleteAdminApplication(id) {
  if (!window.confirm('Удалить эту сохранённую заявку? Действие нельзя отменить.')) return;
  try {
    await requestJson(`${API}/admin/applications/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await loadAdminApplications();
    showToast('Заявка удалена с сервера.');
  } catch (error) {
    showToast(error.message || 'Не удалось удалить заявку.');
  }
}

async function adminLogin(event) {
  event.preventDefault();
  const errorNode = $('#adminLoginError');
  errorNode.hidden = true;
  const button = $('#adminLoginForm button[type="submit"]');
  button.disabled = true;
  try {
    await requestJson(`${API}/admin/login`, {
      method: 'POST',
      body: JSON.stringify({ password: $('#adminPassword').value }),
    });
    await loadAdminRoster();
    await loadAdminApplications();
    setAdminView(true);
    showAdminSection('roster');
    showToast('Вход выполнен. Ростер и заявки сохраняются на сервере.');
  } catch (error) {
    errorNode.textContent = error.status === 429 ? 'Слишком много попыток. Подожди несколько минут.' : error.message || 'Не удалось войти.';
    errorNode.hidden = false;
  } finally {
    button.disabled = false;
  }
}

async function saveAdminFighter(id, button) {
  const row = $(`[data-admin-row="${CSS.escape(id)}"]`, $('#adminRoster'));
  if (!row) return;
  const status = $('.status-input', row).value;
  const owner = $('.owner-input', row).value.trim();
  const note = $('.admin-note-input', row).value.trim();
  if (status === 'busy' && !owner) {
    showToast('Для занятого бойца укажи Telegram-ник владельца.');
    $('.owner-input', row).focus();
    return;
  }
  const oldText = button.textContent;
  button.disabled = true;
  button.textContent = '…';
  try {
    await requestJson(`${API}/admin/fighters/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, owner, note }),
    });
    await loadAdminRoster();
    await loadRoster();
    showToast('Статус бойца сохранён.');
  } catch (error) {
    showToast(error.message || 'Не удалось сохранить бойца.');
    button.disabled = false;
    button.textContent = oldText;
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.readAsDataURL(file);
  });
}

async function uploadFighterPhoto(id, input) {
  const file = input.files?.[0];
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    input.value = '';
    return showToast('Поддерживаются PNG, JPG и WebP.');
  }
  if (file.size > 2 * 1024 * 1024) {
    input.value = '';
    return showToast('Изображение должно быть не больше 2 МБ.');
  }
  input.disabled = true;
  try {
    const imageData = await readFileAsDataUrl(file);
    await requestJson(`${API}/admin/fighters/${encodeURIComponent(id)}/photo`, {
      method: 'POST',
      body: JSON.stringify({ imageData }),
    });
    await loadAdminRoster();
    await loadRoster();
    showToast('Фото бойца сохранено на сервере.');
  } catch (error) {
    showToast(error.message || 'Не удалось загрузить фото.');
  } finally {
    input.disabled = false;
  }
}

function exportAdminRoster() {
  const rows = [
    ['Весовая категория', 'Дивизион игры', 'Боец', 'Статус', 'Владелец', 'Заметка администратора'],
    ...state.adminFighters.map((fighter) => [fighter.divisionName, fighter.gameDivision, fighter.name, fighter.status === 'busy' ? 'Занят' : 'Свободен', fighter.owner || '', fighter.note || '']),
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(';')).join('\r\n');
  downloadBlob(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }), 'SASFC-roster.csv');
}

function initAdmin() {
  $('#openAdmin').addEventListener('click', () => {
    openDialog($('#adminDialog'));
    checkAdminSession();
  });
  $('#adminLoginForm').addEventListener('submit', adminLogin);
  $('#adminLogout').addEventListener('click', async () => {
    try { await requestJson(`${API}/admin/logout`, { method: 'POST', body: '{}' }); } catch { /* the local view still logs out */ }
    state.adminFighters = [];
    state.adminApplications = [];
    state.adminSection = 'roster';
    setAdminView(false);
    showToast('Ты вышел из админ-панели.');
  });
  $('#adminSectionTabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-admin-section]');
    if (button) showAdminSection(button.dataset.adminSection);
  });
  $('#refreshApplications').addEventListener('click', loadAdminApplications);
  $('#adminApplications').addEventListener('click', (event) => {
    const download = event.target.closest('[data-download-application]');
    const remove = event.target.closest('[data-delete-application]');
    if (download) downloadAdminApplication(download.dataset.downloadApplication);
    if (remove) deleteAdminApplication(remove.dataset.deleteApplication);
  });
  $('#adminSearch').addEventListener('input', (event) => {
    state.adminSearch = event.target.value;
    renderAdminRoster();
  });
  $('#adminDivisionFilter').addEventListener('change', (event) => {
    state.adminDivision = event.target.value;
    renderAdminRoster();
  });
  $('#exportRoster').addEventListener('click', exportAdminRoster);
  $('#adminRoster').addEventListener('click', (event) => {
    const save = event.target.closest('[data-save-fighter]');
    if (save) saveAdminFighter(save.dataset.saveFighter, save);
  });
  $('#adminRoster').addEventListener('change', (event) => {
    const input = event.target.closest('[data-photo-upload]');
    if (input) uploadFighterPhoto(input.dataset.photoUpload, input);
  });
}

function initDialogs() {
  $$('[data-close]').forEach((button) => button.addEventListener('click', () => closeDialog($(`#${button.dataset.close}`))));
  $$('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
    dialog.addEventListener('close', () => {
      if (!$('dialog[open]')) document.body.classList.remove('dialog-open');
    });
  });
}

function initMobileMenu() {
  const toggle = $('#menuToggle');
  const nav = $('#mainNav');
  toggle.addEventListener('click', () => {
    const isOpen = nav.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(isOpen));
  });
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) {
      nav.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
    }
  });
}

function initScrollEffects() {
  const elements = $$('.section, .stat-strip, .contact-band');
  if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-in-view');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: .05, rootMargin: '0px 0px -25px 0px' });
  elements.forEach((element) => observer.observe(element));
}

async function init() {
  initRulesGate();
  initQuiz();
  initRosterControls();
  initClaimDialog();
  initTweetDemo();
  initHelperForm();
  initAdmin();
  initDialogs();
  initMobileMenu();
  initScrollEffects();
  await loadRoster();
}

document.addEventListener('DOMContentLoaded', init);
