import { formatStep } from '../services/pipeline';
import { getAiConfig } from '../services/llm';
import { getStudioServerUrl } from '../providers/studioProvider';
import type { Ceremony, Decision, Feature, FeedbackComment, OnePager, Reference, Stage } from '../types';
import {
  activeFeature,
  activeVersion,
  latestVersion,
  openCriticalDecisions,
  pmActionCount,
  type UiState,
} from './state';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const esc = (text: string | undefined | null): string =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const initials = (name: string): string => name.replace(/^@/, '').slice(0, 2).toUpperCase() || 'U';

const CEREMONY_LABEL: Record<Ceremony, string> = {
  micro: 'Micro change',
  feature: 'Feature',
  major: 'Major initiative',
};

const busyLabel = (s: UiState, key: string, idle: string, working: string): string =>
  s.busy === key ? working : idle;

const disabledIf = (cond: boolean): string => (cond ? 'disabled' : '');

function stepper(f: Feature): string {
  const micro = f.ceremony === 'micro';
  const steps = micro ? ['Idea = Spec', 'Code', 'Approved'] : ['Idea', 'One-pager', 'Specs', 'Code', 'Approved'];
  const map: Record<Stage, number> = micro
    ? { idea: 0, 'one-pager': 0, specs: 0, build: 1, review: 1, approved: 2 }
    : { idea: 0, 'one-pager': 1, specs: 2, build: 3, review: 3, approved: 4 };
  const current = map[f.stage];
  return `<ol class="stepper" aria-label="Process stage">${steps
    .map(
      (label, i) =>
        `<li class="${i < current ? 'step-done' : i === current ? 'step-current' : ''}">${esc(label)}</li>`
    )
    .join('')}</ol>`;
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

function topbar(s: UiState): string {
  const f = activeFeature(s);
  const v = activeVersion(s);
  const live = s.syncStatus === 'rust-server';
  return `
  <header class="topbar">
    <div class="brand">
      <span class="brand-logo" aria-hidden="true">V</span>
      <span>Veeva Product Studio</span>
      <span class="status-dot-badge ${live ? 'status-live' : 'status-fallback'}" title="${
        live ? 'Connected to Studio server (shared database)' : 'Local Studio store (set a server URL in ⚙ to share)'
      }"></span>
      ${s.shareMode ? '<span class="tag tag-green">Shared view</span>' : ''}
    </div>
    ${f && !s.shareMode ? stepper(f) : ''}
    <div class="topbar-controls">
      <select data-bind="feature-select" aria-label="Feature">
        ${s.features
          .map((x) => `<option value="${esc(x.slug)}" ${x.slug === s.activeSlug ? 'selected' : ''}>${esc(x.title)}</option>`)
          .join('')}
      </select>
      ${!s.shareMode ? `<button type="button" class="btn btn-icon" data-action="open-new-feature" title="New idea">+</button>` : ''}
      <select data-bind="version-select" aria-label="Version" ${disabledIf(!f?.versions.length)}>
        ${
          f?.versions.length
            ? f.versions
                .map(
                  (x, i, arr) =>
                    `<option value="${x.version}" ${x.version === s.activeVersion ? 'selected' : ''}>${esc(x.label)}${
                      i === arr.length - 1 ? ' (latest)' : ''
                    }${f.approvedVersion === x.version ? ' ✓' : ''}</option>`
                )
                .join('')
            : '<option>No builds</option>'
        }
      </select>
      <button type="button" class="btn btn-icon" data-action="sync" title="Sync" ${disabledIf(s.busy === 'sync')}>${
        s.busy === 'sync' ? '…' : '↻'
      }</button>
      ${
        s.shareMode
          ? `<button type="button" class="btn btn-sm" data-action="exit-share">Open Studio</button>`
          : `<button type="button" class="btn btn-icon" data-action="open-settings" title="Studio server & AI settings">⚙</button>
             <button type="button" class="btn btn-success btn-sm" data-action="approve" ${disabledIf(!v || s.busy === 'approve')}>${busyLabel(
               s,
               'approve',
               'Approve &amp; Share',
               'Approving...'
             )}</button>`
      }
      ${
        s.user
          ? `<button type="button" class="btn btn-sm btn-user" data-action="sign-out" title="Sign out">${
              s.user.avatarUrl ? `<img src="${esc(s.user.avatarUrl)}" alt="" class="user-avatar" />` : ''
            }@${esc(s.user.login)}</button>`
          : `<button type="button" class="btn btn-sm" data-action="open-auth" title="GitHub is used only for code">Connect GitHub</button>`
      }
    </div>
  </header>`;
}

function approvedBanner(s: UiState, shareUrl: string): string {
  const f = activeFeature(s);
  if (!f || f.approvedVersion !== s.activeVersion) return '';
  return `
  <div class="banner">
    <div class="banner-left">
      <span class="tag tag-green">✓ Approved v${f.approvedVersion}${f.approvedBy ? ` by @${esc(f.approvedBy)}` : ''}</span>
      <code>${esc(shareUrl)}</code>
    </div>
    <div class="banner-actions">
      <a href="${esc(shareUrl)}" target="_blank" rel="noreferrer" class="btn btn-sm">Open</a>
      <button type="button" class="btn btn-sm btn-primary" data-action="copy-share">Copy link</button>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Product panel (PM): idea -> challenges -> one-pager + PM inbox
// ---------------------------------------------------------------------------

function referenceThumb(r: Reference): string {
  const rect = r.rect
    ? `<span class="ref-rect" style="left:${r.rect.x}%;top:${r.rect.y}%;width:${r.rect.w}%;height:${r.rect.h}%"></span>`
    : '';
  const visual = r.imageDataUrl
    ? `<span class="ref-thumb" style="background-image:url('${r.imageDataUrl}')">${rect}</span>`
    : `<span class="ref-thumb ref-thumb-feature">🧩${rect}</span>`;
  return `<div class="ref-chip" title="${esc(
    `${r.label}: ${r.note}${r.elementHints?.length ? ` — ${r.elementHints.join(', ')}` : ''}`
  )}">
    ${visual}
    <span class="ref-text"><strong>${esc(r.label)}</strong> ${esc(r.note || (r.source === 'feature' ? r.featureSlug : r.sourceUrl) || 'region')}</span>
    <button type="button" class="ref-remove" data-action="remove-ref" data-id="${esc(r.id)}" aria-label="Remove ${esc(r.label)}">×</button>
  </div>`;
}

function pmInbox(s: UiState, f: Feature): string {
  if (!pmActionCount(f)) return '';
  const needsPm = (f.specs?.decisions ?? []).filter((d) => d.status === 'needs-pm');
  const latest = latestVersion(f);
  return `
  <div class="subcard inbox-card">
    <div class="subcard-header"><span>Needs your input</span><span class="tag tag-amber">${pmActionCount(f)}</span></div>
    ${needsPm.map((d) => decisionChoices(s, d, 'pm')).join('')}
    ${
      f.specs?.keyUi.status === 'needs-pm'
        ? `<div class="inbox-item">
            <div class="inbox-q">Key UI draft is ready for a quick look.</div>
            <div class="row-actions">
              <button type="button" class="btn btn-sm" data-action="preview-key-ui">View</button>
              <button type="button" class="btn btn-sm btn-primary" data-action="approve-key-ui">Approve key UI</button>
            </div>
          </div>`
        : ''
    }
    ${
      f.stage === 'review' && latest
        ? `<div class="inbox-item">
            <div class="inbox-q">${esc(latest.label)} is built and tested. Try it and approve or comment.</div>
            <div class="row-actions">
              <button type="button" class="btn btn-sm" data-action="view-latest">View ${esc(latest.label)}</button>
              <button type="button" class="btn btn-sm btn-success" data-action="approve">Approve</button>
            </div>
          </div>`
        : ''
    }
  </div>`;
}

function decisionChoices(s: UiState, d: Decision, who: 'pm' | 'creator'): string {
  const chosen = s.decisionChoice[d.id] ?? d.recommended;
  return `
  <div class="inbox-item decision-item" data-decision="${esc(d.id)}">
    <div class="inbox-q">${d.critical ? '<span class="tag tag-red">Critical</span> ' : ''}<strong>${esc(d.title)}</strong> — ${esc(d.question)}</div>
    <div class="options">
      ${d.options
        .map(
          (o, i) => `<label class="option"><input type="radio" name="opt-${who}-${esc(d.id)}" data-bind="decision-choice" data-id="${esc(
            d.id
          )}" value="${i}" ${i === chosen ? 'checked' : ''} /> ${esc(o)}</label>`
        )
        .join('')}
    </div>
    <div class="row-actions">
      <button type="button" class="btn btn-sm btn-primary" data-action="resolve-decision" data-id="${esc(d.id)}">${
        who === 'pm' ? 'Approve choice' : 'Decide'
      }</button>
      ${
        who === 'creator'
          ? `<button type="button" class="btn btn-sm" data-action="ask-pm" data-id="${esc(d.id)}">Ask PM</button>
             <button type="button" class="btn btn-sm" data-action="open-expert" data-target="decision:${esc(d.id)}" data-track="${esc(d.track)}">Ask expert</button>`
          : ''
      }
    </div>
  </div>`;
}

function productPanel(s: UiState, f: Feature): string {
  const op = f.onePager;
  const locked = Boolean(op?.lockedAt);
  const micro = f.ceremony === 'micro';
  const shaped = f.stage !== 'idea';
  const field = (key: keyof OnePager, label: string): string =>
    `<div class="op-field">
      <label for="op-${key}">${label}</label>
      ${
        locked
          ? `<div class="op-value">${esc(op?.[key])}</div>`
          : `<textarea id="op-${key}" rows="2" data-bind="onepager" data-field="${key}">${esc(op?.[key])}</textarea>`
      }
    </div>`;

  return `
  <section class="panel product-panel">
    <div class="panel-header">
      <div class="panel-title-group">
        <span class="panel-title">Product</span>
        ${shaped ? `<span class="tag tag-blue" title="AI-detected size of change">${CEREMONY_LABEL[f.ceremony]}</span>` : ''}
      </div>
      ${
        shaped && !s.shareMode
          ? `<div class="panel-title-group">
              ${f.ceremony !== 'major' ? `<button type="button" class="link-btn" data-action="expand-ceremony" title="Add more process">Expand</button>` : ''}
              ${f.ceremony !== 'micro' ? `<button type="button" class="link-btn" data-action="fast-track" title="Treat as micro change">Fast-track</button>` : ''}
            </div>`
          : ''
      }
    </div>
    <div class="panel-body">
      ${pmInbox(s, f)}

      <div class="idea-block">
        <div class="brief-input-wrap">
          <textarea id="idea-input" class="idea-textarea" data-bind="idea" placeholder="Describe your idea — a tiny tweak, a feature, or a whole app. Mention references like [Ref 1].">${esc(
            f.idea.rawInput
          )}</textarea>
          <button type="button" class="voice-fab ${s.listening ? 'voice-fab-active' : ''}" data-action="voice" title="Dictate">${
            s.listening ? '●' : '🎤'
          }</button>
        </div>
        ${
          f.idea.references.length
            ? `<div class="ref-list">${f.idea.references.map(referenceThumb).join('')}</div>`
            : ''
        }
        <div class="idea-actions">
          <button type="button" class="btn btn-sm" data-action="open-reference" title="Highlight part of an existing feature, a screenshot, or a web page">📎 Reference</button>
          <span class="muted hint">or paste a screenshot (⌘V)</span>
          <span class="spacer"></span>
          <button type="button" class="btn ${shaped ? 'btn-sm' : 'btn-primary btn-sm'}" data-action="shape-idea" ${disabledIf(
            s.busy === 'shape'
          )}>${busyLabel(s, 'shape', shaped ? 'Re-shape' : 'Shape idea →', 'Thinking...')}</button>
        </div>
      </div>

      ${
        !micro && f.idea.challenges.length && shaped
          ? `<div class="subcard">
              <div class="subcard-header"><span>AI challenges</span><span class="muted">${f.idea.challenges.length} questions</span></div>
              <div class="qa-list">
                ${f.idea.challenges
                  .map(
                    (c, i) => `<div class="qa-item">
                      <div class="qa-q"><span class="tag tag-amber">${esc(c.reason)}</span><span>${esc(c.question)}</span></div>
                      <input type="text" class="qa-answer-input" data-bind="challenge" data-index="${i}" placeholder="Your answer..." value="${esc(
                        c.answer
                      )}" ${disabledIf(locked)} />
                    </div>`
                  )
                  .join('')}
              </div>
              ${
                !op
                  ? `<button type="button" class="btn btn-primary btn-sm full" data-action="draft-one-pager" ${disabledIf(
                      s.busy === 'one-pager'
                    )}>${busyLabel(s, 'one-pager', 'Write one-pager →', 'Writing...')}</button>`
                  : ''
              }
            </div>`
          : ''
      }

      ${
        op
          ? micro
            ? `<div class="subcard spec-card">
                <div class="subcard-header"><span>Idea = One-pager = Spec</span><span class="tag tag-green">Fast-track</span></div>
                <div class="op-value">${esc(op.whatItIs)}</div>
              </div>`
            : `<div class="subcard spec-card one-pager">
                <div class="subcard-header">
                  <span>One-pager</span>
                  ${locked ? `<span class="tag tag-green">Locked ✓ handed off</span>` : `<span class="tag">Draft</span>`}
                </div>
                ${field('headline', 'Headline')}
                ${field('whatItIs', 'What it is')}
                ${field('forWhom', 'For whom')}
                ${field('keyBoundary', 'Key boundary')}
                ${field('outOfScope', 'Out of scope')}
                ${field('successMetric', 'Success metric')}
                ${
                  !locked && !s.shareMode
                    ? `<button type="button" class="btn btn-primary btn-sm full" data-action="lock-one-pager" ${disabledIf(
                        s.busy === 'specs'
                      )}>${busyLabel(s, 'specs', 'Lock &amp; hand off to Creator →', 'Breaking into specs...')}</button>`
                    : ''
                }
              </div>`
          : ''
      }
    </div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Creator panel: Specs / Build / Verify
// ---------------------------------------------------------------------------

function specsTab(s: UiState, f: Feature): string {
  const specs = f.specs;
  if (!specs) {
    return `<div class="empty-state-wrap"><div class="empty-state">
      <div class="empty-title">No specs yet</div>
      <p>Specs are generated when the PM locks the one-pager.</p>
    </div></div>`;
  }
  const open = openCriticalDecisions(f);
  const micro = f.ceremony === 'micro';
  const reviews = (target: string): string =>
    f.reviews
      .filter((r) => r.target === target)
      .map(
        (r) => `<span class="review-pill ${r.status === 'signed-off' ? 'tag-green' : 'tag-amber'}">${esc(r.role)}: ${
          r.status === 'signed-off'
            ? `signed off ✓`
            : `pending <button type="button" class="link-btn" data-action="sign-off" data-target="${esc(target)}" data-role="${esc(r.role)}">Sign off</button>`
        }</span>`
      )
      .join('');

  const keyUi = specs.keyUi;
  return `
  <div class="studio-scroll">
    <div class="specs-bar">
      <span class="muted">${specs.tracks.length} spec track${specs.tracks.length === 1 ? '' : 's'} · ${
        open ? `<strong class="text-red">${open} critical decision${open === 1 ? '' : 's'} open</strong>` : 'no blocking decisions'
      }${specs.greenlitBy ? ` · greenlit by @${esc(specs.greenlitBy)}` : ''}</span>
      ${
        micro
          ? `<button type="button" class="btn btn-success btn-sm" data-action="greenlight">Apply to code →</button>`
          : `<button type="button" class="btn btn-success btn-sm" data-action="greenlight" ${disabledIf(open > 0)} title="${
              open ? 'Resolve critical decisions first' : 'Start building'
            }">${specs.greenlitBy ? 'Greenlit ✓ — go to Build' : 'Greenlight build →'}</button>`
      }
    </div>

    ${
      specs.decisions.length
        ? `<div class="section-title">Flagged decisions</div>
           <div class="decision-list">
             ${specs.decisions
               .map((d) =>
                 d.status === 'resolved'
                   ? `<div class="inbox-item resolved"><span class="tag tag-green">Resolved</span> <strong>${esc(d.title)}</strong> — ${esc(
                       d.resolution
                     )}${d.resolvedBy ? ` <span class="muted">(@${esc(d.resolvedBy)})</span>` : ''}</div>`
                   : d.status === 'needs-pm'
                     ? `<div class="inbox-item waiting"><span class="tag tag-amber">Waiting for PM</span> <strong>${esc(d.title)}</strong> — ${esc(
                         d.question
                       )}</div>`
                     : `${decisionChoices(s, d, 'creator')}${reviews(`decision:${d.id}`)}`
               )
               .join('')}
           </div>`
        : ''
    }

    ${
      !micro
        ? `<div class="section-title">Key UI check</div>
           <div class="inbox-item keyui-row">
             <span class="tag ${keyUi.status === 'approved' ? 'tag-green' : keyUi.status === 'needs-pm' ? 'tag-amber' : ''}">${
               keyUi.status === 'approved'
                 ? `Approved${keyUi.approvedBy ? ` by @${esc(keyUi.approvedBy)}` : ''}`
                 : keyUi.status === 'needs-pm'
                   ? 'Waiting for PM'
                   : keyUi.status === 'draft'
                     ? 'Draft ready'
                     : 'Not started'
             }</span>
             <span class="muted">PM sees the key screen early so the final review has no surprises.</span>
             <span class="spacer"></span>
             ${
               keyUi.status !== 'approved'
                 ? `<button type="button" class="btn btn-sm" data-action="generate-key-ui" ${disabledIf(s.busy === 'key-ui')}>${busyLabel(
                     s,
                     'key-ui',
                     keyUi.html ? 'Regenerate' : 'Generate draft',
                     'Drafting...'
                   )}</button>`
                 : ''
             }
             ${keyUi.html ? `<button type="button" class="btn btn-sm" data-action="preview-key-ui">Preview</button>` : ''}
             ${
               keyUi.status === 'draft'
                 ? `<button type="button" class="btn btn-sm btn-primary" data-action="send-key-ui">Send to PM</button>`
                 : ''
             }
           </div>`
        : ''
    }

    <div class="section-title">Specs</div>
    <div class="track-grid ${micro ? 'track-grid-single' : ''}">
      ${specs.tracks
        .map(
          (t, i) => `<div class="track-card">
            <div class="track-head">
              <strong>${esc(t.title)}</strong>
              ${
                t.expertRole
                  ? `<button type="button" class="link-btn" data-action="open-expert" data-target="track:${t.id}" data-track="${t.id}">Expert review</button>`
                  : ''
              }
            </div>
            <textarea data-bind="track" data-index="${i}" rows="${Math.max(3, t.items.length + 1)}">${esc(t.items.join('\n'))}</textarea>
            <div class="review-row">${reviews(`track:${t.id}`)}</div>
          </div>`
        )
        .join('')}
    </div>
  </div>`;
}

function buildTab(s: UiState, f: Feature): string {
  const next = f.versions.reduce((m, v) => Math.max(m, v.version), 0) + 1;
  return `
  <div class="creator-editor">
    <div class="prompt-refine-bar">
      <input data-bind="creator-prompt" type="text" placeholder="Ask AI to build or refine (e.g. make the button red, add a damaged item option)..." value="${esc(
        s.creator.prompt
      )}" />
      <button type="button" class="btn btn-primary btn-sm" data-action="apply-prompt" ${disabledIf(s.busy === 'prompt')}>${busyLabel(
        s,
        'prompt',
        'Apply',
        'Applying...'
      )}</button>
    </div>
    <div class="creator-toolbar">
      <select data-bind="creator-kind" aria-label="Artifact type">
        <option value="static-html" ${s.creator.kind === 'static-html' ? 'selected' : ''}>HTML prototype</option>
        <option value="graphic" ${s.creator.kind === 'graphic' ? 'selected' : ''}>Graphic / mockup</option>
      </select>
      <input data-bind="creator-summary" type="text" class="grow" placeholder="Release note for v${next}..." value="${esc(s.creator.summary)}" />
    </div>
    ${
      s.creator.kind === 'graphic'
        ? `<div class="graphic-upload-box">
            <input data-bind="creator-file" type="file" accept="image/png,image/jpeg,image/svg+xml" />
            ${
              s.creator.imageDataUrl
                ? `<img src="${s.creator.imageDataUrl}" alt="Selected mockup" class="graphic-upload-preview" />`
                : '<span class="muted">Choose a PNG, JPG, or SVG.</span>'
            }
          </div>`
        : `<textarea data-bind="creator-html" class="code-area" aria-label="Prototype HTML" spellcheck="false">${esc(s.creator.html)}</textarea>`
    }
    <button type="button" class="btn btn-primary" data-action="publish" ${disabledIf(s.busy === 'publish')}>${busyLabel(
      s,
      'publish',
      `Publish v${next} → Verify`,
      `Publishing v${next}...`
    )}</button>
  </div>`;
}

function previewSurface(s: UiState, f: Feature): string {
  const v = activeVersion(s);
  const pins = (f.comments ?? []).filter((c) => c.version === s.activeVersion && c.pin);
  if (s.previewKeyUi && f.specs?.keyUi.html) {
    return `<div class="preview-stage">
      <div class="preview-label">Key UI draft</div>
      <iframe id="key-ui-frame" class="preview-iframe" sandbox="allow-scripts allow-forms" title="Key UI draft"></iframe>
    </div>`;
  }
  if (!v) {
    return `<div class="preview-stage"><div class="empty-state">
      <div class="empty-title">Nothing built yet</div>
      <p>Build and publish v1 to try it here.</p>
      ${!s.shareMode ? `<button type="button" class="btn btn-primary" data-action="tab" data-tab="build">Open Build</button>` : ''}
    </div></div>`;
  }
  return `<div class="preview-stage" id="preview-stage">
    ${
      v.kind === 'graphic' && v.imageDataUrl
        ? `<img src="${v.imageDataUrl}" alt="${esc(v.title)}" class="preview-graphic" />`
        : `<iframe id="prototype-frame" class="preview-iframe" sandbox="allow-scripts allow-forms" title="Prototype preview"></iframe>`
    }
    ${s.comment.pinMode ? `<div class="pin-overlay" data-action="place-pin" title="Click to place a comment pin"></div>` : ''}
    ${pins
      .map(
        (c, i) =>
          `<button type="button" class="pin-marker ${s.comment.highlightedId === c.id ? 'pin-marker-active' : ''}" data-action="highlight-pin" data-id="${esc(
            c.id
          )}" style="left:${c.pin!.x}%;top:${c.pin!.y}%" title="@${esc(c.author)}: ${esc(c.body)}">${i + 1}</button>`
      )
      .join('')}
    ${
      s.comment.pin
        ? `<div class="pin-marker pin-marker-pending" style="left:${s.comment.pin.x}%;top:${s.comment.pin.y}%">★</div>`
        : ''
    }
  </div>`;
}

function verifyTab(s: UiState, f: Feature): string {
  const v = activeVersion(s);
  const result = v ? f.e2eResults?.[v.version] : undefined;
  if (s.shareMode) return `<div class="preview-wrapper">${previewSurface(s, f)}</div>`;
  return `
  <div class="preview-wrapper">
    ${previewSurface(s, f)}
    ${
      s.previewKeyUi
        ? `<div class="e2e-bar"><span class="muted">Previewing the key UI draft.</span><button type="button" class="btn btn-sm" data-action="close-key-ui">Back to build</button></div>`
        : v
          ? `<div class="e2e-bar">
              <div class="e2e-summary">
                <span class="e2e-title">Tests</span>
                <span class="muted">${f.tests.length} case${f.tests.length === 1 ? '' : 's'}</span>
                ${
                  result
                    ? `<button type="button" class="tag ${result.passed ? 'tag-green' : 'tag-red'} tag-btn" data-action="toggle-tests">${
                        result.passed ? '✓' : '✗'
                      } ${result.passedCount}/${result.total} passed</button>`
                    : `<button type="button" class="link-btn" data-action="toggle-tests">${s.showTestDetails ? 'Hide' : 'Edit'} tests</button>`
                }
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-sm" data-action="generate-tests">✨ Generate</button>
                <button type="button" class="btn btn-sm btn-primary" data-action="run-tests" ${disabledIf(s.busy === 'tests')}>${busyLabel(
                  s,
                  'tests',
                  '▶ Run',
                  'Running...'
                )}</button>
                ${
                  f.stage === 'build'
                    ? `<button type="button" class="btn btn-sm btn-success" data-action="send-to-pm" title="${
                        result?.passed ? 'Ready for PM approval' : 'Tests have not passed yet'
                      }">Send to PM</button>`
                    : f.stage === 'review'
                      ? '<span class="tag tag-amber">With PM for approval</span>'
                      : ''
                }
              </div>
            </div>
            ${
              s.showTestDetails
                ? `<div class="test-details">
                    ${f.tests
                      .map(
                        (t, i) => `<div class="test-case">
                          <div class="test-head">
                            <strong>${esc(t.name)}</strong>
                            ${(() => {
                              const r = result?.steps.find((x) => x.name === t.name);
                              return r ? `<span class="${r.passed ? 'step-pass' : 'step-fail'}">${r.passed ? '✓' : '✗'} ${esc(r.detail)}</span>` : '';
                            })()}
                          </div>
                          <textarea data-bind="test" data-index="${i}" rows="${t.steps.length + 1}" spellcheck="false">${esc(
                            t.steps.map(formatStep).join('\n')
                          )}</textarea>
                        </div>`
                      )
                      .join('')}
                    ${
                      result
                        ? result.steps
                            .filter((r) => !f.tests.some((t) => t.name === r.name))
                            .map((r) => `<div class="e2e-step"><span class="${r.passed ? 'step-pass' : 'step-fail'}">${r.passed ? '✓' : '✗'}</span> ${esc(r.name)}: <span class="muted">${esc(r.detail)}</span></div>`)
                            .join('')
                        : ''
                    }
                    <div class="muted hint">One step per line: <code>click #id</code>, <code>select "value" in #id</code>, <code>type "text" into #id</code>, <code>expect #id contains "text"</code>, <code>expect h2 visible</code></div>
                  </div>`
                : ''
            }`
          : ''
    }
  </div>`;
}

function creatorPanel(s: UiState, f: Feature): string {
  const tabs: Array<[string, string]> = [
    ['specs', 'Specs'],
    ['build', 'Build'],
    ['verify', 'Verify'],
  ];
  const v = activeVersion(s);
  return `
  <section class="panel creator-panel">
    <div class="panel-header">
      <div class="panel-title-group">
        ${
          s.shareMode
            ? '<span class="panel-title">Prototype</span>'
            : `<span class="panel-title">Creator</span>
               <div class="tab-group" role="tablist">${tabs
                 .map(
                   ([id, label]) =>
                     `<button type="button" role="tab" class="btn btn-sm ${s.tab === id ? 'btn-active' : ''}" data-action="tab" data-tab="${id}">${label}${
                       id === 'specs' && openCriticalDecisions(f) ? ` <span class="count">${openCriticalDecisions(f)}</span>` : ''
                     }</button>`
                 )
                 .join('')}</div>`
        }
        ${v && s.tab === 'verify' && !s.previewKeyUi ? `<span class="tag">${esc(v.label)}</span>` : ''}
      </div>
      ${
        !s.shareMode && s.tab === 'verify' && v && !s.previewKeyUi
          ? `<button type="button" class="btn btn-sm ${s.comment.pinMode ? 'btn-active' : ''}" data-action="toggle-pin">${
              s.comment.pinMode ? 'Click preview...' : '📍 Pin'
            }</button>`
          : ''
      }
    </div>
    ${s.shareMode || s.tab === 'verify' ? verifyTab(s, f) : s.tab === 'build' ? buildTab(s, f) : specsTab(s, f)}
  </section>`;
}

// ---------------------------------------------------------------------------
// Feedback panel
// ---------------------------------------------------------------------------

function commentItem(s: UiState, c: FeedbackComment, pinIndex?: number): string {
  return `<div class="comment-item ${c.isSystem ? 'comment-system' : ''} ${
    s.comment.highlightedId === c.id ? 'comment-highlight' : ''
  }" data-comment-id="${esc(c.id)}">
    <div class="comment-left">
      <span class="avatar-badge">${esc(initials(c.author))}</span>
      <div class="comment-text">
        <span class="comment-meta">@${esc(c.author)}</span>
        ${s.comment.showAll ? `<span class="tag">v${c.version}</span> ` : ''}
        ${c.pin ? `<span class="tag tag-blue">Pin${pinIndex ? ` #${pinIndex}` : ''}</span> ` : ''}
        <span>${esc(c.body)}</span>
      </div>
    </div>
    <span class="comment-date">${esc(c.createdAt.slice(0, 10))}</span>
  </div>`;
}

function feedbackPanel(s: UiState, f: Feature): string {
  const all = f.comments;
  const forVersion = all.filter((c) => c.version === s.activeVersion);
  const shown = s.comment.showAll ? all : forVersion;
  const pins = forVersion.filter((c) => c.pin);
  return `
  <section class="panel feedback-panel">
    <div class="panel-header">
      <div class="panel-title-group">
        <span class="panel-title">Activity &amp; feedback (${shown.length})</span>
        ${
          all.length > forVersion.length
            ? `<button type="button" class="btn btn-sm" data-action="toggle-all-comments">${
                s.comment.showAll ? `v${s.activeVersion} only` : `All (${all.length})`
              }</button>`
            : ''
        }
      </div>
      ${
        s.comment.pin
          ? `<span class="tag tag-amber">📍 Pin attached <button type="button" class="pin-clear-btn" data-action="clear-pin" aria-label="Clear pin">×</button></span>`
          : ''
      }
    </div>
    <div class="feedback-body">
      <div class="comments-list">
        ${
          shown.length
            ? shown
                .map((c) => {
                  const idx = pins.findIndex((p) => p.id === c.id) + 1;
                  return commentItem(s, c, idx > 0 ? idx : undefined);
                })
                .join('')
            : '<div class="muted">No activity yet.</div>'
        }
      </div>
      <form class="feedback-form" data-action="post-comment">
        <input data-bind="comment" type="text" value="${esc(s.comment.text)}" placeholder="Comment on v${s.activeVersion}..." />
        <button type="submit" class="btn btn-primary" ${disabledIf(s.busy === 'comment')}>${busyLabel(s, 'comment', 'Post', 'Posting...')}</button>
      </form>
    </div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function referenceModal(s: UiState): string {
  if (s.modal?.type !== 'reference') return '';
  const m = s.modal;
  const f = activeFeature(s);
  const next = (f?.idea.references.length ?? 0) + 1;
  const source = s.features.find((x) => x.slug === m.featureSlug);
  const rect = m.rect
    ? `<div class="draw-rect" style="left:${m.rect.x}%;top:${m.rect.y}%;width:${m.rect.w}%;height:${m.rect.h}%"></div>`
    : '';
  const serverOn = s.syncStatus === 'rust-server';

  let surface = '';
  if (m.source === 'feature') {
    surface = source?.versions.length
      ? `<div class="draw-surface draw-surface-frame"><iframe id="ref-frame" sandbox="allow-scripts allow-forms" title="Feature to reference"></iframe><div class="draw-overlay" id="draw-overlay"></div>${rect}</div>`
      : '<div class="muted">This feature has no built version yet.</div>';
  } else if (m.imageDataUrl) {
    surface = `<div class="draw-surface"><img src="${m.imageDataUrl}" alt="Reference" /><div class="draw-overlay" id="draw-overlay"></div>${rect}</div>`;
  } else if (m.source === 'screenshot') {
    surface = `<label class="drop-zone">
      <strong>Paste a screenshot (⌘V)</strong>
      <span class="muted">or choose an image file</span>
      <input type="file" accept="image/*" data-bind="ref-file" />
    </label>`;
  } else {
    surface = `<div class="url-row">
      <input type="url" data-bind="ref-url" value="${esc(m.url)}" placeholder="https://www.google.com" />
      <button type="button" class="btn btn-primary btn-sm" data-action="capture-url" ${disabledIf(!serverOn || s.busy === 'snapshot')}>${busyLabel(
        s,
        'snapshot',
        'Capture page',
        'Capturing...'
      )}</button>
    </div>
    <p class="muted hint">${
      serverOn
        ? 'The Studio server opens the page in a headless browser and returns a screenshot you can highlight.'
        : 'Page capture needs the Studio server (⚙). Without it: take a screenshot and paste it with ⌘V.'
    }</p>`;
  }

  return `
  <div class="modal-backdrop" data-action="backdrop">
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="ref-title">
      <h3 id="ref-title">Add reference (Ref ${next})</h3>
      <div class="tab-group ref-tabs">
        <button type="button" class="btn btn-sm ${m.source === 'feature' ? 'btn-active' : ''}" data-action="ref-source" data-source="feature">Existing feature</button>
        <button type="button" class="btn btn-sm ${m.source === 'screenshot' ? 'btn-active' : ''}" data-action="ref-source" data-source="screenshot">Screenshot</button>
        <button type="button" class="btn btn-sm ${m.source === 'url' ? 'btn-active' : ''}" data-action="ref-source" data-source="url">Web page</button>
      </div>
      ${
        m.source === 'feature'
          ? `<div class="creator-toolbar">
              <select data-bind="ref-feature" aria-label="Feature">${s.features
                .map((x) => `<option value="${esc(x.slug)}" ${x.slug === m.featureSlug ? 'selected' : ''}>${esc(x.title)}</option>`)
                .join('')}</select>
              <select data-bind="ref-version" aria-label="Version">${(source?.versions ?? [])
                .map((v) => `<option value="${v.version}" ${v.version === m.version ? 'selected' : ''}>${esc(v.label)}</option>`)
                .join('')}</select>
            </div>`
          : ''
      }
      ${surface}
      <p class="muted hint">${m.rect ? 'Region selected. Drag again to change it.' : 'Drag a box around the part you mean (optional).'}</p>
      <input type="text" data-bind="ref-note" value="${esc(m.note)}" placeholder="What should AI look at? e.g. the search bar" class="full" />
      <div class="modal-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="button" class="btn btn-primary" data-action="attach-ref" ${disabledIf(
          (m.source !== 'feature' && !m.imageDataUrl) || (m.source === 'feature' && !source?.versions.length)
        )}>Attach as Ref ${next}</button>
      </div>
    </div>
  </div>`;
}

function modals(s: UiState): string {
  const m = s.modal;
  if (!m) return '';
  if (m.type === 'reference') return referenceModal(s);
  const ai = getAiConfig();
  const wrap = (title: string, body: string, actions: string): string => `
  <div class="modal-backdrop" data-action="backdrop">
    <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h3>${esc(title)}</h3>
      ${body}
      <div class="modal-actions"><button type="button" class="btn" data-action="close-modal">Cancel</button>${actions}</div>
    </div>
  </div>`;

  if (m.type === 'auth') {
    return wrap(
      'Connect GitHub (code only)',
      `<p>GitHub stores <strong>only code</strong> (prototype versions). Paste a fine-grained token with <strong>Contents: Read &amp; Write</strong> on <code>veeva-product-studio</code>. <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create token ↗</a></p>
       <input id="github-token-input" type="password" placeholder="github_pat_..." class="full" />
       ${m.error ? `<div class="form-error">${esc(m.error)}</div>` : ''}`,
      `<button type="button" class="btn btn-primary" data-action="submit-auth" ${disabledIf(s.busy === 'auth')}>${busyLabel(s, 'auth', 'Connect', 'Connecting...')}</button>`
    );
  }
  if (m.type === 'settings') {
    return wrap(
      'Studio & AI settings',
      `<div class="field-group"><label for="server-url">Studio server URL (Rust backend)</label>
         <input id="server-url" type="url" value="${esc(getStudioServerUrl())}" placeholder="http://localhost:8080" class="full" /></div>
       <div class="field-group"><label for="ai-provider">AI provider</label>
         <select id="ai-provider" class="full">
           <option value="builtin" ${ai.provider === 'builtin' ? 'selected' : ''}>Built-in demo engine</option>
           <option value="gemini" ${ai.provider === 'gemini' ? 'selected' : ''}>Google Gemini</option>
           <option value="openai" ${ai.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
         </select></div>
       <div class="field-group"><label for="ai-key">API key (stored in this browser only)</label>
         <input id="ai-key" type="password" value="${esc(ai.apiKey)}" class="full" /></div>
       <div class="field-group"><label for="ai-model">Model (optional)</label>
         <input id="ai-model" type="text" value="${esc(ai.model)}" placeholder="gemini-2.5-flash" class="full" /></div>`,
      `<button type="button" class="btn btn-primary" data-action="save-settings">Save &amp; sync</button>`
    );
  }
  if (m.type === 'new-feature') {
    return wrap(
      'New idea',
      `<input id="new-feature-title" type="text" placeholder="Short name, e.g. Search bar redesign" class="full" />`,
      `<button type="button" class="btn btn-primary" data-action="create-feature" ${disabledIf(s.busy === 'create')}>Create</button>`
    );
  }
  return wrap(
    'Ask an expert',
    `<p>Only pull in an expert for critical items. Target: <code>${esc(m.target)}</code></p>
     <div class="field-group"><label for="expert-role">Role</label>
       <select id="expert-role" class="full">
         ${(['Designer', 'System Architect', 'Data PM', 'Security'] as const)
           .map((r) => `<option ${r === m.role ? 'selected' : ''}>${r}</option>`)
           .join('')}
       </select></div>
     <div class="field-group"><label for="expert-assignee">GitHub @handle (optional)</label>
       <input id="expert-assignee" type="text" placeholder="@teammate" class="full" /></div>
     <div class="field-group"><label for="expert-note">What should they check?</label>
       <textarea id="expert-note" rows="3" class="full" placeholder="e.g. Is SQLite fine for v1 load?"></textarea></div>`,
    `<button type="button" class="btn btn-primary" data-action="submit-expert" ${disabledIf(s.busy === 'expert')}>Request review</button>`
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function renderApp(s: UiState, shareUrl: string): string {
  const f = activeFeature(s);
  if (!f) return `${topbar(s)}<main class="workspace-grid"><div class="muted">Loading…</div></main>`;
  return `
    ${topbar(s)}
    ${approvedBanner(s, shareUrl)}
    <main class="workspace-grid">
      ${productPanel(s, f)}
      ${creatorPanel(s, f)}
      ${feedbackPanel(s, f)}
    </main>
    ${modals(s)}
    ${s.toast ? `<div class="status-toast" role="status">${esc(s.toast)}</div>` : ''}
  `;
}
