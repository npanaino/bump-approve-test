import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARKER, commentFor } from './comment.mjs';

const failed = { approve: false, versionChanged: true, reasons: ['a.json changes something else.'] };
const approved = { approve: true, versionChanged: true, reasons: [] };
const noBump = { approve: false, versionChanged: false, reasons: ['a.json changes something else.'] };

test('explains why a bump was not approved', () => {
  const body = commentFor(failed, false, null);
  assert.ok(body.startsWith(MARKER));
  assert.match(body, /- a\.json changes something else\./);
});

test('stays quiet when the pull request does not bump a version', () => {
  assert.equal(commentFor(noBump, false, null), null);
});

test('stays quiet when it approves at the first try', () => {
  assert.equal(commentFor(approved, false, null), null);
});

test('updates the earlier comment once it is fixed', () => {
  assert.match(commentFor(approved, false, commentFor(failed, false, null)), /Fixed/);
});

test('updates the earlier comment when the bump is removed', () => {
  assert.match(commentFor(noBump, false, commentFor(failed, false, null)), /no longer changes an app version/);
});

test('does not rewrite the same comment', () => {
  assert.equal(commentFor(failed, false, commentFor(failed, false, null)), null);
});

test('a file name cannot close the code block', () => {
  const body = commentFor({ ...failed, reasons: ['x\n```\n@someone is not an app package.json.'] }, false, null);
  assert.equal(body.match(/```/g).length, 2);
});

test('shows at most ten reasons', () => {
  const body = commentFor({ ...failed, reasons: Array.from({ length: 12 }, (_, i) => `r${i}`) }, false, null);
  assert.match(body, /- r9\n- and 2 more/);
});

test('says that it withdrew the approval, even when the bump is gone', () => {
  assert.match(commentFor(noBump, true, null), /withdrawn[^]*- a\.json changes something else\./);
  assert.match(commentFor(failed, true, null), /withdrawn/);
});

test('says it was fixed after a withdrawal', () => {
  assert.match(commentFor(approved, false, commentFor(failed, true, null)), /Fixed/);
});
