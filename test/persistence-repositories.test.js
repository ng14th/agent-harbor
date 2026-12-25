import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, hashToken, passwordRecord, checkPassword } from '../server/infrastructure/store.js';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'harbor-persistence-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}
const account = { id: 'account', name: 'Account', provider: 'codex', createdAt: '2025-01-01', profilePath: '/fixture/profile' };
const terminal = { id: 'tm-test', name: 'Terminal', provider: 'codex', cwd: '/fixture', createdAt: '2025-01-01', accountId: account.id, kind: 'agent' };
const user = { id: 'user', username: 'employee', password: JSON.stringify(passwordRecord('test-password')), assignment: '[{"teamId":"team"}]' };

function legacyDatabase(directory, upgraded) {
  const db = new DatabaseSync(join(directory, 'monitor.sqlite'));
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE logins (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE terminals (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, cwd TEXT NOT NULL, createdAt TEXT NOT NULL);
    CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, createdAt TEXT NOT NULL);
    CREATE TABLE employee_users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,assignment TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE employee_logins(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE employee_tasks(id TEXT PRIMARY KEY,owner TEXT NOT NULL,team_id TEXT NOT NULL,name TEXT NOT NULL,messages TEXT NOT NULL);
  `);
  db.prepare('INSERT INTO settings VALUES (?,?)').run('teamFolders', '[{"id":"team"}]');
  db.prepare('INSERT INTO logins VALUES (?,?)').run(hashToken('legacy-session'), Date.now()+60000);
  db.prepare('INSERT INTO terminals VALUES (?,?,?,?,?)').run(terminal.id, terminal.name, terminal.provider, terminal.cwd, terminal.createdAt);
  db.prepare('INSERT INTO accounts VALUES (?,?,?,?)').run(account.id, account.name, account.provider, account.createdAt);
  db.prepare('INSERT INTO employee_users VALUES (?,?,?,?,1)').run(user.id,user.username,user.password,user.assignment);
  db.prepare('INSERT INTO employee_logins VALUES (?,?,?)').run(hashToken('legacy-employee-session'),user.id,Date.now()+60000);
  db.prepare('INSERT INTO employee_tasks VALUES (?,?,?,?,?)').run('task-1',user.id,'team','Existing task','[{"text":"history"}]');
  db.prepare('INSERT INTO employee_tasks VALUES (?,?,?,?,?)').run('task-2',user.id,'team','Latest task','[]');
  if (upgraded) {
    db.exec(`
      ALTER TABLE terminals ADD COLUMN accountId TEXT;
      ALTER TABLE terminals ADD COLUMN kind TEXT NOT NULL DEFAULT 'agent';
      ALTER TABLE accounts ADD COLUMN profilePath TEXT;
      ALTER TABLE accounts ADD COLUMN archivedAt TEXT;
      ALTER TABLE employee_tasks ADD COLUMN working_cwd TEXT;
    `);
    db.prepare('UPDATE terminals SET accountId=?, kind=?').run(account.id,'team');
    db.prepare('UPDATE accounts SET profilePath=?, archivedAt=?').run(account.profilePath,'2025-06-01');
    db.prepare('UPDATE employee_tasks SET working_cwd=? WHERE id=?').run('/fixture/workspace','task-1');
  }
  return db;
}

for (const upgraded of [false, true]) test(`versioned migrations preserve ${upgraded ? 'fully upgraded' : 'pre-column'} legacy employee and admin data; repeat opens are idempotent`, t => {
  const directory = fixture(t);
  legacyDatabase(directory, upgraded).close();
  for (let attempt = 0; attempt < 2; attempt++) {
    const store = openStore(directory);
    try {
      assert.deepEqual(store.get('teamFolders'), [{id:'team'}]);
      assert.equal(store.authorized('legacy-session'), true);
      assert.equal(store.terminals.find(terminal.id).accountId, upgraded ? account.id : null);
      assert.equal(store.terminals.find(terminal.id).kind, upgraded ? 'team' : 'agent');
      assert.equal(store.accounts.list()[0].profilePath, upgraded ? account.profilePath : null);
      assert.equal(store.accounts.list()[0].archivedAt, upgraded ? '2025-06-01' : null);
      const e = store.employee;
      assert.equal(checkPassword('test-password', JSON.parse(e.users.findEnabled(user.id).password)), true);
      assert.equal(e.users.findEnabledByUsername(user.username).assignment, user.assignment);
      assert.equal(e.logins.findValid(hashToken('legacy-employee-session'), Date.now()).user_id, user.id);
      assert.deepEqual(e.tasks.listOwned(user.id).map(row => row.id), ['task-2','task-1']);
      assert.equal(e.tasks.findOwned('task-1', user.id).messages, '[{"text":"history"}]');
      assert.equal(e.tasks.findOwned('task-1', user.id).working_cwd, upgraded ? '/fixture/workspace' : null);
      assert.equal(e.tasks.findOwned('task-1','other'), undefined);
      assert.deepEqual(store.testConnection.prepare('SELECT version FROM harbor_schema_migrations ORDER BY version').all().map(row => row.version), [1,2]);
      assert.equal(statSync(join(directory,'monitor.sqlite')).mode & 0o777, 0o600);
    } finally { store.close(); }
  }
});

test('a failed later migration rolls back all schema changes and history', t => {
  const directory = fixture(t), db = legacyDatabase(directory, false);
  // Invalid legacy layout forces the employee migration to fail after core DDL.
  db.exec('DROP TABLE employee_tasks; CREATE VIEW employee_tasks AS SELECT id FROM employee_users;');
  db.close();
  assert.throws(() => openStore(directory), /view/i);
  const check = new DatabaseSync(join(directory,'monitor.sqlite'));
  try {
    assert.equal(check.prepare('PRAGMA table_info(accounts)').all().some(row=>row.name==='profilePath'), false);
    assert.equal(check.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='harbor_schema_migrations'").get(), undefined);
    assert.equal(check.prepare('SELECT username FROM employee_users').get().username,user.username);
  } finally { check.close(); }
});

test('an unknown future migration history fails closed', t => {
  const directory = fixture(t), store = openStore(directory);
  store.testConnection.prepare('INSERT INTO harbor_schema_migrations VALUES (?,?)').run(3,'future');
  store.close();
  assert.throws(() => openStore(directory), /Unsupported SQLite migration history/);
});

test('provider factory selects SQLite and rejects unsupported choices without creating a DB', t => {
  const directory = fixture(t), missing = join(directory, 'unsupported');
  for (const provider of ['postgresql', 'mysql', 'invalid', '']) {
    assert.throws(() => openStore(missing, { provider }), /Unsupported database provider/);
    assert.equal(existsSync(missing), false);
  }
  const previous = process.env.HARBOR_DB_PROVIDER;
  try {
    process.env.HARBOR_DB_PROVIDER = 'postgresql';
    assert.throws(() => openStore(missing), /Unsupported database provider/);
    const store = openStore(directory,{provider:'sqlite'});
    assert.equal(store.provider,'sqlite'); store.close();
    process.env.HARBOR_DB_PROVIDER = 'sqlite';
    const configured = openStore(directory);
    assert.equal(configured.provider,'sqlite'); configured.close();
  } finally {
    if (previous === undefined) delete process.env.HARBOR_DB_PROVIDER;
    else process.env.HARBOR_DB_PROVIDER = previous;
  }
});

test('repositories share rollback, preserve ownership and uniqueness, and retain login semantics', t => {
  const store = openStore(fixture(t));
  try {
    const e = store.employee;
    assert.throws(() => store.transaction(() => {
      store.set('settings',{ value: true });
      store.accounts.create(account);
      store.terminals.create(terminal);
      e.users.create(user);
      e.tasks.create({id:'task',owner:user.id,teamId:'team',name:'Task',messages:'[]',workingCwd:'/fixture'});
      throw new Error('rollback sentinel');
    }), /rollback sentinel/);
    assert.equal(store.get('settings'),null);
    assert.equal(store.accounts.any(),false);
    assert.equal(store.terminals.exists(terminal.id),false);
    assert.equal(e.users.usernameExists(user.username),false);
    assert.deepEqual(e.tasks.ownedIds(user.id),[]);
    assert.throws(() => store.transaction(async () => store.set('async',true)), /synchronous/);
    assert.equal(store.get('async'),null);
    const result = store.transaction(() => {
      store.accounts.create(account); store.terminals.create(terminal);
      e.users.create(user);
      e.tasks.create({id:'task',owner:user.id,teamId:'team',name:'Task',messages:'[]',workingCwd:'/fixture'});
      return 42;
    });
    assert.equal(result,42);
    assert.throws(() => e.users.create({...user,id:'other'}), /UNIQUE constraint failed/);
    assert.equal(store.accounts.activeCount(),1);
    store.accounts.archive(account.id,'2025-07-01');
    assert.equal(store.accounts.activeCount(),0);
    assert.equal(store.accounts.list()[0].profilePath,null);
    store.terminals.updateTeam(terminal.id,{...terminal,name:'Must not change'});
    assert.equal(store.terminals.findAgent(terminal.id).name,terminal.name);
    e.tasks.updateMessages('task','other','["not mine"]');
    assert.equal(e.tasks.findOwned('task',user.id).messages,'[]');
    e.tasks.updateMessages('task',user.id,'["mine"]');
    assert.equal(e.tasks.findOwned('task',user.id).messages,'["mine"]');
    e.logins.create(hashToken('employee-session'),user.id,200);
    assert.equal(e.logins.findValid(hashToken('employee-session'),201),undefined);
    assert.equal(e.logins.findValid(hashToken('employee-session'),199).user_id,user.id);
    e.users.disable(user.id); e.logins.deleteForUser(user.id);
    assert.equal(e.users.findEnabled(user.id),undefined);
    assert.equal(e.logins.findValid(hashToken('employee-session'),199),undefined);
    assert.equal(e.users.usernameExists(user.username),true);
    const login = store.login();
    assert.equal(store.authorized(login.token),true);
    assert.equal(store.testConnection.prepare('SELECT token FROM logins').get().token,hashToken(login.token));
    store.logout(login.token);
    assert.equal(store.authorized(login.token),false);
    store.set('prompt-queue:tm-1',{}); store.set('prompt-queue:team:other',{});
    assert.deepEqual(store.settings.terminalPromptIds(),['tm-1']);
    store.settings.deletePrefix('prompt-queue:tm-');
    assert.equal(store.get('prompt-queue:tm-1'),null);
    assert.deepEqual(store.get('prompt-queue:team:other'),{});
  } finally { store.close(); }
});
