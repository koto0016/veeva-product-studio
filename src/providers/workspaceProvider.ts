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

export type SyncStatus = 'live' | 'fallback';

/**
 * Storage & collaboration abstraction.
 * Today implemented by GitHubWorkspaceProvider (GitHub Repo + Issues).
 * Later swappable for a Rust/Postgres/S3 backend without changing the UI.
 */
export interface WorkspaceProvider {
  readonly name: string;
  getSyncStatus(): SyncStatus;
  getCurrentUser(): Promise<AuthUser | null>;
  signInWithToken(token: string): Promise<AuthUser>;
  signOut(): void;

  listFeatures(): Promise<Feature[]>;
  saveBriefAndPlan(
    slug: string,
    title: string,
    brief: BriefState,
    plan?: ImplementationPlan
  ): Promise<Feature>;
  greenlightPlan(featureSlug: string): Promise<Feature>;
  publishVersion(input: PublishVersionInput): Promise<PrototypeVersion>;
  addComment(featureSlug: string, version: number, body: string, pin?: PinPoint): Promise<FeedbackComment>;
  requestSpecialistReview(
    featureSlug: string,
    target: 'plan' | 'version',
    version: number,
    role: SpecialistRole,
    note: string,
    assignee?: string
  ): Promise<SpecialistReview>;
  signOffReview(
    featureSlug: string,
    target: 'plan' | 'version',
    version: number,
    role: SpecialistRole
  ): Promise<SpecialistReview>;
  recordE2EResult(featureSlug: string, result: E2ERunResult): Promise<E2ERunResult>;
  approveVersion(featureSlug: string, version: number): Promise<Feature>;
}
