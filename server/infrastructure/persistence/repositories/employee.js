export function employeeRepository(db) {
  return {
    users: {
      findEnabled(id) { return db.prepare('SELECT * FROM employee_users WHERE id=? AND enabled=1').get(id); },
      findEnabledByUsername(username) {
        return db.prepare('SELECT * FROM employee_users WHERE username=? AND enabled=1').get(username);
      },
      usernameExists(username) { return Boolean(db.prepare('SELECT id FROM employee_users WHERE username=?').get(username)); },
      list() { return db.prepare('SELECT id,username,assignment,enabled FROM employee_users ORDER BY username').all(); },
      create({ id, username, password, assignment }) {
        db.prepare('INSERT INTO employee_users(id,username,password,assignment,enabled) VALUES(?,?,?,?,1)')
          .run(id, username, password, assignment);
      },
      disable(id) { db.prepare('UPDATE employee_users SET enabled=0 WHERE id=?').run(id); },
    },
    logins: {
      findValid(tokenHash, now) {
        return db.prepare('SELECT user_id FROM employee_logins WHERE token=? AND expires>?').get(tokenHash, now);
      },
      deleteExpired(now) { db.prepare('DELETE FROM employee_logins WHERE expires<?').run(now); },
      create(tokenHash, userId, expires) {
        db.prepare('INSERT INTO employee_logins(token,user_id,expires) VALUES(?,?,?)').run(tokenHash, userId, expires);
      },
      delete(tokenHash) { db.prepare('DELETE FROM employee_logins WHERE token=?').run(tokenHash); },
      deleteForUser(userId) { db.prepare('DELETE FROM employee_logins WHERE user_id=?').run(userId); },
    },
    tasks: {
      findOwned(id, owner) { return db.prepare('SELECT * FROM employee_tasks WHERE id=? AND owner=?').get(id, owner); },
      listOwned(owner) {
        return db.prepare('SELECT id,team_id,name,working_cwd FROM employee_tasks WHERE owner=? ORDER BY rowid DESC').all(owner);
      },
      ownedIds(owner) { return db.prepare('SELECT id FROM employee_tasks WHERE owner=?').all(owner).map(row => row.id); },
      create({ id, owner, teamId, name, messages, workingCwd }) {
        db.prepare('INSERT INTO employee_tasks(id,owner,team_id,name,messages,working_cwd) VALUES(?,?,?,?,?,?)')
          .run(id, owner, teamId, name, messages, workingCwd);
      },
      updateMessages(id, owner, messages) {
        db.prepare('UPDATE employee_tasks SET messages=? WHERE id=? AND owner=?').run(messages, id, owner);
      },
      delete(id) { db.prepare('DELETE FROM employee_tasks WHERE id=?').run(id); },
    },
  };
}
