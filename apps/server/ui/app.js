'use strict';

const $ = (id) => document.getElementById(id);
const state = { page: 'overview', hours: 24 };

function fmtBytes(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, v = Number(n || 0);
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function fmtDur(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${Math.floor(sec % 60)}s`;
}

function fmtWhen(v) {
  if (!v) return '–';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

async function fetchJson(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

/** Fills a table. Device names and paths come from clients, so everything is set as text. */
function fillRows(bodyId, items, empty, cells) {
  const body = $(bodyId);
  if (!items.length) {
    const td = el('td', 'empty', empty);
    td.colSpan = body.parentElement.querySelectorAll('th').length;
    const tr = el('tr');
    tr.append(td);
    body.replaceChildren(tr);
    return;
  }
  body.replaceChildren(...items.map((item) => {
    const tr = el('tr');
    for (const cell of cells(item)) {
      const td = el('td', cell.className);
      td.append(cell.node ?? String(cell.text ?? cell));
      tr.append(td);
    }
    return tr;
  }));
}
const mono = (text) => ({ className: 'mono', text });
const quiet = (text) => ({ className: 'muted', text });
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

function setPage(page) {
  state.page = page;
  document.querySelectorAll('nav a[data-page]').forEach((a) => {
    a.classList.toggle('on', a.dataset.page === page);
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.querySelectorAll('main > section.page').forEach((sec) => {
    sec.hidden = sec.id !== `page-${page}`;
  });
  void refresh();
}

let latest = 0;
async function refresh() {
  // A slow earlier answer must not overwrite a newer one.
  const turn = ++latest;
  try {
    const overview = await fetchJson(`/api/overview?hours=${state.hours}`);
    if (turn !== latest) return;
    $('state').classList.remove('down');
    $('uptime').textContent = `Up for ${fmtDur(overview.uptimeSeconds)}`;
    $('live-status').textContent = `Running, ${plural(overview.activeWebSockets, 'device')} connected`;
    $('k-req').textContent = String(overview.requests.total);
    $('k-req-sub').textContent = `In the last ${state.hours < 48 ? plural(state.hours, 'hour') : plural(state.hours / 24, 'day')}`;
    const errPct = overview.requests.total
      ? ((overview.requests.errors / overview.requests.total) * 100).toFixed(1)
      : '0.0';
    $('k-err').textContent = `${errPct}%`;
    $('k-err-sub').textContent = plural(overview.requests.errors, 'error');
    $('k-lat').textContent = `${overview.requests.p50Ms} / ${overview.requests.p95Ms} ms`;
    $('k-lat-sub').textContent = `Max ${overview.requests.maxMs} ms`;
    $('k-rev').textContent = String(overview.sync.headRevision);
    $('k-blobs-sub').textContent = `${plural(overview.blobs.count, 'file')} · ${fmtBytes(overview.blobs.totalBytes)}`;

    const chart = $('chart');
    chart.replaceChildren();
    const maxCount = Math.max(1, ...overview.buckets.map((b) => b.total));
    for (const b of overview.buckets) {
      const wrap = document.createElement('div');
      wrap.className = 'bar-wrap';
      wrap.title = `${plural(b.total, 'request')}, ${plural(b.errors, 'error')}`;
      if (b.errors > 0) {
        const errBar = document.createElement('div');
        errBar.className = 'bar err';
        errBar.style.height = `${Math.max(4, (b.errors / maxCount) * 100)}%`;
        wrap.appendChild(errBar);
      }
      const okBar = document.createElement('div');
      okBar.className = 'bar';
      okBar.style.height = `${Math.max(b.total ? 4 : 1, ((b.total - b.errors) / maxCount) * 100)}%`;
      wrap.appendChild(okBar);
      chart.appendChild(wrap);
    }

    const kv = $('sync-kv');
    kv.replaceChildren();
    const pairs = [
      ['Accounts', overview.accountsCount],
      ['Head revision', overview.sync.headRevision],
      ['Total commits', overview.sync.commitsCount],
      ['Checkpoints', overview.sync.checkpointsCount],
      ['Active WS clients', overview.activeWebSockets],
      ['Latest digest', overview.sync.stateDigest ? overview.sync.stateDigest.slice(0, 16) + '…' : 'empty'],
      ['Last updated', fmtWhen(overview.sync.updatedAt)],
      ['Data directory', overview.dataDir],
    ];
    for (const [k, v] of pairs) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = String(v);
      kv.append(dt, dd);
    }

    if (state.page === 'activity') {
      const data = await fetchJson('/api/activity?limit=80');
      if (turn !== latest) return;
      fillRows('activity-body', data.items, 'No requests yet.', (r) => [
        quiet(fmtWhen(r.ts)),
        mono(r.method),
        mono(r.path),
        r.status >= 400 ? { node: el('span', 'pill err', r.status) } : quiet(r.status),
        quiet(`${r.durationMs} ms`),
        quiet(r.accountId || '–'),
      ]);
    } else if (state.page === 'sync') {
      const data = await fetchJson('/api/commits?limit=60');
      if (turn !== latest) return;
      fillRows('commits-body', data.items, 'Nothing synced yet.', (c) => [
        mono(c.revision),
        c.deviceLabel || '–',
        c.changeCount,
        quiet(fmtWhen(c.committedAt)),
        quiet(c.accountId),
        { className: 'mono muted', text: `${(c.stateDigest || '').slice(0, 14)}…` },
      ]);
    } else if (state.page === 'blobs') {
      const data = await fetchJson('/api/blobs');
      if (turn !== latest) return;
      fillRows('blobs-body', data.items, 'No files yet.', (b) => [
        b.mimeType,
        fmtBytes(b.size),
        quiet(fmtWhen(b.createdAt)),
        quiet(b.accountId),
        { className: 'mono muted', text: b.blobId },
        { className: 'mono muted', text: `${b.sha256.slice(0, 14)}…` },
      ]);
    } else if (state.page === 'tokens') {
      const data = await fetchJson('/api/tokens');
      if (turn !== latest) return;
      fillRows('tokens-body', data.items, 'No devices signed in.', (t) => [
        t.deviceLabel || '–',
        fmtWhen(t.lastUsedAt),
        quiet(fmtWhen(t.createdAt)),
        quiet(`${t.accountId} (${t.label})`),
      ]);
    }
  } catch {
    if (turn !== latest) return;
    $('state').classList.add('down');
    $('live-status').textContent = 'Can’t reach the server';
  }
}

document.querySelectorAll('nav a[data-page]').forEach((a) => {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    location.hash = a.dataset.page;
    setPage(a.dataset.page);
  });
});

document.querySelectorAll('#range button').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.hours = Number(btn.dataset.hours);
    document.querySelectorAll('#range button').forEach((b) => b.classList.toggle('on', b === btn));
    void refresh();
  });
});

$('refresh-btn').addEventListener('click', () => void refresh());
const initial = location.hash.replace(/^#/, '');
setPage(['overview', 'activity', 'sync', 'blobs', 'tokens'].includes(initial) ? initial : 'overview');
setInterval(() => {
  if (!document.hidden) void refresh();
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refresh();
});
