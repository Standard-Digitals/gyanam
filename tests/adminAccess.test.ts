import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAccess, counsellorLeadFilter, counsellorMayHandle } from '../lib/adminAccess';

test('a counsellor can open the leads page and change a lead, and nothing else', () => {
  assert.equal(canAccess('counsellor', '/admin/leads'), true);
  assert.equal(canAccess('counsellor', '/admin/leads/'), true);
  assert.equal(canAccess('counsellor', '/api/admin/leads/clx123abc'), true);
  assert.equal(canAccess('counsellor', '/api/admin/account/password'), true, 'their own password');
  for (const path of ['/admin', '/admin/', '/admin/students', '/admin/payments', '/admin/orders', '/admin/enrollments', '/admin/tickets', '/admin/settings', '/admin/courses', '/admin/leads/routing', '/admin/leads/anything']) {
    assert.equal(canAccess('counsellor', path), false, path);
  }
  for (const path of ['/api/admin/team', '/api/admin/team/abc', '/api/admin/course-counsellors', '/api/admin/leads', '/api/admin/leads/a/b', '/api/admin/settings', '/api/admin/students/x', '/api/admin/account', '/api/admin/account/password/x', '/api/admin/team/abc/reset-password']) {
    assert.equal(canAccess('counsellor', path), false, path);
  }
});

test('lookalike paths do not slip through', () => {
  for (const path of ['/admin/leadsx', '/admin/leads-old', '/admin/../admin/payments', '/api/admin/leads-export', '/api/admin/leadsx/abc', '/x/admin/leads']) {
    assert.equal(canAccess('counsellor', path), false, path);
  }
});

test('every other role keeps the access it had', () => {
  for (const role of ['super', 'editor', 'course_manager', '']) {
    for (const path of ['/admin', '/admin/payments', '/admin/settings', '/api/admin/team', '/admin/leads/routing']) assert.equal(canAccess(role, path), true, role + ' ' + path);
  }
});

test('a counsellor handles the leads assigned to them and the ones nobody has taken', () => {
  assert.equal(counsellorMayHandle('meera@gyanm.in', null), true);
  assert.equal(counsellorMayHandle('meera@gyanm.in', 'meera@gyanm.in'), true);
  assert.equal(counsellorMayHandle('Meera@Gyanm.in', 'meera@gyanm.in'), true, 'capital letters do not matter');
  assert.equal(counsellorMayHandle('meera@gyanm.in', 'ravi@gyanm.in'), false);
  assert.equal(counsellorMayHandle('meera@gyanm.in', ''), false, 'an empty owner is not "nobody"');
});

test('the database filter says the same thing', () => {
  assert.deepEqual(counsellorLeadFilter('meera@gyanm.in'), { OR: [{ assignedTo: { equals: 'meera@gyanm.in', mode: 'insensitive' } }, { assignedTo: null }] });
});
