import type {
  ArtifactKind,
  AuthUser,
  PrototypeVersion,
  PublishVersionInput,
  RepoConfig,
} from '../types';

const TOKEN_STORAGE_KEY = 'vps_github_token';
const API_BASE = 'https://api.github.com';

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

/**
 * GitHub adapter used STRICTLY for code & prototype source files + user identity.
 * Never creates or reads GitHub Issues / tickets.
 */
export class GitHubCodeStore {
  private config: RepoConfig;
  private cachedUser: AuthUser | null = null;

  constructor(config: RepoConfig) {
    this.config = config;
  }

  getToken(): string | null {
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
      if (res.status === 401) {
        throw new Error('GitHub authentication failed (401). Please check your token.');
      }
      if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
        throw new Error('GitHub API rate limit reached.');
      }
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
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      this.cachedUser = null;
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

  async fetchVersionsForSlug(slug: string): Promise<PrototypeVersion[]> {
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
            const mime =
              ext === 'svg'
                ? 'image/svg+xml'
                : ext === 'jpg' || ext === 'jpeg'
                  ? 'image/jpeg'
                  : 'image/png';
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

  async publishCodeVersion(
    input: PublishVersionInput,
    versionNum: number,
    author: string
  ): Promise<PrototypeVersion> {
    const label = `v${versionNum}`;
    const baseDir = `prototypes/${input.featureSlug}/${label}`;

    let entryFile = 'index.html';
    if (input.kind === 'static-html') {
      const html = input.htmlContent ?? '<h1>Empty prototype</h1>';
      await this.putFile(
        `${baseDir}/index.html`,
        encodeBase64Utf8(html),
        `Publish code ${input.featureSlug} ${label}`
      );
    } else if (input.kind === 'graphic' && input.imageDataUrl) {
      const match = input.imageDataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
      const ext = match?.[1]?.includes('svg')
        ? 'svg'
        : match?.[1]?.includes('jpeg')
          ? 'jpg'
          : 'png';
      entryFile = `graphic.${ext}`;
      const rawB64 = match ? match[2] : '';
      await this.putFile(
        `${baseDir}/${entryFile}`,
        rawB64,
        `Publish graphic ${input.featureSlug} ${label}`
      );
    }

    const manifest: VersionManifest = {
      version: versionNum,
      label,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      createdAt: new Date().toISOString(),
      author,
      entryFile,
      previewUrl: input.previewUrl,
    };

    await this.putFile(
      `${baseDir}/manifest.json`,
      encodeBase64Utf8(JSON.stringify(manifest, null, 2)),
      `Add manifest for ${input.featureSlug} ${label}`
    );

    return {
      version: versionNum,
      label,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      createdAt: manifest.createdAt,
      author,
      htmlContent: input.htmlContent,
      imageDataUrl: input.imageDataUrl,
      previewUrl: input.previewUrl,
    };
  }
}
