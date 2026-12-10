export type ArtifactKind = 'static-html' | 'graphic' | 'fullstack-preview';
export type BriefScope = 'improvement' | 'feature' | 'full-app';
export type SpecialistRole = 'Designer' | 'Data PM' | 'System Architect' | 'Security';

export interface ClarificationQA {
  id: string;
  question: string;
  reason: string; // e.g., "Conflict check", "Missing edge case", "Success metric"
  answer: string;
}

export interface DerivedSpec {
  summary: string;
  customerAndGoal: string;
  capabilities: string[];
  edgeCases: string[];
  successCriteria: string[];
  lockedAt?: string;
}

export interface ImplementationPlan {
  architecture: string;
  dataModel: string;
  uiFlow: string;
  testStrategy: string;
  greenlitBy?: string;
  greenlitAt?: string;
}

export interface BriefState {
  scope: BriefScope;
  rawInput: string;
  clarifications: ClarificationQA[];
  spec?: DerivedSpec;
}

export interface PinPoint {
  x: number; // percentage 0-100
  y: number; // percentage 0-100
}

export interface SpecialistReview {
  role: SpecialistRole;
  target: 'plan' | 'version';
  version: number;
  status: 'pending' | 'signed-off';
  requestedBy: string;
  assignee?: string;
  note: string;
  signedOffBy?: string;
}

export interface E2EStepResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface E2ERunResult {
  version: number;
  passed: boolean;
  total: number;
  passedCount: number;
  ranAt: string;
  ranBy: string;
  steps: E2EStepResult[];
}

export interface PrototypeVersion {
  version: number;
  label: string;
  kind: ArtifactKind;
  title: string;
  summary: string;
  createdAt: string;
  author: string;
  htmlContent?: string;
  imageDataUrl?: string;
  previewUrl?: string;
}

export interface FeedbackComment {
  id: string;
  author: string;
  authorAvatar?: string;
  version: number;
  body: string;
  createdAt: string;
  pin?: PinPoint;
  isSystem?: boolean;
}

export interface Feature {
  slug: string;
  title: string;
  issueNumber?: number;
  issueUrl?: string;
  brief: BriefState;
  plan?: ImplementationPlan;
  versions: PrototypeVersion[];
  comments: FeedbackComment[];
  reviews: SpecialistReview[];
  e2eResults: Record<number, E2ERunResult>;
  approvedVersion?: number;
  approvedBy?: string;
  approvedAt?: string;
}

export interface AuthUser {
  login: string;
  avatarUrl: string;
  name?: string;
}

export interface RepoConfig {
  owner: string;
  repo: string;
  branch: string;
}

export interface PublishVersionInput {
  featureSlug: string;
  kind: ArtifactKind;
  title: string;
  summary: string;
  htmlContent?: string;
  imageDataUrl?: string;
  previewUrl?: string;
}
