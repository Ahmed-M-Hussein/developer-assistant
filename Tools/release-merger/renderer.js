const $ = (id) => document.getElementById(id);
const escapeChars = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value).replace(/[&<>"']/g, (character) => escapeChars[character]);
const icon = (name, className = '') => `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const branchCount = (count) => `${count} branch${count === 1 ? '' : 'es'}`;
const splitBranches = (text) => text.trim().split(/[\s,]+/).filter(Boolean);

const cfg = { repo: '', release: '', branches: [], fetch: true };
try { Object.assign(cfg, JSON.parse(localStorage.getItem('cfg') || '{}')); } catch {}
const save = () => {
  try { localStorage.setItem('cfg', JSON.stringify(cfg)); } catch {}
};

const statusLabels = {
  idle: ['Planning', 'Release plan'],
  running: ['Merging', 'Merge in progress'],
  conflict: ['Needs attention', 'Merge paused'],
  done: ['Completed', 'Merge complete'],
  error: ['Error', 'Merge stopped'],
  aborted: ['Stopped', 'Run stopped'],
};
const itemLabels = {
  pending: 'Pending', merging: 'Merging', merged: 'Merged', uptodate: 'Up to date',
  conflict: 'Conflict', failed: 'Failed', skipped: 'Skipped', cancelled: 'Cancelled',
};
const itemIcons = { merged: 'check', uptodate: 'check', conflict: 'alert', failed: 'x' };

let state = { status: 'idle' };
let ai = { configured: false, auto: false, keys: {}, providers: {} };
let pendingAction = '';
let startError = '';
let conflictError = '';
let repoBranches = [];
let branchRepo = '';
let branchesLoading = false;
let branchRequest = 0;
let toastTimeout;
let lastQueue;
let lastFiles;
let lastLog;
let lastTimeline = [];
let followScrollTop = 0;

const active = () => state.status !== 'idle';
const busy = () => state.status === 'running' || state.status === 'conflict';
const locked = () => busy() || pendingAction === 'start';
const repoName = (repo) => repo.split(/[\\/]/).filter(Boolean).at(-1) || repo;

function setText(id, value) {
  if ($(id).textContent !== value) $(id).textContent = value;
}
function showMessage(id, message) {
  setText(id, message);
  $(id).hidden = !message;
}
function toast(message) {
  showMessage('toast', message);
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => showMessage('toast', ''), 5000);
}

async function runAction(name, arg) {
  if (pendingAction) return;
  pendingAction = name;
  render();
  try {
    return await window.api.call(name, arg);
  } catch (error) {
    if (name === 'start') startError = error.message;
    else if (name === 'continue' || name === 'aiResolve') conflictError = error.message;
    else toast(error.message);
  } finally {
    pendingAction = '';
    render();
  }
}

$('repo').value = cfg.repo;
$('release').value = cfg.release;
$('fetch').checked = cfg.fetch;

async function loadBranches() {
  const repo = cfg.repo;
  const request = ++branchRequest;
  if (repo !== branchRepo) {
    branchRepo = repo;
    repoBranches = [];
    $('branchList').replaceChildren();
  }
  branchesLoading = Boolean(repo);
  $('repoInfo').classList.remove('error');
  showMessage('repoInfo', repo ? 'Reading branches…' : '');
  if (!repo) return;
  try {
    const list = await window.api.call('branches', repo);
    if (request !== branchRequest) return;
    repoBranches = list;
    $('branchList').innerHTML = list.map((name) => `<option value="${esc(name)}"></option>`).join('');
    showMessage('repoInfo', list.length ? `${branchCount(list.length)} available` : 'No local or remote branches found.');
  } catch {
    if (request !== branchRequest) return;
    $('repoInfo').classList.add('error');
    showMessage('repoInfo', 'Could not read branches in this folder.');
  } finally {
    if (request === branchRequest) branchesLoading = false;
  }
}

function updateRepo() {
  const repo = $('repo').value.trim();
  if (repo === cfg.repo) return;
  cfg.repo = repo;
  save();
  loadBranches();
}

$('repo').addEventListener('input', () => { startError = ''; renderSetup(); });
$('repo').addEventListener('change', updateRepo);
$('release').addEventListener('input', () => {
  showMessage('nitroNotice', '');
  cfg.release = $('release').value.trim();
  startError = '';
  save();
  render();
});
$('nitroQueue').hidden = !window.api.supportsNitroHub;
$('nitroQueue').addEventListener('click', async () => {
  const release = cfg.release;
  showMessage('nitroNotice', '');
  if (await runAction('openNitroHubQueue', release) && cfg.release === release) {
    showMessage('nitroNotice', `Copied ${release}. Paste it in NitroHub.`);
  }
});
$('fetch').addEventListener('change', () => {
  cfg.fetch = $('fetch').checked;
  save();
});
$('pick').addEventListener('click', async () => {
  const folder = await runAction('pickRepo');
  if (!folder) return;
  $('repo').value = folder;
  startError = '';
  updateRepo();
  renderSetup();
  $('release').focus();
});

function queueChanged(message) {
  startError = '';
  save();
  render();
  setText('queueNotice', message);
}
function addBranches(names) {
  const additions = [...new Set(names)].filter((name) => !cfg.branches.includes(name));
  cfg.branches.push(...additions);
  queueChanged(additions.length ? `${branchCount(additions.length)} added.` : 'These branches are already in the queue.');
}
function addFromField() {
  const names = splitBranches($('add').value);
  if (locked() || !names.length) return;
  $('add').value = '';
  addBranches(names);
  $('add').focus();
}
$('add').addEventListener('input', renderSetup);
$('add').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    addFromField();
  }
});
$('add').addEventListener('paste', (event) => {
  const names = splitBranches(event.clipboardData.getData('text'));
  if (names.length > 1) {
    event.preventDefault();
    addBranches(names);
  }
});
$('addBtn').addEventListener('click', addFromField);

function confirmAction(title, message, label, action) {
  const dialog = $('confirmation');
  setText('confirmTitle', title);
  setText('confirmText', message);
  setText('confirmAction', label);
  dialog.returnValue = '';
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'confirm') action();
  }, { once: true });
  dialog.showModal();
}

$('clearAll').addEventListener('click', () => {
  confirmAction('Clear the merge queue?', 'This removes all branches from the current plan.', 'Clear queue', () => {
    cfg.branches = [];
    queueChanged('Merge queue cleared.');
    $('add').focus();
  });
});

function renderQueue() {
  const isLocked = locked();
  const key = JSON.stringify([cfg.branches, isLocked]);
  if (key === lastQueue) return;
  lastQueue = key;
  const len = cfg.branches.length;
  setText('count', String(len));
  $('queueFooter').hidden = $('queue').hidden = !len;
  $('queue').innerHTML = cfg.branches.map((name, index) => {
    const button = (action, label, symbol, disabled) => `<button class="square quiet" type="button" data-action="${action}"
      aria-label="${label} ${esc(name)}" title="${label}" ${isLocked || disabled ? 'disabled' : ''}>${icon(symbol)}</button>`;
    return `<li class="queue-row" draggable="${!isLocked}" data-index="${index}">
      ${icon('grip', 'grip')}<code class="mono">${esc(name)}</code>
      <div class="queue-controls">${button('up', 'Move up', 'up', index === 0)}
      ${button('down', 'Move down', 'down', index === len - 1)}
      ${button('remove', 'Remove', 'x', false)}</div>
    </li>`;
  }).join('');
}

function moveBranch(from, to) {
  if (from === to || to < 0 || to >= cfg.branches.length) return;
  const [name] = cfg.branches.splice(from, 1);
  cfg.branches.splice(to, 0, name);
  queueChanged(`${name} moved to position ${to + 1}.`);
}
$('queue').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || locked()) return;
  const index = Number(button.closest('.queue-row').dataset.index);
  const action = button.dataset.action;
  if (action === 'remove') {
    const [name] = cfg.branches.splice(index, 1);
    queueChanged(`${name} removed.`);
    const next = $('queue').children[Math.min(index, cfg.branches.length - 1)];
    (next?.querySelector('[data-action=remove]') || $('add')).focus();
    return;
  }
  const to = index + (action === 'up' ? -1 : 1);
  moveBranch(index, to);
  const row = $('queue').children[to];
  (row.querySelector(`[data-action=${action}]:enabled`) || row.querySelector('button:enabled')).focus();
});

let draggedRow;
$('queue').addEventListener('dragstart', (event) => {
  if (locked()) return event.preventDefault();
  draggedRow = event.target.closest('.queue-row');
  if (!draggedRow) return;
  event.dataTransfer.effectAllowed = 'move';
  draggedRow.classList.add('dragging');
});
function markDropTarget(row) {
  $('queue').querySelector('.drop-over')?.classList.remove('drop-over');
  if (row && row !== draggedRow) row.classList.add('drop-over');
}
$('queue').addEventListener('dragover', (event) => {
  const row = event.target.closest('.queue-row');
  if (!draggedRow || !row || locked()) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  markDropTarget(row);
});
$('queue').addEventListener('dragleave', (event) => {
  if (!$('queue').contains(event.relatedTarget)) markDropTarget();
});
$('queue').addEventListener('drop', (event) => {
  const row = event.target.closest('.queue-row');
  if (!draggedRow || !row || locked()) return;
  event.preventDefault();
  const from = Number(draggedRow.dataset.index);
  draggedRow.classList.remove('dragging');
  draggedRow = null;
  markDropTarget();
  moveBranch(from, Number(row.dataset.index));
});
$('queue').addEventListener('dragend', () => {
  draggedRow?.classList.remove('dragging');
  draggedRow = null;
  markDropTarget();
});

const picked = new Set();
let pickerMode = 'select';

function setPickerMode(mode) {
  pickerMode = mode;
  for (const button of $('picker').querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-pressed', String(button.dataset.tab === mode));
  }
  $('selectPane').hidden = mode !== 'select';
  $('pastePane').hidden = mode !== 'paste';
  if (mode === 'select') renderPicker();
  else renderPastePreview();
  $(mode === 'select' ? 'pickSearch' : 'pasteBox').focus();
}

function visibleBranches() {
  const query = $('pickSearch').value.trim().toLowerCase();
  return repoBranches.filter((name) => name !== cfg.release && name.toLowerCase().includes(query));
}
function updateSelection(names) {
  setText('selection', `${names.length} selected`);
  setText('pickAdd', names.length ? `Add ${branchCount(names.length)}` : 'Add branches');
  $('pickAdd').disabled = !names.length || (branchesLoading && !repoBranches.length);
}
function renderPicker() {
  const visible = visibleBranches();
  const available = visible.filter((name) => !cfg.branches.includes(name));
  setText('pickCount', branchCount(visible.length));
  $('pickAll').disabled = available.every((name) => picked.has(name));
  $('pickList').innerHTML = visible.length ? visible.map((name) => {
    const added = cfg.branches.includes(name);
    return `<label class="pick-row${added ? ' added' : ''}"><input type="checkbox" value="${esc(name)}"
      ${added || picked.has(name) ? 'checked' : ''} ${added ? 'disabled' : ''}><code class="mono">${esc(name)}</code>
      ${added ? '<em>In queue</em>' : ''}</label>`;
  }).join('') : `<p class="picker-empty">${repoBranches.length ? 'No matching branches.' : 'Choose a repository to browse its branches, or paste branch names.'}</p>`;
  updateSelection([...picked]);
}

function resolveRef(name) {
  const ref = name.replace(/^refs\/(heads|remotes)\//, '');
  if (!repoBranches.length || repoBranches.includes(ref)) return ref;
  const remotes = repoBranches.filter((branch) => branch.slice(branch.indexOf('/') + 1) === ref);
  return remotes.find((branch) => branch.startsWith('origin/')) || remotes[0] || null;
}
function pasteMatches() {
  const rawNames = [...new Set($('pasteBox').value.split(/[\s,;]+/).filter((name) => name && name !== '*'))];
  const selected = new Set(cfg.branches);
  return rawNames.map((raw) => {
    const ref = resolveRef(raw);
    let detail = '';
    if (!ref) detail = 'Not found';
    else if (selected.has(ref)) detail = cfg.branches.includes(ref) ? 'In queue' : 'Duplicate';
    else selected.add(ref);
    return { raw, ref, detail };
  });
}
function pastedSelection(matches) {
  return matches.filter(({ detail }) => !detail).map(({ ref }) => ref);
}
function renderPastePreview() {
  if (branchesLoading && !repoBranches.length) {
    showMessage('pasteSummary', 'Reading repository branches…');
    $('pastePreview').hidden = true;
    updateSelection([]);
    return;
  }
  const matches = pasteMatches();
  const unavailable = matches.filter(({ ref }) => !ref).length;
  const names = pastedSelection(matches);
  showMessage('pasteSummary', matches.length
    ? `${branchCount(names.length)} ready to add${unavailable ? `, ${unavailable} not found` : ''}.`
    : '');
  $('pastePreview').hidden = !matches.length;
  $('pastePreview').innerHTML = matches.map(({ raw, ref, detail }) => `<li class="pick-row${detail ? ' unavailable' : ''}">
    ${icon(detail ? 'alert' : 'check')}<code class="mono">${esc(raw)}</code>
    ${detail || ref !== raw ? `<em>${esc(detail || ref)}</em>` : ''}</li>`).join('');
  updateSelection(names);
}

$('multi').addEventListener('click', async () => {
  if (locked()) return;
  updateRepo();
  const picker = $('picker');
  const repo = cfg.repo;
  picked.clear();
  $('pickSearch').value = $('pasteBox').value = '';
  setText('pickerRepo', repo ? repoName(repo) : 'No repository selected');
  picker.showModal();
  setPickerMode(repo ? 'select' : 'paste');
  if (!repo) return;
  $('pickList').innerHTML = '<p class="picker-empty">Reading branches…</p>';
  $('pickAll').disabled = true;
  await loadBranches();
  if (!picker.open || cfg.repo !== repo) return;
  if (pickerMode === 'select') renderPicker();
  else renderPastePreview();
});
$('picker').querySelector('.tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-tab]');
  if (button) setPickerMode(button.dataset.tab);
});
$('pickSearch').addEventListener('input', renderPicker);
$('pasteBox').addEventListener('input', renderPastePreview);
$('pickList').addEventListener('change', (event) => {
  const { value, checked } = event.target;
  if (checked) picked.add(value);
  else picked.delete(value);
  $('pickAll').disabled = visibleBranches().every((name) => cfg.branches.includes(name) || picked.has(name));
  updateSelection([...picked]);
});
$('pickAll').addEventListener('click', () => {
  visibleBranches().filter((name) => !cfg.branches.includes(name)).forEach((name) => picked.add(name));
  renderPicker();
  $('pickAdd').focus();
});
for (const id of ['pickCancel', 'pickerClose']) {
  $(id).addEventListener('click', () => $('picker').close());
}
$('picker').addEventListener('close', () => $('multi').focus());
$('pickAdd').addEventListener('click', () => {
  const names = pickerMode === 'select' ? [...picked] : pastedSelection(pasteMatches());
  if (!names.length) return;
  addBranches(names);
  $('picker').close();
});
$('picker').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing && (event.metaKey || event.target === $('pickSearch'))) {
    event.preventDefault();
    $('pickAdd').click();
  }
});

$('start').addEventListener('click', () => {
  updateRepo();
  if ($('add').value.trim()) addFromField();
  startError = '';
  conflictError = '';
  lastLog = undefined;
  $('activity').open = false;
  runAction('start', cfg);
});
$('continue').addEventListener('click', () => {
  conflictError = '';
  runAction('continue');
});
$('skip').addEventListener('click', () => {
  const current = state.current;
  confirmAction('Skip this branch?', 'This discards the current conflict resolution and continues with the next branch.', 'Skip branch', () => {
    if (state.status === 'conflict' && state.current === current) runAction('skip');
  });
});
$('abort').addEventListener('click', () => {
  const message = state.status === 'conflict'
    ? 'This discards the current conflict resolution. Branches already merged stay committed.'
    : 'The current Git operation will finish before the run stops. Branches already merged stay committed.';
  confirmAction('Stop this merge run?', message, 'Stop run', () => {
    if (busy()) runAction('abort');
  });
});
$('reset').addEventListener('click', async () => {
  await runAction('reset');
  if (!active()) $('release').focus();
});
$('aiResolve').addEventListener('click', () => {
  conflictError = '';
  runAction('aiResolve');
});

// AI settings
async function loadAi() {
  try {
    ai = await window.api.call('aiSettings');
  } catch (error) {
    toast(error.message);
  }
  render();
}
async function saveAi(changes) {
  ai = await window.api.call('aiSave', changes);
  render();
}
$('aiAuto').addEventListener('change', () => saveAi({ auto: $('aiAuto').checked }).catch((error) => toast(error.message)));
function renderAiKeyInfo() {
  const provider = $('aiProvider').value;
  const saved = ai.keys[provider];
  setText('aiKeyInfo', saved ? 'A key is saved. Leave blank to keep it.' : `No ${ai.providers[provider].label} key saved.`);
  $('aiKey').placeholder = saved ? '•••••••• (saved)' : 'Paste your API key';
  $('aiClearKey').disabled = !saved;
}
$('aiOpen').addEventListener('click', async () => {
  await loadAi();
  $('aiProvider').innerHTML = Object.entries(ai.providers)
    .map(([id, { label }]) => `<option value="${esc(id)}">${esc(label)}${id === 'openai' ? ' (GPT / Codex)' : ''}</option>`).join('');
  $('aiProvider').value = ai.provider;
  $('aiModel').value = ai.model;
  $('aiRules').value = ai.rules;
  $('aiCommit').value = ai.commitMessage;
  $('aiKey').value = '';
  showMessage('aiError', '');
  renderAiKeyInfo();
  $('aiDialog').showModal();
});
$('aiProvider').addEventListener('change', () => {
  $('aiModel').value = ai.providers[$('aiProvider').value].model;
  renderAiKeyInfo();
});
$('aiCommitReset').addEventListener('click', () => { $('aiCommit').value = ai.defaultCommitMessage; });
$('aiCancel').addEventListener('click', () => $('aiDialog').close());
$('aiClearKey').addEventListener('click', async () => {
  try {
    await saveAi({ provider: $('aiProvider').value, clearKey: true });
    renderAiKeyInfo();
  } catch (error) {
    showMessage('aiError', error.message);
  }
});
$('aiForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await saveAi({ provider: $('aiProvider').value, model: $('aiModel').value || ai.providers[$('aiProvider').value].model, rules: $('aiRules').value, commitMessage: $('aiCommit').value, apiKey: $('aiKey').value });
    $('aiDialog').close();
    toast(ai.configured ? 'AI settings saved.' : 'Saved. Add an API key to use AI resolution.');
  } catch (error) {
    showMessage('aiError', error.message);
  }
});

$('openVs').addEventListener('click', () => runAction('openConflicts'));
$('files').addEventListener('click', (event) => {
  const fileButton = event.target.closest('[data-file]');
  if (fileButton) runAction('openFile', fileButton.dataset.file);
});

function renderSetup() {
  const repo = $('repo').value.trim();
  const count = cfg.branches.length;
  const typed = splitBranches($('add').value).length > 0;
  const disabled = locked();
  const hint = disabled ? 'Setup is locked while a merge is in progress.'
    : !repo ? 'Choose a repository to get started.'
    : !cfg.release ? 'Choose the branch that will receive the merges.'
    : !count && !typed ? 'Add at least one branch to start.'
    : 'Merges run in queue order and pause on conflicts.';
  showMessage('repoLabel', repoName(repo));
  $('repo').title = repo;
  if (repo !== cfg.repo) $('repoInfo').hidden = true;
  showMessage('startError', startError);
  setText('startHint', hint);
  setText('startLabel', pendingAction === 'start' && !busy() ? 'Checking setup…' : 'Start merge');
  for (const id of ['repo', 'release', 'add', 'multi', 'fetch']) $(id).disabled = disabled;
  $('pick').disabled = disabled || pendingAction === 'pickRepo';
  $('nitroQueue').disabled = !cfg.release || Boolean(pendingAction);
  $('addBtn').disabled = disabled || !typed;
  $('clearAll').disabled = disabled || !count;
  $('aiAuto').checked = ai.auto;
  $('aiAuto').disabled = disabled || !ai.configured;
  setText('aiAutoHint', !ai.configured ? 'Add an API key in AI settings to let AI resolve conflicts.'
    : ai.auto ? `Conflicts are resolved by ${ai.providers[ai.provider].label} and committed automatically.`
    : `Conflicts pause for you. ${ai.providers[ai.provider].label} can still resolve them on request.`);
  $('start').disabled = Boolean(pendingAction) || disabled || !repo || !cfg.release || (!count && !typed);
  renderQueue();
}

function renderRoute(items, release) {
  setText('routeSources', branchCount(items.length));
  setText('orderCount', branchCount(items.length));
  setText('routeTarget', release || 'Choose a branch');
  $('route').classList.toggle('has-branches', items.length > 0);
  $('routeTarget').classList.toggle('mono', Boolean(release));
  $('routeTarget').title = release;
}
function renderTimeline(items, isActive) {
  const timeline = $('timeline');
  $('orderEmpty').hidden = items.length > 0;
  timeline.hidden = !items.length;
  timeline.classList.toggle('live', isActive);
  const rows = items.map(({ name, status, resolved, ai: aiDone }, index) => {
    const current = index === state.current && ['merging', 'conflict'].includes(status);
    const label = state.status === 'error' && status === 'pending' ? 'Not run' : itemLabels[status];
    return `<li class="step s-${status}${current ? ' active' : ''}" ${current ? 'aria-current="step"' : ''}>
      <span class="ordinal">${isActive && itemIcons[status] ? icon(itemIcons[status]) : index + 1}</span>
      <code class="mono">${esc(name)}</code>
      ${isActive ? `<span class="tag">${resolved ? (aiDone ? 'Merged by AI' : 'Merged after conflict') : label}</span>` : ''}
    </li>`;
  });
  if (rows.length !== lastTimeline.length) {
    const scrollTop = timeline.scrollTop;
    timeline.innerHTML = rows.join('');
    timeline.scrollTop = scrollTop;
  } else {
    rows.forEach((row, index) => {
      if (row !== lastTimeline[index]) timeline.children[index].outerHTML = row;
    });
  }
  lastTimeline = rows;
}

function followCurrentBranch() {
  if (!$('followMerge').checked || !active()) return;
  const timeline = $('timeline');
  const row = timeline.children[Math.min(state.current, state.items.length - 1)];
  if (!row) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  const nextRowHeight = row.nextElementSibling?.offsetHeight || 0;
  const target = Math.min(top, bottom + nextRowHeight - timeline.clientHeight);
  if (top < timeline.scrollTop) timeline.scrollTop = top;
  else if (target > timeline.scrollTop) timeline.scrollTop = target;
  followScrollTop = timeline.scrollTop;
}

function pauseForManualScroll() {
  if (busy() && $('followMerge').checked && Math.abs($('timeline').scrollTop - followScrollTop) > 1) {
    $('followMerge').checked = false;
  }
}

$('followMerge').addEventListener('change', followCurrentBranch);
$('timeline').addEventListener('scroll', pauseForManualScroll);

function renderProgress(items) {
  const total = items.length;
  const counts = {};
  for (const { status } of items) counts[status] = (counts[status] || 0) + 1;

  const merged = (counts.merged || 0) + (counts.uptodate || 0);
  const skipped = counts.skipped || 0;
  const cancelled = counts.cancelled || 0;
  const failed = counts.failed || 0;
  const finished = merged + skipped + failed;
  $('progress').max = total || 1;
  $('progress').value = finished;
  setText('progressLabel', `${finished} of ${total} processed`);
  setText('stMerged', String(merged));
  setText('stLeft', String(total - finished - cancelled));
  setText('leftLabel', state.status === 'error' ? 'not run' : 'remaining');
  for (const [label, count] of [['Skipped', skipped], ['Cancelled', cancelled], ['Failed', failed]]) {
    setText('st' + label, String(count));
    $(label.toLowerCase() + 'Stat').hidden = !count;
  }
}

function renderConflict() {
  setText('conflictBranch', state.items[state.current]?.name || '');
  showMessage('conflictErr', state.continueError || conflictError);
  setText('continueLabel', pendingAction === 'continue' ? 'Continuing…' : 'Continue');
  setText('aiResolveLabel', pendingAction === 'aiResolve' ? 'Resolving…' : 'Resolve with AI');
  $('aiResolve').hidden = !ai.configured;
  for (const id of ['continue', 'skip', 'openVs', 'aiResolve']) $(id).disabled = Boolean(pendingAction);
  const files = JSON.stringify(state.conflictFiles);
  if (files === lastFiles) return;
  lastFiles = files;
  $('files').innerHTML = state.conflictFiles.map((file) => `<li>
    <button class="file-button" type="button" data-file="${esc(file)}" aria-label="Open ${esc(file)} in VS Code">
      ${icon('file')}<code class="mono">${esc(file)}</code>${icon('arrow-up-right')}
    </button></li>`).join('');
}

const formatTime = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function renderLog(entries) {
  setText('logCount', `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`);
  const markup = entries.map(({ t, kind, text }) => `<div class="log-entry">
    <time datetime="${new Date(t).toISOString()}">${formatTime.format(t)}</time><span class="${esc(kind)}">${esc(text)}</span></div>`).join('');
  if (markup === lastLog) return;
  const log = $('log');
  const follow = log.scrollHeight - log.clientHeight - log.scrollTop < 24;
  lastLog = markup;
  log.innerHTML = markup;
  if (follow) log.scrollTop = log.scrollHeight;
}
$('activity').addEventListener('toggle', () => {
  if ($('activity').open) $('log').scrollTop = $('log').scrollHeight;
});

function render() {
  renderSetup();
  const showRun = active();
  const stopping = Boolean(state.stopRequested);
  const [label, title] = statusLabels[state.status];
  $('pill').className = 'status ' + state.status;
  setText('pillLabel', stopping ? 'Stopping' : label);
  setText('viewTitle', stopping ? 'Stopping merge' : title);
  setText('viewDescription', showRun ? `Into ${state.release} · ${state.repo}` : 'Review your branches in the order they’ll merge.');
  setText('orderTitle', showRun ? 'Branch progress' : 'Merge order');
  $('abort').hidden = !busy();
  $('abort').disabled = stopping || Boolean(pendingAction);
  $('reset').hidden = !showRun || busy();
  $('reset').disabled = Boolean(pendingAction);
  $('runProgress').hidden = $('activity').hidden = !showRun;
  $('route').hidden = showRun;
  $('followControl').hidden = !busy();
  $('orderCount').hidden = busy();
  $('conflict').hidden = state.status !== 'conflict';
  $('aiReport').hidden = !showRun || !state.items.some((item) => item.ai);
  $('banner').hidden = !['done', 'error', 'aborted'].includes(state.status);

  const items = showRun ? state.items : cfg.branches.map((name) => ({ name, status: 'pending' }));
  renderRoute(items, showRun ? state.release : cfg.release);
  renderTimeline(items, showRun);
  if (!showRun) return;

  renderProgress(items);
  if (state.status === 'conflict') renderConflict();
  if (!$('banner').hidden) {
    $('banner').className = 'card banner ' + state.status;
    $('bannerIcon').setAttribute('href', state.status === 'done' ? '#i-check' : '#i-alert');
    setText('bannerText', state.message);
  }
  renderLog(state.log);
}

function receiveState(next) {
  pauseForManualScroll();
  const previous = state;
  state = next;
  const newRun = next.status === 'running' && !['running', 'conflict'].includes(previous.status);
  if (newRun) $('followMerge').checked = true;
  if (next.current !== previous.current || next.status !== previous.status) conflictError = '';
  if (next.status === 'error') $('activity').open = true;
  render();
  if (newRun) {
    $('timeline').scrollTop = 0;
    if (matchMedia('(max-width: 50rem)').matches) {
      $('viewTitle').scrollIntoView({ block: 'start' });
    } else {
      document.querySelector('.workspace-view').scrollTop = 0;
    }
    if (pendingAction === 'start') $('timeline').focus({ preventScroll: true });
  }
  if (newRun || next.current !== previous.current || next.status !== previous.status) {
    followCurrentBranch();
  }
  if (next.status === 'conflict' && previous.status !== 'conflict') {
    $('conflict').scrollIntoView({ block: 'nearest' });
  }
}

// Branches sent from Azure Review Desk (release-merger:// link).
window.api.onImport(({ release, branches }) => {
  if (locked()) return toast('A merge is running. Finish or stop it before adding branches.');
  if (release) {
    showMessage('nitroNotice', '');
    cfg.release = release; // keep the local name: checking out origin/<x> would detach HEAD
    $('release').value = cfg.release;
  }
  addBranches(branches.map((name) => resolveRef(name) || name));
});
window.api.onState(receiveState);
render();
loadBranches();
loadAi();
window.api.call('state').then(receiveState).catch((error) => toast(error.message));
