import { SAMPLE_V2_HTML } from '../sampleData';
import type {
  Ceremony,
  ChallengeQA,
  Decision,
  IdeaState,
  OnePager,
  Reference,
  SpecBundle,
  SpecTrack,
  TestCase,
  TestStep,
} from '../types';
import { callLlmJson } from './llm';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim().replace(/[.!?]+$/, ''))
    .filter((s) => s.length > 3);
}

function slugWords(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'feature';
}

export function describeReferences(refs: Reference[]): string {
  return refs
    .map((r) => {
      const where =
        r.source === 'feature'
          ? `existing feature "${r.featureSlug}" v${r.version}`
          : r.source === 'url'
            ? `page ${r.sourceUrl}`
            : 'pasted screenshot';
      const hints = r.elementHints?.length ? ` — elements: ${r.elementHints.join('; ')}` : '';
      return `${r.label} (${where}): ${r.note || 'highlighted region'}${hints}`;
    })
    .join('\n');
}

function ideaContext(idea: IdeaState): string {
  const refs = idea.references.length ? `\nReferences:\n${describeReferences(idea.references)}` : '';
  const qa = idea.challenges
    .map((c) => `- [${c.reason}] ${c.question} => ${c.answer || '(no answer, use a safe default)'}`)
    .join('\n');
  return `Idea: ${idea.rawInput}${refs}${qa ? `\nChallenges:\n${qa}` : ''}`;
}

// ---------------------------------------------------------------------------
// 1. Ceremony classification (scale the process to the size of the change)
// ---------------------------------------------------------------------------

const MICRO_SIGNALS = [
  /\b(make|turn|change|set)\b.*\b(red|green|blue|orange|purple|black|white|gray|grey|teal|pink|yellow|bold|bigger|smaller|larger)\b/i,
  /\b(rename|relabel|reword|typo|spelling|copy change)\b/i,
  /\bchange (the )?(text|label|title|wording|color|colour|font|icon)\b/i,
  /\b(move|align|center|spacing|padding|margin)\b.*\b(button|label|title|icon|logo|field)\b/i,
];

const MAJOR_SIGNALS =
  /\b(entire|whole|complete|full|new) (app|application|platform|portal|product)\b|\bportal\b|\bplatform\b|\bdashboard\b|\broles?\b|\bpermissions?\b|\bmulti[- ](tenant|role|page|step)\b|\bintegrat(e|ion) with\b/i;

export function classifyCeremony(rawInput: string): Ceremony {
  const text = rawInput.trim();
  const sentenceCount = sentences(text).length;
  if (MAJOR_SIGNALS.test(text) || text.length > 360 || sentenceCount >= 5) return 'major';
  if (text.length <= 140 && sentenceCount <= 2 && MICRO_SIGNALS.some((r) => r.test(text))) {
    return 'micro';
  }
  return 'feature';
}

export function bumpCeremony(c: Ceremony, dir: 1 | -1): Ceremony {
  const order: Ceremony[] = ['micro', 'feature', 'major'];
  const idx = Math.min(2, Math.max(0, order.indexOf(c) + dir));
  return order[idx];
}

// ---------------------------------------------------------------------------
// 2. Challenge & enrich the idea (business-level only)
// ---------------------------------------------------------------------------

export async function challengeIdea(idea: IdeaState, ceremony: Ceremony): Promise<ChallengeQA[]> {
  if (ceremony === 'micro') return [];
  const max = ceremony === 'major' ? 4 : 2;

  const live = await callLlmJson<{ questions: ChallengeQA[] }>(
    `You are a sharp product partner. Challenge the PM's idea at the BUSINESS level only (value, users, key boundary, out of scope, success metric, contradictions, what a referenced example should mean). No technical questions. Return JSON {"questions":[{"id":"c1","reason":"Key boundary|Success metric|Users & roles|Out of scope|Contradiction|Reference","question":"...","answer":""}]} with at most ${max} questions.`,
    ideaContext(idea)
  );
  if (live?.questions?.length) {
    return live.questions.slice(0, max).map((q, i) => ({
      id: q.id || `c${i + 1}`,
      reason: q.reason || 'Clarify',
      question: q.question,
      answer: '',
    }));
  }

  const text = idea.rawInput.toLowerCase();
  const qs: ChallengeQA[] = [];
  const conflict =
    /\b(instant|automatic|auto|free|everyone|always)/.test(text) &&
    /\b(manual|review|approv|paid|limit|only|except)/.test(text);

  qs.push({
    id: 'c1',
    reason: conflict ? 'Contradiction' : 'Key boundary',
    question: conflict
      ? 'Your idea mixes automatic and manual/limited behavior. What exact rule decides which applies?'
      : 'What is the one boundary this must respect (a limit, an audience, or something it must never do)?',
    answer: '',
  });

  if (idea.references.length) {
    const r = idea.references[0];
    qs.push({
      id: `c${qs.length + 1}`,
      reason: 'Reference',
      question: `For ${r.label} (${r.note || 'highlighted region'}), should we match it closely or only take the idea and fit our design?`,
      answer: '',
    });
  }

  if (!/(%|increase|reduce|decrease|metric|kpi|conversion|faster|fewer)/.test(text)) {
    qs.push({
      id: `c${qs.length + 1}`,
      reason: 'Success metric',
      question: 'How will we know this worked? Name one measurable outcome.',
      answer: '',
    });
  }

  if (ceremony === 'major') {
    qs.push({
      id: `c${qs.length + 1}`,
      reason: 'Users & roles',
      question: 'Which user roles need access in the first release?',
      answer: '',
    });
    qs.push({
      id: `c${qs.length + 1}`,
      reason: 'Out of scope',
      question: 'What is explicitly NOT part of the first release?',
      answer: '',
    });
  }

  return qs.slice(0, max);
}

// ---------------------------------------------------------------------------
// 3. One-pager (the business hand-over contract)
// ---------------------------------------------------------------------------

export async function draftOnePager(
  title: string,
  idea: IdeaState,
  ceremony: Ceremony
): Promise<OnePager> {
  const raw = idea.rawInput.trim();

  if (ceremony === 'micro') {
    return {
      headline: raw.length > 70 ? `${raw.slice(0, 67)}...` : raw,
      whatItIs: raw,
      forWhom: 'Existing users of this screen.',
      keyBoundary: 'Only this change. No behavior, data, or flow changes.',
      outOfScope: 'Everything else on the screen.',
      successMetric: 'Change visible in the prototype; existing tests still pass.',
    };
  }

  const live = await callLlmJson<OnePager>(
    'Write a crisp one-pager for this product idea. Plain business language, one or two sentences per field. Return JSON {"headline","whatItIs","forWhom","keyBoundary","outOfScope","successMetric"}.',
    `Title: ${title}\n${ideaContext(idea)}`
  );
  if (live?.headline) return live;

  const parts = sentences(raw);
  const answerFor = (reason: string): string =>
    idea.challenges.find((c) => c.reason === reason && c.answer.trim())?.answer.trim() ?? '';
  const boundary = answerFor('Key boundary') || answerFor('Contradiction');
  const who =
    answerFor('Users & roles') ||
    parts.find((s) => /\b(customer|shopper|user|admin|rep|doctor|hcp|patient|buyer|seller|manager)s?\b/i.test(s)) ||
    `People who use ${title}.`;
  const refNote = answerFor('Reference');
  const refs = idea.references.length
    ? ` Inspired by ${idea.references.map((r) => `${r.label} (${r.note || 'highlighted region'})`).join(', ')}${refNote ? `: ${refNote}` : ''}.`
    : '';

  return {
    headline: title,
    whatItIs: `${parts.slice(0, 2).join('. ') || raw}.${refs}`,
    forWhom: who.endsWith('.') ? who : `${who}.`,
    keyBoundary: boundary || 'Keep the first release to the core flow described above.',
    outOfScope:
      answerFor('Out of scope') ||
      (ceremony === 'major' ? 'Integrations and admin tooling beyond the core flow.' : 'Anything not described above.'),
    successMetric: answerFor('Success metric') || `More users complete ${title} without help.`,
  };
}

// ---------------------------------------------------------------------------
// 4. Specs breakdown (UX, infra, coding, data) + flagged decisions
// ---------------------------------------------------------------------------

export async function breakdownSpecs(
  title: string,
  onePager: OnePager,
  idea: IdeaState,
  ceremony: Ceremony
): Promise<SpecBundle> {
  if (ceremony === 'micro') {
    const target = idea.references[0];
    return {
      tracks: [
        {
          id: 'change',
          title: 'Change spec',
          items: [
            onePager.whatItIs,
            target
              ? `Applies to: ${target.label} — ${target.note || 'highlighted region'}${
                  target.elementHints?.length ? ` (${target.elementHints[0]})` : ''
                }`
              : 'Applies to: current prototype',
            'Verify: existing E2E tests still pass',
          ],
        },
      ],
      decisions: [],
      keyUi: { status: 'none' },
    };
  }

  const live = await callLlmJson<{ tracks: SpecTrack[]; decisions: Decision[] }>(
    `Break this one-pager into implementation specs. Tracks: ux (Design/UI/UX), infra (Technical infrastructure), coding (Coding design), data (Data requirements) — ${
      ceremony === 'feature' ? 'keep each track to 2-3 items' : 'up to 5 items each'
    }. Flag only the critical decisions a human must make (data availability, security, architecture, scope trade-offs), each with 2-3 options and a recommended index. Return JSON {"tracks":[{"id","title","items":[]}],"decisions":[{"id","track","title","question","options":[],"recommended":0,"critical":true}]}.`,
    `Title: ${title}\nOne-pager: ${JSON.stringify(onePager)}\nReferences:\n${describeReferences(idea.references)}`
  );
  if (live?.tracks?.length) {
    return {
      tracks: live.tracks,
      decisions: (live.decisions ?? []).map((d, i) => ({
        ...d,
        id: d.id || `d${i + 1}`,
        status: 'open' as const,
      })),
      keyUi: { status: 'none' },
    };
  }

  const text = `${idea.rawInput} ${Object.values(onePager).join(' ')}`.toLowerCase();
  const key = slugWords(title);
  const major = ceremony === 'major';

  const ux: SpecTrack = {
    id: 'ux',
    title: 'Design / UI / UX',
    expertRole: 'Designer',
    items: [
      `Primary screen: ${onePager.whatItIs}`,
      'States: default, success confirmation, error/limit message',
      ...idea.references.map(
        (r) => `Visual reference ${r.label}: ${r.note || 'highlighted region'}${r.elementHints?.length ? ` (${r.elementHints.slice(0, 2).join(', ')})` : ''}`
      ),
      ...(major ? ['Navigation between role-specific views', 'Responsive layout for desktop and tablet'] : []),
    ],
  };
  const infra: SpecTrack = {
    id: 'infra',
    title: 'Technical infrastructure',
    expertRole: 'System Architect',
    items: [
      `API: POST /api/${key.replace(/_/g, '-')} with idempotency key`,
      `Enforce key boundary server-side: ${onePager.keyBoundary}`,
      ...(major ? ['Auth & role-based access', 'Persistence in Studio backend (SQLite → Postgres)', 'Background jobs for slow work'] : []),
    ],
  };
  const coding: SpecTrack = {
    id: 'coding',
    title: 'Coding design',
    items: [
      'One component per screen section; business rules in pure functions',
      'Stable ids on primary controls for E2E tests',
      ...(major ? ['Typed API client generated from the backend contract'] : []),
    ],
  };
  const data: SpecTrack = {
    id: 'data',
    title: 'Data requirements',
    expertRole: 'Data PM',
    items: [
      `Events: ${key}_viewed, ${key}_submitted { actor, choice, outcome }`,
      `Success metric source: ${onePager.successMetric}`,
    ],
  };

  const decisions: Decision[] = [];
  if (/(data|track|analytics|metric|history|score|recommend|personal|photo|proof)/.test(text)) {
    decisions.push({
      id: 'd1',
      track: 'data',
      title: 'Data availability',
      question: 'The spec relies on data we may not capture today. If it is missing, which alternative is OK?',
      options: ['Use existing data only (recommended)', 'Add new data capture first', 'Ship and measure later'],
      recommended: 0,
      critical: true,
      status: 'open',
    });
  }
  if (/(pay|refund|price|money|credit|card|login|auth|patient|personal|pii|health)/.test(text)) {
    decisions.push({
      id: `d${decisions.length + 1}`,
      track: 'infra',
      title: 'Protecting sensitive actions',
      question: 'This touches money or personal data. How strict should the first release be?',
      options: ['Server-side validation + idempotency (recommended)', 'Prototype-only validation for now'],
      recommended: 0,
      critical: true,
      status: 'open',
    });
  }
  if (major) {
    decisions.push({
      id: `d${decisions.length + 1}`,
      track: 'infra',
      title: 'Architecture for v1',
      question: 'Build the shared backend now or validate the UX with a stateless prototype first?',
      options: ['Validate UX first, backend in v2 (recommended)', 'Build backend from day one'],
      recommended: 0,
      critical: true,
      status: 'open',
    });
  }
  if (idea.references.length) {
    decisions.push({
      id: `d${decisions.length + 1}`,
      track: 'ux',
      title: 'Follow the reference',
      question: `Match ${idea.references[0].label} closely or adapt it to our design system?`,
      options: ['Adapt to our design system (recommended)', 'Match the reference closely'],
      recommended: 0,
      critical: false,
      status: 'open',
    });
  }

  return {
    tracks: major ? [ux, infra, coding, data] : [ux, coding, data, infra],
    decisions,
    keyUi: { status: 'none' },
  };
}

// ---------------------------------------------------------------------------
// 5. Code generation & prompt refinement
// ---------------------------------------------------------------------------

export function generatePrototypeHtml(title: string, onePager?: OnePager): string {
  const t = esc(title);
  const summary = esc(onePager?.whatItIs ?? title);
  const boundary = esc(onePager?.keyBoundary ?? '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${t}</title>
  <style>
    * { box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 480px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 22px; box-shadow: 0 8px 24px rgba(15,23,42,.06); }
    h2 { margin: 0 0 6px; font-size: 19px; }
    .sub { margin: 0 0 14px; color: #475569; font-size: 13px; line-height: 1.45; }
    .note { font-size: 12px; color: #64748b; background: #f1f5f9; border-radius: 8px; padding: 8px 10px; margin-bottom: 14px; }
    label { display: block; font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 6px; }
    select, input { width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 14px; margin-bottom: 14px; }
    .cta { width: 100%; padding: 12px; border: 0; border-radius: 9px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
    .result { display: none; margin-top: 14px; padding: 12px; border-radius: 9px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; }
    .result.visible { display: block; }
  </style>
</head>
<body>
  <div class="card">
    <h2>${t}</h2>
    <p class="sub">${summary}</p>
    ${boundary ? `<div class="note">Rule: ${boundary}</div>` : ''}
    <label for="choice">Choose an option</label>
    <select id="choice">
      <option value="standard">Standard</option>
      <option value="fast">Fast track</option>
    </select>
    <label for="details">Details</label>
    <input id="details" type="text" placeholder="Add details" value="Sample input" />
    <button type="button" id="primary-action" class="cta">Continue</button>
    <div id="action-result" class="result" role="status"></div>
  </div>
  <script>
    document.getElementById('primary-action').addEventListener('click', function () {
      var choice = document.getElementById('choice').selectedOptions[0].text;
      var details = document.getElementById('details').value || 'none';
      var result = document.getElementById('action-result');
      result.textContent = 'Done: ' + choice + ' (' + details + ').';
      result.classList.add('visible');
    });
  </script>
</body>
</html>`;
}

const COLORS: Record<string, string> = {
  red: '#dc2626',
  green: '#16a34a',
  blue: '#2563eb',
  orange: '#ea580c',
  purple: '#7c3aed',
  black: '#111827',
  gray: '#4b5563',
  grey: '#4b5563',
  teal: '#0d9488',
  pink: '#db2777',
  yellow: '#ca8a04',
};

function applyBuiltinTweak(html: string, prompt: string): { html: string; summary: string } | null {
  const lower = prompt.toLowerCase();
  const colorWord = Object.keys(COLORS).find((c) => new RegExp(`\\b${c}\\b`).test(lower));
  if (colorWord && /\b(button|cta|confirm|submit)\b/.test(lower)) {
    const css = `<style id="vps-tweak-color">.cta, button[type="submit"] { background: ${COLORS[colorWord]} !important; }</style>`;
    const next = html.includes('id="vps-tweak-color"')
      ? html.replace(/<style id="vps-tweak-color">[\s\S]*?<\/style>/, css)
      : html.replace('</head>', `  ${css}\n</head>`);
    return { html: next, summary: `Made the primary button ${colorWord}.` };
  }

  const label = prompt.match(/\b(?:rename|relabel|change|call)\b.*?\b(?:to|as)\s+["“']?([^"”']{2,40})["”']?\s*$/i);
  if (label && /\b(button|cta|label)\b/.test(lower)) {
    const next = html.replace(/(<button[^>]*class="cta"[^>]*>)([^<]*)(<\/button>)/, `$1${esc(label[1].trim())}$3`);
    if (next !== html) return { html: next, summary: `Renamed the primary button to "${label[1].trim()}".` };
  }
  return null;
}

export async function applyPrompt(
  title: string,
  context: string,
  currentHtml: string,
  prompt: string,
  onePager?: OnePager
): Promise<{ html: string; summary: string }> {
  const live = await callLlmJson<{ html: string; summary: string }>(
    'You are the Creator\'s prototyping assistant. Return a complete self-contained single-file HTML prototype (inline <style>/<script>, stable ids on controls, a [role="status"] element for results) that applies the request. Return JSON {"html":"<!doctype html>...","summary":"one line"}.',
    `Feature: ${title}\nContext:\n${context}\nRequest: ${prompt}\nCurrent HTML:\n${currentHtml || '(none — create v1)'}`
  );
  if (live?.html) return live;

  if (!currentHtml.trim()) {
    const fresh = generatePrototypeHtml(title, onePager);
    const tweaked = applyBuiltinTweak(fresh, prompt);
    return tweaked
      ? { html: tweaked.html, summary: `Generated first prototype. ${tweaked.summary}` }
      : { html: fresh, summary: 'Generated first prototype from the specs.' };
  }

  const tweak = applyBuiltinTweak(currentHtml, prompt);
  if (tweak) return tweak;

  const lower = prompt.toLowerCase();
  if (currentHtml.includes('Instant Refund Request') && /(damaged|total|payout)/.test(lower)) {
    return { html: SAMPLE_V2_HTML, summary: 'Added Damaged item reason and live payout total.' };
  }

  const banner = `<div style="max-width:480px;margin:0 auto 12px;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:10px;padding:8px 12px;font-size:12px;"><strong>Change:</strong> ${esc(prompt)}</div>`;
  return {
    html: currentHtml.includes('<body>') ? currentHtml.replace('<body>', `<body>\n  ${banner}`) : `${banner}\n${currentHtml}`,
    summary: `Applied: ${prompt.trim()}`,
  };
}

// ---------------------------------------------------------------------------
// 6. Test generation (Creator + AI define tests)
// ---------------------------------------------------------------------------

function selectorFor(el: Element): string {
  if (el.id) return `#${el.id}`;
  const cls = el.classList[0];
  return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
}

export function generateTests(html: string): TestCase[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const heading = doc.querySelector('h1, h2, h3');
  const primary =
    doc.querySelector('.cta, #submit-refund, #primary-action, button[type="submit"]') ??
    Array.from(doc.querySelectorAll('button')).pop() ??
    null;
  const status = doc.querySelector('[role="status"]');

  const load: TestStep[] = [];
  if (heading) load.push({ action: 'expectVisible', selector: heading.tagName.toLowerCase() });
  if (primary) load.push({ action: 'expectVisible', selector: selectorFor(primary) });

  const flow: TestStep[] = [];
  const select = doc.querySelector('select[id]') as HTMLSelectElement | null;
  if (select && select.options.length > 1) {
    flow.push({ action: 'select', selector: `#${select.id}`, value: select.options[select.options.length - 1].value });
  }
  const toggles = doc.querySelectorAll('.method-btn');
  if (toggles.length > 1) flow.push({ action: 'click', selector: '.method-btn:nth-of-type(2)' });
  const input = doc.querySelector('input[type="text"][id]');
  if (input) flow.push({ action: 'fill', selector: `#${input.id}`, value: 'E2E check' });
  if (primary) flow.push({ action: 'click', selector: selectorFor(primary) });
  if (status) flow.push({ action: 'expectText', selector: selectorFor(status), value: '' });

  const cases: TestCase[] = [];
  if (load.length) cases.push({ id: 't1', name: 'Main view loads', steps: load });
  if (flow.length) cases.push({ id: 't2', name: 'Primary workflow completes', steps: flow });
  return cases;
}

export function formatStep(s: TestStep): string {
  switch (s.action) {
    case 'expectVisible':
      return `expect ${s.selector} visible`;
    case 'click':
      return `click ${s.selector}`;
    case 'select':
      return `select "${s.value}" in ${s.selector}`;
    case 'fill':
      return `type "${s.value}" into ${s.selector}`;
    case 'expectText':
      return s.value ? `expect ${s.selector} contains "${s.value}"` : `expect ${s.selector} shows a result`;
  }
}

/** Parses the one-line-per-step editor format back into steps. */
export function parseStep(line: string): TestStep | null {
  const l = line.trim();
  let m: RegExpMatchArray | null;
  if ((m = l.match(/^expect (.+?) visible$/))) return { action: 'expectVisible', selector: m[1] };
  if ((m = l.match(/^click (.+)$/))) return { action: 'click', selector: m[1] };
  if ((m = l.match(/^select "(.*)" in (.+)$/))) return { action: 'select', selector: m[2], value: m[1] };
  if ((m = l.match(/^type "(.*)" into (.+)$/))) return { action: 'fill', selector: m[2], value: m[1] };
  if ((m = l.match(/^expect (.+?) contains "(.*)"$/))) return { action: 'expectText', selector: m[1], value: m[2] };
  if ((m = l.match(/^expect (.+?) shows a result$/))) return { action: 'expectText', selector: m[1], value: '' };
  return null;
}
