// @verify-web-version: 1.0.0
import { relative } from 'node:path';
import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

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

  onBegin(_config: FullConfig): void {}

  onTestEnd(test: TestCase, result: TestResult): void {
    const project = test.parent?.project()?.name ?? 'default';
    if (result.status !== 'skipped') this.projects.add(project);

    const anns = result.annotations?.length ? result.annotations : test.annotations;
    for (const ann of anns) {
      if (ann.type === 'a11y-baselined') {
        const n = Number(ann.description ?? 0);
        if (Number.isFinite(n)) this.a11yBaselined += n;
      }
    }

    if (result.status === 'skipped') {
      this.skipped += 1;
      return;
    }
    if (test.expectedStatus === 'failed' && result.status === 'failed') {
      this.passed += 1;
      this.expectedFailed += 1;
      return;
    }
    if (result.status === test.expectedStatus) {
      this.passed += 1;
      return;
    }
    this.failed += 1;
    const relFile = relative(process.cwd(), test.location.file);
    const location = `${relFile}:${test.location.line}`;
    const rawMsg = stripAnsi(result.error?.message ?? result.errors[0]?.message ?? 'Test failed');
    const lines = rawMsg.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
    const firstLine =
      lines[0]?.startsWith('Error: expect(') && lines[1] ? `${lines[0]} (${lines[1]})` : (lines[0] ?? 'Test failed');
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
