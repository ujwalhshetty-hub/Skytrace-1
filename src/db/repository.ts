// src/db/repository.ts
import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  observations,
  researchNotes,
  users,
  type IdentifiedObjectRecord,
  type NotificationPrefs,
} from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          ...(displayName ? { displayName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserPreferences(
  uid: string,
  updates: {
    selectedLocationName?: string | null;
    selectedLat?: number | null;
    selectedLon?: number | null;
    locationPrivacy?: 'exact' | 'city' | 'hidden';
    followedObjects?: string[];
    notificationPrefs?: NotificationPrefs;
  },
) {
  try {
    const [updated] = await db
      .update(users)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid))
      .returning();
    return updated;
  } catch (error) {
    console.error('Database user update failed:', error);
    throw new Error('Failed to update user preferences.', { cause: error });
  }
}

export async function listObservationsForUid(uid: string) {
  try {
    return await db
      .select({
        id: observations.id,
        title: observations.title,
        objectName: observations.objectName,
        objectCategory: observations.objectCategory,
        observedAt: observations.observedAt,
        locationName: observations.locationName,
        latitude: observations.latitude,
        longitude: observations.longitude,
        hideExactLocation: observations.hideExactLocation,
        weatherSummary: observations.weatherSummary,
        cloudCoverPct: observations.cloudCoverPct,
        moonPhase: observations.moonPhase,
        moonIlluminationPct: observations.moonIlluminationPct,
        equipment: observations.equipment,
        exposureSettings: observations.exposureSettings,
        notes: observations.notes,
        identifiedObjects: observations.identifiedObjects,
        analysisSummary: observations.analysisSummary,
        uncertaintyNotes: observations.uncertaintyNotes,
        originalImageData: observations.originalImageData,
        reconstructedImageData: observations.reconstructedImageData,
        isReconstructed: observations.isReconstructed,
        createdAt: observations.createdAt,
      })
      .from(observations)
      .innerJoin(users, eq(observations.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(observations.observedAt))
      .limit(100);
  } catch (error) {
    console.error('Database query failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export interface CreateObservationInput {
  title: string;
  objectName: string;
  objectCategory: string;
  observedAt?: string;
  locationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  hideExactLocation?: boolean;
  weatherSummary?: string | null;
  cloudCoverPct?: number | null;
  moonPhase?: string | null;
  moonIlluminationPct?: number | null;
  equipment?: string | null;
  exposureSettings?: string | null;
  notes?: string | null;
  identifiedObjects?: IdentifiedObjectRecord[];
  analysisSummary?: string | null;
  uncertaintyNotes?: string | null;
  originalImageData?: string | null;
  reconstructedImageData?: string | null;
  isReconstructed?: boolean;
}

export async function createObservationForUser(userId: number, input: CreateObservationInput) {
  try {
    const parsedObservedAt = input.observedAt ? new Date(input.observedAt) : new Date();
    const safeObservedAt = Number.isNaN(parsedObservedAt.getTime()) ? new Date() : parsedObservedAt;
    const [created] = await db
      .insert(observations)
      .values({
        userId,
        title: input.title.trim().slice(0, 160),
        objectName: input.objectName.trim().slice(0, 120),
        objectCategory: input.objectCategory.trim().slice(0, 60),
        observedAt: safeObservedAt,
        locationName: input.locationName ? input.locationName.slice(0, 160) : null,
        latitude: input.hideExactLocation ? null : (input.latitude ?? null),
        longitude: input.hideExactLocation ? null : (input.longitude ?? null),
        hideExactLocation: Boolean(input.hideExactLocation),
        weatherSummary: input.weatherSummary ? input.weatherSummary.slice(0, 240) : null,
        cloudCoverPct: input.cloudCoverPct ?? null,
        moonPhase: input.moonPhase ? input.moonPhase.slice(0, 60) : null,
        moonIlluminationPct: input.moonIlluminationPct ?? null,
        equipment: input.equipment ? input.equipment.slice(0, 200) : null,
        exposureSettings: input.exposureSettings ? input.exposureSettings.slice(0, 200) : null,
        notes: input.notes ? input.notes.slice(0, 5000) : null,
        identifiedObjects: (input.identifiedObjects ?? []).slice(0, 50),
        analysisSummary: input.analysisSummary ? input.analysisSummary.slice(0, 4000) : null,
        uncertaintyNotes: input.uncertaintyNotes ? input.uncertaintyNotes.slice(0, 2000) : null,
        originalImageData: input.originalImageData ?? null,
        reconstructedImageData: input.reconstructedImageData ?? null,
        isReconstructed: Boolean(input.isReconstructed),
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database insert failed:', error);
    throw new Error('Failed to save observation.', { cause: error });
  }
}

export async function deleteObservationForUid(uid: string, observationId: number) {
  try {
    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.uid, uid));
    if (!user) return false;
    const deleted = await db
      .delete(observations)
      .where(and(eq(observations.id, observationId), eq(observations.userId, user.id)))
      .returning({ id: observations.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database delete failed:', error);
    throw new Error('Failed to delete observation.', { cause: error });
  }
}

export async function listResearchNotesForUid(uid: string) {
  try {
    return await db
      .select({
        id: researchNotes.id,
        datasetName: researchNotes.datasetName,
        targetId: researchNotes.targetId,
        anomalyScore: researchNotes.anomalyScore,
        findingsSummary: researchNotes.findingsSummary,
        citations: researchNotes.citations,
        createdAt: researchNotes.createdAt,
      })
      .from(researchNotes)
      .innerJoin(users, eq(researchNotes.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(researchNotes.createdAt))
      .limit(50);
  } catch (error) {
    console.error('Database research query failed:', error);
    throw new Error('Failed to load research notes.', { cause: error });
  }
}

export async function createResearchNoteForUser(
  userId: number,
  input: {
    datasetName: string;
    targetId: string;
    anomalyScore?: number | null;
    findingsSummary: string;
    citations?: string[];
  },
) {
  try {
    const [created] = await db
      .insert(researchNotes)
      .values({
        userId,
        datasetName: input.datasetName.slice(0, 120),
        targetId: input.targetId.slice(0, 120),
        anomalyScore: input.anomalyScore ?? null,
        findingsSummary: input.findingsSummary,
        citations: input.citations ?? [],
      })
      .returning();
    return created;
  } catch (error) {
    console.error('Database research insert failed:', error);
    throw new Error('Failed to save research note.', { cause: error });
  }
}
