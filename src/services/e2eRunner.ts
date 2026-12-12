import type { E2ERunResult, E2EStepResult, PrototypeVersion, TestCase } from '../types';
import { formatStep } from './pipeline';

const TIMEOUT_MS = 5000;

function harness(runId: string, tests: TestCase[]): string {
  const payload = JSON.stringify(
    tests.map((t) => ({ name: t.name, steps: t.steps.map((s) => ({ ...s, label: formatStep(s) })) }))
  ).replace(/</g, '\\u003c');

  return `
<script>
(function () {
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(e.message || 'Script error'); });
  var tests = ${payload};
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function visible(el) {
    if (!el) return false;
    var s = getComputedStyle(el);
    var r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  }
  async function runStep(step) {
    var el = document.querySelector(step.selector);
    if (!el) throw new Error('Not found: ' + step.selector);
    if (step.action === 'expectVisible') {
      if (!visible(el)) throw new Error(step.selector + ' is not visible');
    } else if (step.action === 'click') {
      el.click();
    } else if (step.action === 'select') {
      el.value = step.value;
      if (el.value !== step.value) throw new Error('Option "' + step.value + '" missing');
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (step.action === 'fill') {
      el.value = step.value || '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (step.action === 'expectText') {
      var text = (el.textContent || '').trim();
      if (step.value ? text.indexOf(step.value) === -1 : text.length === 0) {
        throw new Error('Text was "' + text.slice(0, 80) + '"');
      }
    }
    await wait(40);
  }
  async function run() {
    var results = [];
    for (var i = 0; i < tests.length; i++) {
      var t = tests[i];
      var done = 0;
      try {
        for (var j = 0; j < t.steps.length; j++) { await runStep(t.steps[j]); done++; }
        results.push({ name: t.name, passed: true, detail: done + ' step(s) passed' });
      } catch (err) {
        results.push({ name: t.name, passed: false, detail: 'Step ' + (done + 1) + ' (' + t.steps[done].label + '): ' + err.message });
      }
    }
    results.push({ name: 'No uncaught JS errors', passed: errors.length === 0, detail: errors.length ? errors.join('; ') : 'Clean run' });
    parent.postMessage({ type: 'vps-e2e-result', runId: '${runId}', steps: results }, '*');
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(run, 30); });
  } else {
    setTimeout(run, 30);
  }
})();
</script>`;
}

export async function runE2E(
  version: PrototypeVersion,
  tests: TestCase[],
  ranBy: string
): Promise<E2ERunResult> {
  const finish = (steps: E2EStepResult[]): E2ERunResult => {
    const passedCount = steps.filter((s) => s.passed).length;
    return {
      version: version.version,
      passed: steps.length > 0 && passedCount === steps.length,
      total: steps.length,
      passedCount,
      ranAt: new Date().toISOString(),
      ranBy,
      steps,
    };
  };

  if (version.kind === 'graphic') {
    const ok = await new Promise<boolean>((resolve) => {
      if (!version.imageDataUrl) return resolve(false);
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0);
      img.onerror = () => resolve(false);
      img.src = version.imageDataUrl;
    });
    return finish([{ name: 'Graphic renders', passed: ok, detail: ok ? 'Image decoded' : 'Invalid image' }]);
  }

  const html = version.htmlContent ?? '';
  if (!html.trim()) return finish([{ name: 'Prototype present', passed: false, detail: 'Empty HTML' }]);
  if (!tests.length) return finish([{ name: 'Tests defined', passed: false, detail: 'Generate or write tests first' }]);

  const runId = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const script = harness(runId, tests);
  const instrumented = html.includes('</body>') ? html.replace('</body>', `${script}\n</body>`) : `${html}${script}`;

  const steps = await new Promise<E2EStepResult[]>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-forms');
    iframe.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:700px;';
    let settled = false;
    const cleanup = (): void => {
      window.removeEventListener('message', onMessage);
      iframe.remove();
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([{ name: 'Test run', passed: false, detail: `Timed out after ${TIMEOUT_MS / 1000}s` }]);
    }, TIMEOUT_MS);
    const onMessage = (ev: MessageEvent): void => {
      const data = ev.data as { type?: string; runId?: string; steps?: E2EStepResult[] } | null;
      if (!data || data.type !== 'vps-e2e-result' || data.runId !== runId || settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(data.steps ?? []);
    };
    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
    iframe.srcdoc = instrumented;
  });

  return finish(steps);
}
