import { createSampleFeature } from '../sampleData';
import type {
  AuthUser,
  E2ERunResult,
  Feature,
  FeedbackComment,
  PinPoint,
  ProcessState,
  PrototypeVersion,
  PublishVersionInput,
  SpecialistReview,
  SpecialistRole,
} from '../types';
import type { GitHubCodeStore } from './githubCodeStore';
import type { SyncStatus, WorkspaceProvider } from './workspaceProvider';

const LOCAL_STORE_KEY = 'vps_studio_store_v2';
const SERVER_URL_KEY = 'vps_studio_server_url';

export function getStudioServerUrl(): string {
  const stored = localStorage.getItem(SERVER_URL_KEY);
  if (stored !== null) return stored.trim().replace(/\/+$/, '');
  const envUrl = import.meta.env.VITE_STUDIO_API_URL as string | undefined;
  return (envUrl ?? '').trim().replace(/\/+$/, '');
}

export function saveStudioServerUrl(url: string): void {
  localStorage.setItem(SERVER_URL_KEY, url.trim().replace(/\/+$/, ''));
}

const now = (): string => new Date().toISOString();
const uid = (p: string): string => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * Veeva Product Studio is the system of record for the production process.
 * - Rust + SQLite backend when a Studio Server URL is configured (multi-computer).
 * - Local browser store otherwise (standalone demo on GitHub Pages).
 * GitHub is only used for code via GitHubCodeStore.
 */
export class StudioWorkspaceProvider implements WorkspaceProvider {
  private codeStore: GitHubCodeStore;
  private cache: Feature[] = [];
  private status: SyncStatus = 'local-studio';

  constructor(codeStore: GitHubCodeStore) {
    this.codeStore = codeStore;
  }

  getSyncStatus(): SyncStatus {
    return this.status;
  }

  getCurrentUser(): Promise<AuthUser | null> {
    return this.codeStore.getCurrentUser();
  }

  signInWithToken(token: string): Promise<AuthUser> {
    return this.codeStore.signInWithToken(token);
  }

  signOut(): void {
    this.codeStore.signOut();
  }

  private get remote(): boolean {
    return this.status === 'rust-server' && Boolean(getStudioServerUrl());
  }

  private async actor(fallback: string): Promise<string> {
    return (await this.codeStore.getCurrentUser())?.login ?? fallback;
  }

  private find(slug: string): Feature {
    const f = this.cache.find((x) => x.slug === slug);
    if (!f) throw new Error(`Unknown feature: ${slug}`);
    return f;
  }

  private persist(): void {
    if (this.remote) return;
    try {
      localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(this.cache));
    } catch {
      // Storage quota exceeded (large screenshots); keep in memory.
    }
  }

  private loadLocal(): Feature[] {
    try {
      const raw = localStorage.getItem(LOCAL_STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Feature[];
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {
      // ignore corrupt data
    }
    return [createSampleFeature()];
  }

  private async api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const base = getStudioServerUrl();
    if (!base) throw new Error('No Studio server configured');
    const user = await this.codeStore.getCurrentUser();
    const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
    if (init.body) headers['Content-Type'] = 'application/json';
    if (user?.login) headers['X-Studio-User'] = user.login;
    const res = await fetch(`${base}${path}`, { ...init, headers });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Studio server ${res.status}${text ? `: ${text}` : ''}`);
    }
    return (await res.json()) as T;
  }

  private async mergeRepoCode(features: Feature[]): Promise<Feature[]> {
    for (const f of features) {
      const repo = await this.codeStore.fetchVersionsForSlug(f.slug);
      if (!repo.length) continue;
      const byNum = new Map<number, PrototypeVersion>();
      for (const v of f.versions) byNum.set(v.version, v);
      for (const v of repo) byNum.set(v.version, { ...byNum.get(v.version), ...v });
      f.versions = [...byNum.values()].sort((a, b) => a.version - b.version);
    }
    return features;
  }

  async listFeatures(): Promise<Feature[]> {
    if (getStudioServerUrl()) {
      try {
        const features = await this.api<Feature[]>('/api/features');
        this.status = 'rust-server';
        this.cache = await this.mergeRepoCode(features);
        return this.cache;
      } catch {
        // fall back to local store
      }
    }
    this.status = 'local-studio';
    this.cache = await this.mergeRepoCode(this.loadLocal());
    return this.cache;
  }

  async saveProcess(slug: string, title: string, process: ProcessState): Promise<void> {
    if (this.remote) {
      await this.api(`/api/features/${encodeURIComponent(slug)}/process`, {
        method: 'PUT',
        body: JSON.stringify({ title, process }),
      });
    }
    const existing = this.cache.find((f) => f.slug === slug);
    if (existing) {
      Object.assign(existing, structuredClone(process), { title });
    } else {
      this.cache.push({
        slug,
        title,
        ...structuredClone(process),
        versions: [],
        comments: [],
        reviews: [],
        e2eResults: {},
      });
    }
    this.persist();
  }

  async publishVersion(input: PublishVersionInput): Promise<PrototypeVersion> {
    const feature = this.find(input.featureSlug);
    const user = await this.codeStore.getCurrentUser();
    const author = user?.login ?? 'creator';
    const next = feature.versions.reduce((m, v) => Math.max(m, v.version), 0) + 1;

    const version: PrototypeVersion = user
      ? await this.codeStore.publishCodeVersion(input, next, author)
      : {
          version: next,
          label: `v${next}`,
          kind: input.kind,
          title: input.title,
          summary: input.summary,
          createdAt: now(),
          author,
          htmlContent: input.htmlContent,
          imageDataUrl: input.imageDataUrl,
          previewUrl: input.previewUrl,
        };

    if (this.remote) {
      await this.api(`/api/features/${encodeURIComponent(input.featureSlug)}/versions`, {
        method: 'POST',
        body: JSON.stringify(version),
      });
    }
    feature.versions.push(version);
    feature.comments.push({
      id: uid('pub'),
      author,
      version: next,
      body: `Published ${version.label}: ${version.summary}`,
      createdAt: version.createdAt,
      isSystem: true,
    });
    this.persist();
    return version;
  }

  async addComment(
    slug: string,
    version: number,
    body: string,
    opts: { pin?: PinPoint; isSystem?: boolean } = {}
  ): Promise<FeedbackComment> {
    const feature = this.find(slug);
    const author = await this.actor('pm-user');
    let comment: FeedbackComment = {
      id: uid('c'),
      author,
      version,
      body: body.trim(),
      createdAt: now(),
      pin: opts.pin,
      isSystem: opts.isSystem || undefined,
    };
    if (this.remote) {
      comment = await this.api<FeedbackComment>(`/api/features/${encodeURIComponent(slug)}/comments`, {
        method: 'POST',
        body: JSON.stringify({ version, body: comment.body, pin: opts.pin, isSystem: Boolean(opts.isSystem) }),
      });
    }
    feature.comments.push(comment);
    this.persist();
    return comment;
  }

  async requestReview(
    slug: string,
    target: string,
    version: number,
    role: SpecialistRole,
    note: string,
    assignee?: string
  ): Promise<SpecialistReview> {
    const feature = this.find(slug);
    const actor = await this.actor('creator');
    const review: SpecialistReview = {
      role,
      target,
      version,
      status: 'pending',
      requestedBy: actor,
      assignee: assignee?.replace(/^@/, '').trim() || undefined,
      note: note.trim(),
    };
    if (this.remote) {
      await this.api(`/api/features/${encodeURIComponent(slug)}/reviews`, {
        method: 'POST',
        body: JSON.stringify(review),
      });
    }
    feature.reviews = feature.reviews.filter(
      (r) => !(r.role === role && r.target === target && r.version === version)
    );
    feature.reviews.push(review);
    feature.comments.push({
      id: uid('rev'),
      author: actor,
      version,
      body: `Requested ${role} review (${target}): ${review.note}`,
      createdAt: now(),
      isSystem: true,
    });
    this.persist();
    return review;
  }

  async signOffReview(slug: string, target: string, version: number, role: SpecialistRole): Promise<void> {
    const feature = this.find(slug);
    const actor = await this.actor('specialist');
    if (this.remote) {
      await this.api(`/api/features/${encodeURIComponent(slug)}/reviews/signoff`, {
        method: 'POST',
        body: JSON.stringify({ target, version, role }),
      });
    }
    const r = feature.reviews.find((x) => x.role === role && x.target === target && x.version === version);
    if (r) {
      r.status = 'signed-off';
      r.signedOffBy = actor;
    }
    feature.comments.push({
      id: uid('sign'),
      author: actor,
      version,
      body: `${role} signed off (${target}).`,
      createdAt: now(),
      isSystem: true,
    });
    this.persist();
  }

  async recordE2EResult(slug: string, result: E2ERunResult): Promise<void> {
    const feature = this.find(slug);
    if (this.remote) {
      await this.api(`/api/features/${encodeURIComponent(slug)}/e2e`, {
        method: 'POST',
        body: JSON.stringify(result),
      });
    }
    feature.e2eResults[result.version] = result;
    feature.comments.push({
      id: uid('e2e'),
      author: result.ranBy,
      version: result.version,
      body: `E2E ${result.passed ? 'PASSED' : 'FAILED'} (${result.passedCount}/${result.total}) on v${result.version}.`,
      createdAt: result.ranAt,
      isSystem: true,
    });
    this.persist();
  }

  async approveVersion(slug: string, version: number): Promise<void> {
    const feature = this.find(slug);
    const actor = await this.actor('pm-user');
    if (this.remote) {
      await this.api(`/api/features/${encodeURIComponent(slug)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ version }),
      });
    }
    feature.approvedVersion = version;
    feature.approvedBy = actor;
    feature.approvedAt = now();
    feature.stage = 'approved';
    feature.comments.push({
      id: uid('app'),
      author: actor,
      version,
      body: `Approved v${version} for release.`,
      createdAt: feature.approvedAt,
      isSystem: true,
    });
    this.persist();
  }

  async snapshotUrl(url: string): Promise<string> {
    if (!this.remote) {
      throw new Error('URL snapshots need the Studio server. Paste a screenshot (Cmd+V) instead.');
    }
    const res = await this.api<{ dataUrl: string }>('/api/snapshot', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
    return res.dataUrl;
  }
}
