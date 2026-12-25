import { employeeModels } from '../models/employee.js';

export const employeeMigration = {
  version: 2,
  name: 'employee',
  up(db) {
    db.exec(employeeModels);
    if (!db.prepare('PRAGMA table_info(employee_tasks)').all().some(row => row.name === 'working_cwd'))
      db.exec('ALTER TABLE employee_tasks ADD COLUMN working_cwd TEXT');
  },
};
