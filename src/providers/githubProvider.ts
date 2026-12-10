import { INITIAL_SAMPLE_FEATURE } from '../sampleData';
import type {
  ArtifactKind,
  AuthUser,
  Brief,
  Feature,
  FeedbackComment,
  PinPoint,
  PrototypeVersion,
  PublishVersionInput,
  RepoConfig,
} from '../types';
import type { WorkspaceProvider } from './workspaceProvider';

const TOKEN_STORAGE_KEY = 'vps_github_token';
const API_BASE = 'https://api.github.com';

interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  labels: Array<{ name: string }>;
}

interface GitHubComment {
  id: number;
  body: string;
  created_at: string;
  user: { login: string; avatar_url: string } | null;
}

interface GitHubContentItem {
  name: string;
  path: string;
  type: 'file' | 'dir';
  sha: string;
  content?: string;
}

interface VersionManifest {
  version: number;
  label: string;
  kind: ArtifactKind;
  title: string;
  summary: string;
  createdAt: string;
  author: string;
  entryFile?: string;
  previewUrl?: string;
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'feature';
}

function formatIssueBody(slug: string, brief: Brief): string {
  return [
    `<!-- vps-slug:${slug} -->`,
    `### Who is the customer?`,
    brief.who.trim(),
    ``,
    `### What problem do they have?`,
    brief.problem.trim(),
    ``,
    `### What should they be able to do?`,
    brief.capability.trim(),
  ].join('\n');
}

function parseIssueBody(title: string, body: string | null): { slug: string; brief: Brief } {
  const text = body ?? '';
  const slugMatch = text.match(/<!--\s*vps-slug:([a-z0-9-]+)\s*-->/i);
  const slug = slugMatch ? slugMatch[1] : slugify(title);

  const extractSection = (heading: string): string => {
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`###\\s*${escaped}\\s*\\n([\\s\\S]*?)(?=\\n###|$)`, 'i');
    const match = text.match(regex);
    return match ? match[1].trim() : '';
  };

  return {
    slug,
    brief: {
      who: extractSection('Who is the customer?') || 'Not specified yet.',
      problem: extractSection('What problem do they have?') || 'Not specified yet.',
      capability: extractSection('What should they be able to do?') || 'Not specified yet.',
    },
  };
}

function parseComment(raw: GitHubComment): {
  comment: FeedbackComment;
  approved?: { version: number; by: string; at: string };
} {
  const author = raw.user?.login ?? 'github-user';
  const body = raw.body.trim();

  const approvedMatch = body.match(/^\[APPROVED\s+v(\d+)\]\s*([\s\S]*)$/i);
  if (approvedMatch) {
    const version = Number(approvedMatch[1]);
    return {
      comment: {
        id: String(raw.id),
        author,
        authorAvatar: raw.user?.avatar_url,
        version,
        body: approvedMatch[2].trim() || `Approved v${version}`,
        createdAt: raw.created_at,
        isSystem: true,
      },
      approved: { version, by: author, at: raw.created_at },
    };
  }

  const pinMatch = body.match(/^\[v(\d+)\s*@\s*x:([\d.]+)%,\s*y:([\d.]+)%\]\s*([\s\S]*)$/i);
  if (pinMatch) {
    return {
      comment: {
        id: String(raw.id),
        author,
        authorAvatar: raw.user?.avatar_url,
        version: Number(pinMatch[1]),
        pin: { x: Number(pinMatch[2]), y: Number(pinMatch[3]) },
        body: pinMatch[4].trim(),
        createdAt: raw.created_at,
      },
    };
  }

  const versionMatch = body.match(/^\[v(\d+)\]\s*([\s\S]*)$/i);
  if (versionMatch) {
    return {
      comment: {
        id: String(raw.id),
        author,
        authorAvatar: raw.user?.avatar_url,
        version: Number(versionMatch[1]),
        body: versionMatch[2].trim(),
        createdAt: raw.created_at,
      },
    };
  }

  return {
    comment: {
      id: String(raw.id),
      author,
      authorAvatar: raw.user?.avatar_url,
      version: 1,
      body,
      createdAt: raw.created_at,
    },
  };
}

export class GitHubWorkspaceProvider implements WorkspaceProvider {
  readonly name = 'GitHub';
  private config: RepoConfig;
  private cachedUser: AuthUser | null = null;
  private featuresCache: Feature[] = [];

  constructor(config: RepoConfig) {
    this.config = config;
  }

  private getToken(): string | null {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  }

  private async request<T>(path: string, init: RequestInit = {}, requireAuth = false): Promise<T> {
    const token = this.getToken();
    if (requireAuth && !token) {
      throw new Error('AUTH_REQUIRED');
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (init.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`GitHub API ${res.status}: ${errText}`);
    }
    return (await res.json()) as T;
  }

  async getCurrentUser(): Promise<AuthUser | null> {
    const token = this.getToken();
    if (!token) {
      this.cachedUser = null;
      return null;
    }
    if (this.cachedUser) return this.cachedUser;
    try {
      const data = await this.request<{ login: string; avatar_url: string; name?: string }>('/user');
      this.cachedUser = { login: data.login, avatarUrl: data.avatar_url, name: data.name };
      return this.cachedUser;
    } catch {
      return null;
    }
  }

  async signInWithToken(token: string): Promise<AuthUser> {
    const trimmed = token.trim();
    if (!trimmed) throw new Error('Please enter a GitHub token.');
    localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
    this.cachedUser = null;
    try {
      const user = await this.getCurrentUser();
      if (!user) throw new Error('Invalid GitHub token.');
      return user;
    } catch (err) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      throw err;
    }
  }

  signOut(): void {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    this.cachedUser = null;
  }

  private async fetchVersionsForSlug(slug: string): Promise<PrototypeVersion[]> {
    const { owner, repo, branch } = this.config;
    try {
      const dirs = await this.request<GitHubContentItem[]>(
        `/repos/${owner}/${repo}/contents/prototypes/${slug}?ref=${branch}`
      );
      const versionDirs = dirs
        .filter((item) => item.type === 'dir' && /^v\d+$/.test(item.name))
        .sort((a, b) => Number(a.name.slice(1)) - Number(b.name.slice(1)));

      const versions: PrototypeVersion[] = [];
      for (const dir of versionDirs) {
        const manifestRes = await this.request<GitHubContentItem>(
          `/repos/${owner}/${repo}/contents/${dir.path}/manifest.json?ref=${branch}`
        );
        if (!manifestRes.content) continue;
        const manifest = JSON.parse(decodeBase64Utf8(manifestRes.content)) as VersionManifest;

        const version: PrototypeVersion = {
          version: manifest.version,
          label: manifest.label,
          kind: manifest.kind,
          title: manifest.title,
          summary: manifest.summary,
          createdAt: manifest.createdAt,
          author: manifest.author,
          previewUrl: manifest.previewUrl,
        };

        const entry = manifest.entryFile ?? 'index.html';
        if (manifest.kind === 'static-html') {
          const htmlRes = await this.request<GitHubContentItem>(
            `/repos/${owner}/${repo}/contents/${dir.path}/${entry}?ref=${branch}`
          );
          if (htmlRes.content) {
            version.htmlContent = decodeBase64Utf8(htmlRes.content);
          }
        } else if (manifest.kind === 'graphic') {
          const imgRes = await this.request<GitHubContentItem>(
            `/repos/${owner}/${repo}/contents/${dir.path}/${entry}?ref=${branch}`
          );
          if (imgRes.content) {
            const ext = entry.split('.').pop()?.toLowerCase() ?? 'png';
            const mime = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'image/png';
            version.imageDataUrl = `data:${mime};base64,${imgRes.content.replace(/\s+/g, '')}`;
          }
        }
        versions.push(version);
      }
      return versions;
    } catch {
      return [];
    }
  }

  async listFeatures(): Promise<Feature[]> {
    const { owner, repo } = this.config;
    try {
      const issues = await this.request<GitHubIssue[]>(
        `/repos/${owner}/${repo}/issues?labels=product-studio&state=all&per_page=30&sort=created&direction=asc`
      );

      if (issues.length === 0) {
        this.featuresCache = [structuredClone(INITIAL_SAMPLE_FEATURE)];
        return this.featuresCache;
      }

      const features: Feature[] = [];
      for (const issue of issues) {
        const { slug, brief } = parseIssueBody(issue.title, issue.body);
        const rawComments = await this.request<GitHubComment[]>(
          `/repos/${owner}/${repo}/issues/${issue.number}/comments?per_page=100`
        );

        const comments: FeedbackComment[] = [];
        let approvedVersion: number | undefined;
        let approvedBy: string | undefined;
        let approvedAt: string | undefined;

        for (const raw of rawComments) {
          const parsed = parseComment(raw);
          comments.push(parsed.comment);
          if (parsed.approved) {
            approvedVersion = parsed.approved.version;
            approvedBy = parsed.approved.by;
            approvedAt = parsed.approved.at;
          }
        }

        let versions = await this.fetchVersionsForSlug(slug);
        if (versions.length === 0 && slug === INITIAL_SAMPLE_FEATURE.slug) {
          versions = structuredClone(INITIAL_SAMPLE_FEATURE.versions);
        }

        features.push({
          slug,
          title: issue.title,
          issueNumber: issue.number,
          issueUrl: issue.html_url,
          brief,
          versions,
          comments,
          approvedVersion,
          approvedBy,
          approvedAt,
        });
      }

      this.featuresCache = features;
      return features;
    } catch {
      // Offline or rate-limited fallback so the sample loop always works
      if (this.featuresCache.length === 0) {
        this.featuresCache = [structuredClone(INITIAL_SAMPLE_FEATURE)];
      }
      return this.featuresCache;
    }
  }

  async saveBrief(slug: string, title: string, brief: Brief): Promise<Feature> {
    const { owner, repo } = this.config;
    const existing = this.featuresCache.find((f) => f.slug === slug);
    const body = formatIssueBody(slug, brief);

    if (existing?.issueNumber) {
      const updated = await this.request<GitHubIssue>(
        `/repos/${owner}/${repo}/issues/${existing.issueNumber}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ title, body }),
        },
        true
      );
      existing.title = updated.title;
      existing.brief = brief;
      return existing;
    }

    const created = await this.request<GitHubIssue>(
      `/repos/${owner}/${repo}/issues`,
      {
        method: 'POST',
        body: JSON.stringify({
          title,
          body,
          labels: ['product-studio'],
        }),
      },
      true
    );

    const feature: Feature = {
      slug,
      title: created.title,
      issueNumber: created.number,
      issueUrl: created.html_url,
      brief,
      versions: existing?.versions ?? [],
      comments: existing?.comments ?? [],
    };
    this.featuresCache.push(feature);
    return feature;
  }

  private async putFile(path: string, base64Content: string, message: string): Promise<void> {
    const { owner, repo, branch } = this.config;
    let existingSha: string | undefined;
    try {
      const existing = await this.request<GitHubContentItem>(
        `/repos/${owner}/${repo}/contents/${path}?ref=${branch}`
      );
      existingSha = existing.sha;
    } catch {
      // File does not exist yet
    }

    await this.request(
      `/repos/${owner}/${repo}/contents/${path}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message,
          content: base64Content,
          branch,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      },
      true
    );
  }

  async publishVersion(input: PublishVersionInput): Promise<PrototypeVersion> {
    const user = await this.getCurrentUser();
    if (!user) throw new Error('AUTH_REQUIRED');

    const feature = this.featuresCache.find((f) => f.slug === input.featureSlug);
    const nextNum = feature
      ? feature.versions.reduce((max, v) => Math.max(max, v.version), 0) + 1
      : 1;
    const label = `v${nextNum}`;
    const baseDir = `prototypes/${input.featureSlug}/${label}`;

    let entryFile = 'index.html';
    if (input.kind === 'static-html') {
      const html = input.htmlContent ?? '<h1>Empty prototype</h1>';
      await this.putFile(
        `${baseDir}/index.html`,
        encodeBase64Utf8(html),
        `Publish ${input.featureSlug} ${label}`
      );
    } else if (input.kind === 'graphic' && input.imageDataUrl) {
      const match = input.imageDataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
      const ext = match?.[1]?.includes('svg') ? 'svg' : match?.[1]?.includes('jpeg') ? 'jpg' : 'png';
      entryFile = `graphic.${ext}`;
      const rawB64 = match ? match[2] : '';
      await this.putFile(
        `${baseDir}/${entryFile}`,
        rawB64,
        `Publish ${input.featureSlug} ${label} graphic`
      );
    }

    const manifest: VersionManifest = {
      version: nextNum,
      label,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      createdAt: new Date().toISOString(),
      author: user.login,
      entryFile,
      previewUrl: input.previewUrl,
    };

    await this.putFile(
      `${baseDir}/manifest.json`,
      encodeBase64Utf8(JSON.stringify(manifest, null, 2)),
      `Add manifest for ${input.featureSlug} ${label}`
    );

    const newVersion: PrototypeVersion = {
      version: nextNum,
      label,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      createdAt: manifest.createdAt,
      author: user.login,
      htmlContent: input.htmlContent,
      imageDataUrl: input.imageDataUrl,
      previewUrl: input.previewUrl,
    };

    if (feature) {
      feature.versions.push(newVersion);
      if (feature.issueNumber) {
        await this.addComment(
          feature.slug,
          nextNum,
          `Published ${label}: ${input.summary || input.title}`
        );
      }
    }

    return newVersion;
  }

  async addComment(
    featureSlug: string,
    version: number,
    body: string,
    pin?: PinPoint
  ): Promise<FeedbackComment> {
    const { owner, repo } = this.config;
    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature?.issueNumber) {
      throw new Error('Save the brief to a GitHub Issue first before commenting.');
    }

    const prefix = pin
      ? `[v${version} @ x:${pin.x.toFixed(1)}%, y:${pin.y.toFixed(1)}%]`
      : `[v${version}]`;

    const created = await this.request<GitHubComment>(
      `/repos/${owner}/${repo}/issues/${feature.issueNumber}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({ body: `${prefix} ${body.trim()}` }),
      },
      true
    );

    const parsed = parseComment(created).comment;
    feature.comments.push(parsed);
    return parsed;
  }

  async approveVersion(featureSlug: string, version: number): Promise<Feature> {
    const { owner, repo } = this.config;
    const user = await this.getCurrentUser();
    if (!user) throw new Error('AUTH_REQUIRED');

    const feature = this.featuresCache.find((f) => f.slug === featureSlug);
    if (!feature?.issueNumber) {
      throw new Error('Save the brief to a GitHub Issue first before approving.');
    }

    await this.request(
      `/repos/${owner}/${repo}/issues/${feature.issueNumber}/labels`,
      {
        method: 'POST',
        body: JSON.stringify({ labels: ['approved'] }),
      },
      true
    );

    const created = await this.request<GitHubComment>(
      `/repos/${owner}/${repo}/issues/${feature.issueNumber}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({
          body: `[APPROVED v${version}] Approved by @${user.login} for release.`,
        }),
      },
      true
    );

    feature.approvedVersion = version;
    feature.approvedBy = user.login;
    feature.approvedAt = created.created_at;
    feature.comments.push(parseComment(created).comment);
    return feature;
  }
}
