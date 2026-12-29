// src/db/schema.ts
import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface NotificationPrefs {
  enabled: boolean;
  quietStart: string;
  quietEnd: string;
  frequency: 'realtime' | 'daily' | 'weekly';
  categories: string[];
  pushEnabled?: boolean;
  equipmentProfile?: {
    id: string;
    name: string;
    type: 'naked-eye' | 'binoculars' | 'telescope';
    apertureMm: number;
    focalLengthMm: number;
    eyepieceMm: number;
    barlowMultiplier: 1 | 2 | 3;
    apparentFovDeg: number;
  };
  completedQuestIds?: string[];
  messierCheckedIds?: string[];
  sequencerSteps?: Array<Record<string, unknown>>;
  darkroomPresets?: Array<{ id: string; label: string; settings: Record<string, number> }>;
  customHorizon?: number[];
}

export interface IdentifiedObjectRecord {
  name: string;
  type: string;
  confidence: number;
  uncertainty: string;
  coordinates?: string;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  selectedLocationName: text('selected_location_name'),
  selectedLat: doublePrecision('selected_lat'),
  selectedLon: doublePrecision('selected_lon'),
  locationPrivacy: text('location_privacy').notNull().default('city'),
  followedObjects: jsonb('followed_objects').$type<string[]>().notNull().default([]),
  notificationPrefs: jsonb('notification_prefs')
    .$type<NotificationPrefs>()
    .notNull()
    .default({
      enabled: true,
      quietStart: '23:00',
      quietEnd: '06:00',
      frequency: 'daily',
      categories: ['meteor_showers', 'clear_sky', 'planets', 'eclipses', 'iss_passes'],
    }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const observations = pgTable('observations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  objectName: text('object_name').notNull(),
  objectCategory: text('object_category').notNull(),
  observedAt: timestamp('observed_at').defaultNow().notNull(),
  locationName: text('location_name'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  hideExactLocation: boolean('hide_exact_location').notNull().default(false),
  weatherSummary: text('weather_summary'),
  cloudCoverPct: integer('cloud_cover_pct'),
  moonPhase: text('moon_phase'),
  moonIlluminationPct: integer('moon_illumination_pct'),
  equipment: text('equipment'),
  exposureSettings: text('exposure_settings'),
  notes: text('notes'),
  identifiedObjects: jsonb('identified_objects')
    .$type<IdentifiedObjectRecord[]>()
    .notNull()
    .default([]),
  analysisSummary: text('analysis_summary'),
  uncertaintyNotes: text('uncertainty_notes'),
  originalImageData: text('original_image_data'),
  reconstructedImageData: text('reconstructed_image_data'),
  isReconstructed: boolean('is_reconstructed').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const researchNotes = pgTable('research_notes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  datasetName: text('dataset_name').notNull(),
  targetId: text('target_id').notNull(),
  anomalyScore: doublePrecision('anomaly_score'),
  findingsSummary: text('findings_summary').notNull(),
  citations: jsonb('citations').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  observations: many(observations),
  researchNotes: many(researchNotes),
}));

export const observationsRelations = relations(observations, ({ one }) => ({
  author: one(users, {
    fields: [observations.userId],
    references: [users.id],
  }),
}));

export const researchNotesRelations = relations(researchNotes, ({ one }) => ({
  author: one(users, {
    fields: [researchNotes.userId],
    references: [users.id],
  }),
}));
