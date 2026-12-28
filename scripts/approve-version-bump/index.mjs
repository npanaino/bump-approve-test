// Reads the pull request through the GitHub API and approves it if it only bumps versions.
// If it does not qualify, it does nothing on the pull request: the reason is only in the log.
// If it was approved here before and no longer qualifies, it takes that approval back.
// Without --approve it only prints the decision.
//
//   REPO=owner/repo PR_NUMBER=123 HEAD_SHA=<sha> node index.mjs [--approve]
//
// MAIN_REF is only for checking old pull requests: the commit to use as main.

import { execFileSync } from 'node:child_process';
import { ALLOWED_FILES, checkVersionBump } from './check.mjs';

// Starts the body of the approvals made here, to tell them from any other.
const MARKER = '<!-- approve-version-bump -->';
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

const { approve, reasons, bumps } = checkVersionBump(files);
const write = process.argv.includes('--approve');
const pull = `repos/${REPO}/pulls/${PR_NUMBER}`;
const issue = `repos/${REPO}/issues/${PR_NUMBER}`;
// File names come from the pull request: keep each reason on one line of the log.
const lines = (items) => items.map((item) => `\n- ${item.replace(/[\r\n]/g, ' ')}`).join('');

// The approvals left by earlier runs. Never the ones from a person.
const ownApprovals = () =>
  gh('--paginate', `${pull}/reviews?per_page=100`, '--jq',
    `.[] | select(.user.type == "Bot" and .state == "APPROVED" and ((.body // "") | startswith("${MARKER}"))) | .id`)
    .split('\n').filter(Boolean);

function withdraw(message) {
  const approvals = ownApprovals();
  for (const id of approvals) {
    gh('--method', 'PUT', `${pull}/reviews/${id}/dismissals`, '-f', 'event=DISMISS', '-f', `message=${message}`);
  }
  const labels = JSON.parse(gh(`${issue}/labels?per_page=100`)).map(({ name }) => name);
  if (labels.includes(LABEL)) gh('--method', 'DELETE', `${issue}/labels/${LABEL}`);
  if (approvals.length) console.log('The earlier automatic approval was withdrawn.');
}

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
  if (write) withdraw('The pull request no longer changes only app versions.');
}

if (!write) console.log('Dry run: nothing was written.');
