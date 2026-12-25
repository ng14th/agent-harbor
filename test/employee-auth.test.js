import {test} from 'node:test';
import assert from 'node:assert/strict';
import {employeeLoginPasswordValid} from '../apps/employee/server/employee-workspace.js';

test('employee sign-in verifies exactly one real or dummy password record without accepting unknown users',()=>{
 const real={salt:'a'.repeat(32),hash:'b'.repeat(128)};
 const dummy={salt:'c'.repeat(32),hash:'d'.repeat(128)};
 const user={password:JSON.stringify(real)};
 const calls=[];
 const verify=(password,record)=>{calls.push([password,record]);return password==='valid';};
 assert.equal(employeeLoginPasswordValid(user,'wrong',dummy,verify),false);
 assert.equal(employeeLoginPasswordValid(undefined,'wrong',dummy,verify),false);
 assert.deepEqual(calls,[['wrong',real],['wrong',dummy]]);
 assert.equal(employeeLoginPasswordValid(user,'valid',dummy,verify),true);
 assert.equal(employeeLoginPasswordValid(undefined,'valid',dummy,verify),false);
 const count=calls.length;
 assert.equal(employeeLoginPasswordValid(user,'x'.repeat(257),dummy,verify),false);
 assert.equal(employeeLoginPasswordValid(null,null,dummy,verify),false);
 assert.equal(calls.length,count);
});
