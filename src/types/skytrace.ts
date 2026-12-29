// src/types/skytrace.ts
export type NavTab =
  | 'home'
  | 'explorer'
  | 'astrovision'
  | 'research'
  | 'calendar'
  | 'observatory'
  | 'settings';

export interface IdentifiedObject {
  name: string;
  type: string;
  confidence: number;
  uncertainty: string;
  coordinates?: string;
  xPct?: number;
  yPct?: number;
}

export interface ObservationRecord {
  id: string | number;
  title: string;
  objectName: string;
  objectCategory: string;
  observedAt: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  hideExactLocation: boolean;
  weatherSummary: string | null;
  cloudCoverPct: number | null;
  moonPhase: string | null;
  moonIlluminationPct: number | null;
  equipment: string | null;
  exposureSettings: string | null;
  notes: string | null;
  identifiedObjects: IdentifiedObject[];
  analysisSummary: string | null;
  uncertaintyNotes: string | null;
  originalImageData: string | null;
  reconstructedImageData: string | null;
  isReconstructed: boolean;
  syncedToCloud?: boolean;
}

export interface EquipmentProfile {
  id: string;
  name: string;
  type: 'naked-eye' | 'binoculars' | 'telescope';
  apertureMm: number;
  focalLengthMm: number;
  eyepieceMm: number;
  barlowMultiplier: 1 | 2 | 3;
  apparentFovDeg: number;
}

export interface EquipmentMetrics {
  magnification: number;
  trueFovDeg: number;
  limitingMag: number;
  exitPupilMm: number;
  lightGatheringRatio: number;
  summaryLabel: string;
}

export interface ObservingQuest {
  id: string;
  title: string;
  season: string;
  description: string;
  targetGoal: number;
  progress: number;
  completed: boolean;
  manuallyClaimed: boolean;
  rewardTitle: string;
  nextTargetLabel: string;
  nextExploreId?: string;
  nextTab?: NavTab;
}

export interface NotificationSettings {
  enabled: boolean;
  quietStart: string;
  quietEnd: string;
  frequency: 'realtime' | 'daily' | 'weekly';
  categories: string[];
  pushEnabled?: boolean;
  equipmentProfile?: EquipmentProfile;
  completedQuestIds?: string[];
  messierCheckedIds?: string[];
  sequencerSteps?: Array<Record<string, unknown>>;
  darkroomPresets?: Array<{ id: string; label: string; settings: Record<string, number> }>;
  customHorizon?: number[];
}

export interface ResearchNoteRecord {
  id: string | number;
  datasetName: string;
  targetId: string;
  anomalyScore: number | null;
  findingsSummary: string;
  citations: string[];
  createdAt: string;
}
