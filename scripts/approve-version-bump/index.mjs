// Reads the pull request through the GitHub API and approves it if it only bumps versions.
// If it bumps a version and changes something else, it leaves a comment with the reason.
// If it was approved here before and no longer qualifies, it takes that approval back.
// Without --approve it only prints the decision.
//
//   REPO=owner/repo PR_NUMBER=123 HEAD_SHA=<sha> node index.mjs [--approve]
//
// MAIN_REF is only for checking old pull requests: the commit to use as main.

import { execFileSync } from 'node:child_process';
import { ALLOWED_FILES, checkVersionBump } from './check.mjs';
import { MARKER, commentFor } from './comment.mjs';

// Marks the pull requests approved here. recheck-version-bump.yml looks for it.
const LABEL = 'version-bump';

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
const pull = `repos/${REPO}/pulls/${PR_NUMBER}`;
const issue = `repos/${REPO}/issues/${PR_NUMBER}`;
// File names come from the pull request: keep each reason on one line of the log.
const lines = (items) => items.map((item) => `\n- ${item.replace(/[\r\n]/g, ' ')}`).join('');

// What earlier runs left on the pull request. Never touches what a person wrote.
const own = (path, extra = '') =>
  gh('--paginate', `${path}?per_page=100`, '--jq',
    `.[] | select(.user.type == "Bot" and ((.body // "") | startswith("${MARKER}"))${extra}) | {id, body}`)
    .split('\n').filter(Boolean).map((line) => JSON.parse(line));

function withdraw(message) {
  const approvals = own(`${pull}/reviews`, ' and .state == "APPROVED"');
  if (!write) return approvals.length > 0;
  for (const { id } of approvals) {
    gh('--method', 'PUT', `${pull}/reviews/${id}/dismissals`, '-f', 'event=DISMISS', '-f', `message=${message}`);
  }
  const labels = JSON.parse(gh(`${issue}/labels?per_page=100`)).map(({ name }) => name);
  if (labels.includes(LABEL)) gh('--method', 'DELETE', `${issue}/labels/${LABEL}`);
  if (approvals.length) console.log('The earlier automatic approval was withdrawn.');
  return approvals.length > 0;
}

let withdrawn = false;
if (approve) {
  console.log(`Only version bumps:${lines(bumps)}`);
  if (write) {
    // The label goes first, so there is never an approval that later commits would not recheck.
    gh('--method', 'POST', `${issue}/labels`, '-f', `labels[]=${LABEL}`);
    gh('--method', 'POST', `${pull}/reviews`, '-f', 'event=APPROVE', '-f', `commit_id=${HEAD_SHA}`,
      '-f', `body=${MARKER}\nOnly version bumps:${lines(bumps)}`);
    console.log('Approved.');
    // A commit pushed while this ran did not see the label, so nothing else would recheck it.
    if (JSON.parse(gh(pull)).head.sha !== HEAD_SHA) {
      withdraw('A newer commit arrived during the check.');
      throw new Error('A newer commit arrived during the check. Re-run it from a new commit.');
    }
  }
} else {
  console.log(`Not approved, a person has to review it:${lines(reasons.slice(0, 10))}`);
  withdrawn = withdraw('The pull request no longer changes only app versions.');
}

// One comment per pull request: later runs update it.
const [existing] = own(`${issue}/comments`);
const body = commentFor(result, withdrawn, existing?.body ?? null);
if (!write) {
  console.log(`Dry run: nothing was written.${body ? ` This would be the comment:\n${body}` : ''}`);
} else if (body && existing) {
  gh('--method', 'PATCH', `repos/${REPO}/issues/comments/${existing.id}`, '-f', `body=${body}`);
} else if (body) {
  gh('--method', 'POST', `${issue}/comments`, '-f', `body=${body}`);
}
