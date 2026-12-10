import { SAMPLE_V2_TEMPLATE_HTML } from '../sampleData';
import { getStudioServerUrl, saveStudioServerUrl } from '../providers/studioProvider';
import type { WorkspaceProvider } from '../providers/workspaceProvider';
import {
  generateClarifications,
  getAiConfig,
  refinePrototypeWithPrompt,
  saveAiConfig,
  synthesizeSpecAndPlan,
  type AiConfig,
} from '../services/aiAssistant';
import { runInBrowserE2E } from '../services/e2eRunner';
import type {
  ArtifactKind,
  AuthUser,
  BriefScope,
  BriefState,
  Feature,
  FeedbackComment,
  ImplementationPlan,
  PinPoint,
  PrototypeVersion,
  SpecialistRole,
} from '../types';

type StudioTab = 'plan' | 'build' | 'preview';

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const SCOPE_LABELS: Record<BriefScope, string> = {
  improvement: 'Improvement',
  feature: 'Feature',
  'full-app': 'Full App',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getInitials(name: string): string {
  const clean = name.replace(/^@/, '').trim();
  return clean.slice(0, 2).toUpperCase() || 'U';
}

export class StudioApp {
  private root: HTMLElement;
  private provider: WorkspaceProvider;
  private user: AuthUser | null = null;
  private features: Feature[] = [];
  private activeSlug = '';
  private activeVersionNum = 1;
  private studioTab: StudioTab = 'preview';
  private pinMode = false;
  private pendingPin: PinPoint | undefined;
  private showAllComments = false;
  private highlightedCommentId: string | null = null;
  private showE2EDetails = false;
  private shareMode = false;

  // Modals
  private showAuthModal = false;
  private authModalError = '';
  private showNewFeatureModal = false;
  private showSpecialistModal = false;
  private showAiModal = false;

  // Drafts preserved across renders
  private draftBrief: BriefState = { scope: 'feature', rawInput: '', clarifications: [] };
  private draftPlan: ImplementationPlan = {
    architecture: '',
    dataModel: '',
    uiFlow: '',
    testStrategy: '',
  };
  private briefDirty = false;
  private creatorKind: ArtifactKind = 'static-html';
  private creatorHtml = '';
  private creatorImageDataUrl = '';
  private creatorSummary = '';
  private aiRefinePrompt = '';
  private draftComment = '';

  // Voice capture
  private isListening = false;
  private recognition: SpeechRecognitionInstance | null = null;

  // Async & toast state
  private busyAction: string | null = null;
  private toastMessage = '';
  private toastTimer: number | undefined;
  private escapeBound = false;

  constructor(root: HTMLElement, provider: WorkspaceProvider) {
    this.root = root;
    this.provider = provider;
  }

  async init(): Promise<void> {
    if (!this.escapeBound) {
      this.escapeBound = true;
      window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (
          this.showAuthModal ||
          this.showNewFeatureModal ||
          this.showSpecialistModal ||
          this.showAiModal ||
          this.pinMode
        ) {
          this.showAuthModal = false;
          this.authModalError = '';
          this.showNewFeatureModal = false;
          this.showSpecialistModal = false;
          this.showAiModal = false;
          this.pinMode = false;
          this.render();
        }
      });
    }

    const params = new URLSearchParams(window.location.search);
    const requestedFeature = params.get('feature');
    const requestedVersion = params.get('v');
    this.shareMode = params.get('mode') === 'share';

    this.user = await this.provider.getCurrentUser();
    this.features = await this.provider.listFeatures();

    const matched = requestedFeature
      ? this.features.find((f) => f.slug === requestedFeature)
      : this.features[0];
    const active = matched ?? this.features[0];

    if (active) {
      this.activeSlug = active.slug;
      const latest = active.versions[active.versions.length - 1]?.version ?? 1;
      const parsedV = requestedVersion ? Number(requestedVersion) : latest;
      this.activeVersionNum = active.versions.some((v) => v.version === parsedV) ? parsedV : latest;
      this.syncDraftsFromFeature();
    }

    this.render();
  }

  private getActiveFeature(): Feature | undefined {
    return this.features.find((f) => f.slug === this.activeSlug);
  }

  private getActiveVersion(): PrototypeVersion | undefined {
    const feature = this.getActiveFeature();
    return feature?.versions.find((v) => v.version === this.activeVersionNum);
  }

  private syncDraftsFromFeature(): void {
    const feature = this.getActiveFeature();
    const v = this.getActiveVersion();
    this.draftBrief = feature
      ? structuredClone(feature.brief)
      : { scope: 'feature', rawInput: '', clarifications: [] };
    this.draftPlan = feature?.plan
      ? structuredClone(feature.plan)
      : { architecture: '', dataModel: '', uiFlow: '', testStrategy: '' };
    this.briefDirty = false;
    this.creatorKind = v?.kind ?? 'static-html';
    this.creatorHtml = v?.htmlContent ?? (feature?.versions.length ? SAMPLE_V2_TEMPLATE_HTML : '');
    this.creatorImageDataUrl = v?.imageDataUrl ?? '';
    this.creatorSummary = '';
  }

  private syncUrlParams(): void {
    if (!this.activeSlug) return;
    const url = new URL(window.location.href);
    url.searchParams.set('feature', this.activeSlug);
    url.searchParams.set('v', String(this.activeVersionNum));
    if (this.shareMode) {
      url.searchParams.set('mode', 'share');
    } else {
      url.searchParams.delete('mode');
    }
    window.history.replaceState({}, '', url.toString());
  }

  private showToast(msg: string): void {
    this.toastMessage = msg;
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastMessage = '';
      this.render();
    }, 3200);
    this.render();
  }

  private getShareUrl(featureSlug: string, version: number): string {
    const url = new URL(window.location.href);
    url.searchParams.set('feature', featureSlug);
    url.searchParams.set('v', String(version));
    url.searchParams.set('mode', 'share');
    return url.toString();
  }

  private handleAuthError(err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'AUTH_REQUIRED') {
      this.authModalError = '';
      this.showAuthModal = true;
      this.render();
      return;
    }
    this.showToast(msg);
  }

  private async refreshFromProvider(): Promise<void> {
    this.busyAction = 'sync';
    this.render();
    try {
      this.features = await this.provider.listFeatures();
      const active = this.getActiveFeature() ?? this.features[0];
      if (active) {
        this.activeSlug = active.slug;
        if (!active.versions.some((v) => v.version === this.activeVersionNum)) {
          this.activeVersionNum = active.versions[active.versions.length - 1]?.version ?? 1;
        }
        if (!this.briefDirty) {
          this.syncDraftsFromFeature();
        }
      }
      const status = this.provider.getSyncStatus();
      this.busyAction = null;
      this.showToast(
        status === 'rust-server'
          ? 'Synced with Studio Rust server.'
          : 'Synced local store & GitHub code.'
      );
    } finally {
      this.busyAction = null;
      this.render();
    }
  }

  private toggleVoiceCapture(): void {
    if (this.isListening && this.recognition) {
      this.recognition.stop();
      this.isListening = false;
      this.render();
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      this.showToast('Voice capture requires Chrome, Edge, or Safari SpeechRecognition.');
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = 'en-US';

    rec.onresult = (ev) => {
      const chunks: string[] = [];
      for (let i = 0; i < ev.results.length; i++) {
        chunks.push(ev.results[i][0].transcript);
      }
      const spoken = chunks.join(' ').trim();
      if (spoken) {
        this.draftBrief.rawInput = this.draftBrief.rawInput
          ? `${this.draftBrief.rawInput.trim()} ${spoken}`
          : spoken;
        this.briefDirty = true;
      }
      this.isListening = false;
      this.showToast('Voice note added.');
    };

    rec.onerror = (ev) => {
      this.isListening = false;
      this.showToast(`Voice capture error: ${ev.error}`);
    };

    rec.onend = () => {
      this.isListening = false;
      this.render();
    };

    this.recognition = rec;
    this.isListening = true;
    this.render();
    rec.start();
  }

  private renderCommentItem(c: FeedbackComment, pinIndex?: number): string {
    const isHighlighted = this.highlightedCommentId === c.id;
    const isSystem = Boolean(c.isSystem);
    return `<div class="comment-item ${isSystem ? 'comment-system' : ''} ${
      isHighlighted ? 'comment-highlight' : ''
    }" data-comment-id="${escapeHtml(c.id)}">
      <div class="comment-left">
        <span class="avatar-badge">${escapeHtml(getInitials(c.author))}</span>
        <div class="comment-text">
          <span class="comment-meta">@${escapeHtml(c.author)}</span>
          ${this.showAllComments ? `<span class="tag">v${c.version}</span> ` : ''}
          ${
            c.pin
              ? `<span class="tag tag-blue">${pinIndex ? `#${pinIndex} ` : ''}Pin ${c.pin.x.toFixed(
                  0
                )}%,${c.pin.y.toFixed(0)}%</span> `
              : ''
          }
          <span>${escapeHtml(c.body)}</span>
        </div>
      </div>
      <span class="comment-date">${escapeHtml(c.createdAt.slice(0, 10))}</span>
    </div>`;
  }

  private render(): void {
    const feature = this.getActiveFeature();
    const version = this.getActiveVersion();
    const allComments = feature?.comments ?? [];
    const commentsForVersion = allComments.filter((c) => c.version === this.activeVersionNum);
    const displayedComments = this.showAllComments ? allComments : commentsForVersion;
    const pinnedComments = commentsForVersion.filter((c) => c.pin);
    const hasVersion = Boolean(version);
    const syncStatus = this.provider.getSyncStatus();
    const aiCfg = getAiConfig();
    const e2eResult = feature?.e2eResults?.[this.activeVersionNum];

    this.root.className = this.shareMode ? 'share-only' : '';

    const shareUrl = feature ? this.getShareUrl(feature.slug, this.activeVersionNum) : '';
    const isApprovedVersion = Boolean(
      feature && version && feature.approvedVersion === this.activeVersionNum
    );
    const nextVersionNumber =
      (feature?.versions.reduce((m, v) => Math.max(m, v.version), 0) ?? 0) + 1;

    const planReviews = (feature?.reviews ?? []).filter((r) => r.target === 'plan');

    this.root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          <span class="brand-logo" aria-hidden="true">V</span>
          <span>Veeva Product Studio</span>
          <span class="status-dot-badge ${syncStatus === 'rust-server' ? 'status-live' : 'status-fallback'}" title="${
            syncStatus === 'rust-server'
              ? 'Connected to Veeva Product Studio Rust server'
              : 'Using built-in local Studio Store (configure server URL in ⚙)'
          }"></span>
          ${this.shareMode ? '<span class="tag tag-green">Shared</span>' : ''}
        </div>

        <div class="topbar-controls">
          <select id="feature-select" aria-label="Feature">
            ${this.features
              .map(
                (f) =>
                  `<option value="${escapeHtml(f.slug)}" ${f.slug === this.activeSlug ? 'selected' : ''}>${escapeHtml(f.title)}</option>`
              )
              .join('')}
          </select>

          ${
            !this.shareMode
              ? `<button type="button" id="new-feature-btn" class="btn btn-icon" title="New feature">+</button>`
              : ''
          }

          <select id="version-select" aria-label="Version" ${!hasVersion ? 'disabled' : ''}>
            ${
              hasVersion
                ? (feature?.versions ?? [])
                    .map((v, idx, arr) => {
                      const isLatest = idx === arr.length - 1;
                      const isApproved = feature?.approvedVersion === v.version;
                      return `<option value="${v.version}" ${
                        v.version === this.activeVersionNum ? 'selected' : ''
                      }>${escapeHtml(v.label)}${isLatest ? ' (Latest)' : ''}${
                        isApproved ? ' ✓' : ''
                      }</option>`;
                    })
                    .join('')
                : '<option value="1">No builds</option>'
            }
          </select>

          <button type="button" id="sync-btn" class="btn btn-icon" title="Sync Studio & Code" ${
            this.busyAction === 'sync' ? 'disabled' : ''
          }>${this.busyAction === 'sync' ? '…' : '↻'}</button>

          ${
            !this.shareMode
              ? `<button type="button" id="ai-settings-btn" class="btn btn-icon" title="Studio Server & AI Settings">⚙</button>
                 <button type="button" id="approve-btn" class="btn btn-success btn-sm" ${
                   !hasVersion || this.busyAction === 'approve' ? 'disabled' : ''
                 }>${this.busyAction === 'approve' ? 'Approving...' : 'Approve &amp; Share'}</button>`
              : `<button type="button" id="exit-share-btn" class="btn btn-sm">Open Studio</button>`
          }

          ${
            this.user
              ? `<button type="button" id="signout-btn" class="btn btn-sm btn-user" title="Sign out">
                  ${
                    this.user.avatarUrl
                      ? `<img src="${escapeHtml(this.user.avatarUrl)}" alt="" class="user-avatar" />`
                      : ''
                  }
                  <span>@${escapeHtml(this.user.login)}</span>
                </button>`
              : `<button type="button" id="signin-btn" class="btn btn-primary btn-sm">Sign in</button>`
          }
        </div>
      </header>

      ${
        isApprovedVersion && feature
          ? `<div class="banner">
              <div class="banner-left">
                <span class="tag tag-green">✓ Approved ${escapeHtml(version?.label ?? '')}</span>
                <code>${escapeHtml(shareUrl)}</code>
              </div>
              <div class="banner-actions">
                <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noreferrer" class="btn btn-sm">Open</a>
                <button type="button" id="copy-share-btn" class="btn btn-sm btn-primary">Copy Link</button>
              </div>
            </div>`
          : ''
      }

      <main class="workspace-grid">
        <section class="panel brief-panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">Brief</span>
              ${this.briefDirty ? '<span class="tag tag-amber">Unsaved</span>' : ''}
            </div>
            <div class="panel-title-group">
              ${
                this.briefDirty
                  ? `<button type="button" id="save-brief-btn" class="btn btn-sm" ${
                      this.busyAction === 'save-brief' ? 'disabled' : ''
                    }>${this.busyAction === 'save-brief' ? 'Saving...' : 'Save'}</button>`
                  : ''
              }
              <span class="tag">${syncStatus === 'rust-server' ? 'Studio DB' : 'Local Store'}</span>
            </div>
          </div>

          <div class="panel-body">
            <div class="brief-input-wrap">
              <textarea id="raw-brief-input" class="raw-brief-textarea" placeholder="Write or dictate what you want to build — a small tweak, a feature, or an entire app...">${escapeHtml(
                this.draftBrief.rawInput
              )}</textarea>
              <button type="button" id="voice-btn" class="voice-fab ${
                this.isListening ? 'voice-fab-active' : ''
              }" title="Dictate brief with voice">${this.isListening ? '●' : '🎤'}</button>
            </div>

            <button type="button" id="clarify-btn" class="btn btn-primary" style="width:100%;" ${
              this.busyAction === 'clarify' ? 'disabled' : ''
            }>${this.busyAction === 'clarify' ? 'Analyzing...' : 'Clarify with AI'}</button>

            ${
              this.draftBrief.clarifications.length > 0
                ? `<div class="subcard">
                    <div class="subcard-header">
                      <span>Clarifications</span>
                      <span class="tag">${escapeHtml(SCOPE_LABELS[this.draftBrief.scope])}</span>
                    </div>
                    <div class="qa-list">
                      ${this.draftBrief.clarifications
                        .map(
                          (q, idx) => `<div class="qa-item">
                            <div class="qa-q">
                              <span class="tag tag-amber">${escapeHtml(q.reason)}</span>
                              <span>${escapeHtml(q.question)}</span>
                            </div>
                            <input type="text" class="qa-answer-input" data-qa-idx="${idx}" placeholder="Your answer..." value="${escapeHtml(
                              q.answer
                            )}" />
                          </div>`
                        )
                        .join('')}
                    </div>
                    <button type="button" id="lock-spec-btn" class="btn btn-primary btn-sm" style="width:100%;margin-top:8px;" ${
                      this.busyAction === 'lock-spec' ? 'disabled' : ''
                    }>${
                      this.busyAction === 'lock-spec'
                        ? 'Locking Spec...'
                        : 'Lock Requirements &amp; Draft Plan →'
                    }</button>
                  </div>`
                : ''
            }

            ${
              this.draftBrief.spec
                ? `<div class="subcard spec-card">
                    <div class="subcard-header">
                      <span>Requirements</span>
                      <div class="panel-title-group">
                        <span class="tag">${escapeHtml(SCOPE_LABELS[this.draftBrief.scope])}</span>
                        <span class="tag tag-green">Locked ✓</span>
                      </div>
                    </div>
                    <div class="spec-block">${escapeHtml(this.draftBrief.spec.customerAndGoal)}</div>
                    <ul class="spec-list">
                      ${this.draftBrief.spec.capabilities
                        .map((c) => `<li>${escapeHtml(c)}</li>`)
                        .join('')}
                      ${this.draftBrief.spec.edgeCases
                        .map((e) => `<li class="muted">${escapeHtml(e)}</li>`)
                        .join('')}
                    </ul>
                  </div>`
                : ''
            }
          </div>
        </section>

        <section class="panel preview-panel">
          <div class="panel-header">
            <div class="panel-title-group">
              ${
                !this.shareMode
                  ? `<div class="tab-group">
                      <button type="button" id="tab-plan-btn" class="btn btn-sm ${
                        this.studioTab === 'plan' ? 'btn-active' : ''
                      }">Plan</button>
                      <button type="button" id="tab-build-btn" class="btn btn-sm ${
                        this.studioTab === 'build' ? 'btn-active' : ''
                      }">Build</button>
                      <button type="button" id="tab-preview-btn" class="btn btn-sm ${
                        this.studioTab === 'preview' ? 'btn-active' : ''
                      }">Preview</button>
                    </div>`
                  : '<span class="panel-title">Prototype</span>'
              }
              ${version ? `<span class="tag">${escapeHtml(version.label)}</span>` : ''}
              ${
                this.draftPlan.greenlitBy && this.studioTab === 'plan'
                  ? `<span class="tag tag-green">Greenlit ✓</span>`
                  : ''
              }
            </div>
            ${
              !this.shareMode && this.studioTab === 'preview' && hasVersion
                ? `<button type="button" id="pin-mode-btn" class="btn btn-sm ${
                    this.pinMode ? 'btn-active' : ''
                  }">${this.pinMode ? 'Click preview...' : '📍 Pin'}</button>`
                : ''
            }
          </div>

          ${
            this.studioTab === 'plan' && !this.shareMode
              ? `<div class="studio-scroll">
                  <div class="plan-header-bar">
                    <span class="muted" style="font-size:12px;">AI plan — invite experts to review critical parts, then greenlight.</span>
                    <div class="tab-group">
                      <button type="button" id="call-plan-expert-btn" class="btn btn-sm">Call Expert</button>
                      <button type="button" id="greenlight-btn" class="btn btn-success btn-sm" ${
                        this.busyAction === 'greenlight' ? 'disabled' : ''
                      }>${
                        this.busyAction === 'greenlight'
                          ? 'Greenlighting...'
                          : this.draftPlan.greenlitBy
                            ? 'Greenlit ✓'
                            : 'Greenlight →'
                      }</button>
                    </div>
                  </div>

                  <div class="plan-grid">
                    <div class="field-group">
                      <label for="plan-arch">Architecture &amp; APIs</label>
                      <textarea id="plan-arch">${escapeHtml(this.draftPlan.architecture)}</textarea>
                    </div>
                    <div class="field-group">
                      <label for="plan-data">Data &amp; Events</label>
                      <textarea id="plan-data">${escapeHtml(this.draftPlan.dataModel)}</textarea>
                    </div>
                    <div class="field-group">
                      <label for="plan-ui">UI Flow</label>
                      <textarea id="plan-ui">${escapeHtml(this.draftPlan.uiFlow)}</textarea>
                    </div>
                    <div class="field-group">
                      <label for="plan-test">E2E Tests</label>
                      <textarea id="plan-test">${escapeHtml(this.draftPlan.testStrategy)}</textarea>
                    </div>
                  </div>

                  ${
                    planReviews.length > 0
                      ? `<div class="reviews-section">
                          <div class="reviews-heading">Expert Reviews</div>
                          <div class="reviews-list">
                            ${planReviews
                              .map(
                                (r) => `<div class="review-card">
                                  <div>
                                    <strong>${escapeHtml(r.role)}</strong>${
                                      r.assignee ? ` <span class="muted">(@${escapeHtml(r.assignee)})</span>` : ''
                                    }
                                    <div class="review-note">${escapeHtml(r.note)}</div>
                                  </div>
                                  ${
                                    r.status === 'signed-off'
                                      ? `<span class="tag tag-green">Signed off ✓</span>`
                                      : `<button type="button" class="btn btn-sm signoff-btn" data-target="plan" data-role="${escapeHtml(r.role)}">Sign off</button>`
                                  }
                                </div>`
                              )
                              .join('')}
                          </div>
                        </div>`
                      : ''
                  }
                </div>`
              : this.studioTab === 'build' && !this.shareMode
                ? `<div class="creator-editor">
                    <div class="prompt-refine-bar">
                      <input id="ai-prompt-input" type="text" placeholder="Prompt AI to refine or generate (e.g., Add Damaged item & live total)..." value="${escapeHtml(
                        this.aiRefinePrompt
                      )}" />
                      <button type="button" id="ai-refine-btn" class="btn btn-primary btn-sm" ${
                        this.busyAction === 'refine' ? 'disabled' : ''
                      }>${this.busyAction === 'refine' ? 'Applying...' : 'Apply'}</button>
                    </div>

                    <div class="creator-toolbar">
                      <select id="creator-kind" aria-label="Artifact type">
                        <option value="static-html" ${
                          this.creatorKind === 'static-html' ? 'selected' : ''
                        }>HTML Prototype</option>
                        <option value="graphic" ${
                          this.creatorKind === 'graphic' ? 'selected' : ''
                        }>Graphic / Mockup</option>
                      </select>
                      <input id="creator-summary" type="text" style="flex:1;" placeholder="Release note for v${nextVersionNumber}..." value="${escapeHtml(
                        this.creatorSummary
                      )}" />
                    </div>

                    ${
                      this.creatorKind === 'graphic'
                        ? `<div class="graphic-upload-box">
                            <input id="creator-file" type="file" accept="image/png,image/jpeg,image/svg+xml" />
                            ${
                              this.creatorImageDataUrl
                                ? `<img src="${this.creatorImageDataUrl}" alt="Selected mockup preview" class="graphic-upload-preview" />`
                                : `<span class="muted">Choose a PNG, JPG, or SVG graphic.</span>`
                            }
                          </div>`
                        : `<textarea id="creator-html" aria-label="Prototype HTML" spellcheck="false">${escapeHtml(
                            this.creatorHtml
                          )}</textarea>`
                    }
                    <button type="button" id="publish-version-btn" class="btn btn-primary" ${
                      this.busyAction === 'publish' ? 'disabled' : ''
                    }>${
                      this.busyAction === 'publish'
                        ? `Publishing v${nextVersionNumber}...`
                        : `Publish v${nextVersionNumber}`
                    }</button>
                  </div>`
                : `<div class="preview-wrapper">
                    <div class="preview-stage" id="preview-stage">
                      ${
                        !hasVersion
                          ? `<div class="empty-state">
                              <div class="empty-title">No prototype published yet</div>
                              <p>Generate or write <strong>v1</strong> in the Build tab.</p>
                              ${
                                !this.shareMode
                                  ? `<button type="button" id="empty-to-build-btn" class="btn btn-primary">Open Build</button>`
                                  : ''
                              }
                            </div>`
                          : version?.kind === 'graphic' && version.imageDataUrl
                            ? `<img src="${version.imageDataUrl}" alt="${escapeHtml(version.title)}" class="preview-graphic" />`
                            : `<iframe id="prototype-frame" class="preview-iframe" sandbox="allow-scripts allow-forms" title="Prototype Preview"></iframe>`
                      }
                      ${
                        this.pinMode
                          ? `<div id="pin-overlay" class="pin-overlay" title="Click anywhere to place comment pin"></div>`
                          : ''
                      }
                      ${pinnedComments
                        .map(
                          (c, idx) =>
                            `<button type="button" class="pin-marker ${
                              this.highlightedCommentId === c.id ? 'pin-marker-active' : ''
                            }" data-pin-comment-id="${escapeHtml(c.id)}" style="left:${
                              c.pin!.x
                            }%;top:${c.pin!.y}%;" title="@${escapeHtml(c.author)}: ${escapeHtml(
                              c.body
                            )}">${idx + 1}</button>`
                        )
                        .join('')}
                      ${
                        this.pendingPin
                          ? `<div class="pin-marker pin-marker-pending" style="left:${this.pendingPin.x}%;top:${this.pendingPin.y}%;" title="Pending comment pin">★</div>`
                          : ''
                      }
                    </div>

                    ${
                      hasVersion && !this.shareMode
                        ? `<div class="e2e-bar">
                            <div class="e2e-summary">
                              <span class="e2e-title">E2E</span>
                              ${
                                e2eResult
                                  ? `<button type="button" id="toggle-e2e-details-btn" class="tag ${
                                      e2eResult.passed ? 'tag-green' : 'tag-amber'
                                    }" style="border:0;cursor:pointer;">${
                                      e2eResult.passed
                                        ? `✓ ${e2eResult.passedCount}/${e2eResult.total} Passed`
                                        : `✗ ${e2eResult.passedCount}/${e2eResult.total} Failed`
                                    }</button>`
                                  : `<span class="muted" style="font-size:12px;">Not verified</span>`
                              }
                            </div>
                            <button type="button" id="run-e2e-btn" class="btn btn-sm" ${
                              this.busyAction === 'e2e' ? 'disabled' : ''
                            }>${this.busyAction === 'e2e' ? 'Running...' : '▶ Run E2E'}</button>
                          </div>
                          ${
                            this.showE2EDetails && e2eResult
                              ? `<div class="e2e-details">
                                  ${e2eResult.steps
                                    .map(
                                      (s) => `<div class="e2e-step">
                                        <span class="${s.passed ? 'step-pass' : 'step-fail'}">${
                                          s.passed ? '✓' : '✗'
                                        }</span>
                                        <strong>${escapeHtml(s.name)}:</strong>
                                        <span class="muted">${escapeHtml(s.detail)}</span>
                                      </div>`
                                    )
                                    .join('')}
                                </div>`
                              : ''
                          }`
                        : ''
                    }
                  </div>`
          }
        </section>

        <section class="panel feedback-panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">Feedback (${displayedComments.length})</span>
              ${
                allComments.length > commentsForVersion.length
                  ? `<button type="button" id="toggle-comments-scope-btn" class="btn btn-sm">
                      ${
                        this.showAllComments
                          ? `${escapeHtml(version?.label ?? 'v1')} only`
                          : `All (${allComments.length})`
                      }
                    </button>`
                  : ''
              }
            </div>
            ${
              this.pendingPin
                ? `<span class="tag tag-amber">📍 Pin (${this.pendingPin.x.toFixed(
                    0
                  )}%, ${this.pendingPin.y.toFixed(
                    0
                  )}%) <button type="button" id="clear-pin-btn" class="pin-clear-btn" aria-label="Clear pin">×</button></span>`
                : ''
            }
          </div>
          <div class="feedback-body">
            <div class="comments-list" id="comments-list">
              ${
                displayedComments.length === 0
                  ? `<div class="muted" style="font-size:13px;">No comments yet.</div>`
                  : displayedComments
                      .map((c) => {
                        const pinIdx = c.pin
                          ? pinnedComments.findIndex((p) => p.id === c.id) + 1
                          : undefined;
                        return this.renderCommentItem(c, pinIdx && pinIdx > 0 ? pinIdx : undefined);
                      })
                      .join('')
              }
            </div>
            <form id="comment-form" class="feedback-form">
              <input id="comment-input" type="text" value="${escapeHtml(
                this.draftComment
              )}" placeholder="Comment on ${escapeHtml(version?.label ?? 'v1')}..." />
              <button type="submit" class="btn btn-primary" ${
                this.busyAction === 'comment' ? 'disabled' : ''
              }>${this.busyAction === 'comment' ? 'Posting...' : 'Post'}</button>
            </form>
          </div>
        </section>
      </main>

      ${
        this.showAuthModal
          ? `<div class="modal-backdrop" data-modal-backdrop="auth">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
                <h3 id="auth-modal-title">Sign in with GitHub</h3>
                <p>GitHub holds <strong>only code</strong>. Paste a fine-grained token with <strong>Contents (Read &amp; Write)</strong> on <code>veeva-product-studio</code> to commit prototype code. <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create token ↗</a></p>
                <input id="github-token-input" type="password" placeholder="github_pat_..." style="width:100%;margin-bottom:8px;" />
                ${this.authModalError ? `<div class="form-error">${escapeHtml(this.authModalError)}</div>` : ''}
                <div class="modal-actions">
                  <button type="button" id="close-auth-btn" class="btn">Cancel</button>
                  <button type="button" id="submit-auth-btn" class="btn btn-primary" ${
                    this.busyAction === 'signin' ? 'disabled' : ''
                  }>${this.busyAction === 'signin' ? 'Connecting...' : 'Connect'}</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showAiModal
          ? `<div class="modal-backdrop" data-modal-backdrop="ai">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="ai-modal-title">
                <h3 id="ai-modal-title">Studio &amp; AI Settings</h3>
                <p>Connect your Rust Studio server for multi-computer sync, and optionally configure an LLM key.</p>
                <div class="field-group">
                  <label for="studio-server-url-input">Studio Server URL (Rust Backend, optional)</label>
                  <input id="studio-server-url-input" type="url" value="${escapeHtml(getStudioServerUrl())}" placeholder="http://localhost:8080" style="width:100%;" />
                </div>
                <div class="field-group">
                  <label for="ai-provider-select">AI Provider</label>
                  <select id="ai-provider-select" style="width:100%;">
                    <option value="builtin" ${aiCfg.provider === 'builtin' ? 'selected' : ''}>Built-in Demo Mode</option>
                    <option value="gemini" ${aiCfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
                    <option value="openai" ${aiCfg.provider === 'openai' ? 'selected' : ''}>OpenAI API</option>
                  </select>
                </div>
                <div class="field-group">
                  <label for="ai-key-input">AI API Key (optional)</label>
                  <input id="ai-key-input" type="password" value="${escapeHtml(aiCfg.apiKey)}" placeholder="AIza... or sk-..." style="width:100%;" />
                </div>
                <div class="field-group">
                  <label for="ai-model-input">Model (optional)</label>
                  <input id="ai-model-input" type="text" value="${escapeHtml(aiCfg.model)}" placeholder="gemini-2.5-flash or gpt-4o-mini" style="width:100%;" />
                </div>
                <div class="modal-actions">
                  <button type="button" id="close-ai-btn" class="btn">Cancel</button>
                  <button type="button" id="save-ai-btn" class="btn btn-primary">Save &amp; Sync</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showNewFeatureModal
          ? `<div class="modal-backdrop" data-modal-backdrop="new-feature">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="new-feature-title-h">
                <h3 id="new-feature-title-h">New Initiative</h3>
                <p>Start a new brief in Veeva Product Studio.</p>
                <input id="new-feature-title" type="text" placeholder="Title (e.g., Customer Loyalty Portal)" style="width:100%;margin-bottom:12px;" />
                <div class="modal-actions">
                  <button type="button" id="close-new-feature-btn" class="btn">Cancel</button>
                  <button type="button" id="create-feature-btn" class="btn btn-primary" ${
                    this.busyAction === 'create-feature' ? 'disabled' : ''
                  }>${this.busyAction === 'create-feature' ? 'Creating...' : 'Create'}</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showSpecialistModal
          ? `<div class="modal-backdrop" data-modal-backdrop="specialist">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="specialist-title-h">
                <h3 id="specialist-title-h">Call Expert</h3>
                <p>Invite a specialist to review the implementation plan.</p>
                <div class="field-group">
                  <label for="specialist-role">Role</label>
                  <select id="specialist-role" style="width:100%;">
                    <option value="Data PM">Data PM</option>
                    <option value="System Architect">System Architect</option>
                    <option value="Designer">Designer</option>
                    <option value="Security">Security</option>
                  </select>
                </div>
                <div class="field-group">
                  <label for="specialist-assignee">GitHub @handle (optional)</label>
                  <input id="specialist-assignee" type="text" placeholder="@teammate" style="width:100%;" />
                </div>
                <div class="field-group">
                  <label for="specialist-note">What should they review?</label>
                  <textarea id="specialist-note" placeholder="e.g., Verify refund idempotency & tracking events"></textarea>
                </div>
                <div class="modal-actions">
                  <button type="button" id="close-specialist-btn" class="btn">Cancel</button>
                  <button type="button" id="submit-specialist-btn" class="btn btn-primary" ${
                    this.busyAction === 'specialist' ? 'disabled' : ''
                  }>${this.busyAction === 'specialist' ? 'Sending...' : 'Request Review'}</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${this.toastMessage ? `<div class="status-toast" role="status">${escapeHtml(this.toastMessage)}</div>` : ''}
    `;

    const iframe = document.getElementById('prototype-frame') as HTMLIFrameElement | null;
    if (iframe && version?.kind === 'static-html') {
      iframe.srcdoc = version.htmlContent ?? '';
    }

    if (this.highlightedCommentId) {
      const target = document.querySelector(
        `[data-comment-id="${CSS.escape(this.highlightedCommentId)}"]`
      );
      target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    this.bindEvents();
  }

  private bindEvents(): void {
    document.getElementById('feature-select')?.addEventListener('change', (e) => {
      this.activeSlug = (e.target as HTMLSelectElement).value;
      const feature = this.getActiveFeature();
      this.activeVersionNum = feature?.versions[feature.versions.length - 1]?.version ?? 1;
      this.pendingPin = undefined;
      this.highlightedCommentId = null;
      this.syncDraftsFromFeature();
      this.syncUrlParams();
      this.render();
    });

    document.getElementById('version-select')?.addEventListener('change', (e) => {
      this.activeVersionNum = Number((e.target as HTMLSelectElement).value);
      this.pendingPin = undefined;
      this.highlightedCommentId = null;
      this.creatorKind = this.getActiveVersion()?.kind ?? 'static-html';
      this.creatorHtml = this.getActiveVersion()?.htmlContent ?? SAMPLE_V2_TEMPLATE_HTML;
      this.creatorImageDataUrl = this.getActiveVersion()?.imageDataUrl ?? '';
      this.syncUrlParams();
      this.render();
    });

    document.getElementById('sync-btn')?.addEventListener('click', () => {
      void this.refreshFromProvider();
    });

    document.getElementById('raw-brief-input')?.addEventListener('input', (e) => {
      this.draftBrief.rawInput = (e.target as HTMLTextAreaElement).value;
      this.briefDirty = true;
    });

    document.getElementById('voice-btn')?.addEventListener('click', () => {
      this.toggleVoiceCapture();
    });

    document.querySelectorAll<HTMLInputElement>('.qa-answer-input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.qaIdx);
        if (this.draftBrief.clarifications[idx]) {
          this.draftBrief.clarifications[idx].answer = inp.value;
          this.briefDirty = true;
        }
      });
    });

    document.getElementById('clarify-btn')?.addEventListener('click', async () => {
      if (!this.draftBrief.rawInput.trim()) {
        this.showToast('Write or dictate a brief first.');
        return;
      }
      this.busyAction = 'clarify';
      this.render();
      try {
        const result = await generateClarifications(this.draftBrief.rawInput);
        this.draftBrief.scope = result.scope;
        this.draftBrief.clarifications = result.questions;
        this.briefDirty = true;
        this.busyAction = null;
        this.showToast(`Detected ${SCOPE_LABELS[result.scope]} — answer below to lock spec.`);
      } catch (err) {
        this.busyAction = null;
        this.showToast(err instanceof Error ? err.message : 'Clarification failed');
      }
    });

    document.getElementById('lock-spec-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      this.busyAction = 'lock-spec';
      this.render();
      try {
        const { spec, plan } = await synthesizeSpecAndPlan(feature.title, this.draftBrief);
        this.draftBrief.spec = spec;
        this.draftPlan = plan;
        feature.brief = structuredClone(this.draftBrief);
        feature.plan = structuredClone(plan);
        this.studioTab = 'plan';

        await this.provider.saveBriefAndPlan(
          feature.slug,
          feature.title,
          this.draftBrief,
          this.draftPlan
        );
        this.briefDirty = false;
        this.busyAction = null;
        this.showToast('Spec locked & Plan saved.');
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    document.getElementById('save-brief-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      this.busyAction = 'save-brief';
      this.render();
      try {
        await this.provider.saveBriefAndPlan(
          feature.slug,
          feature.title,
          this.draftBrief,
          this.draftPlan
        );
        this.briefDirty = false;
        this.busyAction = null;
        this.showToast('Brief saved.');
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    // Studio tabs
    document.getElementById('tab-plan-btn')?.addEventListener('click', () => {
      this.studioTab = 'plan';
      this.pinMode = false;
      this.render();
    });
    document.getElementById('tab-build-btn')?.addEventListener('click', () => {
      this.studioTab = 'build';
      this.pinMode = false;
      this.render();
    });
    document.getElementById('tab-preview-btn')?.addEventListener('click', () => {
      this.studioTab = 'preview';
      this.render();
    });
    document.getElementById('empty-to-build-btn')?.addEventListener('click', () => {
      this.studioTab = 'build';
      this.render();
    });

    // Plan inputs
    document.getElementById('plan-arch')?.addEventListener('input', (e) => {
      this.draftPlan.architecture = (e.target as HTMLTextAreaElement).value;
    });
    document.getElementById('plan-data')?.addEventListener('input', (e) => {
      this.draftPlan.dataModel = (e.target as HTMLTextAreaElement).value;
    });
    document.getElementById('plan-ui')?.addEventListener('input', (e) => {
      this.draftPlan.uiFlow = (e.target as HTMLTextAreaElement).value;
    });
    document.getElementById('plan-test')?.addEventListener('input', (e) => {
      this.draftPlan.testStrategy = (e.target as HTMLTextAreaElement).value;
    });

    document.getElementById('greenlight-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      this.busyAction = 'greenlight';
      this.render();
      try {
        await this.provider.saveBriefAndPlan(
          feature.slug,
          feature.title,
          this.draftBrief,
          this.draftPlan
        );
        const updated = await this.provider.greenlightPlan(feature.slug);
        this.draftPlan = structuredClone(updated.plan ?? this.draftPlan);
        this.studioTab = 'build';
        this.busyAction = null;
        this.showToast('Plan greenlit!');
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    // Build & Prompts
    document.getElementById('ai-prompt-input')?.addEventListener('input', (e) => {
      this.aiRefinePrompt = (e.target as HTMLInputElement).value;
    });

    document.getElementById('ai-refine-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      const prompt = this.aiRefinePrompt.trim() || 'Build initial v1 prototype from spec';
      this.busyAction = 'refine';
      this.render();
      try {
        const res = await refinePrototypeWithPrompt(
          feature.title,
          this.draftBrief,
          this.creatorHtml,
          prompt
        );
        this.creatorKind = 'static-html';
        this.creatorHtml = res.html;
        this.creatorSummary = res.summary;
        this.aiRefinePrompt = '';
        this.busyAction = null;
        this.showToast('Updated prototype HTML.');
      } catch (err) {
        this.busyAction = null;
        this.showToast(err instanceof Error ? err.message : 'Prompt failed');
      }
    });

    document.getElementById('creator-kind')?.addEventListener('change', (e) => {
      this.creatorKind = (e.target as HTMLSelectElement).value as ArtifactKind;
      this.render();
    });
    document.getElementById('creator-summary')?.addEventListener('input', (e) => {
      this.creatorSummary = (e.target as HTMLInputElement).value;
    });
    document.getElementById('creator-html')?.addEventListener('input', (e) => {
      this.creatorHtml = (e.target as HTMLTextAreaElement).value;
    });
    document.getElementById('creator-file')?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        this.creatorImageDataUrl = String(reader.result ?? '');
        this.render();
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('publish-version-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      if (this.creatorKind === 'graphic' && !this.creatorImageDataUrl) {
        this.showToast('Select a PNG, JPG, or SVG graphic first.');
        return;
      }
      if (this.creatorKind === 'static-html' && !this.creatorHtml.trim()) {
        this.showToast('Enter or generate HTML before publishing.');
        return;
      }
      this.busyAction = 'publish';
      this.render();
      try {
        const published = await this.provider.publishVersion({
          featureSlug: feature.slug,
          kind: this.creatorKind,
          title: `${feature.title} update`,
          summary: this.creatorSummary || 'Published new version',
          htmlContent: this.creatorKind === 'static-html' ? this.creatorHtml : undefined,
          imageDataUrl: this.creatorKind === 'graphic' ? this.creatorImageDataUrl : undefined,
        });
        this.activeVersionNum = published.version;
        this.studioTab = 'preview';
        this.creatorSummary = '';
        this.syncUrlParams();
        this.busyAction = null;
        this.showToast(`Published ${published.label}!`);
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    // E2E Test Runner
    document.getElementById('run-e2e-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      const version = this.getActiveVersion();
      if (!feature || !version) return;
      this.busyAction = 'e2e';
      this.render();
      try {
        const result = await runInBrowserE2E(version, this.user?.login ?? 'local-verifier');
        await this.provider.recordE2EResult(feature.slug, result);
        this.showE2EDetails = true;
        this.busyAction = null;
        this.showToast(
          result.passed
            ? `E2E Passed (${result.passedCount}/${result.total})!`
            : `E2E failed (${result.passedCount}/${result.total}).`
        );
      } catch (err) {
        this.busyAction = null;
        this.showToast(err instanceof Error ? err.message : 'E2E run failed');
      }
    });

    document.getElementById('toggle-e2e-details-btn')?.addEventListener('click', () => {
      this.showE2EDetails = !this.showE2EDetails;
      this.render();
    });

    // Pins & Comments
    document.getElementById('pin-mode-btn')?.addEventListener('click', () => {
      this.pinMode = !this.pinMode;
      this.render();
    });

    document.getElementById('pin-overlay')?.addEventListener('click', (e) => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      this.pendingPin = { x, y };
      this.pinMode = false;
      this.render();
      (document.getElementById('comment-input') as HTMLInputElement | null)?.focus();
    });

    document.querySelectorAll<HTMLElement>('[data-pin-comment-id]').forEach((pinEl) => {
      pinEl.addEventListener('click', () => {
        const id = pinEl.dataset.pinCommentId ?? null;
        this.highlightedCommentId = this.highlightedCommentId === id ? null : id;
        this.render();
      });
    });

    document.getElementById('clear-pin-btn')?.addEventListener('click', () => {
      this.pendingPin = undefined;
      this.render();
    });

    document.getElementById('toggle-comments-scope-btn')?.addEventListener('click', () => {
      this.showAllComments = !this.showAllComments;
      this.render();
    });

    document.getElementById('comment-input')?.addEventListener('input', (e) => {
      this.draftComment = (e.target as HTMLInputElement).value;
    });

    document.getElementById('comment-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const feature = this.getActiveFeature();
      const text = this.draftComment.trim();
      if (!feature || !text) return;
      this.busyAction = 'comment';
      this.render();
      try {
        await this.provider.addComment(feature.slug, this.activeVersionNum, text, this.pendingPin);
        this.pendingPin = undefined;
        this.draftComment = '';
        this.busyAction = null;
        this.showToast('Comment posted.');
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    // Specialists
    document.getElementById('call-plan-expert-btn')?.addEventListener('click', () => {
      this.showSpecialistModal = true;
      this.render();
    });
    document.getElementById('close-specialist-btn')?.addEventListener('click', () => {
      this.showSpecialistModal = false;
      this.render();
    });

    document.getElementById('submit-specialist-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      const role = (document.getElementById('specialist-role') as HTMLSelectElement)
        .value as SpecialistRole;
      const assignee = (document.getElementById('specialist-assignee') as HTMLInputElement).value;
      const note = (document.getElementById('specialist-note') as HTMLTextAreaElement).value.trim();
      if (!note) {
        this.showToast('Describe what the expert should review.');
        return;
      }
      this.busyAction = 'specialist';
      this.render();
      try {
        await this.provider.requestSpecialistReview(
          feature.slug,
          'plan',
          this.activeVersionNum,
          role,
          note,
          assignee
        );
        this.showSpecialistModal = false;
        this.busyAction = null;
        this.showToast(`Invited ${role}.`);
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    document.querySelectorAll<HTMLElement>('.signoff-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const feature = this.getActiveFeature();
        const role = btn.dataset.role as SpecialistRole | undefined;
        if (!feature || !role) return;
        try {
          await this.provider.signOffReview(feature.slug, 'plan', this.activeVersionNum, role);
          this.showToast(`${role} signed off.`);
        } catch (err) {
          this.handleAuthError(err);
        }
      });
    });

    // Approve & Share
    document.getElementById('approve-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      this.busyAction = 'approve';
      this.render();
      try {
        await this.provider.approveVersion(feature.slug, this.activeVersionNum);
        this.busyAction = null;
        this.showToast(`Approved v${this.activeVersionNum}!`);
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    document.getElementById('copy-share-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      const url = this.getShareUrl(feature.slug, this.activeVersionNum);
      await navigator.clipboard?.writeText(url).catch(() => {});
      this.showToast('Link copied!');
    });

    document.getElementById('exit-share-btn')?.addEventListener('click', () => {
      this.shareMode = false;
      this.syncUrlParams();
      this.render();
    });

    // Auth modal
    document.getElementById('signin-btn')?.addEventListener('click', () => {
      this.authModalError = '';
      this.showAuthModal = true;
      this.render();
      (document.getElementById('github-token-input') as HTMLInputElement | null)?.focus();
    });
    document.getElementById('signout-btn')?.addEventListener('click', () => {
      this.provider.signOut();
      this.user = null;
      this.showToast('Signed out.');
    });
    document.getElementById('close-auth-btn')?.addEventListener('click', () => {
      this.showAuthModal = false;
      this.authModalError = '';
      this.render();
    });

    const submitAuth = async (): Promise<void> => {
      const input = document.getElementById('github-token-input') as HTMLInputElement | null;
      const token = input?.value ?? '';
      this.busyAction = 'signin';
      this.authModalError = '';
      this.render();
      try {
        this.user = await this.provider.signInWithToken(token);
        this.showAuthModal = false;
        this.features = await this.provider.listFeatures();
        this.syncDraftsFromFeature();
        this.busyAction = null;
        this.showToast(`Signed in as @${this.user.login}`);
      } catch (err) {
        this.authModalError = err instanceof Error ? err.message : 'Sign-in failed';
        this.busyAction = null;
        this.render();
      }
    };
    document.getElementById('submit-auth-btn')?.addEventListener('click', () => {
      void submitAuth();
    });
    document.getElementById('github-token-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void submitAuth();
      }
    });

    // AI Settings modal
    document.getElementById('ai-settings-btn')?.addEventListener('click', () => {
      this.showAiModal = true;
      this.render();
    });
    document.getElementById('close-ai-btn')?.addEventListener('click', () => {
      this.showAiModal = false;
      this.render();
    });
    document.getElementById('save-ai-btn')?.addEventListener('click', () => {
      const serverUrl = (document.getElementById('studio-server-url-input') as HTMLInputElement).value;
      const provider = (document.getElementById('ai-provider-select') as HTMLSelectElement)
        .value as AiConfig['provider'];
      const apiKey = (document.getElementById('ai-key-input') as HTMLInputElement).value;
      const model = (document.getElementById('ai-model-input') as HTMLInputElement).value;
      saveStudioServerUrl(serverUrl);
      saveAiConfig({ provider, apiKey, model });
      this.showAiModal = false;
      void this.refreshFromProvider();
    });

    // New feature modal
    document.getElementById('new-feature-btn')?.addEventListener('click', () => {
      this.showNewFeatureModal = true;
      this.render();
      (document.getElementById('new-feature-title') as HTMLInputElement | null)?.focus();
    });
    document.getElementById('close-new-feature-btn')?.addEventListener('click', () => {
      this.showNewFeatureModal = false;
      this.render();
    });

    document.getElementById('create-feature-btn')?.addEventListener('click', async () => {
      const titleInput = document.getElementById('new-feature-title') as HTMLInputElement | null;
      const title = titleInput?.value.trim() || 'Untitled Initiative';
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'feature';
      this.busyAction = 'create-feature';
      this.render();
      try {
        const emptyBrief: BriefState = { scope: 'feature', rawInput: '', clarifications: [] };
        const created = await this.provider.saveBriefAndPlan(slug, title, emptyBrief);
        this.features = await this.provider.listFeatures();
        this.activeSlug = created.slug;
        this.activeVersionNum = 1;
        this.showNewFeatureModal = false;
        this.studioTab = 'plan';
        this.syncDraftsFromFeature();
        this.syncUrlParams();
        this.busyAction = null;
        this.showToast(`Created "${title}".`);
      } catch (err) {
        this.busyAction = null;
        this.handleAuthError(err);
      }
    });

    document.querySelectorAll<HTMLElement>('[data-modal-backdrop]').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target !== backdrop) return;
        this.showAuthModal = false;
        this.authModalError = '';
        this.showNewFeatureModal = false;
        this.showSpecialistModal = false;
        this.showAiModal = false;
        this.render();
      });
    });
  }
}
