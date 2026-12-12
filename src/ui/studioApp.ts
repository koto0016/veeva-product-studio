import { getStudioServerUrl, saveStudioServerUrl } from '../providers/studioProvider';
import type { WorkspaceProvider } from '../providers/workspaceProvider';
import { runE2E } from '../services/e2eRunner';
import { saveAiConfig, type AiConfig } from '../services/llm';
import {
  applyPrompt,
  breakdownSpecs,
  bumpCeremony,
  challengeIdea,
  classifyCeremony,
  draftOnePager,
  generatePrototypeHtml,
  generateTests,
  parseStep,
} from '../services/pipeline';
import { downscaleImage, requestElementHints, withElementHintListener } from '../services/references';
import {
  pickProcess,
  type ArtifactKind,
  type Ceremony,
  type Feature,
  type OnePager,
  type Reference,
  type SpecialistRole,
  type TestStep,
} from '../types';
import { activeFeature, activeVersion, latestVersion, openCriticalDecisions, type CreatorTab, type UiState } from './state';
import { renderApp } from './views';

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const CEREMONY_NAME: Record<Ceremony, string> = { micro: 'micro change', feature: 'feature', major: 'major initiative' };

export class StudioApp {
  private root: HTMLElement;
  private main: HTMLElement;
  private toastEl: HTMLElement;
  private provider: WorkspaceProvider;
  private toastTimer: number | undefined;
  private recognition: SpeechRecognitionLike | null = null;
  private s: UiState = {
    user: null,
    features: [],
    syncStatus: 'local-studio',
    activeSlug: '',
    activeVersion: 1,
    tab: 'verify',
    previewKeyUi: false,
    shareMode: false,
    creator: { kind: 'static-html', html: '', imageDataUrl: '', summary: '', prompt: '' },
    comment: { text: '', pinMode: false, showAll: false, highlightedId: null },
    decisionChoice: {},
    showTestDetails: false,
    modal: null,
    busy: null,
    toast: '',
    listening: false,
  };

  constructor(root: HTMLElement, provider: WorkspaceProvider) {
    this.root = root;
    this.provider = provider;
    this.main = document.createElement('div');
    this.main.className = 'app-main';
    this.toastEl = document.createElement('div');
    this.root.append(this.main, this.toastEl);
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  async init(): Promise<void> {
    this.bindGlobalEvents();
    const params = new URLSearchParams(location.search);
    this.s.shareMode = params.get('mode') === 'share';
    this.s.user = await this.provider.getCurrentUser();
    this.s.features = await this.provider.listFeatures();
    this.s.syncStatus = this.provider.getSyncStatus();

    const f = this.s.features.find((x) => x.slug === params.get('feature')) ?? this.s.features[0];
    if (f) {
      this.s.activeSlug = f.slug;
      const wanted = Number(params.get('v'));
      this.s.activeVersion = f.versions.some((v) => v.version === wanted) ? wanted : latestVersion(f)?.version ?? 1;
      this.s.tab = this.defaultTab(f);
      this.syncCreator();
    }
    this.render();
  }

  private defaultTab(f: Feature): CreatorTab {
    if (f.stage === 'specs') return 'specs';
    if (f.stage === 'build' && !f.versions.length) return 'build';
    return f.versions.length ? 'verify' : 'specs';
  }

  private get f(): Feature | undefined {
    return activeFeature(this.s);
  }

  private get actor(): string {
    return this.s.user?.login ?? 'studio-user';
  }

  private syncCreator(): void {
    const f = this.f;
    const v = activeVersion(this.s) ?? latestVersion(f);
    this.s.creator.kind = v?.kind ?? 'static-html';
    this.s.creator.html = v?.htmlContent ?? f?.specs?.keyUi.html ?? '';
    this.s.creator.imageDataUrl = v?.imageDataUrl ?? '';
    this.s.creator.summary = '';
  }

  private shareUrl(): string {
    const url = new URL(location.href);
    url.searchParams.set('feature', this.s.activeSlug);
    url.searchParams.set('v', String(this.s.activeVersion));
    url.searchParams.set('mode', 'share');
    return url.toString();
  }

  private syncUrl(): void {
    const url = new URL(location.href);
    url.searchParams.set('feature', this.s.activeSlug);
    url.searchParams.set('v', String(this.s.activeVersion));
    if (this.s.shareMode) url.searchParams.set('mode', 'share');
    else url.searchParams.delete('mode');
    history.replaceState({}, '', url.toString());
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private render(): void {
    this.root.className = this.s.shareMode ? 'share-only' : '';
    this.main.innerHTML = renderApp(this.s, this.shareUrl());
    this.afterRender();
  }

  private afterRender(): void {
    const f = this.f;
    const v = activeVersion(this.s);
    const proto = document.getElementById('prototype-frame') as HTMLIFrameElement | null;
    if (proto && v?.htmlContent) proto.srcdoc = v.htmlContent;
    const keyUi = document.getElementById('key-ui-frame') as HTMLIFrameElement | null;
    if (keyUi && f?.specs?.keyUi.html) keyUi.srcdoc = f.specs.keyUi.html;

    const m = this.s.modal;
    if (m?.type === 'reference') {
      const refFrame = document.getElementById('ref-frame') as HTMLIFrameElement | null;
      const src = this.s.features.find((x) => x.slug === m.featureSlug)?.versions.find((x) => x.version === m.version);
      if (refFrame && src?.htmlContent) refFrame.srcdoc = withElementHintListener(src.htmlContent);
      this.bindDrawOverlay();
    }

    if (this.s.comment.highlightedId) {
      document
        .querySelector(`[data-comment-id="${CSS.escape(this.s.comment.highlightedId)}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    }
  }

  private toast(msg: string): void {
    this.s.toast = msg;
    this.toastEl.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'status-toast';
    el.setAttribute('role', 'status');
    el.textContent = msg;
    this.toastEl.append(el);
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.s.toast = '';
      this.toastEl.innerHTML = '';
    }, 3500);
  }

  /** Runs an async action with a busy flag, re-rendering before and after. */
  private async run(key: string, fn: () => Promise<void>): Promise<void> {
    this.s.busy = key;
    this.render();
    try {
      await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'AUTH_REQUIRED') this.s.modal = { type: 'auth' };
      else this.toast(msg);
    } finally {
      this.s.busy = null;
      this.render();
    }
  }

  private async persist(f: Feature): Promise<void> {
    await this.provider.saveProcess(f.slug, f.title, pickProcess(f));
  }

  private async note(f: Feature, body: string): Promise<void> {
    await this.provider.addComment(f.slug, this.s.activeVersion || 1, body, { isSystem: true });
  }

  // -------------------------------------------------------------------------
  // Events (delegated)
  // -------------------------------------------------------------------------

  private bindGlobalEvents(): void {
    this.root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!el || el.tagName === 'FORM') return;
      if (el.dataset.action === 'backdrop' && e.target !== el) return;
      void this.onAction(el.dataset.action ?? '', el, e as MouseEvent);
    });

    this.root.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.onAction('post-comment', e.target as HTMLElement, null);
    });

    this.root.addEventListener('input', (e) => this.onInput(e.target as HTMLInputElement));
    this.root.addEventListener('change', (e) => void this.onChange(e.target as HTMLInputElement));

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.s.modal || this.s.comment.pinMode) {
        this.s.modal = null;
        this.s.comment.pinMode = false;
        this.render();
      }
    });

    document.addEventListener('paste', (e) => {
      if (this.s.shareMode) return;
      const file = Array.from(e.clipboardData?.items ?? [])
        .find((i) => i.type.startsWith('image/'))
        ?.getAsFile();
      if (!file) return;
      e.preventDefault();
      void this.loadReferenceImage(file);
    });
  }

  private onInput(t: HTMLInputElement): void {
    const f = this.f;
    const bind = t.dataset.bind;
    if (!bind) return;
    const idx = Number(t.dataset.index);
    switch (bind) {
      case 'idea':
        if (f) f.idea.rawInput = t.value;
        break;
      case 'challenge':
        if (f?.idea.challenges[idx]) f.idea.challenges[idx].answer = t.value;
        break;
      case 'onepager':
        if (f?.onePager) f.onePager[t.dataset.field as keyof OnePager] = t.value;
        break;
      case 'track':
        if (f?.specs?.tracks[idx]) f.specs.tracks[idx].items = t.value.split('\n').map((x) => x.trim()).filter(Boolean);
        break;
      case 'creator-prompt':
        this.s.creator.prompt = t.value;
        break;
      case 'creator-summary':
        this.s.creator.summary = t.value;
        break;
      case 'creator-html':
        this.s.creator.html = t.value;
        break;
      case 'comment':
        this.s.comment.text = t.value;
        break;
      case 'ref-note':
        if (this.s.modal?.type === 'reference') this.s.modal.note = t.value;
        break;
      case 'ref-url':
        if (this.s.modal?.type === 'reference') this.s.modal.url = t.value;
        break;
    }
  }

  private async onChange(t: HTMLInputElement): Promise<void> {
    const f = this.f;
    const bind = t.dataset.bind;
    if (!bind) return;
    switch (bind) {
      case 'idea':
      case 'challenge':
      case 'onepager':
      case 'track':
        if (f) await this.persist(f).catch((err: Error) => this.toast(err.message));
        return;
      case 'test': {
        if (!f) return;
        const idx = Number(t.dataset.index);
        const steps = t.value
          .split('\n')
          .map(parseStep)
          .filter((x): x is TestStep => x !== null);
        if (f.tests[idx]) f.tests[idx].steps = steps;
        await this.persist(f).catch((err: Error) => this.toast(err.message));
        return;
      }
      case 'decision-choice':
        this.s.decisionChoice[t.dataset.id ?? ''] = Number(t.value);
        return;
      case 'feature-select':
        this.s.activeSlug = t.value;
        this.s.activeVersion = latestVersion(this.f)?.version ?? 1;
        this.s.previewKeyUi = false;
        this.s.comment = { text: '', pinMode: false, showAll: false, highlightedId: null };
        if (this.f) this.s.tab = this.defaultTab(this.f);
        this.syncCreator();
        this.syncUrl();
        this.render();
        return;
      case 'version-select':
        this.s.activeVersion = Number(t.value);
        this.s.previewKeyUi = false;
        this.s.comment.pin = undefined;
        this.syncCreator();
        this.syncUrl();
        this.render();
        return;
      case 'creator-kind':
        this.s.creator.kind = t.value as ArtifactKind;
        this.render();
        return;
      case 'creator-file': {
        const file = t.files?.[0];
        if (!file) return;
        this.s.creator.imageDataUrl = await downscaleImage(file, 1600);
        this.render();
        return;
      }
      case 'ref-file': {
        const file = t.files?.[0];
        if (file) await this.loadReferenceImage(file);
        return;
      }
      case 'ref-feature':
        if (this.s.modal?.type === 'reference') {
          this.s.modal.featureSlug = t.value;
          const src = this.s.features.find((x) => x.slug === t.value);
          this.s.modal.version = latestVersion(src)?.version ?? 1;
          this.s.modal.rect = undefined;
          this.render();
        }
        return;
      case 'ref-version':
        if (this.s.modal?.type === 'reference') {
          this.s.modal.version = Number(t.value);
          this.s.modal.rect = undefined;
          this.render();
        }
        return;
    }
  }

  private async onAction(action: string, el: HTMLElement, ev: MouseEvent | null): Promise<void> {
    const f = this.f;
    const id = el.dataset.id ?? '';

    switch (action) {
      // ---------------- Navigation & chrome ----------------
      case 'tab':
        this.s.tab = el.dataset.tab as CreatorTab;
        this.s.previewKeyUi = false;
        this.s.comment.pinMode = false;
        this.render();
        return;
      case 'sync':
        await this.run('sync', async () => {
          this.s.features = await this.provider.listFeatures();
          this.s.syncStatus = this.provider.getSyncStatus();
          if (!this.f && this.s.features[0]) this.s.activeSlug = this.s.features[0].slug;
          this.toast(this.s.syncStatus === 'rust-server' ? 'Synced with Studio server.' : 'Synced local Studio store.');
        });
        return;
      case 'close-modal':
      case 'backdrop':
        this.s.modal = null;
        this.render();
        return;
      case 'open-auth':
        this.s.modal = { type: 'auth' };
        this.render();
        return;
      case 'submit-auth': {
        const token = (document.getElementById('github-token-input') as HTMLInputElement | null)?.value ?? '';
        this.s.busy = 'auth';
        this.render();
        try {
          this.s.user = await this.provider.signInWithToken(token);
          this.s.modal = null;
          this.toast(`Connected GitHub as @${this.s.user.login}`);
        } catch (err) {
          this.s.modal = { type: 'auth', error: err instanceof Error ? err.message : 'Sign-in failed' };
        } finally {
          this.s.busy = null;
          this.render();
        }
        return;
      }
      case 'sign-out':
        this.provider.signOut();
        this.s.user = null;
        this.render();
        this.toast('Disconnected GitHub.');
        return;
      case 'open-settings':
        this.s.modal = { type: 'settings' };
        this.render();
        return;
      case 'save-settings': {
        const val = (sel: string): string => (document.getElementById(sel) as HTMLInputElement).value;
        saveStudioServerUrl(val('server-url'));
        saveAiConfig({ provider: val('ai-provider') as AiConfig['provider'], apiKey: val('ai-key'), model: val('ai-model') });
        this.s.modal = null;
        await this.run('sync', async () => {
          this.s.features = await this.provider.listFeatures();
          this.s.syncStatus = this.provider.getSyncStatus();
          if (!this.f && this.s.features[0]) this.s.activeSlug = this.s.features[0].slug;
          this.toast(
            this.s.syncStatus === 'rust-server'
              ? 'Connected to Studio server.'
              : getStudioServerUrl()
                ? 'Studio server unreachable — using local store.'
                : 'Saved. Using local Studio store.'
          );
        });
        return;
      }
      case 'open-new-feature':
        this.s.modal = { type: 'new-feature' };
        this.render();
        (document.getElementById('new-feature-title') as HTMLInputElement | null)?.focus();
        return;
      case 'create-feature': {
        const title = (document.getElementById('new-feature-title') as HTMLInputElement).value.trim() || 'Untitled idea';
        let slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'idea';
        while (this.s.features.some((x) => x.slug === slug)) slug = `${slug}-2`;
        this.s.modal = null;
        await this.run('create', async () => {
          await this.provider.saveProcess(slug, title, {
            ceremony: 'feature',
            stage: 'idea',
            idea: { rawInput: '', references: [], challenges: [] },
            tests: [],
          });
          this.s.features = await this.provider.listFeatures();
          this.s.activeSlug = slug;
          this.s.activeVersion = 1;
          this.s.tab = 'specs';
          this.s.modal = null;
          this.syncCreator();
          this.syncUrl();
        });
        document.getElementById('idea-input')?.focus();
        return;
      }
      case 'exit-share':
        this.s.shareMode = false;
        this.syncUrl();
        this.render();
        return;
      case 'copy-share':
        await navigator.clipboard?.writeText(this.shareUrl()).catch(() => undefined);
        this.toast('Link copied.');
        return;
    }

    if (!f) return;

    switch (action) {
      // ---------------- Idea ----------------
      case 'voice':
        this.toggleVoice();
        return;
      case 'shape-idea':
        await this.shape();
        return;
      case 'expand-ceremony':
        await this.shape(bumpCeremony(f.ceremony, 1));
        return;
      case 'fast-track':
        await this.shape('micro');
        return;
      case 'open-reference': {
        const hasBuild = f.versions.length > 0;
        this.s.modal = {
          type: 'reference',
          source: hasBuild ? 'feature' : 'screenshot',
          featureSlug: f.slug,
          version: latestVersion(f)?.version ?? 1,
          url: '',
          note: '',
        };
        this.render();
        return;
      }
      case 'ref-source':
        if (this.s.modal?.type === 'reference') {
          this.s.modal.source = el.dataset.source as 'feature' | 'screenshot' | 'url';
          this.s.modal.rect = undefined;
          if (this.s.modal.source === 'feature') this.s.modal.imageDataUrl = undefined;
          this.render();
        }
        return;
      case 'capture-url':
        await this.run('snapshot', async () => {
          if (this.s.modal?.type !== 'reference') return;
          const url = this.s.modal.url.trim();
          const dataUrl = await this.provider.snapshotUrl(/^https?:\/\//.test(url) ? url : `https://${url}`);
          if (this.s.modal?.type === 'reference') {
            this.s.modal.imageDataUrl = await downscaleImage(dataUrl);
            this.s.modal.rect = undefined;
          }
        });
        return;
      case 'attach-ref':
        await this.attachReference();
        return;
      case 'remove-ref':
        f.idea.references = f.idea.references.filter((r) => r.id !== id);
        this.render();
        await this.persist(f);
        return;

      // ---------------- Challenges & one-pager ----------------
      case 'draft-one-pager':
        await this.run('one-pager', async () => {
          f.onePager = await draftOnePager(f.title, f.idea, f.ceremony);
          await this.persist(f);
        });
        return;
      case 'lock-one-pager':
        await this.run('specs', async () => {
          if (!f.onePager) return;
          f.onePager.lockedAt = new Date().toISOString();
          f.onePager.lockedBy = this.actor;
          f.specs = await breakdownSpecs(f.title, f.onePager, f.idea, f.ceremony);
          f.stage = 'specs';
          this.s.tab = 'specs';
          await this.persist(f);
          const critical = openCriticalDecisions(f);
          await this.note(f, `One-pager locked and handed to the Creator. AI flagged ${critical} critical decision(s).`);
        });
        return;

      // ---------------- Specs, decisions, experts ----------------
      case 'resolve-decision': {
        const d = f.specs?.decisions.find((x) => x.id === id);
        if (!d) return;
        const choice = this.s.decisionChoice[id] ?? d.recommended;
        d.status = 'resolved';
        d.resolution = d.options[choice];
        d.resolvedBy = this.actor;
        this.render();
        await this.persist(f);
        await this.note(f, `Decision "${d.title}": ${d.resolution}`);
        this.render();
        return;
      }
      case 'ask-pm': {
        const d = f.specs?.decisions.find((x) => x.id === id);
        if (!d) return;
        d.status = 'needs-pm';
        this.render();
        await this.persist(f);
        await this.note(f, `Creator asked PM: ${d.question}`);
        this.render();
        this.toast('Sent to the PM inbox.');
        return;
      }
      case 'open-expert': {
        const track = f.specs?.tracks.find((t) => t.id === el.dataset.track);
        this.s.modal = {
          type: 'expert',
          target: el.dataset.target ?? 'version',
          role: (track?.expertRole ?? 'System Architect') as SpecialistRole,
        };
        this.render();
        return;
      }
      case 'submit-expert': {
        if (this.s.modal?.type !== 'expert') return;
        const target = this.s.modal.target;
        const role = (document.getElementById('expert-role') as HTMLSelectElement).value as SpecialistRole;
        const assignee = (document.getElementById('expert-assignee') as HTMLInputElement).value;
        const note = (document.getElementById('expert-note') as HTMLTextAreaElement).value.trim();
        if (!note) {
          this.toast('Describe what the expert should check.');
          return;
        }
        await this.run('expert', async () => {
          await this.provider.requestReview(f.slug, target, this.s.activeVersion || 1, role, note, assignee);
          this.s.modal = null;
          this.toast(`${role} review requested.`);
        });
        return;
      }
      case 'sign-off':
        await this.run('signoff', async () => {
          await this.provider.signOffReview(f.slug, el.dataset.target ?? '', this.s.activeVersion || 1, el.dataset.role as SpecialistRole);
        });
        return;
      case 'generate-key-ui':
        await this.run('key-ui', async () => {
          if (!f.specs) return;
          const res = await applyPrompt(f.title, this.specContext(f), '', 'Draft the key screen for PM review', f.onePager);
          f.specs.keyUi = { status: 'draft', html: res.html };
          this.s.tab = 'verify';
          this.s.previewKeyUi = true;
          await this.persist(f);
        });
        return;
      case 'preview-key-ui':
        this.s.tab = 'verify';
        this.s.previewKeyUi = true;
        this.render();
        return;
      case 'close-key-ui':
        this.s.previewKeyUi = false;
        this.s.tab = f.versions.length ? 'verify' : 'specs';
        this.render();
        return;
      case 'send-key-ui':
        if (!f.specs) return;
        f.specs.keyUi.status = 'needs-pm';
        this.render();
        await this.persist(f);
        await this.note(f, 'Key UI draft sent to PM for an early look.');
        this.render();
        return;
      case 'approve-key-ui':
        if (!f.specs) return;
        f.specs.keyUi.status = 'approved';
        f.specs.keyUi.approvedBy = this.actor;
        this.s.previewKeyUi = false;
        this.render();
        await this.persist(f);
        await this.note(f, 'PM approved the key UI.');
        this.render();
        return;
      case 'greenlight':
        await this.greenlight();
        return;

      // ---------------- Build ----------------
      case 'apply-prompt':
        await this.run('prompt', async () => {
          const prompt = this.s.creator.prompt.trim() || 'Build the first version from the specs';
          const res = await applyPrompt(f.title, this.specContext(f), this.s.creator.html, prompt, f.onePager);
          this.s.creator.kind = 'static-html';
          this.s.creator.html = res.html;
          this.s.creator.summary = res.summary;
          this.s.creator.prompt = '';
          this.toast('Prototype updated. Review and publish.');
        });
        return;
      case 'publish':
        await this.publish();
        return;

      // ---------------- Verify ----------------
      case 'generate-tests': {
        const v = activeVersion(this.s);
        if (!v?.htmlContent) return;
        f.tests = generateTests(v.htmlContent);
        this.s.showTestDetails = true;
        this.render();
        await this.persist(f);
        this.toast(`AI drafted ${f.tests.length} test case(s). Edit them if needed.`);
        return;
      }
      case 'run-tests':
        await this.run('tests', async () => {
          const v = activeVersion(this.s);
          if (!v) return;
          if (!f.tests.length && v.htmlContent) {
            f.tests = generateTests(v.htmlContent);
            await this.persist(f);
          }
          const result = await runE2E(v, f.tests, this.actor);
          await this.provider.recordE2EResult(f.slug, result);
          this.s.showTestDetails = true;
          this.toast(result.passed ? `Tests passed (${result.passedCount}/${result.total}).` : `Tests failed (${result.passedCount}/${result.total}).`);
        });
        return;
      case 'toggle-tests':
        this.s.showTestDetails = !this.s.showTestDetails;
        this.render();
        return;
      case 'send-to-pm': {
        const v = activeVersion(this.s);
        const r = v ? f.e2eResults[v.version] : undefined;
        f.stage = 'review';
        this.render();
        await this.persist(f);
        await this.note(f, `${v?.label ?? 'Build'} sent to PM for approval${r ? ` (tests ${r.passedCount}/${r.total})` : ''}.`);
        this.render();
        this.toast('Sent to PM.');
        return;
      }
      case 'view-latest':
        this.s.activeVersion = latestVersion(f)?.version ?? 1;
        this.s.tab = 'verify';
        this.s.previewKeyUi = false;
        this.syncCreator();
        this.syncUrl();
        this.render();
        return;
      case 'approve':
        await this.run('approve', async () => {
          await this.provider.approveVersion(f.slug, this.s.activeVersion);
          this.toast(`Approved v${this.s.activeVersion}. Share link ready.`);
        });
        return;

      // ---------------- Feedback & pins ----------------
      case 'toggle-pin':
        this.s.comment.pinMode = !this.s.comment.pinMode;
        this.render();
        return;
      case 'place-pin': {
        if (!ev) return;
        const box = el.getBoundingClientRect();
        this.s.comment.pin = {
          x: Math.round(((ev.clientX - box.left) / box.width) * 1000) / 10,
          y: Math.round(((ev.clientY - box.top) / box.height) * 1000) / 10,
        };
        this.s.comment.pinMode = false;
        this.render();
        (document.querySelector('[data-bind="comment"]') as HTMLInputElement | null)?.focus();
        return;
      }
      case 'highlight-pin':
        this.s.comment.highlightedId = this.s.comment.highlightedId === id ? null : id;
        this.render();
        return;
      case 'clear-pin':
        this.s.comment.pin = undefined;
        this.render();
        return;
      case 'toggle-all-comments':
        this.s.comment.showAll = !this.s.comment.showAll;
        this.render();
        return;
      case 'post-comment': {
        const text = this.s.comment.text.trim();
        if (!text) return;
        await this.run('comment', async () => {
          await this.provider.addComment(f.slug, this.s.activeVersion, text, { pin: this.s.comment.pin });
          this.s.comment.text = '';
          this.s.comment.pin = undefined;
        });
        return;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Workflow steps
  // -------------------------------------------------------------------------

  private specContext(f: Feature): string {
    const tracks = (f.specs?.tracks ?? []).map((t) => `${t.title}: ${t.items.join('; ')}`).join('\n');
    const decisions = (f.specs?.decisions ?? [])
      .filter((d) => d.status === 'resolved')
      .map((d) => `Decision ${d.title}: ${d.resolution}`)
      .join('\n');
    return `One-pager: ${JSON.stringify(f.onePager ?? {})}\n${tracks}\n${decisions}`;
  }

  /** Classify the idea and run the right amount of process. */
  private async shape(forced?: Ceremony): Promise<void> {
    const f = this.f;
    if (!f) return;
    if (!f.idea.rawInput.trim()) {
      this.toast('Write or dictate an idea first.');
      return;
    }
    await this.run('shape', async () => {
      const ceremony = forced ?? classifyCeremony(f.idea.rawInput);
      f.ceremony = ceremony;

      if (ceremony === 'micro') {
        f.idea.challenges = [];
        f.onePager = { ...(await draftOnePager(f.title, f.idea, 'micro')), lockedAt: new Date().toISOString(), lockedBy: this.actor };
        f.specs = await breakdownSpecs(f.title, f.onePager, f.idea, 'micro');
        f.specs.greenlitBy = 'auto (micro change)';
        f.specs.greenlitAt = new Date().toISOString();
        f.stage = 'build';
        this.s.tab = 'build';
        this.s.previewKeyUi = false;
        const base = latestVersion(f)?.htmlContent ?? this.s.creator.html;
        const res = await applyPrompt(f.title, this.specContext(f), base, f.idea.rawInput, f.onePager);
        this.s.creator.kind = 'static-html';
        this.s.creator.html = res.html;
        this.s.creator.summary = res.summary;
        await this.persist(f);
        await this.note(f, `Idea classified as ${CEREMONY_NAME.micro}: fast-tracked straight to code.`);
        this.toast('Micro change — fast-tracked to Build. Review and publish.');
        return;
      }

      f.onePager = undefined;
      f.specs = undefined;
      f.idea.challenges = await challengeIdea(f.idea, ceremony);
      f.stage = 'one-pager';
      if (!f.idea.challenges.length) f.onePager = await draftOnePager(f.title, f.idea, ceremony);
      await this.persist(f);
      await this.note(f, `Idea classified as ${CEREMONY_NAME[ceremony]}; AI raised ${f.idea.challenges.length} challenge(s).`);
      this.toast(`Detected ${CEREMONY_NAME[ceremony]}. Answer the challenges to write the one-pager.`);
    });
  }

  private async greenlight(): Promise<void> {
    const f = this.f;
    if (!f?.specs) return;
    if (openCriticalDecisions(f) > 0) {
      this.toast('Resolve the critical decisions first.');
      return;
    }
    if (!f.specs.greenlitBy) {
      f.specs.greenlitBy = this.actor;
      f.specs.greenlitAt = new Date().toISOString();
      if (f.stage === 'specs') f.stage = 'build';
      await this.persist(f);
      await this.note(f, 'Specs greenlit. Building.');
    }
    if (!this.s.creator.html.trim()) {
      this.s.creator.html = f.specs.keyUi.html ?? latestVersion(f)?.htmlContent ?? generatePrototypeHtml(f.title, f.onePager);
      this.s.creator.summary = 'First build from specs';
    }
    this.s.tab = 'build';
    this.s.previewKeyUi = false;
    this.render();
  }

  private async publish(): Promise<void> {
    const f = this.f;
    if (!f) return;
    const c = this.s.creator;
    if (c.kind === 'graphic' ? !c.imageDataUrl : !c.html.trim()) {
      this.toast(c.kind === 'graphic' ? 'Choose an image first.' : 'Write or generate HTML first.');
      return;
    }
    await this.run('publish', async () => {
      const v = await this.provider.publishVersion({
        featureSlug: f.slug,
        kind: c.kind,
        title: `${f.title} update`,
        summary: c.summary || 'New version',
        htmlContent: c.kind === 'static-html' ? c.html : undefined,
        imageDataUrl: c.kind === 'graphic' ? c.imageDataUrl : undefined,
      });
      this.s.activeVersion = v.version;
      if (['idea', 'one-pager', 'specs', 'approved'].includes(f.stage)) f.stage = 'build';
      if (!f.tests.length && v.htmlContent) f.tests = generateTests(v.htmlContent);
      await this.persist(f);
      this.s.tab = 'verify';
      this.s.creator.summary = '';
      this.syncUrl();
      this.toast(`Published ${v.label}. Run the tests, then send to PM.`);
    });
  }

  // -------------------------------------------------------------------------
  // References
  // -------------------------------------------------------------------------

  private async loadReferenceImage(file: File): Promise<void> {
    const f = this.f;
    if (!f) return;
    try {
      const dataUrl = await downscaleImage(file);
      const prev = this.s.modal?.type === 'reference' ? this.s.modal : null;
      this.s.modal = {
        type: 'reference',
        source: 'screenshot',
        featureSlug: prev?.featureSlug ?? f.slug,
        version: prev?.version ?? latestVersion(f)?.version ?? 1,
        url: prev?.url ?? '',
        note: prev?.note ?? '',
        imageDataUrl: dataUrl,
      };
      this.render();
    } catch (err) {
      this.toast(err instanceof Error ? err.message : 'Could not read image');
    }
  }

  private bindDrawOverlay(): void {
    const overlay = document.getElementById('draw-overlay');
    if (!overlay) return;
    let start: { x: number; y: number } | null = null;
    let live: HTMLDivElement | null = null;
    const pct = (e: PointerEvent): { x: number; y: number } => {
      const b = overlay.getBoundingClientRect();
      return {
        x: Math.min(100, Math.max(0, ((e.clientX - b.left) / b.width) * 100)),
        y: Math.min(100, Math.max(0, ((e.clientY - b.top) / b.height) * 100)),
      };
    };
    overlay.addEventListener('pointerdown', (e) => {
      start = pct(e);
      overlay.setPointerCapture(e.pointerId);
      overlay.parentElement?.querySelectorAll('.draw-rect').forEach((n) => n.remove());
      live = document.createElement('div');
      live.className = 'draw-rect';
      overlay.parentElement?.append(live);
    });
    overlay.addEventListener('pointermove', (e) => {
      if (!start || !live) return;
      const p = pct(e);
      Object.assign(live.style, {
        left: `${Math.min(start.x, p.x)}%`,
        top: `${Math.min(start.y, p.y)}%`,
        width: `${Math.abs(p.x - start.x)}%`,
        height: `${Math.abs(p.y - start.y)}%`,
      });
    });
    overlay.addEventListener('pointerup', (e) => {
      if (!start || this.s.modal?.type !== 'reference') return;
      const p = pct(e);
      const rect = {
        x: Math.round(Math.min(start.x, p.x) * 10) / 10,
        y: Math.round(Math.min(start.y, p.y) * 10) / 10,
        w: Math.round(Math.abs(p.x - start.x) * 10) / 10,
        h: Math.round(Math.abs(p.y - start.y) * 10) / 10,
      };
      start = null;
      this.s.modal.rect = rect.w > 1 && rect.h > 1 ? rect : undefined;
      this.render();
    });
  }

  private async attachReference(): Promise<void> {
    const f = this.f;
    const m = this.s.modal;
    if (!f || m?.type !== 'reference') return;
    const n =
      f.idea.references.reduce((max, r) => Math.max(max, Number(r.label.replace(/\D/g, '')) || 0), 0) + 1;
    const ref: Reference = {
      id: `ref-${n}-${Date.now().toString(36)}`,
      label: `Ref ${n}`,
      note: m.note.trim(),
      source: m.source,
      rect: m.rect,
    };
    if (m.source === 'feature') {
      ref.featureSlug = m.featureSlug;
      ref.version = m.version;
      const frame = document.getElementById('ref-frame') as HTMLIFrameElement | null;
      if (frame) ref.elementHints = await requestElementHints(frame, m.rect ?? { x: 0, y: 0, w: 100, h: 100 });
    } else {
      ref.imageDataUrl = m.imageDataUrl;
      if (m.source === 'url') ref.sourceUrl = m.url.trim();
    }
    f.idea.references.push(ref);
    if (!f.idea.rawInput.includes(`[${ref.label}]`)) {
      f.idea.rawInput = `${f.idea.rawInput.trim()}${f.idea.rawInput.trim() ? ' ' : ''}[${ref.label}]`;
    }
    this.s.modal = null;
    this.render();
    await this.persist(f).catch((err: Error) => this.toast(err.message));
    this.toast(`${ref.label} attached${ref.elementHints?.length ? ` (${ref.elementHints[0]})` : ''}.`);
  }

  // -------------------------------------------------------------------------
  // Voice
  // -------------------------------------------------------------------------

  private toggleVoice(): void {
    if (this.s.listening && this.recognition) {
      this.recognition.stop();
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      this.toast('Voice input needs Chrome, Edge, or Safari.');
      return;
    }
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = navigator.language || 'en-US';
    rec.onresult = (ev) => {
      const spoken = Array.from({ length: ev.results.length }, (_, i) => ev.results[i][0].transcript).join(' ').trim();
      const f = this.f;
      if (spoken && f) {
        f.idea.rawInput = f.idea.rawInput.trim() ? `${f.idea.rawInput.trim()} ${spoken}` : spoken;
        void this.persist(f);
      }
    };
    rec.onerror = (ev) => this.toast(`Voice error: ${ev.error}`);
    rec.onend = () => {
      this.s.listening = false;
      this.render();
    };
    this.recognition = rec;
    this.s.listening = true;
    this.render();
    rec.start();
  }
}
