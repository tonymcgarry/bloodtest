/** Interpret a single bloodtest invocation. Only a new, evidenced assertion failure earns a kill. */
function requireEvidence(ok, reason) {
  if (!ok) throw new Error(reason);
}

export function inspect(report, code) {
  requireEvidence([0, 1].includes(code) && Array.isArray(report?.errors) && !report.errors.length,
    'suite or runner error');
  const rows = [];
  function walk(suite, parent) {
    const path = [...parent, suite.title || ''];
    for (const spec of suite.specs ?? []) {
      const test = spec.tests?.[0], result = test?.results?.[0];
      requireEvidence(typeof spec.title === 'string' && spec.tests?.length === 1 && test.results?.length === 1,
        'missing or repeated attempt');
      requireEvidence(['passed', 'failed'].includes(result.status) && Array.isArray(result.steps),
        'skipped or incomplete test');
      const failed = result.steps.filter(step => step.status === 'failed');
      requireEvidence(test.status === (spec.ok ? 'expected' : 'unexpected') &&
        spec.ok === (result.status === 'passed') &&
        result.steps.every(s => ['passed', 'failed'].includes(s.status)) &&
        (spec.ok ? failed.length === 0 : failed.length === 1), 'missing or inconsistent step evidence');
      const checks = [];
      for (const step of result.steps) {
        if (step.visual) {
          const { planId, verdict, requirementId } = step.visual;
          requireEvidence(planId && requirementId && verdict === (step.status === 'passed' ? 'pass' : 'fail'),
            'inconclusive visual assessment');
          checks.push(['visual', requirementId, planId]);
        } else if (step.requirement) {
          const { id, criterionId } = step.requirement;
          requireEvidence(id && criterionId, 'missing criterion identity');
          checks.push(['criterion', id, criterionId]);
        }
      }
      const fault = failed[0];
      if (fault) {
        requireEvidence(fault.requirement || fault.visual ||
          (typeof fault.expected === 'string' && typeof fault.actual === 'string' && fault.expected !== fault.actual),
          'failure without an observed assertion mismatch');
      }
      rows.push({ index: spec.index, path, title: spec.title, checks, failed: !!fault,
        requirementId: fault?.requirement?.id ?? fault?.visual?.requirementId });
    }
    for (const child of suite.suites ?? []) walk(child, path);
  }
  for (const suite of report.suites ?? []) walk(suite, []);
  requireEvidence(rows.length && +rows.some(r => r.failed) === code, 'empty or inconsistent suite');
  return rows;
}

export function classify(baseline, rows, mutation, reached) {
  requireEvidence(rows.length === baseline.length, 'test inventory changed');
  const killedBy = [];
  for (const [i, row] of rows.entries()) {
    const previous = baseline[i];
    requireEvidence(row.index === previous.index && row.title === previous.title && JSON.stringify(row.path) === JSON.stringify(previous.path),
      'test inventory changed');
    // A failing assertion can stop later steps. Every observed requirement must match the baseline.
    const expected = row.failed ? previous.checks.slice(0, row.checks.length) : previous.checks;
    requireEvidence(JSON.stringify(row.checks) === JSON.stringify(expected), 'acceptance criteria changed');
    if (row.failed) {
      requireEvidence(!row.requirementId || row.requirementId === mutation.requirementId,
        'another requirement failed');
      killedBy.push(row.title);
    }
  }
  requireEvidence(!killedBy.length || reached, 'failure without a request for the mutated file');
  return { status: killedBy.length ? 'killed' : 'survived', reached, killedBy };
}

export function score(mutants) {
  const counts = { killed: 0, survived: 0, invalid: 0, inconclusive: 0 };
  for (const entry of mutants) counts[entry.status]++;
  const assessed = counts.killed + counts.survived;
  return { ...counts, assessed, percent: assessed ? Math.round(10000 * counts.killed / assessed) / 100 : null };
}
