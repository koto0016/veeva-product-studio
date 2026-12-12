// ---------- Process (Idea -> One-Pager -> Specs -> Code) ----------

export type Ceremony = 'micro' | 'feature' | 'major';
export type Stage = 'idea' | 'one-pager' | 'specs' | 'build' | 'review' | 'approved';
export type ArtifactKind = 'static-html' | 'graphic' | 'fullstack-preview';
export type SpecialistRole = 'Designer' | 'Data PM' | 'System Architect' | 'Security';

export interface Rect {
  x: number; // percentages 0-100 of the source surface
  y: number;
  w: number;
  h: number;
}

export interface Reference {
  id: string; // "ref-1"
  label: string; // "Ref 1"
  note: string; // what the PM means, e.g. "the search bar"
  source: 'feature' | 'screenshot' | 'url';
  featureSlug?: string;
  version?: number;
  sourceUrl?: string;
  imageDataUrl?: string; // downscaled screenshot / snapshot
  rect?: Rect;
  elementHints?: string[]; // DOM hints for feature references
}

export interface ChallengeQA {
  id: string;
  reason: string;
  question: string;
  answer: string;
}

export interface IdeaState {
  rawInput: string;
  references: Reference[];
  challenges: ChallengeQA[];
}

export interface OnePager {
  headline: string;
  whatItIs: string;
  forWhom: string;
  keyBoundary: string;
  outOfScope: string;
  successMetric: string;
  lockedAt?: string;
  lockedBy?: string;
}

export type SpecTrackId = 'change' | 'ux' | 'infra' | 'coding' | 'data';

export interface SpecTrack {
  id: SpecTrackId;
  title: string;
  items: string[];
  expertRole?: SpecialistRole;
}

export type DecisionStatus = 'open' | 'needs-pm' | 'needs-expert' | 'resolved';

export interface Decision {
  id: string;
  track: SpecTrackId;
  title: string;
  question: string;
  options: string[];
  recommended: number;
  critical: boolean;
  status: DecisionStatus;
  resolution?: string;
  resolvedBy?: string;
}

export interface KeyUiReview {
  status: 'none' | 'draft' | 'needs-pm' | 'approved';
  html?: string;
  approvedBy?: string;
  note?: string;
}

export interface SpecBundle {
  tracks: SpecTrack[];
  decisions: Decision[];
  keyUi: KeyUiReview;
  greenlitBy?: string;
  greenlitAt?: string;
}

export type TestAction = 'expectVisible' | 'click' | 'select' | 'fill' | 'expectText';

export interface TestStep {
  action: TestAction;
  selector: string;
  value?: string;
}

export interface TestCase {
  id: string;
  name: string;
  steps: TestStep[];
}

export interface ProcessState {
  ceremony: Ceremony;
  stage: Stage;
  idea: IdeaState;
  onePager?: OnePager;
  specs?: SpecBundle;
  tests: TestCase[];
}

// ---------- Collaboration records ----------

export interface PinPoint {
  x: number;
  y: number;
}

export interface SpecialistReview {
  role: SpecialistRole;
  target: string; // "track:ux" | "decision:<id>" | "version"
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

export interface Feature extends ProcessState {
  slug: string;
  title: string;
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

export function pickProcess(f: Feature): ProcessState {
  return {
    ceremony: f.ceremony,
    stage: f.stage,
    idea: f.idea,
    onePager: f.onePager,
    specs: f.specs,
    tests: f.tests,
  };
}
