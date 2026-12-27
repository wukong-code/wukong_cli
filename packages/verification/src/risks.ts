import jsTokens from 'js-tokens';

import type { ChangedFile, GitInspection, VerificationRisk } from './types';

interface AddedLine {
  readonly file: string;
  readonly line?: number;
  readonly text: string;
}

const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]sx?|go|py|rs|rb|php|java|kt|swift|vue|svelte|html?|sh|cs|c|cc|cpp|h|hpp|sql)$/iu;
const TEST_PATH = /(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[cm]?[jt]sx?$/;

export function isSourcePath(file: string): boolean {
  return SOURCE_EXTENSIONS.test(file);
}

export function scanUntrackedSource(file: string, source: string): VerificationRisk[] {
  const issues: VerificationRisk[] = [];
  let line = 0;
  for (const text of source.split('\n')) {
    for (const issue of risksForAddedLine({ file, line: ++line, text })) {
      // Untracked source is local-only. Downstream proof and review prompts
      // receive its location and the reason, never the line itself.
      issues.push({ ...issue, evidence: '[local untracked source]' });
    }
  }
  return issues;
}

export function scanRisks(input: {
  readonly git: GitInspection;
  readonly selectedCommands?: readonly string[];
  readonly includeCommandRisks?: boolean;
}): VerificationRisk[] {
  const risks: VerificationRisk[] = [...input.git.localRisks ?? []];
  if (!input.git.isRepo) {
    risks.push({
      id: 'workspace.not_git_repo',
      severity: 'medium',
      message: 'Current workspace is not a git repository.',
    });
  }

  for (const file of input.git.changedFiles) {
    if (isSecretLikePath(file.path)) {
      risks.push({
        id: 'file.secret_like_changed',
        severity: 'high',
        message: 'Secret-looking file changed.',
        file: file.path,
      });
    }
  }

  for (const added of parseAddedLines(input.git.diffText)) {
    const lineRisks = risksForAddedLine(added);
    risks.push(...lineRisks);
  }

  const changedFiles = input.git.changedFiles;
  if (hasSourceChange(changedFiles) && !hasTestChange(changedFiles)) {
    risks.push({
      id: 'coverage.source_without_tests',
      severity: 'medium',
      message: 'Source files changed without matching test file changes.',
    });
  }

  if (input.includeCommandRisks === true && (input.selectedCommands?.length ?? 0) === 0) {
    risks.push({
      id: 'commands.none_detected',
      severity: 'high',
      message: 'No verification commands were detected. Add package scripts or pass --command.',
    });
  }

  return dedupeRisks(risks);
}

// Interpret code-like examples as text. Comments still carry explicit work
// markers. A returned literal stub still counts as unfinished work.
function lineParts(file: string, text: string) {
  if (!/\.[cm]?[jt]sx?$/iu.test(file)) return { executable: text, markers: text };
  let executable = '';
  let markers = '';
  const tokens = /\.[jt]sx$/iu.test(file) ? jsTokens(text, { jsx: true }) : jsTokens(text);
  for (const token of tokens) {
    if (token.type === 'RegularExpressionLiteral') continue;
    if (token.type.endsWith('Comment')) {
      const work = token.value.replaceAll(/\b(?:todo|fixme|placeholder)\.(?:mdx?|markdown|rst|txt)\b/giu, '');
      if (/\b(?:todo|fixme|not implemented|coming soon)\b/iu.test(work)) markers += work;
      continue;
    }
    if (token.type.endsWith('Literal') || token.type.includes('Template') || token.type === 'JSXString' || token.type === 'JSXText') {
      // Test names, expected output and source fixtures are data. Preserve
      // explicit stub returns and thrown errors in both tests and product code.
      if (!TEST_PATH.test(file) || /\b(?:return|throw\s+(?:new\s+)?\w+\s*\()\s*$/u.test(executable)) {
        markers += token.value;
      }
      executable += ' ';
      continue;
    }
    markers += token.value;
    executable += token.value;
  }
  return { executable, markers };
}

function risksForAddedLine(added: AddedLine): VerificationRisk[] {
  if (/\.(?:mdx?|markdown|rst|txt|adoc)$/iu.test(added.file)) return [];
  const text = added.text;
  if (!/\b(?:todo|fixme|placeholder|not implemented|coming soon|mock|fake|dummy|hardcoded|sample data|describe|it|test|console|debugger)\b/iu.test(text)) return [];
  const risks: VerificationRisk[] = [];
  // A placeholder attribute or a link to TODO.md is not unfinished code.
  const { executable, markers } = lineParts(added.file, text);
  const lower = executable.toLowerCase();
  const code = markers.replaceAll(/\bplaceholder\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})/giu, '')
    .replaceAll(/\b(?:todo|fixme|placeholder)\.(?:mdx?|markdown|rst|txt)\b/giu, '');
  if (/\b(todo|fixme|placeholder|not implemented|coming soon)\b/i.test(code)) {
    risks.push(makeLineRisk('diff.placeholder_added', 'high', 'Placeholder or unfinished marker added.', added));
  }
  // Test doubles and fixture data are normal inside tests. Treating words such
  // as `mock` as a delivery blocker there creates noisy false positives and
  // can keep an otherwise healthy Loop running forever.
  if (!TEST_PATH.test(added.file) && /\b(mock|fake|dummy|hardcoded|sample data)\b/i.test(markers)) {
    risks.push(makeLineRisk('diff.mock_or_fake_added', 'high', 'Mock/fake/hardcoded implementation marker added.', added));
  }
  if (/\b(describe|it|test)\.only\b(?=\s*[(.])/u.test(lower)) {
    risks.push(makeLineRisk('diff.only_test_added', 'medium', 'Focused test marker added.', added));
  }
  if (/\b(describe|it|test)\.skip\b(?=\s*[(.])/u.test(lower)) {
    risks.push(makeLineRisk('diff.skipped_test_added', 'medium', 'Skipped test marker added.', added));
  }
  if (/\bconsole\.log\b|\bdebugger\b/.test(lower)) {
    risks.push(makeLineRisk('diff.debug_output_added', 'medium', 'Debug output added.', added));
  }
  return risks;
}

function makeLineRisk(
  id: string,
  severity: VerificationRisk['severity'],
  message: string,
  added: AddedLine,
): VerificationRisk {
  const base: VerificationRisk = {
    id,
    severity,
    message,
    file: added.file,
    evidence: isSecretLikePath(added.file) ? '[redacted]' : added.text.trim().slice(0, 320),
  };
  if (added.line === undefined) return base;
  return { ...base, line: added.line };
}

function* parseAddedLines(diffText: string): Generator<AddedLine> {
  let currentFile = '';
  let nextNewLine: number | undefined;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      currentFile = '';
      nextNewLine = undefined;
      continue;
    }
    if (nextNewLine === undefined && line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length).split('\t')[0]!;
      continue;
    }
    if (line.startsWith('@@')) {
      nextNewLine = parseNewLineStart(line);
      continue;
    }
    if (nextNewLine === undefined) {
      if (currentFile && line.startsWith('+')) yield { file: currentFile, text: line.slice(1) };
      continue;
    }
    if (currentFile && line.startsWith('+')) yield { file: currentFile, line: nextNewLine, text: line.slice(1) };
    if (line.startsWith('+') || line.startsWith(' ')) nextNewLine += 1;
  }
}

function parseNewLineStart(hunk: string): number | undefined {
  const match = /\+(\d+)/.exec(hunk);
  if (match?.[1] === undefined) return undefined;
  return Number.parseInt(match[1], 10);
}

function isSecretLikePath(filePath: string): boolean {
  return /(^|\/)\.env($|[./])|secret|credential|private-key|id_rsa/i.test(filePath);
}

function hasSourceChange(files: readonly ChangedFile[]): boolean {
  return files.some((file) => SOURCE_EXTENSIONS.test(file.path) && !TEST_PATH.test(file.path));
}

function hasTestChange(files: readonly ChangedFile[]): boolean {
  return files.some((file) => TEST_PATH.test(file.path));
}

function dedupeRisks(risks: readonly VerificationRisk[]): VerificationRisk[] {
  const seen = new Set<string>();
  const result: VerificationRisk[] = [];
  for (const risk of risks) {
    const key = `${risk.id}:${risk.file ?? ''}:${risk.line ?? ''}:${risk.evidence ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(risk);
  }
  return result;
}
