import { SAMPLE_V2_TEMPLATE_HTML } from '../sampleData';
import type { WorkspaceProvider } from '../providers/workspaceProvider';
import type {
  ArtifactKind,
  AuthUser,
  Brief,
  Feature,
  FeedbackComment,
  PinPoint,
  PrototypeVersion,
  SpecialistRole,
} from '../types';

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
  private previewTab: 'preview' | 'creator' = 'preview';
  private pinMode = false;
  private pendingPin: PinPoint | undefined;
  private showAllComments = false;
  private highlightedCommentId: string | null = null;
  private shareMode = false;
  private showAuthModal = false;
  private authModalError = '';
  private showNewFeatureModal = false;
  private showSpecialistModal = false;
  private creatorKind: ArtifactKind = 'static-html';
  private creatorHtml = '';
  private creatorImageDataUrl = '';
  private creatorSummary = '';
  private draftBrief: Brief = { who: '', problem: '', capability: '' };
  private briefDirty = false;
  private draftComment = '';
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
        if (this.showAuthModal || this.showNewFeatureModal || this.showSpecialistModal || this.pinMode) {
          this.showAuthModal = false;
          this.authModalError = '';
          this.showNewFeatureModal = false;
          this.showSpecialistModal = false;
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
      ? { ...feature.brief }
      : { who: '', problem: '', capability: '' };
    this.briefDirty = false;
    this.creatorKind = v?.kind ?? 'static-html';
    this.creatorHtml = v?.htmlContent ?? SAMPLE_V2_TEMPLATE_HTML;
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
    }, 3400);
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

  private async refreshFromProvider(silent = false): Promise<void> {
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
          this.draftBrief = { ...active.brief };
        }
      }
      if (!silent) {
        const status = this.provider.getSyncStatus();
        this.busyAction = null;
        this.showToast(
          status === 'live' ? 'Synced with GitHub.' : 'Using offline sample (GitHub unavailable).'
        );
        return;
      }
    } finally {
      this.busyAction = null;
      this.render();
    }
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
              ? `<span class="tag tag-blue">${pinIndex ? `#${pinIndex} • ` : ''}Pin ${c.pin.x.toFixed(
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

    this.root.className = this.shareMode ? 'share-only' : '';

    const shareUrl = feature ? this.getShareUrl(feature.slug, this.activeVersionNum) : '';
    const isApprovedVersion = Boolean(
      feature && version && feature.approvedVersion === this.activeVersionNum
    );
    const nextVersionNumber =
      (feature?.versions.reduce((m, v) => Math.max(m, v.version), 0) ?? 0) + 1;

    this.root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          <span class="brand-logo" aria-hidden="true">V</span>
          <span>Veeva Product Studio</span>
          <span class="status-pill ${syncStatus === 'live' ? 'status-live' : 'status-fallback'}" title="${
            syncStatus === 'live' ? 'Connected to GitHub repository' : 'Showing bundled offline sample'
          }">
            <span class="status-dot"></span>${syncStatus === 'live' ? 'GitHub Live' : 'Offline Sample'}
          </span>
          ${this.shareMode ? '<span class="tag tag-green">Shared View</span>' : ''}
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
              ? `<button type="button" id="new-feature-btn" class="btn btn-sm">+ New</button>`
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
                        isApproved ? ' ✓ Approved' : ''
                      }</option>`;
                    })
                    .join('')
                : '<option value="1">No versions yet</option>'
            }
          </select>

          <button type="button" id="sync-btn" class="btn btn-sm" title="Refresh from GitHub" ${
            this.busyAction === 'sync' ? 'disabled' : ''
          }>${this.busyAction === 'sync' ? 'Syncing...' : '↻ Sync'}</button>

          ${
            !this.shareMode
              ? `<button type="button" id="call-specialist-btn" class="btn btn-sm" ${
                  !hasVersion ? 'disabled' : ''
                }>Call Specialist</button>
                 <button type="button" id="approve-btn" class="btn btn-success btn-sm" ${
                   !hasVersion || this.busyAction === 'approve' ? 'disabled' : ''
                 }>${this.busyAction === 'approve' ? 'Approving...' : 'Approve &amp; Share'}</button>`
              : `<button type="button" id="exit-share-btn" class="btn btn-sm">Open Workspace</button>`
          }

          ${
            this.user
              ? `<button type="button" id="signout-btn" class="btn btn-sm btn-user">
                  ${
                    this.user.avatarUrl
                      ? `<img src="${escapeHtml(this.user.avatarUrl)}" alt="" class="user-avatar" />`
                      : ''
                  }
                  <span>@${escapeHtml(this.user.login)}</span>
                </button>`
              : `<button type="button" id="signin-btn" class="btn btn-primary btn-sm">Sign in with GitHub</button>`
          }
        </div>
      </header>

      ${
        isApprovedVersion && feature
          ? `<div class="banner">
              <div class="banner-left">
                <span class="tag tag-green">✓ Approved ${escapeHtml(version?.label ?? '')}</span>
                <span>${feature.approvedBy ? `by @${escapeHtml(feature.approvedBy)} — ` : ''}Shareable link: <code>${escapeHtml(shareUrl)}</code></span>
              </div>
              <div class="banner-actions">
                <a href="${escapeHtml(shareUrl)}" target="_blank" rel="noreferrer" class="btn btn-sm">Open Share View</a>
                <button type="button" id="copy-share-btn" class="btn btn-sm btn-primary">Copy Link</button>
              </div>
            </div>`
          : ''
      }

      <main class="workspace-grid">
        <section class="panel brief-panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">PM Brief</span>
              ${this.briefDirty ? '<span class="tag tag-amber">Unsaved</span>' : ''}
            </div>
            ${
              feature?.issueNumber
                ? `<a href="${escapeHtml(feature.issueUrl ?? '#')}" target="_blank" rel="noreferrer" class="tag tag-blue">Issue #${feature.issueNumber} ↗</a>`
                : `<span class="tag">Sample Draft</span>`
            }
          </div>
          <div class="panel-body">
            <div class="field-group">
              <label for="brief-who">1. Who is the customer?</label>
              <textarea id="brief-who" placeholder="Describe the target user...">${escapeHtml(this.draftBrief.who)}</textarea>
            </div>
            <div class="field-group">
              <label for="brief-problem">2. What problem do they have?</label>
              <textarea id="brief-problem" placeholder="What friction or pain point exists today?">${escapeHtml(this.draftBrief.problem)}</textarea>
            </div>
            <div class="field-group">
              <label for="brief-capability">3. What should they be able to do?</label>
              <textarea id="brief-capability" placeholder="What is the core outcome?">${escapeHtml(this.draftBrief.capability)}</textarea>
            </div>
            <button type="button" id="save-brief-btn" class="btn ${
              this.briefDirty ? 'btn-primary' : ''
            }" style="width:100%" ${this.busyAction === 'save-brief' ? 'disabled' : ''}>
              ${
                this.busyAction === 'save-brief'
                  ? 'Saving to GitHub...'
                  : this.briefDirty
                    ? 'Save Brief Changes to GitHub Issue'
                    : 'Save Brief to GitHub Issue'
              }
            </button>

            ${
              (feature?.reviews ?? []).filter((r) => r.version === this.activeVersionNum).length > 0
                ? `<div class="reviews-section">
                    <div class="reviews-heading">Specialist Reviews (${escapeHtml(version?.label ?? 'v1')})</div>
                    <div class="reviews-list">
                      ${(feature?.reviews ?? [])
                        .filter((r) => r.version === this.activeVersionNum)
                        .map(
                          (r) => `<div class="review-card">
                            <div>
                              <strong>${escapeHtml(r.role)}</strong>${r.assignee ? ` <span class="muted">(@${escapeHtml(r.assignee)})</span>` : ''}
                              <div class="review-note">${escapeHtml(r.note)}</div>
                            </div>
                            ${
                              r.status === 'signed-off'
                                ? `<span class="tag tag-green">Signed off ✓</span>`
                                : `<button type="button" class="btn btn-sm signoff-btn" data-role="${escapeHtml(r.role)}">Sign off</button>`
                            }
                          </div>`
                        )
                        .join('')}
                    </div>
                  </div>`
                : ''
            }
          </div>
        </section>

        <section class="panel preview-panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">Prototype</span>
              ${version ? `<span class="tag tag-blue">${escapeHtml(version.kind)}</span>` : ''}
              ${version ? `<span class="tag">${escapeHtml(version.label)}</span>` : ''}
              ${version?.summary ? `<span class="version-summary" title="${escapeHtml(version.summary)}">${escapeHtml(version.summary)}</span>` : ''}
            </div>
            ${
              !this.shareMode
                ? `<div class="tab-group">
                    ${
                      this.previewTab === 'preview' && hasVersion
                        ? `<button type="button" id="pin-mode-btn" class="btn btn-sm ${this.pinMode ? 'btn-active' : ''}">${
                            this.pinMode ? 'Click preview to drop pin...' : '📍 Drop Pin'
                          }</button>`
                        : ''
                    }
                    <button type="button" id="tab-preview-btn" class="btn btn-sm ${this.previewTab === 'preview' ? 'btn-active' : ''}">Preview</button>
                    <button type="button" id="tab-creator-btn" class="btn btn-sm ${this.previewTab === 'creator' ? 'btn-active' : ''}">Creator Update</button>
                  </div>`
                : ''
            }
          </div>

          ${
            this.previewTab === 'preview' || this.shareMode
              ? `<div class="preview-stage" id="preview-stage">
                  ${
                    !hasVersion
                      ? `<div class="empty-state">
                          <div class="empty-title">No prototype published yet</div>
                          <p>Use the PM brief on the left to build and publish <strong>v1</strong>.</p>
                          ${
                            !this.shareMode
                              ? `<button type="button" id="empty-to-creator-btn" class="btn btn-primary">Create v1 Prototype</button>`
                              : ''
                          }
                        </div>`
                      : version?.kind === 'graphic' && version.imageDataUrl
                        ? `<img src="${version.imageDataUrl}" alt="${escapeHtml(version.title)}" class="preview-graphic" />`
                        : `<iframe id="prototype-frame" class="preview-iframe" sandbox="allow-scripts allow-forms" title="Prototype Preview"></iframe>`
                  }
                  ${this.pinMode ? `<div id="pin-overlay" class="pin-overlay" title="Click anywhere to place comment pin"></div>` : ''}
                  ${pinnedComments
                    .map(
                      (c, idx) =>
                        `<button type="button" class="pin-marker ${
                          this.highlightedCommentId === c.id ? 'pin-marker-active' : ''
                        }" data-pin-comment-id="${escapeHtml(c.id)}" style="left:${c.pin!.x}%;top:${c.pin!.y}%;" title="@${escapeHtml(c.author)}: ${escapeHtml(c.body)}">${idx + 1}</button>`
                    )
                    .join('')}
                  ${
                    this.pendingPin
                      ? `<div class="pin-marker pin-marker-pending" style="left:${this.pendingPin.x}%;top:${this.pendingPin.y}%;" title="Pending comment pin">★</div>`
                      : ''
                  }
                </div>`
              : `<div class="creator-editor">
                  <div class="creator-toolbar">
                    <div class="creator-toolbar-left">
                      <label for="creator-kind">Artifact Type:</label>
                      <select id="creator-kind">
                        <option value="static-html" ${this.creatorKind === 'static-html' ? 'selected' : ''}>Static HTML Prototype</option>
                        <option value="graphic" ${this.creatorKind === 'graphic' ? 'selected' : ''}>Graphic / Mockup Image</option>
                      </select>
                    </div>
                    ${
                      this.activeSlug === 'quick-refund'
                        ? `<button type="button" id="load-v2-sample-btn" class="btn btn-sm">Load v2 Sample Fix</button>`
                        : ''
                    }
                  </div>
                  <input id="creator-summary" type="text" placeholder="What changed in this version? (e.g., Added Damaged item option)" value="${escapeHtml(this.creatorSummary)}" />
                  ${
                    this.creatorKind === 'graphic'
                      ? `<div class="graphic-upload-box">
                          <input id="creator-file" type="file" accept="image/png,image/jpeg,image/svg+xml" />
                          ${
                            this.creatorImageDataUrl
                              ? `<img src="${this.creatorImageDataUrl}" alt="Selected mockup preview" class="graphic-upload-preview" />`
                              : `<span class="muted">Choose a PNG, JPG, or SVG mockup to preview and publish.</span>`
                          }
                        </div>`
                      : `<textarea id="creator-html" aria-label="Prototype HTML" spellcheck="false">${escapeHtml(this.creatorHtml)}</textarea>`
                  }
                  <button type="button" id="publish-version-btn" class="btn btn-primary" ${
                    this.busyAction === 'publish' ? 'disabled' : ''
                  }>${
                    this.busyAction === 'publish'
                      ? `Publishing v${nextVersionNumber} to GitHub...`
                      : `Publish v${nextVersionNumber}`
                  }</button>
                </div>`
          }
        </section>

        <section class="panel feedback-panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">Feedback ${
                this.showAllComments
                  ? `(All versions • ${allComments.length})`
                  : `on ${escapeHtml(version?.label ?? 'v1')} (${commentsForVersion.length})`
              }</span>
              <button type="button" id="toggle-comments-scope-btn" class="btn btn-sm">
                ${this.showAllComments ? `Show ${escapeHtml(version?.label ?? 'v1')} only` : `Show all (${allComments.length})`}
              </button>
            </div>
            ${
              this.pendingPin
                ? `<span class="tag tag-amber">📍 Pin attached (${this.pendingPin.x.toFixed(0)}%, ${this.pendingPin.y.toFixed(0)}%) <button type="button" id="clear-pin-btn" class="pin-clear-btn" aria-label="Clear pin">×</button></span>`
                : `<span class="muted" style="font-size:11px;">Tip: Use "📍 Drop Pin" to comment on an exact spot</span>`
            }
          </div>
          <div class="feedback-body">
            <div class="comments-list" id="comments-list">
              ${
                displayedComments.length === 0
                  ? `<div class="muted" style="font-size:13px;">No feedback ${
                      this.showAllComments ? 'yet' : `on ${escapeHtml(version?.label ?? 'this version')} yet`
                    }. Try the prototype above and post a note below.</div>`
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
              <input id="comment-input" type="text" value="${escapeHtml(this.draftComment)}" placeholder="Leave feedback on ${escapeHtml(version?.label ?? 'v1')}..." />
              <button type="submit" class="btn btn-primary" ${
                this.busyAction === 'comment' ? 'disabled' : ''
              }>${this.busyAction === 'comment' ? 'Posting...' : 'Post Feedback'}</button>
            </form>
          </div>
        </section>
      </main>

      ${
        this.showAuthModal
          ? `<div class="modal-backdrop" data-modal-backdrop="auth">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
                <h3 id="auth-modal-title">Sign in with GitHub</h3>
                <p>Paste a fine-grained GitHub Personal Access Token with <strong>Contents (Read &amp; Write)</strong> and <strong>Issues (Read &amp; Write)</strong> on <code>veeva-product-studio</code>. <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create token on GitHub ↗</a></p>
                <input id="github-token-input" type="password" placeholder="github_pat_..." style="width:100%;margin-bottom:8px;" />
                ${this.authModalError ? `<div class="form-error">${escapeHtml(this.authModalError)}</div>` : ''}
                <div class="modal-actions">
                  <button type="button" id="close-auth-btn" class="btn">Cancel</button>
                  <button type="button" id="submit-auth-btn" class="btn btn-primary" ${
                    this.busyAction === 'signin' ? 'disabled' : ''
                  }>${this.busyAction === 'signin' ? 'Connecting...' : 'Connect GitHub'}</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showNewFeatureModal
          ? `<div class="modal-backdrop" data-modal-backdrop="new-feature">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="new-feature-title-h">
                <h3 id="new-feature-title-h">New Feature</h3>
                <p>Create a new shared brief &amp; prototype workspace in GitHub Issues.</p>
                <input id="new-feature-title" type="text" placeholder="Feature title (e.g., One-Click Reorder)" style="width:100%;margin-bottom:12px;" />
                <div class="modal-actions">
                  <button type="button" id="close-new-feature-btn" class="btn">Cancel</button>
                  <button type="button" id="create-feature-btn" class="btn btn-primary" ${
                    this.busyAction === 'create-feature' ? 'disabled' : ''
                  }>${this.busyAction === 'create-feature' ? 'Creating...' : 'Create Feature'}</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showSpecialistModal
          ? `<div class="modal-backdrop" data-modal-backdrop="specialist">
              <div class="modal" role="dialog" aria-modal="true" aria-labelledby="specialist-title-h">
                <h3 id="specialist-title-h">Call in a Specialist</h3>
                <p>Flag a critical element on <strong>${escapeHtml(version?.label ?? 'v1')}</strong> for targeted human review.</p>
                <div class="field-group">
                  <label for="specialist-role">Specialist Role</label>
                  <select id="specialist-role" style="width:100%;">
                    <option value="Designer">Designer (UX &amp; visual polish)</option>
                    <option value="Data PM">Data PM (metrics &amp; tracking)</option>
                    <option value="System Architect">System Architect (APIs &amp; scaling)</option>
                    <option value="Security">Security (auth &amp; compliance)</option>
                  </select>
                </div>
                <div class="field-group">
                  <label for="specialist-assignee">GitHub @handle (optional)</label>
                  <input id="specialist-assignee" type="text" placeholder="@teammate" style="width:100%;" />
                </div>
                <div class="field-group">
                  <label for="specialist-note">What should they review?</label>
                  <textarea id="specialist-note" placeholder="e.g., Check refund idempotency and API contract"></textarea>
                </div>
                <div class="modal-actions">
                  <button type="button" id="close-specialist-btn" class="btn">Cancel</button>
                  <button type="button" id="submit-specialist-btn" class="btn btn-primary" ${
                    this.busyAction === 'specialist' ? 'disabled' : ''
                  }>${this.busyAction === 'specialist' ? 'Requesting...' : 'Request Review'}</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${this.toastMessage ? `<div class="status-toast" role="status">${escapeHtml(this.toastMessage)}</div>` : ''}
    `;

    // Set iframe srcdoc after DOM render so scripts run cleanly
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
      void this.refreshFromProvider(false);
    });

    // Preserve brief edits across re-renders
    const updateBriefField = (field: keyof Brief, value: string): void => {
      this.draftBrief[field] = value;
      const saved = this.getActiveFeature()?.brief;
      const nextDirty = saved
        ? this.draftBrief.who !== saved.who ||
          this.draftBrief.problem !== saved.problem ||
          this.draftBrief.capability !== saved.capability
        : true;
      if (nextDirty !== this.briefDirty) {
        this.briefDirty = nextDirty;
        const saveBtn = document.getElementById('save-brief-btn');
        if (saveBtn) {
          saveBtn.className = `btn ${this.briefDirty ? 'btn-primary' : ''}`;
          saveBtn.textContent = this.briefDirty
            ? 'Save Brief Changes to GitHub Issue'
            : 'Save Brief to GitHub Issue';
        }
      }
    };

    document.getElementById('brief-who')?.addEventListener('input', (e) => {
      updateBriefField('who', (e.target as HTMLTextAreaElement).value);
    });
    document.getElementById('brief-problem')?.addEventListener('input', (e) => {
      updateBriefField('problem', (e.target as HTMLTextAreaElement).value);
    });
    document.getElementById('brief-capability')?.addEventListener('input', (e) => {
      updateBriefField('capability', (e.target as HTMLTextAreaElement).value);
    });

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
        this.showToast(`Signed in as @${this.user.login}`);
      } catch (err) {
        this.authModalError = err instanceof Error ? err.message : 'Sign-in failed';
      } finally {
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
      const title = titleInput?.value.trim() || 'Untitled Feature';
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'feature';
      this.busyAction = 'create-feature';
      this.render();
      try {
        const created = await this.provider.saveBrief(slug, title, {
          who: '',
          problem: '',
          capability: '',
        });
        this.features = await this.provider.listFeatures();
        this.activeSlug = created.slug;
        this.activeVersionNum = 1;
        this.showNewFeatureModal = false;
        this.syncDraftsFromFeature();
        this.syncUrlParams();
        this.showToast(`Created "${title}" in GitHub Issues`);
      } catch (err) {
        this.handleAuthError(err);
      } finally {
        this.busyAction = null;
        this.render();
      }
    });

    document.getElementById('save-brief-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      this.busyAction = 'save-brief';
      this.render();
      try {
        await this.provider.saveBrief(feature.slug, feature.title, { ...this.draftBrief });
        this.briefDirty = false;
        this.showToast('Brief saved to GitHub Issue.');
      } catch (err) {
        this.handleAuthError(err);
      } finally {
        this.busyAction = null;
        this.render();
      }
    });

    document.getElementById('tab-preview-btn')?.addEventListener('click', () => {
      this.previewTab = 'preview';
      this.render();
    });

    document.getElementById('tab-creator-btn')?.addEventListener('click', () => {
      this.previewTab = 'creator';
      this.pinMode = false;
      this.render();
    });

    document.getElementById('empty-to-creator-btn')?.addEventListener('click', () => {
      this.previewTab = 'creator';
      this.render();
    });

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

    document.getElementById('load-v2-sample-btn')?.addEventListener('click', () => {
      this.creatorKind = 'static-html';
      this.creatorHtml = SAMPLE_V2_TEMPLATE_HTML;
      this.creatorSummary = 'Added Damaged item reason and live refund total.';
      this.render();
    });

    document.getElementById('publish-version-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      if (this.creatorKind === 'graphic' && !this.creatorImageDataUrl) {
        this.showToast('Please select a PNG, JPG, or SVG graphic first.');
        return;
      }
      if (this.creatorKind === 'static-html' && !this.creatorHtml.trim()) {
        this.showToast('Please enter prototype HTML before publishing.');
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
        this.previewTab = 'preview';
        this.creatorSummary = '';
        this.syncUrlParams();
        this.showToast(`Published ${published.label} to GitHub!`);
      } catch (err) {
        this.handleAuthError(err);
      } finally {
        this.busyAction = null;
        this.render();
      }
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
        this.showToast('Feedback posted to GitHub Issue.');
      } catch (err) {
        this.handleAuthError(err);
      } finally {
        this.busyAction = null;
        this.render();
      }
    });

    document.getElementById('approve-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      this.busyAction = 'approve';
      this.render();
      try {
        await this.provider.approveVersion(feature.slug, this.activeVersionNum);
        this.showToast(`Approved v${this.activeVersionNum}! Shareable link is ready.`);
      } catch (err) {
        this.handleAuthError(err);
      } finally {
        this.busyAction = null;
        this.render();
      }
    });

    document.getElementById('call-specialist-btn')?.addEventListener('click', () => {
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
        this.showToast('Please describe what the specialist should review.');
        return;
      }
      this.busyAction = 'specialist';
      this.render();
      try {
        await this.provider.requestSpecialistReview(
          feature.slug,
          this.activeVersionNum,
          role,
          note,
          assignee
        );
        this.showSpecialistModal = false;
        this.showToast(`Requested ${role} review on v${this.activeVersionNum}.`);
      } catch (err) {
        this.handleAuthError(err);
      } finally {
        this.busyAction = null;
        this.render();
      }
    });

    document.querySelectorAll('.signoff-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const feature = this.getActiveFeature();
        const role = (btn as HTMLElement).dataset.role as SpecialistRole | undefined;
        if (!feature || !role) return;
        try {
          await this.provider.signOffReview(feature.slug, this.activeVersionNum, role);
          this.showToast(`${role} signed off on v${this.activeVersionNum}.`);
        } catch (err) {
          this.handleAuthError(err);
        }
      });
    });

    document.getElementById('copy-share-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      const url = this.getShareUrl(feature.slug, this.activeVersionNum);
      await navigator.clipboard?.writeText(url).catch(() => {});
      this.showToast('Shareable link copied!');
    });

    document.getElementById('exit-share-btn')?.addEventListener('click', () => {
      this.shareMode = false;
      this.syncUrlParams();
      this.render();
    });

    document.querySelectorAll<HTMLElement>('[data-modal-backdrop]').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target !== backdrop) return;
        this.showAuthModal = false;
        this.authModalError = '';
        this.showNewFeatureModal = false;
        this.showSpecialistModal = false;
        this.render();
      });
    });
  }
}
