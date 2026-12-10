import { INITIAL_SAMPLE_FEATURE } from '../sampleData';
import type {
  AuthUser,
  BriefState,
  E2ERunResult,
  Feature,
  FeedbackComment,
  ImplementationPlan,
  PinPoint,
  PrototypeVersion,
  PublishVersionInput,
  SpecialistReview,
  SpecialistRole,
} from '../types';
import type { GitHubCodeStore } from './githubCodeStore';
import type { SyncStatus, WorkspaceProvider } from './workspaceProvider';

const LOCAL_STORE_KEY = 'vps_studio_process_store_v1';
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

/**
 * Veeva Product Studio provider:
 * - Holds ALL production-process data inside the Studio backend (Rust + SQLite)
 *   or its local browser store when running standalone without a backend URL.
 * - Uses GitHub ONLY for source/prototype code via GitHubCodeStore (zero GitHub Issues).
 */
export class StudioWorkspaceProvider implements WorkspaceProvider {
  readonly name = 'Veeva Product Studio';
  private codeStore: GitHubCodeStore;
  private featuresCache: Feature[] = [];
  private syncStatus: SyncStatus = 'local-studio';

  constructor(codeStore: GitHubCodeStore) {
    this.codeStore = codeStore;
  }

  getSyncStatus(): SyncStatus {
    return this.syncStatus;
  }

  async getCurrentUser(): Promise<AuthUser | null> {
    return this.codeStore.getCurrentUser();
  }

  async signInWithToken(token: string): Promise<AuthUser> {
    return this.codeStore.signInWithToken(token);
  }

  signOut(): void {
    this.codeStore.signOut();
  }

  private loadLocalStore(): Feature[] {
    try {
      const raw = localStorage.getItem(LOCAL_STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Feature[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore corrupted storage
    }
    const seed = [structuredClone(INITIAL_SAMPLE_FEATURE)];
    this.saveLocalStore(seed);
    return seed;
  }

  private saveLocalStore(features: Feature[]): void {
    try {
      localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(features));
    } catch {
      // ignore quota errors
    }
  }

  private async apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const baseUrl = getStudioServerUrl();
    if (!baseUrl) {
      throw new Error('NO_SERVER_URL');
    }
    const user = await this.codeStore.getCurrentUser();
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
    };
    if (init.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (user?.login) {
      headers['X-Studio-User'] = user.login;
    }

    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    if (!res.ok) {
      throw new Error(`Studio API ${res.status}`);
    }
    return (await res.json()) as T;
  }

  private async mergeGitHubCodeVersions(features: Feature[]): Promise<Feature[]> {
    for (const feature of features) {
      const repoVersions = await this.codeStore.fetchVersionsForSlug(feature.slug);
      if (repoVersions.length > 0) {
        const byVersion = new Map<number, PrototypeVersion>();
        for (const v of feature.versions) byVersion.set(v.version, v);
        for (const rv of repoVersions) byVersion.set(rv.version, rv);
        feature.versions = Array.from(byVersion.values()).sort((a, b) => a.version - b.version);
      }
    }
    return features;
  }

  async listFeatures(): Promise<Feature[]> {
    const baseUrl = getStudioServerUrl();
    if (baseUrl) {
      try {
        const features = await this.apiRequest<Feature[]>('/api/features');
        this.syncStatus = 'rust-server';
        this.featuresCache = await this.mergeGitHubCodeVersions(features);
        return this.featuresCache;
      } catch {
        // Fall through to built-in local Studio store if server is unreachable
      }
    }

    this.syncStatus = 'local-studio';
    const local = this.loadLocalStore();
    this.featuresCache = await this.mergeGitHubCodeVersions(local);
    return this.featuresCache;
  }

  async saveBriefAndPlan(
    slug: string,
    title: string,
    brief: BriefState,
    plan?: ImplementationPlan
  ): Promise<Feature> {
    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      const updated = await this.apiRequest<Feature>(
        `/api/features/${encodeURIComponent(slug)}/brief`,
        {
          method: 'PUT',
          body: JSON.stringify({ title, brief, plan }),
        }
      );
      const idx = this.featuresCache.findIndex((f) => f.slug === slug);
      if (idx >= 0) this.featuresCache[idx] = { ...this.featuresCache[idx], ...updated };
      else this.featuresCache.push(updated);
      return updated;
    }

    let existing = this.featuresCache.find((f) => f.slug === slug);
    if (existing) {
      existing.title = title;
      existing.brief = structuredClone(brief);
      if (plan) existing.plan = structuredClone(plan);
    } else {
      existing = {
        slug,
        title,
        brief: structuredClone(brief),
        plan: plan ? structuredClone(plan) : undefined,
        versions: [],
        comments: [],
        reviews: [],
        e2eResults: {},
      };
      this.featuresCache.push(existing);
    }
    this.saveLocalStore(this.featuresCache);
    return existing;
  }

  async greenlightPlan(featureSlug: string): Promise<Feature> {
    const user = await this.codeStore.getCurrentUser();
    const actor = user?.login ?? 'creator';

    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      const updated = await this.apiRequest<Feature>(
        `/api/features/${encodeURIComponent(featureSlug)}/greenlight`,
        {
          method: 'POST',
          body: JSON.stringify({ actor }),
        }
      );
      const idx = this.featuresCache.findIndex((f) => f.slug === featureSlug);
      if (idx >= 0) this.featuresCache[idx] = updated;
      return updated;
    }

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature) throw new Error('Feature not found.');
    if (!feature.plan) {
      feature.plan = { architecture: '', dataModel: '', uiFlow: '', testStrategy: '' };
    }
    feature.plan.greenlitBy = actor;
    feature.plan.greenlitAt = new Date().toISOString();
    feature.comments.push({
      id: `sys-${Date.now()}`,
      author: actor,
      version: 1,
      body: `Greenlit implementation plan by @${actor}.`,
      createdAt: new Date().toISOString(),
      isSystem: true,
    });
    this.saveLocalStore(this.featuresCache);
    return feature;
  }

  async publishVersion(input: PublishVersionInput): Promise<PrototypeVersion> {
    const user = await this.codeStore.getCurrentUser();
    const feature = this.featuresCache.find((f) => f.slug === input.featureSlug);
    const nextNum = feature
      ? feature.versions.reduce((max, v) => Math.max(max, v.version), 0) + 1
      : 1;
    const author = user?.login ?? 'creator';

    // Push code to GitHub if signed in with GitHub token; otherwise create version in Studio Store
    let published: PrototypeVersion;
    if (user) {
      published = await this.codeStore.publishCodeVersion(input, nextNum, author);
    } else {
      published = {
        version: nextNum,
        label: `v${nextNum}`,
        kind: input.kind,
        title: input.title,
        summary: input.summary,
        createdAt: new Date().toISOString(),
        author,
        htmlContent: input.htmlContent,
        imageDataUrl: input.imageDataUrl,
        previewUrl: input.previewUrl,
      };
    }

    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      await this.apiRequest(
        `/api/features/${encodeURIComponent(input.featureSlug)}/versions`,
        {
          method: 'POST',
          body: JSON.stringify(published),
        }
      );
    }

    if (feature) {
      feature.versions.push(published);
      feature.comments.push({
        id: `pub-${Date.now()}`,
        author,
        version: published.version,
        body: `Published ${published.label}: ${published.summary}`,
        createdAt: published.createdAt,
        isSystem: true,
      });
    }
    this.saveLocalStore(this.featuresCache);
    return published;
  }

  async addComment(
    featureSlug: string,
    version: number,
    body: string,
    pin?: PinPoint
  ): Promise<FeedbackComment> {
    const user = await this.codeStore.getCurrentUser();
    const author = user?.login ?? 'pm-user';

    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      const comment = await this.apiRequest<FeedbackComment>(
        `/api/features/${encodeURIComponent(featureSlug)}/comments`,
        {
          method: 'POST',
          body: JSON.stringify({ version, body: body.trim(), pin, author }),
        }
      );
      this.featuresCache.find((f) => f.slug === featureSlug)?.comments.push(comment);
      return comment;
    }

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature) throw new Error('Feature not found.');
    const comment: FeedbackComment = {
      id: `c-${Date.now()}`,
      author,
      version,
      body: body.trim(),
      createdAt: new Date().toISOString(),
      pin,
    };
    feature.comments.push(comment);
    this.saveLocalStore(this.featuresCache);
    return comment;
  }

  async requestSpecialistReview(
    featureSlug: string,
    target: 'plan' | 'version',
    version: number,
    role: SpecialistRole,
    note: string,
    assignee?: string
  ): Promise<SpecialistReview> {
    const user = await this.codeStore.getCurrentUser();
    const actor = user?.login ?? 'creator';
    const cleanAssignee = assignee?.replace(/^@/, '').trim() || undefined;

    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      const review = await this.apiRequest<SpecialistReview>(
        `/api/features/${encodeURIComponent(featureSlug)}/reviews`,
        {
          method: 'POST',
          body: JSON.stringify({
            target,
            version,
            role,
            note: note.trim(),
            assignee: cleanAssignee,
            requestedBy: actor,
          }),
        }
      );
      const feature = this.featuresCache.find((f) => f.slug === featureSlug);
      if (feature) {
        const idx = feature.reviews.findIndex(
          (r) => r.role === role && r.target === target && r.version === version
        );
        if (idx >= 0) feature.reviews[idx] = review;
        else feature.reviews.push(review);
      }
      return review;
    }

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature) throw new Error('Feature not found.');
    const review: SpecialistReview = {
      role,
      target,
      version,
      status: 'pending',
      requestedBy: actor,
      assignee: cleanAssignee,
      note: note.trim(),
    };
    const idx = feature.reviews.findIndex(
      (r) => r.role === role && r.target === target && r.version === version
    );
    if (idx >= 0) feature.reviews[idx] = review;
    else feature.reviews.push(review);

    feature.comments.push({
      id: `rev-${Date.now()}`,
      author: actor,
      version,
      body: `Requested ${role} review (${target}): ${note.trim()}`,
      createdAt: new Date().toISOString(),
      isSystem: true,
    });
    this.saveLocalStore(this.featuresCache);
    return review;
  }

  async signOffReview(
    featureSlug: string,
    target: 'plan' | 'version',
    version: number,
    role: SpecialistRole
  ): Promise<SpecialistReview> {
    const user = await this.codeStore.getCurrentUser();
    const actor = user?.login ?? 'specialist';

    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      const review = await this.apiRequest<SpecialistReview>(
        `/api/features/${encodeURIComponent(featureSlug)}/reviews/signoff`,
        {
          method: 'POST',
          body: JSON.stringify({ target, version, role, signedOffBy: actor }),
        }
      );
      const feature = this.featuresCache.find((f) => f.slug === featureSlug);
      const local = feature?.reviews.find(
        (r) => r.role === role && r.target === target && r.version === version
      );
      if (local) {
        local.status = 'signed-off';
        local.signedOffBy = actor;
      }
      return review;
    }

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature) throw new Error('Feature not found.');
    let review = feature.reviews.find(
      (r) => r.role === role && r.target === target && r.version === version
    );
    if (!review) {
      review = {
        role,
        target,
        version,
        status: 'signed-off',
        requestedBy: actor,
        note: '',
        signedOffBy: actor,
      };
      feature.reviews.push(review);
    } else {
      review.status = 'signed-off';
      review.signedOffBy = actor;
    }
    feature.comments.push({
      id: `sign-${Date.now()}`,
      author: actor,
      version,
      body: `${role} signed off (${target}) by @${actor}.`,
      createdAt: new Date().toISOString(),
      isSystem: true,
    });
    this.saveLocalStore(this.featuresCache);
    return review;
  }

  async recordE2EResult(featureSlug: string, result: E2ERunResult): Promise<E2ERunResult> {
    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      await this.apiRequest(
        `/api/features/${encodeURIComponent(featureSlug)}/e2e`,
        {
          method: 'POST',
          body: JSON.stringify(result),
        }
      );
    }

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (feature) {
      feature.e2eResults[result.version] = result;
      const label = result.passed ? 'PASSED' : 'FAILED';
      feature.comments.push({
        id: `e2e-${Date.now()}`,
        author: result.ranBy,
        version: result.version,
        body: `E2E ${label} (${result.passedCount}/${result.total} checks) on v${result.version}.`,
        createdAt: result.ranAt,
        isSystem: true,
      });
      this.saveLocalStore(this.featuresCache);
    }
    return result;
  }

  async approveVersion(featureSlug: string, version: number): Promise<Feature> {
    const user = await this.codeStore.getCurrentUser();
    const actor = user?.login ?? 'pm-user';

    if (this.syncStatus === 'rust-server' && getStudioServerUrl()) {
      const updated = await this.apiRequest<Feature>(
        `/api/features/${encodeURIComponent(featureSlug)}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ version, approvedBy: actor }),
        }
      );
      const idx = this.featuresCache.findIndex((f) => f.slug === featureSlug);
      if (idx >= 0) this.featuresCache[idx] = updated;
      return updated;
    }

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature) throw new Error('Feature not found.');
    feature.approvedVersion = version;
    feature.approvedBy = actor;
    feature.approvedAt = new Date().toISOString();
    feature.comments.push({
      id: `app-${Date.now()}`,
      author: actor,
      version,
      body: `Approved v${version} by @${actor} for release.`,
      createdAt: feature.approvedAt,
      isSystem: true,
    });
    this.saveLocalStore(this.featuresCache);
    return feature;
  }
}
