import { SAMPLE_V2_TEMPLATE_HTML } from '../sampleData';
import type {
  BriefScope,
  BriefState,
  ClarificationQA,
  DerivedSpec,
  ImplementationPlan,
} from '../types';

export interface AiConfig {
  provider: 'builtin' | 'openai' | 'gemini';
  apiKey: string;
  model: string;
}

const AI_CONFIG_KEY = 'vps_ai_config';

export function getAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) return { provider: 'builtin', apiKey: '', model: '' };
    const parsed = JSON.parse(raw) as Partial<AiConfig>;
    return {
      provider: parsed.provider ?? 'builtin',
      apiKey: parsed.apiKey ?? '',
      model: parsed.model ?? '',
    };
  } catch {
    return { provider: 'builtin', apiKey: '', model: '' };
  }
}

export function saveAiConfig(config: AiConfig): void {
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(config));
}

async function callLiveLlmJson<T>(systemPrompt: string, userPrompt: string): Promise<T | null> {
  const cfg = getAiConfig();
  if (cfg.provider === 'builtin' || !cfg.apiKey.trim()) return null;

  if (cfg.provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: cfg.model.trim() || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI API ${res.status}`);
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    return content ? (JSON.parse(content) as T) : null;
  }

  if (cfg.provider === 'gemini') {
    const model = cfg.model.trim() || 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(cfg.apiKey.trim())}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    if (!res.ok) throw new Error(`Gemini API ${res.status}`);
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? (JSON.parse(text) as T) : null;
  }

  return null;
}

export function detectScope(rawInput: string): BriefScope {
  const lower = rawInput.toLowerCase();
  const fullAppSignals = [
    'entire app',
    'complete app',
    'full app',
    'portal',
    'platform',
    'dashboard',
    'multi-page',
    'roles',
    'permissions',
    'whole app',
  ];
  if (fullAppSignals.some((s) => lower.includes(s)) || rawInput.length > 280) {
    return 'full-app';
  }

  const tweakSignals = [
    'move ',
    'rename ',
    'color',
    'spacing',
    'button',
    'label',
    'tweak',
    'typo',
    'smaller',
    'larger',
    'fix ',
  ];
  if (tweakSignals.some((s) => lower.includes(s)) && rawInput.length < 120) {
    return 'improvement';
  }

  return 'feature';
}

export async function generateClarifications(
  rawInput: string
): Promise<{ scope: BriefScope; questions: ClarificationQA[] }> {
  const detectedScope = detectScope(rawInput);
  const live = await callLiveLlmJson<{
    scope?: BriefScope;
    questions: ClarificationQA[];
  }>(
    `You represent the Creator & engineering team. First auto-detect the scope ("improvement" | "feature" | "full-app") from the PM's raw brief. Then spot conflicting statements, missing edge cases, data/tracking gaps, or unclear target users. Return JSON: { "scope": "improvement" | "feature" | "full-app", "questions": [{ "id": "q1", "reason": "Conflict check | Edge case | Data & tracking | Scope boundary", "question": "...", "answer": "" }] } with 2-3 crisp questions.`,
    rawInput
  ).catch(() => null);

  if (live?.questions?.length) {
    return {
      scope: live.scope ?? detectedScope,
      questions: live.questions.map((q, idx) => ({
        id: q.id || `q${idx + 1}`,
        reason: q.reason || 'Clarification',
        question: q.question,
        answer: q.answer ?? '',
      })),
    };
  }

  // Deterministic context-aware analyzer when running in built-in demo mode
  const lower = rawInput.toLowerCase();
  const questions: ClarificationQA[] = [];

  const hasConflict =
    (lower.includes('instant') || lower.includes('auto')) &&
    (lower.includes('manual') || lower.includes('review') || lower.includes('approve'));

  if (hasConflict) {
    questions.push({
      id: 'q1',
      reason: 'Conflict check',
      question:
        'You mentioned both instant/automatic behavior and manual review—which threshold or rule determines when each applies?',
      answer: '',
    });
  } else {
    questions.push({
      id: 'q1',
      reason: 'Target user & scope',
      question:
        detectedScope === 'full-app'
          ? 'Which user roles should have access in v1, and what should stay out of scope for the initial build?'
          : 'Who is the primary user triggering this flow, and what triggers it?',
      answer: '',
    });
  }

  if (!lower.includes('error') && !lower.includes('fail') && !lower.includes('limit')) {
    questions.push({
      id: 'q2',
      reason: 'Edge cases',
      question:
        'What should happen when a request fails validation, hits a limit, or needs an exception path?',
      answer: '',
    });
  }

  questions.push({
    id: `q${questions.length + 1}`,
    reason: 'Data & success metric',
    question:
      'What key event or metric should the Data PM inspect to confirm this succeeds in production?',
    answer: '',
  });

  if (detectedScope === 'full-app') {
    questions.push({
      id: `q${questions.length + 1}`,
      reason: 'Architecture boundary',
      question:
        'Does this require persisting shared state across users/APIs, or can v1 validate UX first?',
      answer: '',
    });
  }

  return { scope: detectedScope, questions: questions.slice(0, 3) };
}

export async function synthesizeSpecAndPlan(
  title: string,
  brief: BriefState
): Promise<{ spec: DerivedSpec; plan: ImplementationPlan }> {
  const qaText = brief.clarifications
    .map((q) => `- [${q.reason}] Q: ${q.question}\n  A: ${q.answer || '(No override given — use safe default)'}`)
    .join('\n');

  const live = await callLiveLlmJson<{ spec: DerivedSpec; plan: ImplementationPlan }>(
    `You act as the Creator's technical lead. Convert the PM's raw input and clarification Q&A into a complete Requirements Spec and Implementation Plan. Return strict JSON: { "spec": { "summary": string, "customerAndGoal": string, "capabilities": string[], "edgeCases": string[], "successCriteria": string[] }, "plan": { "architecture": string, "dataModel": string, "uiFlow": string, "testStrategy": string } }.`,
    `Title: ${title}\nScope: ${brief.scope}\nPM Input: ${brief.rawInput}\n\nClarifications:\n${qaText}`
  ).catch(() => null);

  if (live?.spec && live?.plan) {
    return {
      spec: { ...live.spec, lockedAt: new Date().toISOString() },
      plan: live.plan,
    };
  }

  const sentences = brief.rawInput
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 4);

  const answers = brief.clarifications
    .map((q) => q.answer.trim())
    .filter(Boolean);

  const scopeLabel =
    brief.scope === 'full-app'
      ? 'Full application workspace'
      : brief.scope === 'improvement'
        ? 'Targeted improvement bundle'
        : 'Focused feature workflow';

  const spec: DerivedSpec = {
    summary: `${scopeLabel} for "${title}": ${sentences[0] ?? brief.rawInput.slice(0, 120)}`,
    customerAndGoal:
      answers[0] || sentences[0] || `Enable users to complete ${title} clearly in one workflow.`,
    capabilities: [
      ...(sentences.length > 0 ? sentences.slice(0, 3) : [`Core ${title} interactive flow`]),
      ...answers.slice(0, 2),
    ],
    edgeCases: [
      answers.find((a) => a.toLowerCase().includes('limit') || a.toLowerCase().includes('manual') || a.toLowerCase().includes('error')) ||
        'Handle invalid input and fallback review states gracefully',
      'Ensure state transitions remain idempotent on double submission',
    ],
    successCriteria: [
      answers[answers.length - 1] || `Users complete ${title} without ambiguity or dead ends`,
      'End-to-end smoke checks pass on primary interaction',
    ],
    lockedAt: new Date().toISOString(),
  };

  const plan: ImplementationPlan = {
    architecture:
      brief.scope === 'full-app'
        ? `Modular UI + provider-backed API contract for ${title}; isolate state mutations behind WorkspaceProvider so a Rust backend can replace static storage cleanly.`
        : `Self-contained interactive view for ${title} with deterministic state transitions and typed contract ready for API backing.`,
    dataModel: `Track primary lifecycle events (${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_started, _submitted) with actor, version, and outcome payload.`,
    uiFlow: `Single-screen interactive card: context summary -> primary user input/choices -> live preview/calculation -> confirmation state.`,
    testStrategy: `Automated E2E verification: confirm main heading, interactive controls respond to user selection, and submission displays clear confirmation.`,
  };

  return { spec, plan };
}

function buildGeneratedPrototypeHtml(title: string, brief: BriefState): string {
  const safeTitle = title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const summary = (brief.spec?.summary || brief.rawInput || title)
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const capabilities = (brief.spec?.capabilities ?? [brief.rawInput || 'Primary user action'])
    .slice(0, 4)
    .map((c) => c.replace(/</g, '&lt;').replace(/>/g, '&gt;'));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 480px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 22px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-block; font-size: 11px; font-weight: 600; color: #1d4ed8; background: #eff6ff; padding: 4px 10px; border-radius: 999px; margin-bottom: 10px; }
    h2 { margin: 0 0 6px; font-size: 19px; }
    .sub { margin: 0 0 16px; color: #475569; font-size: 13px; line-height: 1.45; }
    label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
    select, input { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; margin-bottom: 14px; }
    .cta { width: 100%; padding: 12px; border: 0; border-radius: 9px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
    .cta:hover { background: #1d4ed8; }
    .result { display: none; margin-top: 14px; padding: 12px; border-radius: 9px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; }
    .result.visible { display: block; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${brief.scope.toUpperCase()} • Prototype v1</span>
    <h2>${safeTitle}</h2>
    <p class="sub">${summary}</p>

    <label for="workflow-option">Choose action</label>
    <select id="workflow-option">
      ${capabilities.map((cap, idx) => `<option value="opt-${idx + 1}">${cap}</option>`).join('\n      ')}
    </select>

    <label for="workflow-note">Details</label>
    <input id="workflow-note" type="text" placeholder="Enter request details..." value="Sample input" />

    <button type="button" id="primary-action" class="cta">Run ${safeTitle}</button>
    <div id="action-result" class="result" role="status"></div>
  </div>
  <script>
    document.getElementById('primary-action').addEventListener('click', () => {
      const option = document.getElementById('workflow-option').selectedOptions[0].text;
      const note = document.getElementById('workflow-note').value || 'default';
      const result = document.getElementById('action-result');
      result.textContent = 'Completed "' + option + '" (' + note + ').';
      result.classList.add('visible');
    });
  </script>
</body>
</html>`;
}

export async function refinePrototypeWithPrompt(
  title: string,
  brief: BriefState,
  currentHtml: string,
  promptText: string
): Promise<{ html: string; summary: string }> {
  const live = await callLiveLlmJson<{ html: string; summary: string }>(
    `You are the Creator's frontend prototyping assistant. Update or generate a self-contained single-file HTML prototype (with inline <style> and <script>) satisfying the locked spec and the Creator's refinement prompt. Return JSON: { "html": "<!doctype html>...", "summary": "Short 1-line summary of change" }.`,
    `Feature: ${title}\nSpec: ${JSON.stringify(brief.spec ?? brief.rawInput)}\nRefinement Prompt: ${promptText}\n\nCurrent HTML:\n${currentHtml || '(none yet — generate initial v1)'}`
  ).catch(() => null);

  if (live?.html) {
    return live;
  }

  if (!currentHtml.trim()) {
    return {
      html: buildGeneratedPrototypeHtml(title, brief),
      summary: `Generated initial prototype from requirements (${promptText.trim() || 'v1'}).`,
    };
  }

  const lower = promptText.toLowerCase();
  if (
    currentHtml.includes('Instant Refund Request') &&
    (lower.includes('damaged') || lower.includes('total') || lower.includes('v2'))
  ) {
    return {
      html: SAMPLE_V2_TEMPLATE_HTML,
      summary: 'Added Damaged item reason and live payout total summary.',
    };
  }

  // Generic safe enhancement for any HTML prototype in built-in mode
  let updated = currentHtml;
  const noteBadge = `<div style="margin:0 auto 12px;max-width:480px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:10px;padding:8px 12px;font-size:12px;"><strong>Refined:</strong> ${promptText
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')}</div>`;

  if (lower.includes('dark')) {
    updated = updated.replace('background: #f8fafc; color: #0f172a;', 'background: #0f172a; color: #e2e8f0;');
  }

  if (updated.includes('<body>')) {
    updated = updated.replace('<body>', `<body>\n  ${noteBadge}`);
  } else {
    updated = `${noteBadge}\n${updated}`;
  }

  return {
    html: updated,
    summary: `Applied prompt refinement: ${promptText.trim()}`,
  };
}
