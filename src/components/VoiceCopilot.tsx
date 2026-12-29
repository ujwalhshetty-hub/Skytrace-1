// src/components/VoiceCopilot.tsx
// Hands-free Voice Copilot using real browser SpeechRecognition (with typed
// command fallback for unsupported browsers), speechSynthesis spoken replies,
// direct telescope/app command routing, and Gemini AI via /api/ai/assistant.
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, Send, Volume2, VolumeX, X } from 'lucide-react';
import { postAiJson } from '../lib/aiClient.ts';
import type { NavTab } from '../types/skytrace.ts';

export type VoiceTelescopeCommand =
  | { type: 'open-camera' }
  | { type: 'stop-camera' }
  | { type: 'open-connect' }
  | { type: 'freeze' }
  | { type: 'resume' }
  | { type: 'capture' }
  | { type: 'stack'; count: 5 | 10 | 15 }
  | { type: 'live-stack-start' }
  | { type: 'live-stack-stop' }
  | { type: 'lucky-stack' }
  | { type: 'record-start' }
  | { type: 'record-stop' }
  | { type: 'focus-toggle' }
  | { type: 'slew'; targetQuery: string }
  | { type: 'abort-slew' }
  | { type: 'auto-center' }
  | { type: 'next-target' };

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function summarizeForSpeech(text: string): string {
  const clean = text
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .split(/sources\s*&?\s*references:?/i)[0]
    .trim();
  const sentences = clean.match(/[^.!?]+[.!?]+/g);
  if (!sentences) return clean.slice(0, 260);
  return sentences.slice(0, 2).join(' ').slice(0, 320);
}

interface VoiceCopilotProps {
  open: boolean;
  onClose: () => void;
  nightVision: boolean;
  onSetNightVision: (enabled: boolean) => void;
  onNavigateTab: (tab: NavTab) => void;
  onRunTelescopeCommand: (cmd: VoiceTelescopeCommand) => Promise<string>;
  context: {
    locationName: string;
    weatherSummary?: string;
    cloudCoverPct?: number;
    moonPhase?: string;
    moonIlluminationPct?: number;
    visibleHighlights?: string[];
  };
}

export const VoiceCopilot: React.FC<VoiceCopilotProps> = ({
  open,
  onClose,
  nightVision,
  onSetNightVision,
  onNavigateTab,
  onRunTelescopeCommand,
  context,
}) => {
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [transcript, setTranscript] = useState('');
  const [manualText, setManualText] = useState('');
  const [reply, setReply] = useState<string>(
    'Say a command like “Slew to Jupiter”, “Capture frame”, “Start live stack”, “Night vision on”, or ask any astronomy question.',
  );
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const speechSupported = Boolean(getSpeechRecognitionCtor());
  const ttsSupported = typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined';

  const speak = (text: string) => {
    if (!speakReplies || !ttsSupported || !text.trim()) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(summarizeForSpeech(text));
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore TTS failure
    }
  };

  useEffect(() => {
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (!open && listening) {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
    }
  }, [open, listening]);

  const respond = (text: string) => {
    setReply(text);
    speak(text);
  };

  const handleUtterance = async (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    setTranscript(cleaned);
    setStatusError(null);
    const lower = cleaned.toLowerCase();

    // Global UI / Night Vision / Navigation commands
    if (/(night\s*vision|red\s*mode).*(on|enable|activate)|turn\s+on\s+(night\s*vision|red\s*mode)/.test(lower)) {
      onSetNightVision(true);
      respond('Red night-vision mode enabled.');
      return;
    }
    if (/(night\s*vision|red\s*mode).*(off|disable)|turn\s+off\s+(night\s*vision|red\s*mode)/.test(lower)) {
      onSetNightVision(false);
      respond('Night-vision mode turned off.');
      return;
    }
    if (/toggle\s+(night\s*vision|red\s*mode)/.test(lower)) {
      onSetNightVision(!nightVision);
      respond(!nightVision ? 'Red night-vision mode enabled.' : 'Night-vision mode turned off.');
      return;
    }
    if (/^(open|go to|show)\s+(home|dashboard)/.test(lower)) {
      onNavigateTab('home');
      respond('Opened Home dashboard.');
      return;
    }
    if (/^(open|go to|show)\s+(sky\s*explorer|star\s*map|explorer|3d\s*sky)/.test(lower)) {
      onNavigateTab('explorer');
      respond('Opened Sky Explorer.');
      return;
    }
    if (/^(open|go to|show)\s+(astro\s*vision|live\s*footage|telescope\s*view)/.test(lower)) {
      onNavigateTab('astrovision');
      respond('Opened AstroVision.');
      return;
    }
    if (/^(open|go to|show)\s+(calendar|cosmic\s*calendar|events)/.test(lower)) {
      onNavigateTab('calendar');
      respond('Opened Cosmic Calendar.');
      return;
    }
    if (/^(open|go to|show)\s+(observatory|journal|logbook)/.test(lower)) {
      onNavigateTab('observatory');
      respond('Opened My Observatory.');
      return;
    }
    if (/^(open|go to|show)\s+research/.test(lower)) {
      onNavigateTab('research');
      respond('Opened Research Lab.');
      return;
    }

    // Telescope & Live Viewfinder commands
    const runScope = async (cmd: VoiceTelescopeCommand) => {
      setBusy(true);
      try {
        const msg = await onRunTelescopeCommand(cmd);
        respond(msg);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to execute telescope command.';
        setStatusError(msg);
      } finally {
        setBusy(false);
      }
    };

    if (/^(abort|emergency\s*stop|stop\s*slew|stop\s*mount|halt)/.test(lower)) {
      await runScope({ type: 'abort-slew' });
      return;
    }
    const slewMatch = lower.match(/(?:slew|go|point|move|track)\s+(?:the\s+)?(?:telescope\s+|mount\s+)?to\s+(.+)/);
    if (slewMatch && slewMatch[1]) {
      await runScope({ type: 'slew', targetQuery: slewMatch[1].replace(/[.!?]+$/, '').trim() });
      return;
    }
    if (/connect\s+(a\s+)?telescope|telescope\s+setup/.test(lower)) {
      await runScope({ type: 'open-connect' });
      return;
    }
    if (/(open|start)\s+(live\s+)?(camera|feed|viewfinder)/.test(lower)) {
      await runScope({ type: 'open-camera' });
      return;
    }
    if (/(stop|close)\s+(live\s+)?(camera|feed|viewfinder)/.test(lower)) {
      await runScope({ type: 'stop-camera' });
      return;
    }
    if (/freeze(\s*frame)?|pause\s*(feed|camera|video)/.test(lower)) {
      await runScope({ type: 'freeze' });
      return;
    }
    if (/resume(\s*(feed|camera|video))?|unfreeze/.test(lower)) {
      await runScope({ type: 'resume' });
      return;
    }
    if (/(start|begin)\s+live\s*stack/.test(lower)) {
      await runScope({ type: 'live-stack-start' });
      return;
    }
    if (/(stop|pause|end)\s+live\s*stack/.test(lower)) {
      await runScope({ type: 'live-stack-stop' });
      return;
    }
    if (/lucky\s*(image|imaging|stack)/.test(lower)) {
      await runScope({ type: 'lucky-stack' });
      return;
    }
    const stackMatch = lower.match(/stack\s*(5|10|15)?/);
    if (stackMatch && /(start\s+stack|stack\s+(5|10|15|frames|now)|burst\s+stack)/.test(lower)) {
      const n = Number(stackMatch[1]);
      const count: 5 | 10 | 15 = n === 5 ? 5 : n === 15 ? 15 : 10;
      await runScope({ type: 'stack', count });
      return;
    }
    if (/(start|begin)\s+record/.test(lower)) {
      await runScope({ type: 'record-start' });
      return;
    }
    if (/(stop|end)\s+record/.test(lower)) {
      await runScope({ type: 'record-stop' });
      return;
    }
    if (/focus\s*assist|check\s*focus|toggle\s*focus/.test(lower)) {
      await runScope({ type: 'focus-toggle' });
      return;
    }
    if (/auto[\s-]*center|center\s*(target|object|star|planet)/.test(lower)) {
      await runScope({ type: 'auto-center' });
      return;
    }
    if (/next\s*(target|object|step)/.test(lower)) {
      await runScope({ type: 'next-target' });
      return;
    }
    if (/(capture|take|snap)\s*(a\s*)?(frame|photo|picture|image|shot)|analyze\s*(frame|sky)/.test(lower)) {
      await runScope({ type: 'capture' });
      return;
    }

    // Otherwise route to Gemini SkyTrace AI Assistant
    setBusy(true);
    try {
      const payload = await postAiJson<{ reply?: string; error?: string }>(
        '/api/ai/assistant',
        {
          message: cleaned,
          level: 'observatory',
          context,
        },
        { timeoutMs: 35_000, retries: 1, fallbackLabel: 'Voice Copilot AI' },
      );
      respond(payload.reply || 'I could not generate a response right now.');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to reach SkyTrace AI.');
    } finally {
      setBusy(false);
    }
  };

  const toggleListening = () => {
    setStatusError(null);
    if (listening) {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setStatusError('Voice recognition is unavailable in this browser. Type a command below instead.');
      return;
    }
    try {
      if (ttsSupported) window.speechSynthesis.cancel();
      const rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = navigator.language || 'en-US';
      let finalText = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interim += r[0].transcript;
        }
        setTranscript((finalText + interim).trim());
      };
      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setStatusError('Microphone permission denied. Allow mic access or type your command below.');
        } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
          setStatusError(`Voice input error: ${ev.error}`);
        }
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        const heard = finalText.trim();
        if (heard) {
          void handleUtterance(heard);
        }
      };
      recRef.current = rec;
      setTranscript('');
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setStatusError('Could not start microphone listening.');
    }
  };

  if (!open) return null;

  return (
    <aside
      aria-label="Hands-Free Voice Copilot"
      className="sky-panel fixed bottom-20 right-4 sm:bottom-5 sm:right-5 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl p-4 space-y-3 border border-sky-400/40 shadow-2xl"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleListening}
            aria-label={listening ? 'Stop listening' : 'Start listening'}
            className={`flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
              listening
                ? 'border-rose-400 bg-rose-500/30 text-rose-100'
                : 'border-sky-400/50 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <div>
            <h3 className="font-display text-sm font-semibold text-white">Voice Copilot</h3>
            <p className="text-[11px] text-slate-400">
              {listening ? 'Listening...' : busy ? 'Thinking...' : speechSupported ? 'Tap mic or type a command' : 'Typed command mode'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {ttsSupported && (
            <button
              type="button"
              onClick={() => {
                setSpeakReplies((v) => {
                  if (v) window.speechSynthesis.cancel();
                  return !v;
                });
              }}
              aria-label={speakReplies ? 'Mute spoken replies' : 'Enable spoken replies'}
              title={speakReplies ? 'Spoken replies on' : 'Spoken replies muted'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10"
            >
              {speakReplies ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-slate-500" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Voice Copilot"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {transcript && (
        <p className="text-[11px] text-sky-200 border-t border-white/10 pt-2">
          <span className="text-slate-400">You: </span>
          {transcript}
        </p>
      )}

      <div className="max-h-36 overflow-y-auto text-xs text-slate-200 leading-relaxed">
        {busy ? (
          <span className="inline-flex items-center gap-2 text-slate-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
            <span>Working on it...</span>
          </span>
        ) : (
          reply
        )}
      </div>

      {statusError && <p className="text-[11px] text-amber-300">{statusError}</p>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const txt = manualText.trim();
          if (!txt || busy) return;
          setManualText('');
          void handleUtterance(txt);
        }}
        className="flex items-center gap-1.5 border-t border-white/10 pt-2.5"
      >
        <input
          type="text"
          value={manualText}
          onChange={(e) => setManualText(e.target.value)}
          placeholder="Slew to Saturn, capture, night vision..."
          aria-label="Voice copilot command or question"
          className="flex-1 min-h-[36px] rounded-lg border border-white/15 bg-slate-950/90 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={busy || !manualText.trim()}
          aria-label="Send command"
          className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-45"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </aside>
  );
};
