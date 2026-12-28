// Decides whether a pull request only bumps app versions. No network or git in here.

export const ALLOWED_FILES = [
  'api/package.json',
  'apps/web/package.json',
  'apps/admin/package.json',
  'apps/docs/package.json',
];

// The app's own version: a top-level key, so exactly two spaces of indentation.
const VERSION_LINE = /^( {2}"version": ")(\d+)\.(\d+)\.(\d+)(",?\r?)$/gm;

function readVersion(text) {
  const matches = [...text.matchAll(VERSION_LINE)];
  if (matches.length !== 1) return null;
  const [, , major, minor, patch] = matches[0];
  return [major, minor, patch].map(Number);
}

// The text comparison is stricter than comparing parsed JSON, which hides duplicated keys.
const withoutVersion = (text) => text.replace(VERSION_LINE, '$1X$5');

const versionLines = (text) => (text.match(VERSION_LINE) ?? []).join('\n');

const isNewer = (a, b) => {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i !== -1 && a[i] > b[i];
};

/**
 * @param {{ path: string, status: string, before: string, after: string, onMain: string }[]} files
 *   before: content where the branch started. after: content in the pull request.
 *   onMain: content on main right now.
 * @returns {{ approve: boolean, versionChanged: boolean, reasons: string[], bumps: string[] }}
 */
export function checkVersionBump(files) {
  const reasons = [];
  const bumps = [];
  let versionChanged = false;
  if (!files.length) reasons.push('The pull request changes no files.');

  for (const { path, status, before, after, onMain } of files) {
    if (!ALLOWED_FILES.includes(path)) {
      reasons.push(`${path} is not an app package.json.`);
      continue;
    }
    if (status !== 'modified') {
      reasons.push(`${path} was ${status}, not modified.`);
      continue;
    }
    if (versionLines(before) !== versionLines(after)) versionChanged = true;
    const next = readVersion(after);
    const current = readVersion(onMain);
    if (!readVersion(before) || !next || !current) {
      reasons.push(`${path} does not have one version in MAJOR.MINOR.PATCH format.`);
      continue;
    }
    if (withoutVersion(before) !== withoutVersion(after)) {
      reasons.push(`${path} changes something other than the version.`);
      continue;
    }
    if (next[0] !== current[0]) {
      reasons.push(`${path} changes the major version.`);
      continue;
    }
    if (!isNewer(next, current)) {
      reasons.push(`${path} goes to ${next.join('.')}, but main is already on ${current.join('.')}.`);
      continue;
    }
    bumps.push(`${path}: ${current.join('.')} → ${next.join('.')}`);
  }
  return { approve: reasons.length === 0, versionChanged, reasons, bumps };
}
