// Runs review.mjs against GitHub. Without --approve it only prints the decision.
//
//   REPO=owner/repo PR_NUMBER=123 HEAD_SHA=<sha> node index.mjs [--approve]
//
// MAIN_REF is only for checking old pull requests: the commit to use as main.

import { execFileSync } from 'node:child_process';
import { reviewPullRequest } from './review.mjs';

const { REPO, PR_NUMBER, HEAD_SHA, MAIN_REF = 'main' } = process.env;
if (
  !REPO ||
  !/^\d+$/.test(PR_NUMBER ?? '') ||
  !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '')
) {
  throw new Error('REPO, PR_NUMBER and HEAD_SHA are required.');
}

reviewPullRequest({
  gh: (...args) =>
    execFileSync('gh', ['api', ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  repo: REPO,
  number: PR_NUMBER,
  headSha: HEAD_SHA,
  mainRef: MAIN_REF,
  write: process.argv.includes('--approve'),
});
