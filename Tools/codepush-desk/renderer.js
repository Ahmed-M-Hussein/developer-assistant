const $ = (id) => document.getElementById(id);
// Builds elements with textContent, so names and notes from the server are never parsed as HTML.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.includes('-') ? node.setAttribute(k, v) : (node[k] = v);
  node.append(...children);
  return node;
}

let providers = {};
let connections = [];
let connection = localStorage.getItem('connection') || '';
let apps = [];
let app = '';
let view = 'overview'; // overview, releases or users
let deployments = [];
let deployment = '';
let history = []; // newest first
let metrics = {}; // by deployment name; null when the server has none
let request = 0; // only the latest load may draw

// The user's own names for deployments, by deployment key. Kept on this computer: the server
// name stays as it is because the CLI and CI scripts use it.
const labels = JSON.parse(localStorage.getItem('labels') || '{}');
const labelOf = (d) => (Object.hasOwn(labels, d.key) ? labels[d.key] : '');
// The user's deployment order, as one list of deployment keys. New deployments go last.
let order = JSON.parse(localStorage.getItem('order') || '[]');
let editing = false; // Overview shows label and order controls
function inOrder(list) {
  const rank = (d) => (order.includes(d.key) ? order.indexOf(d.key) : order.length);
  return [...list].sort((a, b) => rank(a) - rank(b));
}
function move(d, step) {
  const keys = deployments.map((x) => x.key);
  const from = keys.indexOf(d.key);
  keys.splice(from + step, 0, ...keys.splice(from, 1));
  order = [...order.filter((k) => !keys.includes(k)), ...keys];
  localStorage.setItem('order', JSON.stringify(order));
  deployments = inOrder(deployments);
  render();
  // Drawing replaced the buttons: keep focus on the moved row for repeated presses.
  const buttons = [...$('overviewDeployments').children[from + step].querySelectorAll('.move')];
  (buttons[step < 0 ? 0 : 1].disabled ? buttons[step < 0 ? 1 : 0] : buttons[step < 0 ? 0 : 1]).focus();
}

// Always keeps the real name visible, so a label can never hide which deployment a change goes to.
function shown(name) {
  const d = deployments.find((x) => x.name === name);
  return d && labelOf(d) ? `${labelOf(d)} (${name})` : name;
}

const call = (name, arg) => window.api.call(name, { connection, ...arg });

function show(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
}
let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').textContent = ''), 4000);
}

// ---- Loading: each level reloads everything below it. ----
async function load(work) {
  const mine = ++request;
  show('error', '');
  $('loading').hidden = false;
  try {
    await work(() => mine === request);
  } catch (e) {
    if (mine === request) show('error', e.message);
  }
  if (mine !== request) return;
  $('loading').hidden = true;
  render();
}

const loadConnections = () => load(async (current) => {
  connections = await window.api.call('connections');
  if (!connections.some((c) => c.id === connection)) connection = connections[0]?.id || '';
  localStorage.setItem('connection', connection);
  apps = [];
  app = '';
  render();
  if (connection) await fetchApps(current);
});

async function fetchApps(current) {
  $('empty').textContent = 'Loading apps…';
  const found = await call('apps');
  if (!current()) return;
  apps = found.map((a) => a.name).sort((a, b) => a.localeCompare(b));
  if (!apps.includes(app)) app = apps[0] || '';
  render();
  if (app) await fetchDeployments(current);
}

async function fetchDeployments(current) {
  deployments = [];
  history = [];
  metrics = {};
  render('Loading releases…');
  const found = await call('deployments', { app });
  if (!current()) return;
  deployments = inOrder(found);
  if (!deployments.some((d) => d.name === deployment)) deployment = deployments[0]?.name || '';
  await Promise.all([fetchMetrics(current), deployment && fetchHistory(current)]);
}

// Some self-hosted servers run without a metrics store; releases still work there.
async function fetchMetrics(current) {
  const name = app;
  const found = await Promise.all(deployments.map(async (d) => [d.name, await call('metrics', { app: name, name: d.name }).catch(() => null)]));
  if (current()) metrics = Object.fromEntries(found);
}

async function fetchHistory(current) {
  history = [];
  render('Loading releases…');
  const releases = await call('history', { app, name: deployment });
  if (current()) history = releases.reverse();
}

// ---- Drawing ----
function render(emptyHistory = 'No releases yet.') {
  $('connection').replaceChildren(...connections.map((c) => el('option', { value: c.id, textContent: c.name, selected: c.id === connection })));
  $('connection').disabled = !connections.length;
  $('removeConnection').disabled = $('addApp').disabled = !connection;
  $('apps').replaceChildren(...apps.map((name) => el('li', {}, el('button', {
    textContent: name,
    'aria-current': name === app,
    onclick: () => { app = name; load(fetchDeployments); },
  }))));

  $('detail').hidden = !app;
  $('empty').hidden = Boolean(app) || !$('error').hidden;
  $('empty').textContent = connection ? 'No apps on this account yet. Create one with New app.' : 'Add a connection to Codemagic or your own CodePush server to start.';
  $('appName').textContent = app;
  for (const button of $('views').children) button.setAttribute('aria-pressed', button.dataset.view === view);
  $('overview').hidden = view !== 'overview';
  $('deploymentBar').hidden = view === 'overview' || !deployments.length;
  $('release').hidden = $('copyKey').hidden = view !== 'releases';
  $('history').hidden = view !== 'releases';
  $('chart').hidden = view !== 'users';
  $('deployments').replaceChildren(...deployments.map((d) => el('button', {
    textContent: labelOf(d) || d.name,
    title: shown(d.name),
    'aria-pressed': d.name === deployment,
    onclick: () => { deployment = d.name; load(fetchHistory); },
  })));
  renderOverview();
  renderUsers();
  $('history').replaceChildren(...(history.length ? history.map(releaseItem) : [el('li', { className: 'note', textContent: deployments.length ? emptyHistory : 'Create a deployment in Overview first.' })]));
}

const usersOf = (d) => adoption(metrics[d.name], d.package?.label);
function bar(value, max, label, className = '') {
  const share = max ? Math.min(100, (value / max) * 100) : 0;
  const fill = el('span');
  fill.style.width = `${share}%`;
  return el('div', { className: `meter ${className}`, role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(share) }, fill);
}

// Whole app: every deployment's users, each measured against that deployment's own latest release.
function renderOverview() {
  const sum = { total: 0, updated: 0, latest: 0 };
  for (const d of deployments) if (metrics[d.name]) for (const [k, v] of Object.entries(usersOf(d))) sum[k] += v;
  const missing = deployments.filter((d) => metrics[d.name] === null).map((d) => shown(d.name));
  const number = (n) => n.toLocaleString();
  const text = sum.total
    ? `${number(sum.latest)} of ${number(sum.total)} users. ${percent(sum.updated, sum.total)} run any CodePush update.`
    : $('loading').hidden ? 'No device has reported to CodePush yet.' : 'Loading users…';
  $('summary').replaceChildren(
    el('span', { textContent: 'Users on the latest release' }),
    el('strong', { textContent: percent(sum.latest, sum.total) }),
    bar(sum.latest, sum.total, 'Users on the latest release'),
    el('p', { className: 'note', textContent: text }),
    ...(missing.length ? [el('p', { className: 'note', textContent: `Install metrics are not available for ${missing.join(', ')}.` })] : []));
  $('editDeployments').hidden = !deployments.length;
  $('editDeployments').textContent = editing ? 'Done' : 'Edit';
  $('overviewDeployments').replaceChildren(...(deployments.length ? deployments.map((d, i) => {
    const users = metrics[d.name] ? usersOf(d) : { latest: 0, total: 0 };
    const facts = [...(labelOf(d) ? [d.name] : []), d.package ? `${d.package.label} for app ${d.package.appVersion}` : 'No releases yet'];
    if (d.package && metrics[d.name]) facts.push(`${pending(metrics[d.name][d.package.label]).toLocaleString()} pending`);
    return el('li', { className: editing ? 'with-action' : '' }, el('button', { className: 'line', onclick: () => { deployment = d.name; view = 'releases'; load(fetchHistory); } },
      el('span', {}, el('b', { textContent: labelOf(d) || d.name }), el('div', { className: 'note', textContent: facts.join(' · ') })),
      bar(users.latest, users.total, `Users on the latest ${shown(d.name)} release`),
      el('span', { className: 'share', textContent: percent(users.latest, users.total) })),
    ...(editing ? [el('div', { className: 'edit-actions' },
      el('button', { className: 'text', textContent: labelOf(d) ? 'Edit label' : 'Add label', 'aria-label': `${labelOf(d) ? 'Edit' : 'Add'} label for ${d.name}`, onclick: () => editLabel(d) }),
      el('button', { className: 'move', textContent: '↑', 'aria-label': `Move ${shown(d.name)} up`, disabled: i === 0, onclick: () => move(d, -1) }),
      el('button', { className: 'move', textContent: '↓', 'aria-label': `Move ${shown(d.name)} down`, disabled: i === deployments.length - 1, onclick: () => move(d, 1) }))] : []));
  }) : [el('li', { className: 'note', textContent: $('loading').hidden ? 'No deployments yet.' : 'Loading deployments…' })]));
}

const MAX_BARS = 6;
function renderUsers() {
  const m = metrics[deployment];
  const total = m ? adoption(m).total : 0;
  if (!total) {
    const text = !$('loading').hidden ? 'Loading users…' : m === null ? 'Install metrics are not available from this server.' : 'No device has reported to CodePush yet.';
    $('chart').replaceChildren(el('p', { className: 'note', textContent: text }));
    return;
  }
  const active = Object.entries(m).map(([label, x]) => ({ label, users: count(x) })).filter((x) => x.users);
  const releases = active.filter((x) => /^v\d+$/.test(x.label)).sort((a, b) => b.label.slice(1) - a.label.slice(1));
  const rows = releases.slice(0, MAX_BARS);
  const older = releases.slice(MAX_BARS);
  if (older.length) rows.push({ label: `${older.length} older`, users: older.reduce((n, x) => n + x.users, 0) });
  const store = active.filter((x) => !/^v\d+$/.test(x.label)).map((x) => ({ label: `${x.label}, no update`, users: x.users, className: 'no-update' }));
  $('chart').replaceChildren(el('h3', { textContent: `${total.toLocaleString()} users by release` }), el('ul', { id: 'bars' }, ...[...rows, ...store].map((x) => el('li', {},
    el('span', { textContent: x.label }),
    bar(x.users, total, `Users on ${x.label}`, x.className),
    el('span', { textContent: `${x.users.toLocaleString()} · ${percent(x.users, total)}` })))));
}

const origin = (r) => {
  if (r.releaseMethod === 'Promote') return `Promoted from ${r.originalDeployment ? shown(r.originalDeployment) : 'another deployment'} ${r.originalLabel || ''}`.trim();
  if (r.releaseMethod === 'Rollback') return `Rolled back to ${r.originalLabel || 'an earlier release'}`;
  return 'Uploaded';
};

function releaseItem(r, index) {
  const tag = (text, className) => el('span', { className: `tag ${className}`, textContent: text });
  const action = (text, onclick, props) => el('button', { textContent: text, 'aria-label': `${text} ${r.label}`, onclick, ...props });
  const m = metrics[deployment] && (metrics[deployment][r.label] || {}); // no entry yet means no users yet
  const total = metrics[deployment] ? adoption(metrics[deployment]).total : 0;
  const actions = [action('Edit', () => editRelease(r))];
  if (deployments.length > 1) actions.push(action('Promote', () => promoteRelease(r)));
  if (index > 0) {
    const sameVersion = r.appVersion === history[0].appVersion;
    actions.push(action('Roll back', () => rollbackTo(r), { disabled: !sameVersion, title: sameVersion ? '' : 'Rollback needs the same app version as the latest release.' }));
  }
  const users = m ? count(m) : 0;
  const fact = (name, value) => el('div', {}, el('dt', { textContent: name }), el('dd', { textContent: value }));
  // The shared name lets the browser keep only one release open at a time.
  return el('li', {}, el('details', { name: 'release' },
    el('summary', { className: 'line' },
      el('span', {},
        el('b', { textContent: r.label }),
        ...(index === 0 ? [tag('Latest', 'latest')] : []),
        ...(r.isMandatory ? [tag('Mandatory', 'mandatory')] : []),
        ...(r.isDisabled ? [tag('Disabled', 'disabled')] : []),
        ...(r.rollout && r.rollout < 100 ? [tag(`Rollout ${r.rollout}%`, 'rollout')] : []),
        el('div', { className: 'note', textContent: `App ${r.appVersion} · ${new Date(r.uploadTime).toLocaleDateString()}` })),
      bar(users, total, `Users on ${r.label}`),
      el('span', { className: 'share', textContent: m ? percent(users, total) : '–' })),
    el('div', { className: 'details' },
      ...(r.description ? [el('p', { textContent: r.description })] : []),
      el('dl', {},
        fact('Active users', m ? users.toLocaleString() : '–'),
        fact('Installed', m ? (m.installed ?? 0).toLocaleString() : '–'),
        fact('Pending', m ? pending(m).toLocaleString() : '–'),
        fact('Failed', m ? (m.failed ?? 0).toLocaleString() : '–'),
        fact('Rollout', `${r.rollout || 100}%`)),
      el('p', { className: 'note', textContent: `${origin(r)} · ${new Date(r.uploadTime).toLocaleString()}${r.releasedBy ? ` · ${r.releasedBy}` : ''}` }),
      el('div', { className: 'row' }, ...actions))));
}

// ---- One dialog for every form. onSubmit gets the field values; an error keeps the dialog open. ----
function openDialog({ title, text = '', submit, danger, fields = [], onSubmit }) {
  $('dialogTitle').textContent = title;
  $('dialogText').textContent = text;
  $('submit').textContent = submit;
  $('submit').className = danger ? 'danger' : 'primary';
  show('dialogError', '');
  const inputs = {};
  $('fields').replaceChildren(...fields.map((f) => {
    const { name, label, options, type = 'text', ...props } = f;
    const id = `field-${name}`;
    const tag = options ? 'select' : type === 'textarea' ? 'textarea' : 'input';
    const input = el(tag, { id, ...(tag === 'input' && { type }) });
    if (options) input.append(...options.map(([value, textContent]) => el('option', { value, textContent })));
    Object.assign(input, props);
    inputs[name] = input;
    const caption = el('label', { htmlFor: id, textContent: label });
    if (type === 'checkbox') return el('div', { className: 'check' }, input, caption);
    return el('div', { className: 'field' }, caption, input);
  }));
  $('form').onsubmit = async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.type === 'checkbox' ? i.checked : i.value.trim()]));
    setBusy(true);
    show('dialogError', '');
    try {
      await onSubmit(values);
      setBusy(false);
      $('dialog').close();
    } catch (e) {
      setBusy(false);
      show('dialogError', e.message);
    }
  };
  setBusy(false);
  $('dialog').showModal();
  return inputs;
}
let dialogBusy = false;
function setBusy(value) {
  dialogBusy = value;
  $('submit').disabled = $('cancel').disabled = value;
  $('dialogProgress').hidden = !value;
  $('form').setAttribute('aria-busy', value);
}
$('cancel').onclick = () => $('dialog').close();
$('dialog').oncancel = (e) => { if (dialogBusy) e.preventDefault(); }; // Escape must not hide a running change

// ---- Actions ----
const rolloutField = (value = 100, min = 1) => ({ name: 'rollout', label: 'Rollout %', type: 'number', min, max: 100, step: 1, value, required: true });
const flags = (r = {}) => [
  { name: 'isMandatory', label: 'Mandatory update', type: 'checkbox', checked: Boolean(r.isMandatory) },
  { name: 'isDisabled', label: 'Disabled (clients cannot download it)', type: 'checkbox', checked: Boolean(r.isDisabled) },
];

$('addConnection').onclick = () => {
  const inputs = openDialog({
    title: 'Add connection',
    submit: 'Connect',
    fields: [
      { name: 'provider', label: 'Provider', options: Object.entries(providers).map(([id, p]) => [id, p.label]) },
      { name: 'url', label: 'Server URL', type: 'url', placeholder: 'https://codepush.example.com' },
      { name: 'name', label: 'Name (optional)', placeholder: 'Work account' },
      { name: 'key', label: 'Access key', type: 'password', required: true, autocomplete: 'off' },
    ],
    onSubmit: async (values) => {
      connection = (await window.api.call('addConnection', values)).id;
      loadConnections();
    },
  });
  inputs.provider.onchange = () => {
    const p = providers[inputs.provider.value];
    inputs.url.value = '';
    inputs.url.required = !p.url;
    inputs.url.parentElement.hidden = Boolean(p.url);
    $('dialogText').textContent = `${p.keyHelp} The key is stored encrypted on this computer.`;
  };
  inputs.provider.onchange();
};

$('removeConnection').onclick = () => {
  const c = connections.find((x) => x.id === connection);
  openDialog({
    title: `Remove ${c.name}?`,
    text: 'This deletes the saved access key from this computer. Nothing changes on the server.',
    submit: 'Remove',
    danger: true,
    onSubmit: async () => {
      await window.api.call('removeConnection', c.id);
      loadConnections();
    },
  });
};

$('addApp').onclick = () => openDialog({
  title: 'New app',
  text: 'Use one app per platform, such as MyApp-iOS and MyApp-Android.',
  submit: 'Create app',
  fields: [{ name: 'name', label: 'App name', required: true }],
  onSubmit: async ({ name }) => {
    await call('addApp', { name });
    app = name;
    load(fetchApps);
  },
});

$('addDeployment').onclick = () => openDialog({
  title: `New deployment in ${app}`,
  submit: 'Create deployment',
  fields: [{ name: 'name', label: 'Deployment name', required: true }],
  onSubmit: async ({ name }) => {
    await call('addDeployment', { app, name });
    deployment = name;
    view = 'releases';
    load(fetchDeployments);
  },
});

$('editDeployments').onclick = () => { editing = !editing; render($('loading').hidden ? undefined : 'Loading releases…'); };

function editLabel(d) {
  openDialog({
    title: `Label for ${d.name}`,
    text: 'Shown only in this app on this computer. The deployment keeps its real name on the server. Leave empty to remove the label.',
    submit: 'Save label',
    fields: [{ name: 'label', label: 'Label', value: labelOf(d), maxLength: 40, placeholder: 'QA testers' }],
    onSubmit: async ({ label }) => {
      if (label) labels[d.key] = label;
      else delete labels[d.key];
      localStorage.setItem('labels', JSON.stringify(labels));
      render();
    },
  });
}

$('release').onclick = () => {
  const target = { app, name: deployment };
  const inputs = openDialog({
    title: `Release to ${app} ${shown(deployment)}`,
    submit: `Release to ${shown(deployment)}`,
    fields: [
      { name: 'file', label: 'Bundle file or folder', required: true },
      { name: 'appVersion', label: 'Target app version', placeholder: '1.2.0 or ^1.2.0', required: true, value: history[0]?.appVersion || '' },
      { name: 'description', label: 'Release notes (optional)', type: 'textarea' },
      rolloutField(),
      ...flags(),
    ],
    onSubmit: async ({ file, appVersion, description, rollout, isMandatory, isDisabled }) => {
      $('submit').textContent = 'Uploading…';
      try {
        await call('release', { ...target, file, info: { appVersion, description: description || undefined, rollout: Number(rollout), isMandatory, isDisabled } });
      } finally {
        $('submit').textContent = `Release to ${shown(target.name)}`;
      }
      toast(`Released to ${shown(target.name)}.`);
      load(fetchDeployments);
    },
  });
  const pick = (kind) => el('button', { type: 'button', textContent: `Choose ${kind}`, onclick: async () => {
    const path = await window.api.call('pickBundle', kind);
    if (path) inputs.file.value = path;
  } });
  inputs.file.after(el('div', { className: 'row' }, pick('folder'), pick('file')));
};

function editRelease(r) {
  const target = { app, name: deployment, label: r.label };
  const partial = r.rollout && r.rollout < 100; // the server only lets an unfinished rollout grow
  openDialog({
    title: `Edit ${r.label} in ${shown(deployment)}`,
    submit: 'Save changes',
    fields: [
      { name: 'appVersion', label: 'Target app version', required: true, value: r.appVersion },
      { name: 'description', label: 'Release notes', type: 'textarea', value: r.description || '', required: Boolean(r.description) },
      ...(partial ? [rolloutField(r.rollout, r.rollout)] : []),
      ...flags(r),
    ],
    onSubmit: async (values) => {
      if (partial) values.rollout = Number(values.rollout);
      const info = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== (r[k] ?? (typeof v === 'boolean' ? false : ''))));
      if (!Object.keys(info).length) return;
      await call('patch', { ...target, info });
      toast(`Updated ${r.label}.`);
      load(fetchDeployments);
    },
  });
}

function promoteRelease(r) {
  const source = { app, name: deployment, label: r.label };
  const others = deployments.filter((d) => d.name !== deployment).map((d) => [d.name, shown(d.name)]);
  openDialog({
    title: `Promote ${r.label} from ${shown(deployment)}`,
    text: 'Users of the target deployment get this exact bundle.',
    submit: 'Promote',
    fields: [{ name: 'target', label: 'Promote to', options: others }, rolloutField(), ...flags(r)],
    onSubmit: async ({ target, rollout, isMandatory, isDisabled }) => {
      await call('promote', { ...source, target, info: { rollout: Number(rollout), isMandatory, isDisabled } });
      toast(`Promoted ${r.label} to ${shown(target)}.`);
      deployment = target;
      load(fetchDeployments);
    },
  });
}

function rollbackTo(r) {
  const target = { app, name: deployment, label: r.label };
  openDialog({
    title: `Roll back ${shown(deployment)} to ${r.label}?`,
    text: `This publishes the ${r.label} bundle as a new release, replacing ${history[0].label} for all users of ${app} ${shown(deployment)}.`,
    submit: 'Roll back',
    danger: true,
    onSubmit: async () => {
      await call('rollback', target);
      toast(`Rolled back to ${r.label}.`);
      load(fetchDeployments);
    },
  });
}

$('connection').onchange = () => { connection = $('connection').value; loadConnections(); };
for (const button of $('views').children) button.onclick = () => { view = button.dataset.view; render($('loading').hidden ? undefined : 'Loading releases…'); };
$('refresh').onclick = () => load(fetchApps);
$('copyKey').onclick = async () => {
  await window.api.call('copy', deployments.find((d) => d.name === deployment).key);
  toast('Deployment key copied.');
};

window.api.call('providers').then((p) => { providers = p; loadConnections(); });
