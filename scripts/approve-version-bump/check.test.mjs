import assert from 'node:assert/strict';
import { it } from 'node:test';
import { checkVersionBump } from './check.mjs';

const pkg = (version, extra = '') =>
  `{\n  "name": "@demo/api",\n  "version": "${version}",\n  "dependencies": {\n    "axios": "1.0.0"${extra}\n  }\n}\n`;
const file = (over = {}) => ({
  path: 'api/package.json',
  status: 'modified',
  before: pkg('1.2.3'),
  after: pkg('1.3.0'),
  onMain: pkg('1.2.3'),
  ...over,
});
const rejects = (files, reason) => {
  const r = checkVersionBump(files);
  assert.equal(r.approve, false);
  assert.match(r.reasons.join('\n'), reason);
};

it('approves a minor and a patch bump', () => {
  assert.equal(checkVersionBump([file()]).approve, true);
  assert.equal(checkVersionBump([file({ after: pkg('1.2.4') })]).approve, true);
});
it('approves several apps in one pull request', () => {
  const r = checkVersionBump([
    file(),
    file({ path: 'apps/admin/package.json' }),
  ]);
  assert.equal(r.approve, true);
  assert.equal(r.bumps.length, 2);
});
it('compares versions as numbers', () => {
  assert.equal(
    checkVersionBump([
      file({
        before: pkg('1.9.0'),
        onMain: pkg('1.9.0'),
        after: pkg('1.10.0'),
      }),
    ]).approve,
    true
  );
});
it('rejects a pull request with no files', () => rejects([], /no files/));
it('rejects any other file next to a valid bump', () =>
  rejects(
    [file(), file({ path: 'api/src/main.ts' })],
    /main\.ts is not an app/
  ));
it('rejects the root and package package.json', () => {
  rejects([file({ path: 'package.json' })], /not an app/);
  rejects([file({ path: 'packages/lib/package.json' })], /not an app/);
});
it('rejects added, removed and renamed files', () => {
  for (const status of ['added', 'removed', 'renamed'])
    rejects([file({ status })], /not modified/);
});
it('rejects a dependency change together with the bump', () =>
  rejects(
    [file({ after: pkg('1.3.0', ',\n    "evil": "1.0.0"') })],
    /other than the version/
  ));
it('rejects a duplicated key that JSON.parse would hide', () =>
  rejects(
    [
      file({
        after: pkg('1.3.0').replace(
          '  "dependencies"',
          '  "name": "@demo/api",\n  "dependencies"'
        ),
      }),
    ],
    /other than the version/
  ));
it('rejects a second version key', () =>
  rejects(
    [
      file({
        after: pkg('1.3.0').replace(
          '  "dependencies"',
          '  "version": "1.4.0",\n  "dependencies"'
        ),
      }),
    ],
    /one version/
  ));
it('rejects a change to a dependency called version', () => {
  const dep = (v) => pkg('1.2.3', `,\n    "version": "${v}"`);
  rejects(
    [
      file({
        before: dep('1.0.0'),
        onMain: dep('1.0.0'),
        after: dep('2.0.0').replace('1.2.3', '1.3.0'),
      }),
    ],
    /other than the version/
  );
});
it('rejects text that is not a plain version', () => {
  for (const v of [
    '1.3.0-beta',
    'latest',
    '1.3',
    '1.3.0; rm -rf',
    '01.3.0',
    '1.03.0',
    '1.3.00',
  ])
    rejects([file({ after: pkg(v) })], /one version/);
});
it('rejects the same, a lower or a major version', () => {
  rejects([file({ after: pkg('1.2.3') })], /already on/);
  rejects([file({ after: pkg('1.1.9') })], /already on/);
  rejects([file({ after: pkg('2.0.0') })], /major/);
});
it('rejects a bump that main already passed', () =>
  rejects([file({ onMain: pkg('1.4.0') })], /already on 1\.4\.0/));
it('approves when main changed a dependency after the branch started', () =>
  assert.equal(
    checkVersionBump([file({ onMain: pkg('1.2.3', ',\n    "zod": "3.0.0"') })])
      .approve,
    true
  ));
