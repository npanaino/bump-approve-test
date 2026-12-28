import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARKER, commentFor } from './comment.mjs';

const failed = { approve: false, versionChanged: true, reasons: ['a.json changes something else.'] };
const approved = { approve: true, versionChanged: true, reasons: [] };
const noBump = { approve: false, versionChanged: false, reasons: ['a.json changes something else.'] };

test('explains why a bump was not approved', () => {
  const body = commentFor(failed, null);
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /- a\.json changes something else\./);
});

test('stays quiet when the pull request does not bump a version', () => {
  assert.equal(commentFor(noBump, null), null);
});

test('stays quiet when it approves at the first try', () => {
  assert.equal(commentFor(approved, null), null);
});

test('updates the earlier comment once it is fixed', () => {
  assert.match(commentFor(approved, commentFor(failed, null)), /Fixed/);
});

test('updates the earlier comment when the bump is removed', () => {
  assert.match(commentFor(noBump, commentFor(failed, null)), /no longer changes an app version/);
});

test('does not rewrite the same comment', () => {
  assert.equal(commentFor(failed, commentFor(failed, null)), null);
});

test('a file name cannot close the code block', () => {
  const body = commentFor({ ...failed, reasons: ['x\n```\n@someone is not an app package.json.'] }, null);
  assert.equal(body.match(/```/g).length, 2);
});

test('shows at most ten reasons', () => {
  const body = commentFor({ ...failed, reasons: Array.from({ length: 12 }, (_, i) => `r${i}`) }, null);
  assert.match(body, /- r9\n- and 2 more/);
});
