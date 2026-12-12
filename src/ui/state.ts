import type { SyncStatus } from '../providers/workspaceProvider';
import type { ArtifactKind, AuthUser, Feature, PinPoint, PrototypeVersion, Rect, SpecialistRole } from '../types';

export type CreatorTab = 'specs' | 'build' | 'verify';

export interface ReferenceDraft {
  source: 'feature' | 'screenshot' | 'url';
  featureSlug: string;
  version: number;
  imageDataUrl?: string;
  url: string;
  rect?: Rect;
  note: string;
}

export type Modal =
  | { type: 'auth'; error?: string }
  | { type: 'settings' }
  | { type: 'new-feature' }
  | { type: 'expert'; target: string; role: SpecialistRole }
  | ({ type: 'reference' } & ReferenceDraft);

export interface UiState {
  user: AuthUser | null;
  features: Feature[];
  syncStatus: SyncStatus;
  activeSlug: string;
  activeVersion: number;
  tab: CreatorTab;
  previewKeyUi: boolean;
  shareMode: boolean;
  creator: {
    kind: ArtifactKind;
    html: string;
    imageDataUrl: string;
    summary: string;
    prompt: string;
  };
  comment: {
    text: string;
    pin?: PinPoint;
    pinMode: boolean;
    showAll: boolean;
    highlightedId: string | null;
  };
  decisionChoice: Record<string, number>;
  showTestDetails: boolean;
  modal: Modal | null;
  busy: string | null;
  toast: string;
  listening: boolean;
}

export function activeFeature(s: UiState): Feature | undefined {
  return s.features.find((f) => f.slug === s.activeSlug);
}

export function activeVersion(s: UiState): PrototypeVersion | undefined {
  return activeFeature(s)?.versions.find((v) => v.version === s.activeVersion);
}

export function latestVersion(f: Feature | undefined): PrototypeVersion | undefined {
  return f?.versions[f.versions.length - 1];
}

export function openCriticalDecisions(f: Feature | undefined): number {
  return (f?.specs?.decisions ?? []).filter((d) => d.critical && d.status !== 'resolved').length;
}

export function pmActionCount(f: Feature | undefined): number {
  if (!f) return 0;
  const decisions = (f.specs?.decisions ?? []).filter((d) => d.status === 'needs-pm').length;
  const keyUi = f.specs?.keyUi.status === 'needs-pm' ? 1 : 0;
  const review = f.stage === 'review' ? 1 : 0;
  return decisions + keyUi + review;
}
