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

function setPage(page) {
  state.page = page;
  document.querySelectorAll('nav a[data-page]').forEach((a) => {
    a.classList.toggle('on', a.dataset.page === page);
  });
  document.querySelectorAll('main > section.page').forEach((sec) => {
    sec.hidden = sec.id !== `page-${page}`;
  });
  void refresh();
}

async function refresh() {
  try {
    const overview = await fetchJson(`/api/overview?hours=${state.hours}`);
    $('uptime').textContent = `Uptime: ${fmtDur(overview.uptimeSeconds)}`;
    $('live-status').textContent = `${overview.activeWebSockets} WS live`;
    $('k-req').textContent = String(overview.requests.total);
    $('k-req-sub').textContent = `Last ${state.hours}h · ${overview.activeWebSockets} live hint socket(s)`;
    const errPct = overview.requests.total
      ? ((overview.requests.errors / overview.requests.total) * 100).toFixed(1)
      : '0.0';
    $('k-err').textContent = `${errPct}%`;
    $('k-err-sub').textContent = `${overview.requests.errors} error(s)`;
    $('k-lat').textContent = `${overview.requests.p50Ms} / ${overview.requests.p95Ms} ms`;
    $('k-lat-sub').textContent = `Max ${overview.requests.maxMs} ms`;
    $('k-rev').textContent = `Rev ${overview.sync.headRevision}`;
    $('k-blobs-sub').textContent = `${overview.blobs.count} blob(s) · ${fmtBytes(overview.blobs.totalBytes)}`;

    const chart = $('chart');
    chart.innerHTML = '';
    const maxCount = Math.max(1, ...overview.buckets.map((b) => b.total));
    for (const b of overview.buckets) {
      const wrap = document.createElement('div');
      wrap.className = 'bar-wrap';
      wrap.title = `${b.total} req, ${b.errors} err`;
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
    kv.innerHTML = '';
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
      const body = $('activity-body');
      body.innerHTML = '';
      for (const r of data.items) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${fmtWhen(r.ts)}</td><td class="mono">${r.method}</td><td class="mono">${r.path}</td><td><span class="pill ${r.status >= 400 ? 'err' : ''}">${r.status}</span></td><td>${r.durationMs} ms</td><td>${r.accountId || '–'}</td>`;
        body.appendChild(tr);
      }
    } else if (state.page === 'sync') {
      const data = await fetchJson('/api/commits?limit=60');
      const body = $('commits-body');
      body.innerHTML = '';
      for (const c of data.items) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td class="mono">#${c.revision}</td><td>${c.accountId}</td><td>${c.deviceLabel || '–'}</td><td>${c.changeCount}</td><td class="mono">${(c.stateDigest || '').slice(0, 14)}…</td><td>${fmtWhen(c.committedAt)}</td>`;
        body.appendChild(tr);
      }
    } else if (state.page === 'blobs') {
      const data = await fetchJson('/api/blobs');
      const body = $('blobs-body');
      body.innerHTML = '';
      for (const b of data.items) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td class="mono">${b.blobId}</td><td>${b.accountId}</td><td>${b.mimeType}</td><td>${fmtBytes(b.size)}</td><td class="mono">${b.sha256.slice(0, 14)}…</td><td>${fmtWhen(b.createdAt)}</td>`;
        body.appendChild(tr);
      }
    } else if (state.page === 'tokens') {
      const data = await fetchJson('/api/tokens');
      const body = $('tokens-body');
      body.innerHTML = '';
      for (const t of data.items) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${t.accountId} (${t.label})</td><td>${t.deviceLabel || '–'}</td><td>${fmtWhen(t.createdAt)}</td><td>${fmtWhen(t.lastUsedAt)}</td>`;
        body.appendChild(tr);
      }
    }
  } catch (err) {
    $('live-status').textContent = `Error: ${err.message}`;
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
setInterval(() => void refresh(), 15000);
