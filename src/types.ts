export type ArtifactKind = 'static-html' | 'graphic' | 'fullstack-preview';
export type SpecialistRole = 'Designer' | 'Data PM' | 'System Architect' | 'Security';

export interface SpecialistReview {
  role: SpecialistRole;
  version: number;
  status: 'pending' | 'signed-off';
  requestedBy: string;
  assignee?: string;
  note: string;
  signedOffBy?: string;
}

export interface Brief {
  who: string;
  problem: string;
  capability: string;
}

export interface PinPoint {
  x: number; // percentage 0-100
  y: number; // percentage 0-100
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
  brief: Brief;
  versions: PrototypeVersion[];
  comments: FeedbackComment[];
  reviews: SpecialistReview[];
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
