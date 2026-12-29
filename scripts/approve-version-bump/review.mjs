// Reads the pull request through the GitHub API and approves it if it only bumps versions.
// If it does not qualify, it does nothing on the pull request: the reason is only in the log.
// If it was approved here before and no longer qualifies, it takes that approval back.

import { ALLOWED_FILES, checkVersionBump } from './check.mjs';

// Starts the body of the approvals made here, to tell them from any other.
const MARKER = '<!-- approve-version-bump -->';
// Marks the pull requests approved here. recheck-version-bump.yml looks for it.
const LABEL = 'version-bump';

/**
 * @param {{
 *   gh: (...args: string[]) => string, repo: string, number: string, headSha: string,
 *   mainRef: string, write: boolean, log?: (text: string) => void,
 * }} options gh: runs `gh api` with those arguments and returns its output.
 */
export function reviewPullRequest({
  gh,
  repo,
  number,
  headSha,
  mainRef,
  write,
  log = console.log,
}) {
  const pull = `repos/${repo}/pulls/${number}`;
  const issue = `repos/${repo}/issues/${number}`;
  const contentAt = (path, ref) =>
    gh(
      '-H',
      'Accept: application/vnd.github.raw+json',
      `repos/${repo}/contents/${path}?ref=${ref}`
    );
  // File names come from the pull request: keep each reason on one line of the log.
  const lines = (items) =>
    items.map((item) => `\n- ${item.replace(/[\r\n]/g, ' ')}`).join('');

  // The approvals left by earlier runs. Never the ones from a person.
  const ownApprovals = () =>
    gh(
      '--paginate',
      `${pull}/reviews?per_page=100`,
      '--jq',
      `.[] | select(.user.type == "Bot" and .state == "APPROVED" and ((.body // "") | startswith("${MARKER}"))) | .id`
    )
      .split('\n')
      .filter(Boolean);

  function withdraw(message) {
    const approvals = ownApprovals();
    for (const id of approvals) {
      gh(
        '--method',
        'PUT',
        `${pull}/reviews/${id}/dismissals`,
        '-f',
        'event=DISMISS',
        '-f',
        `message=${message}`
      );
    }
    const labels = JSON.parse(gh(`${issue}/labels?per_page=100`));
    if (labels.some(({ name }) => name === LABEL))
      gh('--method', 'DELETE', `${issue}/labels/${LABEL}`);
    if (approvals.length) log('The earlier automatic approval was withdrawn.');
  }

  function approvePullRequest(bumps) {
    // The label goes first, so there is never an approval that later commits would not recheck.
    gh('--method', 'POST', `${issue}/labels`, '-f', `labels[]=${LABEL}`);
    try {
      gh(
        '--method',
        'POST',
        `${pull}/reviews`,
        '-f',
        'event=APPROVE',
        '-f',
        `commit_id=${headSha}`,
        '-f',
        `body=${MARKER}\nOnly version bumps:${lines(bumps)}`
      );
    } catch (error) {
      // With the label left on, approve-version-bump.yml would skip this pull request.
      withdraw('The new commit could not be approved.');
      throw error;
    }
    log('Approved.');
    // A commit pushed while this ran did not see the label, so nothing else would recheck it.
    if (JSON.parse(gh(pull)).head.sha !== headSha) {
      withdraw('A newer commit arrived during the check.');
      throw new Error(
        'A newer commit arrived during the check. Re-run it from a new commit.'
      );
    }
  }

  // Everything is read at headSha, so a push made meanwhile cannot change what gets approved.
  const compare = JSON.parse(
    gh(`repos/${repo}/compare/${mainRef}...${headSha}`)
  );
  const base = compare.merge_base_commit.sha;
  const files = compare.files.map(({ filename, status }) => {
    const readable = ALLOWED_FILES.includes(filename) && status === 'modified';
    return {
      path: filename,
      status,
      before: readable ? contentAt(filename, base) : '',
      after: readable ? contentAt(filename, headSha) : '',
      onMain: readable ? contentAt(filename, mainRef) : '',
    };
  });

  const { approve, reasons, bumps } = checkVersionBump(files);
  if (approve) {
    log(`Only version bumps:${lines(bumps)}`);
    if (write) approvePullRequest(bumps);
  } else {
    log(
      `Not approved, a person has to review it:${lines(reasons.slice(0, 10))}`
    );
    if (write)
      withdraw('The pull request no longer changes only app versions.');
  }
  if (!write) log('Dry run: nothing was written.');
}
