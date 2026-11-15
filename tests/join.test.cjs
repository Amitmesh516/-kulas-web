const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'join.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function page({ search = '', hash = '', clipboard = 'ok', legacy = true } = {}) {
  const nodes = new Map();
  const copied = [];
  const visits = [];
  const changes = [];
  const timers = [];
  let legacyCalls = 0;
  function node() {
    return { textContent: '', style: {}, handlers: {},
      classList: { add() {}, remove() {} },
      addEventListener(type, fn) { this.handlers[type] = fn; },
      setAttribute() {}, select() {}, setSelectionRange() {}, remove() {}, focus() {} };
  }
  const document = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: node, body: { appendChild() {} }, activeElement: null,
    execCommand(command) { assert.equal(command, 'copy'); legacyCalls++; return legacy; },
  };
  const navigator = clipboard === 'absent' ? {} : { clipboard: {
    async writeText(code) { copied.push(code); if (clipboard === 'reject') throw Error('blocked'); },
  } };
  const window = { location: { search, hash, pathname: '/join.html', assign(url) { visits.push(url); } },
    history: { replaceState(_, __, url) { changes.push(url); } } };
  vm.runInNewContext(script, { document, navigator, window, URLSearchParams,
    setTimeout(fn) { timers.push(fn); } });
  return { nodes, copied, visits, changes, timers, get legacyCalls() { return legacyCalls; },
    async click(id) { await document.getElementById(id).handlers.click({ preventDefault() {} }); } };
}

test('fragment links show code without copying or opening anything on load', () => {
  const p = page({ hash: '#abc123' });
  assert.equal(p.nodes.get('codeValue').textContent, 'ABC123');
  assert.equal(p.nodes.get('openAppBtn').href, 'kulas://join?code=ABC123');
  assert.deepEqual(p.changes, ['/join.html#ABC123']);
  assert.deepEqual(p.copied, []);
  assert.deepEqual(p.visits, []);
  assert.deepEqual(p.timers, []);
});
test('legacy query link is moved to fragment and unrelated params survive', () => {
  const p = page({ search: '?code=abc123&source=invite' });
  assert.deepEqual(p.changes, ['/join.html?source=invite#ABC123']);
});
test('Get Kulas copies before navigation', async () => {
  const p = page({ hash: '#ABC123' });
  await p.click('getAppBtn');
  assert.deepEqual(p.copied, ['ABC123']);
  assert.deepEqual(p.visits, ['https://apps.apple.com/app/id6763915895']);
});
for (const clipboard of ['absent', 'reject']) {
  test(`clipboard ${clipboard}: legacy copy fallback works`, async () => {
    const p = page({ hash: '#ABC123', clipboard });
    await p.click('getAppBtn');
    assert.equal(p.legacyCalls, 1);
    assert.equal(p.visits.length, 1);
  });
}
test('total clipboard failure keeps code visible until explicit second tap', async () => {
  const p = page({ hash: '#ABC123', clipboard: 'reject', legacy: false });
  await p.click('getAppBtn');
  assert.deepEqual(p.visits, []);
  assert.match(p.nodes.get('hint').textContent, /Copy or note/);
  assert.equal(p.nodes.get('codeValue').textContent, 'ABC123');
  await p.click('getAppBtn');
  assert.equal(p.visits.length, 1);
});
test('Copy code gives feedback without navigating', async () => {
  const p = page({ hash: '#ABC123' });
  await p.click('copyBtn');
  assert.equal(p.nodes.get('copyBtn').textContent, 'Copied!');
  assert.deepEqual(p.visits, []);
});
for (const hash of ['', '#%ZZ', '#%3Cscript%3E', '#ABC1234567890']) {
  test(`invalid code ${hash} never reaches the scheme`, () => {
    const p = page({ hash });
    assert.equal(p.nodes.get('openAppBtn').href, undefined);
    assert.match(p.nodes.get('hint').textContent, /missing a trip code/);
    assert.deepEqual(p.visits, []);
  });
}
test('page contains no analytics and suppresses outbound referrers', () => {
  assert.doesNotMatch(html, /cloudflare|beacon|analytics|<script\s+src=/i);
  assert.match(html, /name="referrer" content="no-referrer"/);
});
