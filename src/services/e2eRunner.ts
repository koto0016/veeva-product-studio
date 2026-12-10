import type { E2ERunResult, E2EStepResult, PrototypeVersion } from '../types';

export async function runInBrowserE2E(
  version: PrototypeVersion,
  ranBy: string
): Promise<E2ERunResult> {
  if (version.kind === 'graphic') {
    const steps: E2EStepResult[] = [];
    const loaded = await new Promise<boolean>((resolve) => {
      if (!version.imageDataUrl) {
        resolve(false);
        return;
      }
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
      img.onerror = () => resolve(false);
      img.src = version.imageDataUrl;
    });
    steps.push({
      name: 'Graphic asset renders cleanly',
      passed: loaded,
      detail: loaded ? 'Image decoded with valid dimensions.' : 'Missing or invalid image data.',
    });
    return {
      version: version.version,
      passed: loaded,
      total: steps.length,
      passedCount: loaded ? 1 : 0,
      ranAt: new Date().toISOString(),
      ranBy,
      steps,
    };
  }

  const html = version.htmlContent ?? '';
  if (!html.trim()) {
    return {
      version: version.version,
      passed: false,
      total: 1,
      passedCount: 0,
      ranAt: new Date().toISOString(),
      ranBy,
      steps: [{ name: 'Prototype HTML present', passed: false, detail: 'Prototype HTML is empty.' }],
    };
  }

  const runId = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const harnessScript = `
<script>
(function() {
  var runtimeErrors = [];
  window.addEventListener('error', function(ev) {
    runtimeErrors.push(ev.message || 'Runtime script error');
  });

  window.addEventListener('DOMContentLoaded', function() {
    setTimeout(function() {
      var steps = [];

      // 1. Heading & content check
      var heading = document.querySelector('h1, h2, h3');
      var hasHeading = Boolean(heading && heading.textContent.trim().length > 0);
      steps.push({
        name: 'Loads main view & heading',
        passed: hasHeading,
        detail: hasHeading ? 'Found "' + heading.textContent.trim() + '"' : 'No heading found'
      });

      // 2. Interactive selection check
      var select = document.querySelector('select');
      var interacted = false;
      if (select && select.options.length > 1) {
        select.selectedIndex = select.options.length - 1;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        interacted = true;
      }
      var altBtns = document.querySelectorAll('.method-btn');
      if (altBtns.length > 1) {
        altBtns[1].click();
        interacted = true;
      }
      var textInput = document.querySelector('input[type="text"]');
      if (textInput) {
        textInput.value = 'E2E automated check';
        textInput.dispatchEvent(new Event('input', { bubbles: true }));
        interacted = true;
      }
      steps.push({
        name: 'Interactive inputs respond',
        passed: interacted || Boolean(document.querySelector('button')),
        detail: interacted ? 'Changed selection/input controls.' : 'Found actionable button.'
      });

      // 3. Primary action & state update check
      var cta = document.querySelector('.cta, #submit-refund, #primary-action, button[type="submit"]') || document.querySelector('button:last-of-type');
      var beforeText = document.body.innerText.trim();
      if (cta) {
        cta.click();
      }

      setTimeout(function() {
        var statusEl = document.querySelector('[role="status"], .result.visible, #refund-result, #action-result');
        var statusText = statusEl ? statusEl.textContent.trim() : '';
        var afterText = document.body.innerText.trim();
        var updated = Boolean(cta) && (statusText.length > 0 || afterText !== beforeText);
        steps.push({
          name: 'Primary workflow completes',
          passed: updated,
          detail: statusText ? 'Status output: "' + statusText.slice(0, 90) + '"' : (updated ? 'DOM updated after primary click.' : 'No confirmation state observed after CTA click.')
        });

        steps.push({
          name: 'Zero uncaught JS errors',
          passed: runtimeErrors.length === 0,
          detail: runtimeErrors.length === 0 ? 'Clean console execution.' : runtimeErrors.join('; ')
        });

        window.parent.postMessage({ type: 'vps-e2e-result', runId: '${runId}', steps: steps }, '*');
      }, 60);
    }, 40);
  });
})();
</script>`;

  const instrumentedHtml = html.includes('</body>')
    ? html.replace('</body>', `${harnessScript}\n</body>`)
    : `${html}\n${harnessScript}`;

  const steps = await new Promise<E2EStepResult[]>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-forms');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.width = '800px';
    iframe.style.height = '600px';

    let settled = false;
    const cleanup = (): void => {
      window.removeEventListener('message', onMessage);
      iframe.remove();
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([
        {
          name: 'E2E harness timeout',
          passed: false,
          detail: 'Prototype did not report completion within 3 seconds.',
        },
      ]);
    }, 3000);

    const onMessage = (ev: MessageEvent): void => {
      const data = ev.data as { type?: string; runId?: string; steps?: E2EStepResult[] } | null;
      if (!data || data.type !== 'vps-e2e-result' || data.runId !== runId) return;
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(data.steps ?? []);
    };

    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
    iframe.srcdoc = instrumentedHtml;
  });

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
}
