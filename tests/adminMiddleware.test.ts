import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { middleware } from '../middleware';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from '../lib/adminSession';

process.env.JWT_SECRET = 'a-test-secret-for-the-middleware-tests';

async function call(path: string, role: string | null): Promise<{ status: number; location: string | null }> {
  const headers: Record<string, string> = {};
  if (role !== null) headers.cookie = `${ADMIN_SESSION_COOKIE}=${await createAdminSessionToken({ adminId: 'a1', email: 'x@gyanm.in', role })}`;
  const res = await middleware(new NextRequest(`http://localhost${path}`, { headers }));
  return { status: res.status, location: res.headers.get('location') };
}

test('a counsellor who opens another admin page is sent back to the leads page', async () => {
  for (const path of ['/admin', '/admin/payments', '/admin/students', '/admin/settings', '/admin/leads/routing']) {
    const r = await call(path, 'counsellor');
    assert.equal(r.status, 307, path);
    assert.equal(new URL(r.location!).pathname, '/admin/leads', path);
  }
});

test('a counsellor who calls another admin API is refused', async () => {
  for (const path of ['/api/admin/team', '/api/admin/payments', '/api/admin/course-counsellors']) {
    assert.equal((await call(path, 'counsellor')).status, 403, path);
  }
});

test('a counsellor can open the leads page and update a lead', async () => {
  assert.equal((await call('/admin/leads', 'counsellor')).status, 200);
  assert.equal((await call('/api/admin/leads/clx123', 'counsellor')).status, 200);
});

test('other roles still reach every admin page; no session still goes to login', async () => {
  for (const role of ['super', 'editor', 'course_manager']) {
    assert.equal((await call('/admin/payments', role)).status, 200, role);
    assert.equal((await call('/api/admin/team', role)).status, 200, role);
  }
  const anon = await call('/admin/leads', null);
  assert.equal(anon.status, 307);
  assert.equal(new URL(anon.location!).pathname, '/admin/login');
  assert.equal((await call('/api/admin/team', null)).status, 401);
});
