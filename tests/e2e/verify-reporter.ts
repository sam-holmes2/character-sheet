// @verify-web-version: 1.0.0
import { appendFileSync } from 'node:fs';
import { basename, relative } from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult } from '@playwright/test/reporter';

interface FailureRecord {
  project: string;
  location: string;
  title: string;
  error: string;
  screenshot?: string;
  trace?: string;
}

const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, '');

class VerifyReporter implements Reporter {
  private projects = new Set<string>();
  private passed = 0;
  private failed = 0;
  private skipped = 0;
  private expectedFailed = 0;
  private a11yBaselined = 0;
  private failures: FailureRecord[] = [];
  private seconds = new Map<string, number>();

  /** Tests not heard from yet. One that never ran is not one that passed. */
  private waiting = new Map<string, TestCase>();

  onBegin(_config: FullConfig, suite: Suite): void {
    for (const test of suite.allTests()) this.waiting.set(test.id, test);
  }

  /** One line per test for scripts/check.ts, when it asks. */
  private note(test: TestCase, outcome: 'ok' | 'failed' | 'skipped' | 'not run', error?: string): void {
    this.waiting.delete(test.id);
    const file = process.env.VERIFY_NOTES;
    if (!file) return;
    appendFileSync(file, `${JSON.stringify({ spec: basename(test.location.file), title: test.title, project: test.parent.project()?.name, outcome, error })}\n`);
  }

  /** Something went wrong outside any one test, so the tests alone do not tell the whole story. */
  private broken = false;
  onError(error: TestError): void {
    this.broken = true;
    const where = error.location ? `${relative(process.cwd(), error.location.file)}:${error.location.line}: ` : '';
    console.error(`Broke outside any test: ${where}${stripAnsi(error.message ?? error.value ?? 'no reason given')}`);
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent?.project()?.name ?? 'default';
    if (result.status !== 'skipped') this.projects.add(project);
    const file = basename(test.location.file);
    this.seconds.set(file, (this.seconds.get(file) ?? 0) + result.duration / 1000);

    const anns = result.annotations?.length ? result.annotations : test.annotations;
    for (const ann of anns) {
      if (ann.type === 'a11y-baselined') {
        const n = Number(ann.description ?? 0);
        if (Number.isFinite(n)) this.a11yBaselined += n;
      }
    }

    if (result.status === 'skipped') {
      this.skipped += 1;
      // Left out on purpose, or never reached because an earlier one failed.
      this.note(test, test.expectedStatus === 'skipped' ? 'skipped' : 'not run');
      return;
    }
    if (test.expectedStatus === 'failed' && result.status === 'failed') {
      this.passed += 1;
      this.expectedFailed += 1;
      this.note(test, 'ok');
      return;
    }
    if (result.status === test.expectedStatus) {
      this.passed += 1;
      this.note(test, 'ok');
      return;
    }
    this.failed += 1;
    const relFile = relative(process.cwd(), test.location.file);
    const location = `${relFile}:${test.location.line}`;
    const rawMsg = stripAnsi(result.error?.message ?? result.errors[0]?.message ?? 'Test failed');
    const lines = rawMsg.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
    const firstLine =
      lines[0]?.startsWith('Error: expect(') && lines[1] ? `${lines[0]} (${lines[1]})` : (lines[0] ?? 'Test failed');
    this.note(test, 'failed', firstLine);
    const shot = result.attachments.find((a) => a.name === 'screenshot')?.path;
    const trace = result.attachments.find((a) => a.name === 'trace')?.path;
    this.failures.push({
      project,
      location,
      title: test.title,
      error: firstLine,
      screenshot: shot ? relative(process.cwd(), shot) : undefined,
      trace: trace ? relative(process.cwd(), trace) : undefined,
    });
  }

  onEnd(result: FullResult): void {
    for (const test of [...this.waiting.values()]) this.note(test, 'not run');
    if (process.env.VERIFY_NOTES) appendFileSync(process.env.VERIFY_NOTES, `${JSON.stringify({ spec: '(end)', title: '', outcome: !this.broken && (result.status === 'passed' || (result.status === 'failed' && this.failed > 0)) ? 'ok' : 'not run' })}\n`);
    const mode = process.env.VERIFY_FULL === '1' ? 'verify:full' : 'verify:quick';
    const durationMs = Math.round(result.duration);
    const secs = (durationMs / 1000).toFixed(1);
    const ok = result.status === 'passed' && this.failed === 0;
    const projects = [...this.projects];

    if (process.env.VERIFY_JSON === '1') {
      process.stdout.write(
        `${JSON.stringify({
          ok,
          mode,
          durationMs,
          passed: this.passed,
          failed: this.failed,
          skipped: this.skipped,
          expectedFailed: this.expectedFailed,
          a11yBaselined: this.a11yBaselined,
          projects,
          failures: this.failures,
        })}\n`,
      );
      return;
    }

    const slowest = [...this.seconds].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([f, s]) => `${f} ${Math.round(s)}s`);
    console.log(`Slowest files: ${slowest.join(', ')}`);
    if (ok) {
      const projList = projects.length > 0 ? ` [${projects.join(', ')}]` : '';
      const xfailNote = this.expectedFailed > 0 ? ` (${this.expectedFailed} known-xfail)` : '';
      const a11ySummary = this.a11yBaselined > 0 ? `a11y=0 new (${this.a11yBaselined} baselined)` : 'a11y=0';
      console.log(`PASS ${mode} — ${this.passed} passed${xfailNote} (${secs}s)${projList}`);
      console.log(`  gates: egress=0 errors=0 headers=ok ${a11ySummary} overflow=0`);
      return;
    }

    console.log(`FAIL ${mode} — ${this.passed} passed, ${this.failed} failed (${secs}s)`);
    this.failures.forEach((f, idx) => {
      console.log(`  ${idx + 1}) [${f.project}] ${f.location} — "${f.title}"`);
      console.log(`     ${f.error}`);
      if (f.screenshot) console.log(`     screenshot: ${f.screenshot}`);
      if (f.trace) console.log(`     trace:      ${f.trace}`);
      console.log(`     recheck:    npm run verify -- --filter "${f.title}"`);
    });
  }
}

export default VerifyReporter;
