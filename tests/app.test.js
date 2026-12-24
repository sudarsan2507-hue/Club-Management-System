// Tests for storage, login, funds, members and events, run in a small fake browser.
// Uses only Node's built-in test runner: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'js');

function fakeElement() {
  return {
    value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, children: [],
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener() {}, reset() {},
  };
}

// Loads the given scripts into one fresh fake browser, like <script> tags on a page.
function browser(scripts, { storage = {}, confirmAnswer = true } = {}) {
  const store = new Map(Object.entries(storage));
  const elements = new Map();
  const el = (id) => { if (!elements.has(id)) elements.set(id, fakeElement()); return elements.get(id); };
  const ctx = {
    console: { log() {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    window: { location: { href: 'start' } },
    confirm: () => confirmAnswer,
    document: {
      getElementById: el,
      querySelector: (sel) => el('query:' + sel),
      querySelectorAll: () => [],
      createElement: () => fakeElement(),
      addEventListener() {},
      body: fakeElement(),
    },
    Date, JSON, parseFloat,
  };
  vm.createContext(ctx);
  for (const s of scripts) vm.runInContext(fs.readFileSync(path.join(JS, s), 'utf8'), ctx, { filename: s });
  const run = (code) => vm.runInContext(code, ctx);
  const read = (key) => JSON.parse(store.get(key));
  return { run, read, el, ctx, store };
}

// ---------- storage ----------

test('first load seeds users, members, events, announcements and funds', () => {
  const b = browser(['storage.js']);
  const users = b.read('cms_users');
  assert.deepEqual(users.map((u) => u.username), ['admin', 'member', 'student']);
  assert.equal(b.read('cms_members').length, 2);
  assert.equal(b.read('cms_events').length, 1);
  assert.equal(b.read('cms_announcements').length, 1);
  assert.equal(b.read('cms_funds').length, 2);
});

test('an old database gets the student and club head users added once', () => {
  const old = [{ id: '1', username: 'admin', password: 'password', role: 'admin', name: 'A' }];
  const b = browser(['storage.js'], { storage: { cms_users: JSON.stringify(old) } });
  assert.deepEqual(b.read('cms_users').map((u) => u.username), ['admin', 'student', 'clubhead']);
  b.run('Storage.init()');
  assert.equal(b.read('cms_users').length, 3);
});

test('existing data is not overwritten by the seed', () => {
  const b = browser(['storage.js'], { storage: { cms_members: JSON.stringify([]) } });
  assert.deepEqual(b.read('cms_members'), []);
});

// ---------- auth ----------

test('login with the right password stores a session without the password', () => {
  const b = browser(['storage.js', 'auth.js']);
  const res = b.run("Auth.login('admin', 'password')");
  assert.equal(res.success, true);
  const session = b.read('cms_session');
  assert.equal(session.role, 'admin');
  assert.equal('password' in session, false);
  assert.equal(b.run('Auth.getCurrentUser().username'), 'admin');
});

test('login with a wrong password fails and stores nothing', () => {
  const b = browser(['storage.js', 'auth.js']);
  const res = b.run("Auth.login('admin', 'nope')");
  assert.equal(res.success, false);
  assert.equal(b.store.has('cms_session'), false);
});

test('pages that need a login send a logged-out visitor back to the start page', () => {
  const b = browser(['storage.js', 'auth.js']);
  assert.equal(b.run('Auth.requireAuth()'), null);
  assert.equal(b.ctx.window.location.href, '../index.html');
});

test('logout clears the session', () => {
  const b = browser(['storage.js', 'auth.js']);
  b.run("Auth.login('member', 'password')");
  b.run('Auth.logout()');
  assert.equal(b.store.has('cms_session'), false);
});

// ---------- funds ----------

test('fund totals add income and subtract expenses', () => {
  const b = browser(['storage.js', 'auth.js', 'funds.js']);
  b.run('Funds.renderData()');
  assert.equal(b.el('totalBalance').textContent, '$4800.00');
  assert.equal(b.el('totalIncome').textContent, '$5000.00');
  assert.equal(b.el('totalExpense').textContent, '$200.00');
});

test('saving a transaction stores it and updates the balance', () => {
  const b = browser(['storage.js', 'auth.js', 'funds.js']);
  b.el('tType').value = 'expense';
  b.el('tAmount').value = '300';
  b.el('tDesc').value = 'Snacks';
  b.el('tDate').value = '2024-01-02';
  b.run('Funds.saveTransaction()');
  const funds = b.read('cms_funds');
  assert.equal(funds.length, 3);
  assert.equal(funds[2].amount, 300);
  assert.equal(b.el('totalBalance').textContent, '$4500.00');
});

// ---------- members ----------

test('saving a member without an id adds one, with an id edits it', () => {
  const b = browser(['storage.js', 'auth.js', 'members.js']);
  b.el('memberId').value = '';
  b.el('memberName').value = 'New Person';
  b.el('memberEmail').value = 'new@example.com';
  b.el('memberStatus').value = 'Active';
  b.run('Members.saveMember()');
  assert.equal(b.read('cms_members').length, 3);

  b.el('memberId').value = '1';
  b.el('memberName').value = 'John Renamed';
  b.run('Members.saveMember()');
  const john = b.read('cms_members').find((m) => m.id === '1');
  assert.equal(john.name, 'John Renamed');
  assert.equal(john.joinDate, '2023-01-15');
});

test('deleting a member only happens after confirming', () => {
  const keep = browser(['storage.js', 'auth.js', 'members.js'], { confirmAnswer: false });
  keep.run("Members.deleteMember('1')");
  assert.equal(keep.read('cms_members').length, 2);

  const drop = browser(['storage.js', 'auth.js', 'members.js'], { confirmAnswer: true });
  drop.run("Members.deleteMember('1')");
  assert.deepEqual(drop.read('cms_members').map((m) => m.id), ['2']);
});

// ---------- events ----------

test('a student enrolment starts pending, can be approved and marked attended', () => {
  const b = browser(['storage.js', 'auth.js', 'events.js']);
  b.run("Events.currentUser = Auth.login('student', 'password').user");
  b.run("Events.enroll('1')");
  let a = b.read('cms_events')[0].attendees[0];
  assert.equal(a.status, 'pending');
  assert.equal(a.userId, '3');
  assert.equal(a.attended, false);

  b.run("Events.updateStatus('1', '3', 'approved')");
  b.run("Events.toggleAttendance('1', '3')");
  a = b.read('cms_events')[0].attendees[0];
  assert.equal(a.status, 'approved');
  assert.equal(a.attended, true);
});

test('approving an event sets its status', () => {
  const b = browser(['storage.js', 'auth.js', 'events.js']);
  b.run("Events.currentUser = Auth.login('admin', 'password').user");
  b.run("Events.approveEvent('1')");
  assert.equal(b.read('cms_events')[0].status, 'approved');
});
