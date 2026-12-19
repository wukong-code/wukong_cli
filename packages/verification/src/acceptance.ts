export interface AcceptanceReport {
  readonly task: string;
  readonly path: string;
  readonly digest: string;
  readonly testsChanged: boolean;
  readonly rulesChanged: boolean;
  readonly executionError: boolean;
  readonly rows: readonly {
    readonly id: string;
    readonly requirement: string;
    readonly status: 'passed' | 'failed' | 'unverified';
    readonly evidence: string;
  }[];
}

export function renderAcceptance(report: AcceptanceReport): string {
  const cell = (text: string) => text.replaceAll(/[|<>\r\n`[\]@]/gu, ' ');
  return [
    '### Required evidence · ' + cell(report.task),
    '',
    'Checklist v1 · ' + report.digest,
    ...(report.testsChanged ? ['**Tests changed. Review the assertions.**'] : []),
    ...(report.rulesChanged ? ['**Acceptance rules changed. Confirm the criteria.**'] : []),
    '',
    '| ID | Requirement | Result | Evidence |',
    '| --- | --- | --- | --- |',
    ...report.rows.map((row) => '| ' + [row.id, row.requirement, row.status, row.evidence].map(cell).join(' | ') + ' |'),
    '',
  ].join('\n');
}
