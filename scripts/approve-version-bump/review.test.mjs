import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ALLOWED_FILES } from './check.mjs';
import { reviewPullRequest } from './review.mjs';

const HEAD = 'head';
const APP = ALLOWED_FILES[0];
const pkg = (version) => `{\n  "version": "${version}"\n}\n`;

// A small GitHub: keeps the label and the approvals, and records every write.
function fakeGitHub({
  file = APP,
  label = false,
  approvals = [],
  headNow = HEAD,
  approveFails = false,
} = {}) {
  const state = { label, approvals: [...approvals], writes: [] };
  const read = (path) => {
    if (path.includes('/compare/'))
      return JSON.stringify({
        merge_base_commit: { sha: 'base' },
        files: [{ filename: file, status: 'modified' }],
      });
    if (path.includes('/contents/'))
      return pkg(path.endsWith(`ref=${HEAD}`) ? '1.3.0' : '1.2.3');
    if (path.includes('/labels'))
      return JSON.stringify(state.label ? [{ name: 'version-bump' }] : []);
    if (path.includes('/reviews')) return state.approvals.join('\n');
    if (path.endsWith('/pulls/7'))
      return JSON.stringify({ head: { sha: headNow } });
    throw new Error(`Unexpected read: ${path}`);
  };
  const gh = (...args) => {
    const path = args.find((arg) => arg.startsWith('repos/'));
    if (!args.includes('--method')) return read(path);
    const method = args[args.indexOf('--method') + 1];
    state.writes.push(`${method} ${path}`);
    if (method === 'POST' && path.endsWith('/labels')) state.label = true;
    else if (method === 'DELETE') state.label = false;
    else if (method === 'PUT')
      state.approvals = state.approvals.filter(
        (id) => !path.includes(`/reviews/${id}/`)
      );
    else if (method === 'POST' && path.endsWith('/reviews')) {
      if (approveFails) throw new Error('not permitted to approve');
      state.approvals.push('new');
    } else throw new Error(`Unexpected write: ${method} ${path}`);
    return '';
  };
  const run = (write = true) =>
    reviewPullRequest({
      gh,
      repo: 'o/r',
      number: '7',
      headSha: HEAD,
      mainRef: 'main',
      write,
      log: () => {},
    });
  return { state, run };
}

it('labels first and then approves a bump', () => {
  const { state, run } = fakeGitHub();
  run();
  assert.deepEqual(state.writes, [
    'POST repos/o/r/issues/7/labels',
    'POST repos/o/r/pulls/7/reviews',
  ]);
});
it('leaves no label when the approval fails, so the next run tries again', () => {
  const { state, run } = fakeGitHub({ approveFails: true });
  assert.throws(() => run(), /not permitted/);
  assert.equal(state.label, false);
  assert.deepEqual(state.approvals, []);
});
it('leaves no older approval without a label when the new one fails', () => {
  const { state, run } = fakeGitHub({
    approveFails: true,
    label: true,
    approvals: ['1'],
  });
  assert.throws(() => run(), /not permitted/);
  assert.equal(state.label, false);
  assert.deepEqual(state.approvals, []);
});
it('withdraws the approval and the label when it is no longer a bump', () => {
  const { state, run } = fakeGitHub({
    file: 'api/src/main.ts',
    label: true,
    approvals: ['1', '2'],
  });
  run();
  assert.equal(state.label, false);
  assert.deepEqual(state.approvals, []);
});
it('withdraws the approval when a person removed the label', () => {
  const { state, run } = fakeGitHub({
    file: 'api/src/main.ts',
    approvals: ['1'],
  });
  run();
  assert.deepEqual(state.approvals, []);
});
it('puts the label back when a person removed it from a bump', () => {
  const { state, run } = fakeGitHub({ approvals: ['1'] });
  run();
  assert.equal(state.label, true);
});
it('removes a label that a person added to something else', () => {
  const { state, run } = fakeGitHub({ file: 'package.json', label: true });
  run();
  assert.deepEqual(state.writes, [
    'DELETE repos/o/r/issues/7/labels/version-bump',
  ]);
});
it('ignores a pull request that is not a bump', () => {
  const { state, run } = fakeGitHub({ file: 'api/src/main.ts' });
  run();
  assert.deepEqual(state.writes, []);
});
it('withdraws when a newer commit arrives during the check', () => {
  const { state, run } = fakeGitHub({ headNow: 'newer' });
  assert.throws(() => run(), /newer commit/);
  assert.equal(state.label, false);
  assert.deepEqual(state.approvals, []);
});
it('writes nothing on a dry run', () => {
  for (const file of [APP, 'package.json']) {
    const { state, run } = fakeGitHub({ file, label: true, approvals: ['1'] });
    run(false);
    assert.deepEqual(state.writes, []);
  }
});
