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

export type SyncStatus = 'rust-server' | 'local-studio';

/**
 * Production-process storage & collaboration.
 * Implemented by StudioWorkspaceProvider (Rust + SQLite backend, or local store fallback).
 * GitHub is used strictly for code.
 */
export interface WorkspaceProvider {
  getSyncStatus(): SyncStatus;
  getCurrentUser(): Promise<AuthUser | null>;
  signInWithToken(token: string): Promise<AuthUser>;
  signOut(): void;

  listFeatures(): Promise<Feature[]>;
  saveProcess(slug: string, title: string, process: ProcessState): Promise<void>;
  publishVersion(input: PublishVersionInput): Promise<PrototypeVersion>;
  addComment(
    slug: string,
    version: number,
    body: string,
    opts?: { pin?: PinPoint; isSystem?: boolean }
  ): Promise<FeedbackComment>;
  requestReview(
    slug: string,
    target: string,
    version: number,
    role: SpecialistRole,
    note: string,
    assignee?: string
  ): Promise<SpecialistReview>;
  signOffReview(slug: string, target: string, version: number, role: SpecialistRole): Promise<void>;
  recordE2EResult(slug: string, result: E2ERunResult): Promise<void>;
  approveVersion(slug: string, version: number): Promise<void>;
  /** Server-side headless browser screenshot of a public URL (Rust backend only). */
  snapshotUrl(url: string): Promise<string>;
}
