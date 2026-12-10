import { SAMPLE_V2_TEMPLATE_HTML } from '../sampleData';
import type { WorkspaceProvider } from '../providers/workspaceProvider';
import type { ArtifactKind, AuthUser, Feature, PinPoint, PrototypeVersion, SpecialistRole } from '../types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
  private shareMode = false;
  private showAuthModal = false;
  private showNewFeatureModal = false;
  private showSpecialistModal = false;
  private creatorKind: ArtifactKind = 'static-html';
  private creatorHtml = '';
  private creatorImageDataUrl = '';
  private creatorSummary = '';
  private toastMessage = '';
  private toastTimer: number | undefined;

  constructor(root: HTMLElement, provider: WorkspaceProvider) {
    this.root = root;
    this.provider = provider;
  }

  async init(): Promise<void> {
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
      this.syncCreatorDraft();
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

  private syncCreatorDraft(): void {
    const v = this.getActiveVersion();
    this.creatorKind = v?.kind ?? 'static-html';
    this.creatorHtml = v?.htmlContent ?? SAMPLE_V2_TEMPLATE_HTML;
    this.creatorImageDataUrl = v?.imageDataUrl ?? '';
    this.creatorSummary = '';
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
      this.showAuthModal = true;
      this.render();
      return;
    }
    this.showToast(msg);
  }

  private render(): void {
    const feature = this.getActiveFeature();
    const version = this.getActiveVersion();
    const commentsForVersion = (feature?.comments ?? []).filter(
      (c) => c.version === this.activeVersionNum
    );
    const pinnedComments = commentsForVersion.filter((c) => c.pin);

    this.root.className = this.shareMode ? 'share-only' : '';

    const shareUrl = feature ? this.getShareUrl(feature.slug, this.activeVersionNum) : '';
    const isApprovedVersion = feature?.approvedVersion === this.activeVersionNum;

    this.root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          <span class="brand-dot"></span>
          <span>Veeva Product Studio</span>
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

          <select id="version-select" aria-label="Version">
            ${(feature?.versions ?? [])
              .map(
                (v) =>
                  `<option value="${v.version}" ${v.version === this.activeVersionNum ? 'selected' : ''}>${escapeHtml(v.label)}${
                    feature?.approvedVersion === v.version ? ' ✓ Approved' : ''
                  }</option>`
              )
              .join('')}
          </select>

          ${
            !this.shareMode
              ? `<button type="button" id="call-specialist-btn" class="btn btn-sm">Call Specialist</button>
                 <button type="button" id="approve-btn" class="btn btn-success btn-sm">Approve &amp; Share</button>`
              : `<button type="button" id="exit-share-btn" class="btn btn-sm">Open Workspace</button>`
          }

          ${
            this.user
              ? `<button type="button" id="signout-btn" class="btn btn-sm">@${escapeHtml(this.user.login)} • Sign out</button>`
              : `<button type="button" id="signin-btn" class="btn btn-primary btn-sm">Sign in with GitHub</button>`
          }
        </div>
      </header>

      ${
        isApprovedVersion && feature
          ? `<div class="banner">
              <span><strong>Approved ${escapeHtml(version?.label ?? '')}</strong>${
                feature.approvedBy ? ` by @${escapeHtml(feature.approvedBy)}` : ''
              } — Shareable link: <code>${escapeHtml(shareUrl)}</code></span>
              <button type="button" id="copy-share-btn" class="btn btn-sm">Copy Link</button>
            </div>`
          : ''
      }

      <main class="workspace-grid">
        <section class="panel brief-panel">
          <div class="panel-header">
            <span class="panel-title">PM Brief</span>
            ${
              feature?.issueNumber
                ? `<a href="${escapeHtml(feature.issueUrl ?? '#')}" target="_blank" rel="noreferrer" class="tag tag-blue">Issue #${feature.issueNumber}</a>`
                : `<span class="tag">Sample (unsaved)</span>`
            }
          </div>
          <div class="panel-body">
            <div class="field-group">
              <label for="brief-who">1. Who is the customer?</label>
              <textarea id="brief-who">${escapeHtml(feature?.brief.who ?? '')}</textarea>
            </div>
            <div class="field-group">
              <label for="brief-problem">2. What problem do they have?</label>
              <textarea id="brief-problem">${escapeHtml(feature?.brief.problem ?? '')}</textarea>
            </div>
            <div class="field-group">
              <label for="brief-capability">3. What should they be able to do?</label>
              <textarea id="brief-capability">${escapeHtml(feature?.brief.capability ?? '')}</textarea>
            </div>
            <button type="button" id="save-brief-btn" class="btn btn-primary" style="width:100%">Save Brief to GitHub Issue</button>
            ${
              (feature?.reviews ?? []).filter((r) => r.version === this.activeVersionNum).length > 0
                ? `<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
                    <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px;">Specialist Reviews (${escapeHtml(version?.label ?? 'v1')})</div>
                    <div style="display:flex;flex-direction:column;gap:6px;">
                      ${(feature?.reviews ?? [])
                        .filter((r) => r.version === this.activeVersionNum)
                        .map(
                          (r) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;background:var(--surface-alt);border:1px solid var(--border);border-radius:7px;padding:6px 8px;">
                            <div>
                              <strong>${escapeHtml(r.role)}</strong>${r.assignee ? ` (@${escapeHtml(r.assignee)})` : ''}
                              <div style="color:var(--muted);font-size:11px;">${escapeHtml(r.note)}</div>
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
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="panel-title">Prototype</span>
              <span class="tag tag-blue">${escapeHtml(version?.kind ?? 'static-html')}</span>
              ${version ? `<span class="tag">${escapeHtml(version.label)}</span>` : ''}
            </div>
            ${
              !this.shareMode
                ? `<div style="display:flex;gap:6px;">
                    ${
                      this.previewTab === 'preview'
                        ? `<button type="button" id="pin-mode-btn" class="btn btn-sm ${this.pinMode ? 'btn-active' : ''}">${
                            this.pinMode ? 'Click preview to drop pin...' : 'Drop Pin'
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
                    version?.kind === 'graphic' && version.imageDataUrl
                      ? `<img src="${version.imageDataUrl}" alt="${escapeHtml(version.title)}" class="preview-graphic" />`
                      : `<iframe id="prototype-frame" class="preview-iframe" sandbox="allow-scripts allow-forms" title="Prototype Preview"></iframe>`
                  }
                  ${this.pinMode ? `<div id="pin-overlay" class="pin-overlay" title="Click anywhere to place comment pin"></div>` : ''}
                  ${pinnedComments
                    .map(
                      (c, idx) =>
                        `<div class="pin-marker" style="left:${c.pin!.x}%;top:${c.pin!.y}%;" title="@${escapeHtml(c.author)}: ${escapeHtml(c.body)}">${idx + 1}</div>`
                    )
                    .join('')}
                  ${
                    this.pendingPin
                      ? `<div class="pin-marker" style="left:${this.pendingPin.x}%;top:${this.pendingPin.y}%;background:#d97706;" title="Pending comment pin">★</div>`
                      : ''
                  }
                </div>`
              : `<div class="creator-editor">
                  <div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;">
                    <div style="display:flex;gap:8px;align-items:center;">
                      <label for="creator-kind" style="font-size:12px;font-weight:600;">Artifact Type:</label>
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
                      ? `<input id="creator-file" type="file" accept="image/png,image/jpeg,image/svg+xml" />`
                      : `<textarea id="creator-html" aria-label="Prototype HTML">${escapeHtml(this.creatorHtml)}</textarea>`
                  }
                  <button type="button" id="publish-version-btn" class="btn btn-primary">Publish v${
                    (feature?.versions.reduce((m, v) => Math.max(m, v.version), 0) ?? 0) + 1
                  }</button>
                </div>`
          }
        </section>

        <section class="panel feedback-panel">
          <div class="panel-header">
            <span class="panel-title">Feedback on ${escapeHtml(version?.label ?? 'v1')} (${commentsForVersion.length})</span>
            ${
              this.pendingPin
                ? `<span class="tag tag-blue">Pin attached (${this.pendingPin.x.toFixed(0)}%, ${this.pendingPin.y.toFixed(0)}%) <button type="button" id="clear-pin-btn" class="btn btn-sm" style="margin-left:4px;padding:1px 5px;">×</button></span>`
                : ''
            }
          </div>
          <div class="feedback-body">
            <div class="comments-list">
              ${
                commentsForVersion.length === 0
                  ? `<div style="font-size:13px;color:var(--muted);">No feedback on ${escapeHtml(version?.label ?? 'this version')} yet.</div>`
                  : commentsForVersion
                      .map(
                        (c) => `<div class="comment-item">
                          <div>
                            <span class="comment-meta">@${escapeHtml(c.author)}</span>
                            ${c.pin ? `<span class="tag tag-blue">Pin ${c.pin.x.toFixed(0)}%,${c.pin.y.toFixed(0)}%</span> ` : ''}
                            <span>${escapeHtml(c.body)}</span>
                          </div>
                          <span class="tag">${escapeHtml(c.createdAt.slice(0, 10))}</span>
                        </div>`
                      )
                      .join('')
              }
            </div>
            <form id="comment-form" class="feedback-form">
              <input id="comment-input" type="text" placeholder="Leave feedback on ${escapeHtml(version?.label ?? 'v1')}..." />
              <button type="submit" class="btn btn-primary">Post Feedback</button>
            </form>
          </div>
        </section>
      </main>

      ${
        this.showAuthModal
          ? `<div class="modal-backdrop">
              <div class="modal">
                <h3>Sign in with GitHub</h3>
                <p>Paste a fine-grained GitHub Personal Access Token with <strong>Contents (Read &amp; Write)</strong> and <strong>Issues (Read &amp; Write)</strong> on <code>veeva-product-studio</code> so your edits sync to the shared repo.</p>
                <input id="github-token-input" type="password" placeholder="github_pat_..." style="width:100%;margin-bottom:12px;" />
                <div style="display:flex;justify-content:flex-end;gap:8px;">
                  <button type="button" id="close-auth-btn" class="btn">Cancel</button>
                  <button type="button" id="submit-auth-btn" class="btn btn-primary">Connect GitHub</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showNewFeatureModal
          ? `<div class="modal-backdrop">
              <div class="modal">
                <h3>New Feature</h3>
                <p>Create a new shared brief &amp; prototype workspace.</p>
                <input id="new-feature-title" type="text" placeholder="Feature title (e.g., One-Click Reorder)" style="width:100%;margin-bottom:12px;" />
                <div style="display:flex;justify-content:flex-end;gap:8px;">
                  <button type="button" id="close-new-feature-btn" class="btn">Cancel</button>
                  <button type="button" id="create-feature-btn" class="btn btn-primary">Create</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${
        this.showSpecialistModal
          ? `<div class="modal-backdrop">
              <div class="modal">
                <h3>Call in a Specialist</h3>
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
                <div style="display:flex;justify-content:flex-end;gap:8px;">
                  <button type="button" id="close-specialist-btn" class="btn">Cancel</button>
                  <button type="button" id="submit-specialist-btn" class="btn btn-primary">Request Review</button>
                </div>
              </div>
            </div>`
          : ''
      }

      ${this.toastMessage ? `<div class="status-toast">${escapeHtml(this.toastMessage)}</div>` : ''}
    `;

    // Set iframe srcdoc after DOM render so scripts run cleanly
    const iframe = document.getElementById('prototype-frame') as HTMLIFrameElement | null;
    if (iframe && version?.kind === 'static-html') {
      iframe.srcdoc = version.htmlContent ?? '';
    }

    this.bindEvents();
  }

  private bindEvents(): void {
    document.getElementById('feature-select')?.addEventListener('change', (e) => {
      this.activeSlug = (e.target as HTMLSelectElement).value;
      const feature = this.getActiveFeature();
      this.activeVersionNum = feature?.versions[feature.versions.length - 1]?.version ?? 1;
      this.pendingPin = undefined;
      this.syncCreatorDraft();
      this.render();
    });

    document.getElementById('version-select')?.addEventListener('change', (e) => {
      this.activeVersionNum = Number((e.target as HTMLSelectElement).value);
      this.pendingPin = undefined;
      this.syncCreatorDraft();
      this.render();
    });

    document.getElementById('signin-btn')?.addEventListener('click', () => {
      this.showAuthModal = true;
      this.render();
    });

    document.getElementById('signout-btn')?.addEventListener('click', () => {
      this.provider.signOut();
      this.user = null;
      this.showToast('Signed out.');
    });

    document.getElementById('close-auth-btn')?.addEventListener('click', () => {
      this.showAuthModal = false;
      this.render();
    });

    document.getElementById('submit-auth-btn')?.addEventListener('click', async () => {
      const input = document.getElementById('github-token-input') as HTMLInputElement | null;
      try {
        this.user = await this.provider.signInWithToken(input?.value ?? '');
        this.showAuthModal = false;
        this.features = await this.provider.listFeatures();
        this.showToast(`Signed in as @${this.user.login}`);
      } catch (err) {
        this.showToast(err instanceof Error ? err.message : 'Sign-in failed');
      }
    });

    document.getElementById('new-feature-btn')?.addEventListener('click', () => {
      this.showNewFeatureModal = true;
      this.render();
    });

    document.getElementById('close-new-feature-btn')?.addEventListener('click', () => {
      this.showNewFeatureModal = false;
      this.render();
    });

    document.getElementById('create-feature-btn')?.addEventListener('click', async () => {
      const titleInput = document.getElementById('new-feature-title') as HTMLInputElement | null;
      const title = titleInput?.value.trim() || 'Untitled Feature';
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'feature';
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
        this.syncCreatorDraft();
        this.showToast(`Created "${title}" in GitHub Issues`);
      } catch (err) {
        this.handleAuthError(err);
      }
    });

    document.getElementById('save-brief-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      const who = (document.getElementById('brief-who') as HTMLTextAreaElement).value;
      const problem = (document.getElementById('brief-problem') as HTMLTextAreaElement).value;
      const capability = (document.getElementById('brief-capability') as HTMLTextAreaElement).value;
      try {
        await this.provider.saveBrief(feature.slug, feature.title, { who, problem, capability });
        this.showToast('Brief saved to GitHub Issue.');
      } catch (err) {
        this.handleAuthError(err);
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

    document.getElementById('clear-pin-btn')?.addEventListener('click', () => {
      this.pendingPin = undefined;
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
        this.showToast(`Published ${published.label} to GitHub!`);
      } catch (err) {
        this.handleAuthError(err);
      }
    });

    document.getElementById('comment-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const feature = this.getActiveFeature();
      const input = document.getElementById('comment-input') as HTMLInputElement | null;
      const text = input?.value.trim();
      if (!feature || !text) return;
      try {
        await this.provider.addComment(feature.slug, this.activeVersionNum, text, this.pendingPin);
        this.pendingPin = undefined;
        this.showToast('Feedback posted to GitHub Issue.');
      } catch (err) {
        this.handleAuthError(err);
      }
    });

    document.getElementById('approve-btn')?.addEventListener('click', async () => {
      const feature = this.getActiveFeature();
      if (!feature) return;
      try {
        await this.provider.approveVersion(feature.slug, this.activeVersionNum);
        this.showToast(`Approved v${this.activeVersionNum}! Shareable link is ready.`);
      } catch (err) {
        this.handleAuthError(err);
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
      const role = (document.getElementById('specialist-role') as HTMLSelectElement).value as SpecialistRole;
      const assignee = (document.getElementById('specialist-assignee') as HTMLInputElement).value;
      const note = (document.getElementById('specialist-note') as HTMLTextAreaElement).value.trim();
      if (!note) {
        this.showToast('Please describe what the specialist should review.');
        return;
      }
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
      const url = new URL(window.location.href);
      url.searchParams.delete('mode');
      window.location.href = url.toString();
    });
  }
}
