import type {
  AuthUser,
  Brief,
  Feature,
  FeedbackComment,
  PinPoint,
  PublishVersionInput,
  PrototypeVersion,
  SpecialistReview,
  SpecialistRole,
} from '../types';

/**
 * Storage & collaboration abstraction.
 * Today implemented by GitHubWorkspaceProvider (GitHub Repo + Issues).
 * Later swappable for a Rust/Postgres/S3 backend without changing the UI.
 */
export type SyncStatus = 'live' | 'fallback';

export interface WorkspaceProvider {
  readonly name: string;
  getSyncStatus(): SyncStatus;
  getCurrentUser(): Promise<AuthUser | null>;
  signInWithToken(token: string): Promise<AuthUser>;
  signOut(): void;

  listFeatures(): Promise<Feature[]>;
  saveBrief(slug: string, title: string, brief: Brief): Promise<Feature>;
  publishVersion(input: PublishVersionInput): Promise<PrototypeVersion>;
  addComment(featureSlug: string, version: number, body: string, pin?: PinPoint): Promise<FeedbackComment>;
  requestSpecialistReview(
    featureSlug: string,
    version: number,
    role: SpecialistRole,
    note: string,
    assignee?: string
  ): Promise<SpecialistReview>;
  signOffReview(featureSlug: string, version: number, role: SpecialistRole): Promise<SpecialistReview>;
  approveVersion(featureSlug: string, version: number): Promise<Feature>;
}
