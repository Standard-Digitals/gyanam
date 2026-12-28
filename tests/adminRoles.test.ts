import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_ROLES, ADMIN_ROLE_LABELS } from '../lib/adminRoles';

test('Counsellor is one of the staff roles, with a label for the invite form and the change-role menu', () => {
  assert.ok((ADMIN_ROLES as readonly string[]).includes('counsellor'));
  assert.equal(ADMIN_ROLE_LABELS.counsellor, 'Counsellor');
});

test('every role has a label and every label is a role, so the menus and the APIs cannot disagree', () => {
  assert.deepEqual(Object.keys(ADMIN_ROLE_LABELS).sort(), [...ADMIN_ROLES].sort());
  for (const r of ADMIN_ROLES) assert.ok(ADMIN_ROLE_LABELS[r].length > 0, r);
});

test('the roles that existed before are unchanged', () => {
  assert.equal(ADMIN_ROLE_LABELS.super, 'Super Admin');
  assert.equal(ADMIN_ROLE_LABELS.editor, 'Content Editor');
  assert.equal(ADMIN_ROLE_LABELS.course_manager, 'Course Manager');
});
