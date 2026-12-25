export const employeeModels = `
  CREATE TABLE IF NOT EXISTS employee_users (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
    assignment TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS employee_logins (
    token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS employee_tasks (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, team_id TEXT NOT NULL,
    name TEXT NOT NULL, messages TEXT NOT NULL, working_cwd TEXT
  );
`;
