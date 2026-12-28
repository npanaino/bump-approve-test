// Decides what the comment on the pull request says. No network in here.

export const MARKER = '<!-- approve-version-bump -->';

// File names come from the pull request, so they must not be able to close the code block.
const plain = (text) => text.replace(/[\r\n`]/g, ' ');

function list(reasons) {
  const shown = reasons.slice(0, 10).map((reason) => `- ${plain(reason)}`);
  if (reasons.length > 10) shown.push(`- and ${reasons.length - 10} more`);
  return `\`\`\`text\n${shown.join('\n')}\n\`\`\``;
}

/**
 * @param {{ approve: boolean, versionChanged: boolean, reasons: string[] }} result
 * @param {boolean} withdrawn whether this run took back an automatic approval
 * @param {string | null} existing body of the comment left by an earlier run
 * @returns {string | null} the new body, or null when there is nothing to write
 */
export function commentFor({ approve, versionChanged, reasons }, withdrawn, existing) {
  let text;
  if (!approve && withdrawn) {
    text = [
      '**The automatic approval was withdrawn: this pull request no longer changes only app versions.**',
      list(reasons),
      'A person has to review it.',
    ].join('\n\n');
  } else if (!approve && versionChanged) {
    text = [
      '**Not approved automatically: this pull request changes more than app versions, or a version is not valid.**',
      list(reasons),
      'A person has to review it. To get the automatic approval, leave only the version bumps.',
    ].join('\n\n');
  } else if (!existing) {
    return null;
  } else if (approve) {
    text = 'Fixed: only app versions change now, so it was approved automatically.';
  } else {
    text = 'This pull request no longer changes an app version. It needs a normal review.';
  }
  const body = `${MARKER}\n${text}`;
  return body === existing ? null : body;
}
