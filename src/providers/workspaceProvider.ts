import type { AuthUser, Brief, Feature, FeedbackComment, PinPoint, PublishVersionInput, PrototypeVersion } from '../types';

/**
 * Storage & collaboration abstraction.
 * Today implemented by GitHubWorkspaceProvider (GitHub Repo + Issues).
 * Later swappable for a Rust/Postgres/S3 backend without changing the UI.
 */
export interface WorkspaceProvider {
  readonly name: string;
  getCurrentUser(): Promise<AuthUser | null>;
  signInWithToken(token: string): Promise<AuthUser>;
  signOut(): void;

  listFeatures(): Promise<Feature[]>;
  saveBrief(slug: string, title: string, brief: Brief): Promise<Feature>;
  publishVersion(input: PublishVersionInput): Promise<PrototypeVersion>;
  addComment(featureSlug: string, version: number, body: string, pin?: PinPoint): Promise<FeedbackComment>;
  approveVersion(featureSlug: string, version: number): Promise<Feature>;
}
