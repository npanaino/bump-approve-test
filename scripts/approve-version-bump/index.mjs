// Reads the pull request through the GitHub API and approves it if it only bumps versions.
// If it bumps a version and changes something else, it leaves a comment with the reason.
// Without --approve it only prints the decision.
//
//   REPO=owner/repo PR_NUMBER=123 HEAD_SHA=<sha> node index.mjs [--approve]
//
// MAIN_REF is only for checking old pull requests: the commit to use as main.

import { execFileSync } from 'node:child_process';
import { ALLOWED_FILES, checkVersionBump } from './check.mjs';
import { MARKER, commentFor } from './comment.mjs';

const { REPO, PR_NUMBER, HEAD_SHA, MAIN_REF = 'main' } = process.env;
if (!REPO || !/^\d+$/.test(PR_NUMBER ?? '') || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '')) {
  throw new Error('REPO, PR_NUMBER and HEAD_SHA are required.');
}

const gh = (...args) =>
  execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const contentAt = (path, ref) =>
  gh('-H', 'Accept: application/vnd.github.raw+json', `repos/${REPO}/contents/${path}?ref=${ref}`);

// Everything is read at HEAD_SHA, so a push made meanwhile cannot change what gets approved.
const compare = JSON.parse(gh(`repos/${REPO}/compare/${MAIN_REF}...${HEAD_SHA}`));
const base = compare.merge_base_commit.sha;
const files = compare.files.map(({ filename, status }) => {
  const readable = ALLOWED_FILES.includes(filename) && status === 'modified';
  return {
    path: filename,
    status,
    before: readable ? contentAt(filename, base) : '',
    after: readable ? contentAt(filename, HEAD_SHA) : '',
    onMain: readable ? contentAt(filename, MAIN_REF) : '',
  };
});

const result = checkVersionBump(files);
const { approve, reasons, bumps } = result;
const write = process.argv.includes('--approve');
if (!approve) {
  console.log(`Not approved, a person has to review it:\n- ${reasons.slice(0, 10).join('\n- ')}`);
} else {
  console.log(`Only version bumps:\n- ${bumps.join('\n- ')}`);
  if (write) {
    gh('--method', 'POST', `repos/${REPO}/pulls/${PR_NUMBER}/reviews`,
      '-f', 'event=APPROVE', '-f', `commit_id=${HEAD_SHA}`,
      '-f', `body=Only version bumps:\n- ${bumps.join('\n- ')}`);
    console.log('Approved.');
  } else {
    console.log('Dry run: nothing was approved.');
  }
}

// One comment per pull request: later runs update it.
const comments = gh('--paginate', `repos/${REPO}/issues/${PR_NUMBER}/comments?per_page=100`,
  '--jq', `.[] | select(.user.type == "Bot" and (.body | startswith("${MARKER}"))) | {id, body}`);
const existing = comments.trim() ? JSON.parse(comments.trim().split('\n')[0]) : null;
const body = commentFor(result, existing?.body ?? null);
if (body && !write) {
  console.log(`Dry run: this would be the comment:\n${body}`);
} else if (body && existing) {
  gh('--method', 'PATCH', `repos/${REPO}/issues/comments/${existing.id}`, '-f', `body=${body}`);
} else if (body) {
  gh('--method', 'POST', `repos/${REPO}/issues/${PR_NUMBER}/comments`, '-f', `body=${body}`);
}
