// src/components/MyObservatory.tsx
import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  Compass,
  EyeOff,
  Heart,
  Lock,
  MapPin,
  Plus,
  Search,
  Share2,
  Shield,
  SlidersHorizontal,
  Telescope,
  Trash2,
  X,
} from 'lucide-react';
import type { ObserverLocation, WeatherSnapshot } from '../lib/astronomy.ts';
import { computeEquipmentMetrics, evaluateObservingQuests } from '../lib/satellitesAndQuests.ts';
import type { EquipmentProfile, NavTab, ObservationRecord } from '../types/skytrace.ts';
import { AstroCardModal } from './AstroCardModal.tsx';
import { AstroDarkroomModal } from './AstroDarkroomModal.tsx';
import { MessierTrackerCard } from './MessierTrackerCard.tsx';
import { StarClusterTrackerCard } from './StarClusterTrackerCard.tsx';

interface MyObservatoryProps {
  observations: ObservationRecord[];
  location: ObserverLocation;
  weather: WeatherSnapshot | null;
  moonPhase: string;
  moonIlluminationPct: number;
  locationPrivacy: 'exact' | 'city' | 'hidden';
  onChangeLocationPrivacy: (p: 'exact' | 'city' | 'hidden') => void;
  onAddManualObservation: (obs: Omit<ObservationRecord, 'id'>) => Promise<void>;
  onDeleteObservation: (id: string | number) => Promise<void>;
  selectedObservation: ObservationRecord | null;
  onSelectObservation: (obs: ObservationRecord | null) => void;
  followedObjects?: string[];
  onToggleFollow?: (name: string) => void;
  onInspectTarget?: (nameOrId: string) => void;
  equipmentProfile?: EquipmentProfile | null;
  completedQuestIds?: string[];
  onToggleClaimQuest?: (questId: string) => void;
  onNavigateTab?: (tab: NavTab) => void;
}

export const MyObservatory: React.FC<MyObservatoryProps> = ({
  observations,
  location,
  weather,
  moonPhase,
  moonIlluminationPct,
  locationPrivacy,
  onChangeLocationPrivacy,
  onAddManualObservation,
  onDeleteObservation,
  selectedObservation,
  onSelectObservation,
  followedObjects = [],
  onToggleFollow,
  onInspectTarget,
  equipmentProfile,
  completedQuestIds = [],
  onToggleClaimQuest,
  onNavigateTab,
}) => {
  const quests = useMemo(
    () =>
      evaluateObservingQuests({
        observations,
        followedObjects,
        equipmentProfile,
        manualClaimedIds: completedQuestIds,
      }),
    [observations, followedObjects, equipmentProfile, completedQuestIds],
  );
  const completedQuestsCount = quests.filter((q) => q.completed).length;
  const gearMetrics = computeEquipmentMetrics(equipmentProfile);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [dateFilter, setDateFilter] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [shareCardObs, setShareCardObs] = useState<ObservationRecord | null>(null);
  const [darkroomObs, setDarkroomObs] = useState<ObservationRecord | null>(null);

  const [newTitle, setNewTitle] = useState('');
  const [newObject, setNewObject] = useState('');
  const [newCategory, setNewCategory] = useState('Visual Observation');
  const [newEquipment, setNewEquipment] = useState('');
  const [newExposure, setNewExposure] = useState('');
  const [newNotes, setNewNotes] = useState('');

  useEffect(() => {
    if (!showNewModal && !selectedObservation) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowNewModal(false);
        onSelectObservation(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showNewModal, selectedObservation, onSelectObservation]);

  const filtered = useMemo(() => {
    return observations.filter((o) => {
      const q = search.trim().toLowerCase();
      const matchSearch =
        !q ||
        o.title.toLowerCase().includes(q) ||
        o.objectName.toLowerCase().includes(q) ||
        (o.notes ?? '').toLowerCase().includes(q);
      const matchCat = categoryFilter === 'All' || o.objectCategory === categoryFilter;
      const matchDate = !dateFilter || o.observedAt.slice(0, 10) === dateFilter;
      return matchSearch && matchCat && matchDate;
    });
  }, [observations, search, categoryFilter, dateFilter]);

  const categories = ['All', ...Array.from(new Set(observations.map((o) => o.objectCategory)))];

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newObject.trim()) return;
    await onAddManualObservation({
      title: newTitle.trim(),
      objectName: newObject.trim(),
      objectCategory: newCategory,
      observedAt: new Date().toISOString(),
      locationName: locationPrivacy === 'hidden' ? 'Private Observatory' : location.city,
      latitude: locationPrivacy === 'exact' ? location.latitude : null,
      longitude: locationPrivacy === 'exact' ? location.longitude : null,
      hideExactLocation: locationPrivacy !== 'exact',
      weatherSummary: weather ? `${weather.temperatureC}°C, ${weather.conditionLabel}` : null,
      cloudCoverPct: weather?.cloudCoverPct ?? null,
      moonPhase,
      moonIlluminationPct,
      equipment: newEquipment.trim() || null,
      exposureSettings: newExposure.trim() || null,
      notes: newNotes.trim() || null,
      identifiedObjects: [],
      analysisSummary: null,
      uncertaintyNotes: null,
      originalImageData: null,
      reconstructedImageData: null,
      isReconstructed: false,
    });
    setNewTitle('');
    setNewObject('');
    setNewEquipment('');
    setNewExposure('');
    setNewNotes('');
    setShowNewModal(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">My Observatory</h1>
          <p className="text-xs text-slate-400">
            Personal astronomy journal — every AstroVision capture and sky log is saved automatically without inventing missing metadata
          </p>
        </div>

        <button
          onClick={() => setShowNewModal(true)}
          className="flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110"
        >
          <Plus className="h-4 w-4" />
          <span>Log Visual Observation</span>
        </button>
      </div>

      {/* Liked & Followed Sky Targets Section */}
      <section className="sky-panel rounded-2xl p-4 space-y-3 border border-rose-400/20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Heart className="h-4 w-4 text-rose-400 fill-rose-400/40" />
            <h2 className="font-display text-sm font-semibold text-white">
              Liked &amp; Followed Sky Targets ({followedObjects.length})
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">
            Tap any liked target to inspect its live sky coordinates &amp; minimum optics
          </span>
        </div>

        {followedObjects.length === 0 ? (
          <p className="text-xs text-slate-400">
            No liked targets yet. Tap the Heart button on any planet, galaxy, or nebula in Sky Explorer to save it here.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {followedObjects.map((name) => (
              <div
                key={name}
                className="flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-100"
              >
                <button
                  type="button"
                  onClick={() => onInspectTarget?.(name)}
                  className="font-medium hover:text-white transition"
                >
                  {name}
                </button>
                {onToggleFollow && (
                  <button
                    type="button"
                    onClick={() => onToggleFollow(name)}
                    aria-label={`Remove ${name} from liked targets`}
                    className="ml-1 rounded-full p-0.5 text-rose-300/80 hover:bg-rose-500/30 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Seasonal Observing Quests & Messier Catalog Progress */}
      <section className="sky-panel rounded-2xl p-4 sm:p-5 space-y-3 border border-amber-400/20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-amber-300" />
            <h2 className="font-display text-sm sm:text-base font-semibold text-white">
              Seasonal Observing Quests ({completedQuestsCount}/{quests.length} Complete)
            </h2>
          </div>
          <span className="font-mono text-[11px] text-sky-300 tabular-nums">
            Rig: {gearMetrics.summaryLabel}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 text-xs">
          {quests.map((q) => {
            const pct = Math.min(100, Math.round((q.progress / Math.max(1, q.targetGoal)) * 100));
            return (
              <div
                key={q.id}
                className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                  q.completed
                    ? 'border-emerald-400/40 bg-emerald-500/10'
                    : 'border-white/10 bg-slate-950/65'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-amber-300">
                      {q.season}
                    </span>
                    <span
                      className={`font-mono text-[10px] font-semibold tabular-nums ${
                        q.completed ? 'text-emerald-300' : 'text-slate-400'
                      }`}
                    >
                      {q.progress}/{q.targetGoal}
                    </span>
                  </div>
                  <p className="font-display text-sm font-semibold text-white flex items-center gap-1.5">
                    {q.completed && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                    <span>{q.title}</span>
                  </p>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{q.description}</p>
                </div>

                <div className="space-y-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all ${
                        q.completed ? 'bg-emerald-400' : 'bg-gradient-to-r from-sky-400 to-violet-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (q.nextExploreId && onInspectTarget) {
                          onInspectTarget(q.nextExploreId);
                        } else if (q.nextTab && onNavigateTab) {
                          onNavigateTab(q.nextTab);
                        }
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200"
                    >
                      <Compass className="h-3 w-3" />
                      <span>{q.nextTargetLabel}</span>
                    </button>

                    {onToggleClaimQuest && (
                      <button
                        type="button"
                        onClick={() => onToggleClaimQuest(q.id)}
                        className={`rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                          q.manuallyClaimed
                            ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-100'
                            : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {q.completed ? (q.manuallyClaimed ? 'Claimed ✓' : 'Auto-Earned') : 'Mark Complete'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Location Privacy Controls + Filters */}
      <div className="sky-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search object or notes..."
              className="rounded-xl border border-white/15 bg-slate-950/75 py-2 pl-8 pr-3 text-white placeholder:text-slate-500"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-slate-200"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            aria-label="Filter by date"
            className="rounded-xl border border-white/15 bg-slate-950/75 px-3 py-2 text-slate-200 font-mono"
          />
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Shield className="h-4 w-4 text-sky-400" />
          <span className="text-slate-400">Saved Location Privacy:</span>
          <div className="flex items-center gap-1 rounded-lg bg-slate-950/80 p-1">
            {(['city', 'exact', 'hidden'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => onChangeLocationPrivacy(mode)}
                className={`rounded-md px-2.5 py-1 capitalize transition ${
                  locationPrivacy === mode ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Observations List */}
      {filtered.length === 0 ? (
        <div className="sky-panel rounded-2xl p-12 text-center space-y-2">
          <Telescope className="mx-auto h-9 w-9 text-slate-500" />
          <p className="font-display text-base font-semibold text-white">No observations recorded yet</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Upload a night-sky photo in AstroVision or log a visual telescope session above to begin building your astronomy record.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((obs) => (
            <div
              key={obs.id}
              className="sky-panel sky-panel-interactive rounded-2xl overflow-hidden flex flex-col justify-between"
            >
              <button
                onClick={() => onSelectObservation(obs)}
                className="text-left flex-1 flex flex-col"
              >
                {obs.originalImageData ? (
                  <div className="grid grid-cols-2 gap-0.5 bg-black h-40 w-full overflow-hidden">
                    <img
                      src={obs.originalImageData}
                      alt={`${obs.title} original`}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                    <img
                      src={obs.reconstructedImageData || obs.originalImageData}
                      alt={`${obs.title} reconstructed`}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex h-28 w-full items-center justify-center bg-gradient-to-br from-slate-900 to-indigo-950/60">
                    <Telescope className="h-7 w-7 text-sky-300" />
                  </div>
                )}

                <div className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                    <span className="text-sky-300">{obs.objectCategory}</span>
                    <span>{new Date(obs.observedAt).toLocaleDateString()}</span>
                  </div>
                  <h2 className="font-display text-base font-semibold text-white truncate">{obs.title}</h2>
                  <p className="text-xs text-slate-300 truncate">Target: {obs.objectName}</p>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    {obs.hideExactLocation ? <Lock className="h-3 w-3" /> : <MapPin className="h-3 w-3" />}
                    <span className="truncate">{obs.locationName || 'Location hidden'}</span>
                  </div>
                </div>
              </button>

              <div className="border-t border-white/10 px-4 py-2.5 flex items-center justify-between text-xs">
                <button
                  onClick={() => onSelectObservation(obs)}
                  className="font-medium text-sky-300 hover:text-sky-200"
                >
                  Open Record
                </button>
                <button
                  onClick={() => onDeleteObservation(obs.id)}
                  aria-label="Delete observation"
                  className="text-slate-500 hover:text-rose-400 p-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <MessierTrackerCard
        observations={observations}
        location={location}
        onInspectTarget={onInspectTarget}
      />

      <StarClusterTrackerCard
        location={location}
        observations={observations}
        onFocusCluster={
          onInspectTarget
            ? (cluster) => onInspectTarget(cluster.entry.id)
            : undefined
        }
        actionLabel="Locate in Sky Explorer"
      />

      {/* Manual Log Modal */}
      {showNewModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowNewModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4"
        >
          <form onSubmit={handleSaveManual} className="sky-panel animate-view-enter w-full max-w-lg rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-white">Log Visual Observation</h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <input
                required
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Observation title (e.g. Jupiter Galilean Moons Transit)"
                className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-white"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  type="text"
                  value={newObject}
                  onChange={(e) => setNewObject(e.target.value)}
                  placeholder="Celestial object (e.g. Jupiter)"
                  className="rounded-xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-white"
                />
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="rounded-xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-white"
                >
                  <option>Visual Observation</option>
                  <option>Planetary</option>
                  <option>Deep Sky</option>
                  <option>Lunar</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={newEquipment}
                  onChange={(e) => setNewEquipment(e.target.value)}
                  placeholder="Telescope / Binoculars (optional)"
                  className="rounded-xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-white"
                />
                <input
                  type="text"
                  value={newExposure}
                  onChange={(e) => setNewExposure(e.target.value)}
                  placeholder="Eyepiece / Exposure (optional)"
                  className="rounded-xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-white"
                />
              </div>
              <textarea
                rows={3}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="Observation notes..."
                className="w-full rounded-xl border border-white/15 bg-slate-950/75 px-3.5 py-2.5 text-white"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 py-2.5 text-xs font-semibold text-white"
            >
              Save Observation Record
            </button>
          </form>
        </div>
      )}

      {/* Full Observation Detail Modal */}
      {selectedObservation && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelectObservation(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/84 p-4"
        >
          <div className="sky-panel animate-view-enter w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="font-mono text-xs text-sky-300">{selectedObservation.objectCategory}</p>
                <h2 className="font-display text-xl font-bold text-white">{selectedObservation.title}</h2>
                <p className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{new Date(selectedObservation.observedAt).toLocaleString()}</span>
                  <span aria-hidden="true">·</span>
                  {selectedObservation.hideExactLocation ? <EyeOff className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
                  <span>{selectedObservation.locationName || 'Location hidden'}</span>
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(selectedObservation.originalImageData || selectedObservation.reconstructedImageData) && (
                  <>
                    <button
                      type="button"
                      onClick={() => setDarkroomObs(selectedObservation)}
                      className="flex h-10 items-center gap-1.5 rounded-lg border border-violet-400/45 bg-violet-500/15 px-3 text-xs font-semibold text-violet-100 hover:bg-violet-500/25"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span>Darkroom</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShareCardObs(selectedObservation)}
                      className="flex h-10 items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/15 px-3 text-xs font-semibold text-sky-100 hover:bg-sky-500/25"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Share Card</span>
                    </button>
                  </>
                )}
                <button
                  onClick={() => onSelectObservation(null)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {selectedObservation.originalImageData && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-black overflow-hidden">
                  <p className="bg-slate-950 px-3 py-1.5 text-[11px] font-semibold text-white">ORIGINAL CAPTURE</p>
                  <img
                    src={selectedObservation.originalImageData}
                    alt="Original capture"
                    referrerPolicy="no-referrer"
                    className="w-full max-h-72 object-contain"
                  />
                </div>
                {selectedObservation.reconstructedImageData && (
                  <div className="rounded-xl border border-violet-400/30 bg-black overflow-hidden">
                    <p className="bg-slate-950 px-3 py-1.5 text-[11px] font-semibold text-violet-200">
                      AI-GENERATED CLEAR-SKY RECONSTRUCTION
                    </p>
                    <img
                      src={selectedObservation.reconstructedImageData}
                      alt="AI reconstructed view"
                      referrerPolicy="no-referrer"
                      className="w-full max-h-72 object-contain"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <p className="text-slate-400">Weather</p>
                <p className="mt-1 text-white">{selectedObservation.weatherSummary || 'Not recorded'}</p>
              </div>
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <p className="text-slate-400">Cloud Cover</p>
                <p className="mt-1 font-mono text-white tabular-nums">
                  {selectedObservation.cloudCoverPct !== null ? `${selectedObservation.cloudCoverPct}%` : 'Not recorded'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <p className="text-slate-400">Moon Conditions</p>
                <p className="mt-1 text-white">
                  {selectedObservation.moonPhase
                    ? `${selectedObservation.moonPhase} (${selectedObservation.moonIlluminationPct ?? '--'}%)`
                    : 'Not recorded'}
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <p className="text-slate-400">Equipment</p>
                <p className="mt-1 text-white">{selectedObservation.equipment || 'Not recorded'}</p>
              </div>
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <p className="text-slate-400">Exposure</p>
                <p className="mt-1 font-mono text-white">{selectedObservation.exposureSettings || 'Not recorded'}</p>
              </div>
              <div className="rounded-xl bg-slate-950/65 p-3 border border-white/10">
                <p className="text-slate-400">Target</p>
                <p className="mt-1 text-sky-300">{selectedObservation.objectName}</p>
              </div>
            </div>

            {selectedObservation.analysisSummary && (
              <div className="rounded-xl border border-white/10 bg-slate-950/65 p-4 text-xs space-y-1.5">
                <p className="font-semibold text-white">AstroVision Identification Summary</p>
                <p className="text-slate-300 leading-relaxed">{selectedObservation.analysisSummary}</p>
                {selectedObservation.uncertaintyNotes && (
                  <p className="text-amber-200/90 pt-1">Uncertainty: {selectedObservation.uncertaintyNotes}</p>
                )}
              </div>
            )}

            {selectedObservation.notes && (
              <div className="rounded-xl border border-white/10 bg-slate-950/65 p-4 text-xs">
                <p className="font-semibold text-white">Observer Notes</p>
                <p className="mt-1 text-slate-300">{selectedObservation.notes}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {shareCardObs && (shareCardObs.originalImageData || shareCardObs.reconstructedImageData) && (
        <AstroCardModal
          open={Boolean(shareCardObs)}
          onClose={() => setShareCardObs(null)}
          data={{
            imageDataUrl: shareCardObs.originalImageData || shareCardObs.reconstructedImageData || '',
            title: shareCardObs.title,
            objectName: shareCardObs.objectName,
            category: shareCardObs.objectCategory,
            observedAt: shareCardObs.observedAt,
            locationName: shareCardObs.hideExactLocation ? null : shareCardObs.locationName,
            equipment: shareCardObs.equipment,
            exposure: shareCardObs.exposureSettings,
            notes: shareCardObs.notes,
          }}
          layers={[
            ...(shareCardObs.originalImageData
              ? [{ id: 'orig', label: 'Original', dataUrl: shareCardObs.originalImageData }]
              : []),
            ...(shareCardObs.reconstructedImageData
              ? [{ id: 'recon', label: 'Reconstructed', dataUrl: shareCardObs.reconstructedImageData }]
              : []),
          ]}
        />
      )}

      {darkroomObs && (darkroomObs.originalImageData || darkroomObs.reconstructedImageData) && (
        <AstroDarkroomModal
          open={Boolean(darkroomObs)}
          onClose={() => setDarkroomObs(null)}
          imageUrl={darkroomObs.originalImageData || darkroomObs.reconstructedImageData || ''}
          metadata={{
            title: darkroomObs.title,
            objectName: darkroomObs.objectName,
            observedAt: darkroomObs.observedAt,
            equipment: darkroomObs.equipment,
            exposure: darkroomObs.exposureSettings,
            siteLat: darkroomObs.hideExactLocation ? null : darkroomObs.latitude,
            siteLon: darkroomObs.hideExactLocation ? null : darkroomObs.longitude,
            notes: darkroomObs.notes,
          }}
        />
      )}
    </div>
  );
};
