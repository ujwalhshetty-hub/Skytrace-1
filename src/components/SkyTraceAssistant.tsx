// src/components/SkyTraceAssistant.tsx
import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Loader2, RotateCcw, Send, Sparkles } from 'lucide-react';
import { postAiJson } from '../lib/aiClient.ts';
import type { ObserverLocation, WeatherSnapshot } from '../lib/astronomy.ts';

interface SkyTraceAssistantProps {
  location: ObserverLocation;
  weather: WeatherSnapshot | null;
  moonPhase: string;
  moonIlluminationPct: number;
  visibleHighlights: string[];
  compact?: boolean;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model?: string;
}

const SUGGESTIONS = [
  'What can I observe tonight?',
  'Why does Saturn have rings?',
  'Explain gravitational lensing & dark matter halos',
  'When is the next meteor shower visible here?',
];

function renderFormattedLine(line: string, lineIdx: number): React.ReactNode {
  const trimmed = line.trim();
  const isHeading = /^#{1,4}\s+/.test(trimmed);
  const isBullet = /^[-*•]\s+/.test(trimmed);
  const cleanText = isHeading
    ? trimmed.replace(/^#{1,4}\s+/, '')
    : isBullet
      ? trimmed.replace(/^[-*•]\s+/, '')
      : line;

  const segments = cleanText.split(/(\*\*[^*]+\*\*)/g);
  const formatted = segments.map((seg, i) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={i} className="font-semibold text-white">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{seg}</React.Fragment>;
  });

  if (isHeading) {
    return (
      <span key={lineIdx} className="block font-display text-xs font-semibold text-sky-300 mt-2 mb-0.5">
        {formatted}
      </span>
    );
  }
  if (isBullet) {
    return (
      <span key={lineIdx} className="flex items-start gap-1.5 pl-1 mt-0.5">
        <span className="text-sky-400 shrink-0">•</span>
        <span>{formatted}</span>
      </span>
    );
  }
  if (!trimmed) {
    return <span key={lineIdx} className="block h-1.5" />;
  }
  return (
    <span key={lineIdx} className="block">
      {formatted}
    </span>
  );
}

export const SkyTraceAssistant: React.FC<SkyTraceAssistantProps> = ({
  location,
  weather,
  moonPhase,
  moonIlluminationPct,
  visibleHighlights,
  compact = false,
}) => {
  const [level, setLevel] = useState<'beginner' | 'observatory' | 'astrophysics'>('observatory');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `Ready for astronomy guidance at ${location.city}. Ask about tonight’s visible targets, astrophysical phenomena, or telescope planning.`,
    },
  ]);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, loading]);

  const resetChat = () => {
    if (loading) return;
    setError(null);
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        text: `Ready for astronomy guidance at ${location.city}. Ask about tonight’s visible targets, astrophysical phenomena, or telescope planning.`,
      },
    ]);
  };

  const sendPrompt = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || loading) return;
    setError(null);
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: q };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const data = await postAiJson<{ reply?: string; model?: string; error?: string }>(
        '/api/ai/assistant',
        {
          message: q,
          level,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          context: {
            locationName: location.label,
            weatherSummary: weather ? `${weather.temperatureC}°C, ${weather.conditionLabel}` : 'Weather offline',
            cloudCoverPct: weather?.cloudCoverPct ?? undefined,
            moonPhase,
            moonIlluminationPct,
            visibleHighlights,
          },
        },
        { timeoutMs: 65_000, retries: 1, fallbackLabel: 'SkyTrace AI' },
      );
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply || 'No response received.',
          model: data.model,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="sky-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pr-9 sm:pr-10">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/20 border border-violet-400/30">
            <Sparkles className="h-4 w-4 text-violet-300" />
          </div>
          <div>
            <h3 className="font-display text-base font-semibold text-white">SkyTrace AI Assistant</h3>
            <p className="text-xs text-slate-400">Cited astronomy intelligence · Distinguishes established science from hypotheses</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {messages.length > 1 && (
            <button
              type="button"
              onClick={resetChat}
              disabled={loading}
              title="Reset conversation"
              className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10 disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
          <div className="flex items-center gap-1 rounded-lg bg-slate-950/80 p-1">
            {(['beginner', 'observatory', 'astrophysics'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevel(lvl)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition ${
                  level === lvl ? 'bg-sky-500/25 text-sky-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Suggestion Prompts */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={loading}
            onClick={() => sendPrompt(s)}
            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-300 transition hover:border-sky-400/40 hover:text-white disabled:opacity-45"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Conversation History */}
      <div className={`space-y-3 overflow-y-auto pr-1 ${compact ? 'max-h-56' : 'max-h-72'}`}>
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl px-4 py-3 text-xs leading-relaxed ${
              m.role === 'user'
                ? 'ml-8 bg-sky-500/15 border border-sky-400/25 text-sky-50 whitespace-pre-wrap'
                : 'mr-4 bg-slate-950/75 border border-white/10 text-slate-200'
            }`}
          >
            {m.role === 'assistant' && (
              <span className="mb-1 flex items-center justify-between gap-2 text-[11px] font-medium text-violet-300">
                <span className="flex items-center gap-1.5">
                  <BookOpen className="h-3 w-3" />
                  SkyTrace AI
                </span>
                {m.model && (
                  <span className="font-mono text-[10px] text-cyan-300/90 border border-cyan-400/25 bg-cyan-500/10 rounded px-1.5 py-0.5">
                    {m.model}
                  </span>
                )}
              </span>
            )}
            {m.role === 'assistant' ? m.text.split('\n').map(renderFormattedLine) : m.text}
          </div>
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-sky-300 px-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>Synthesizing astronomical references...</span>
          </div>
        )}
        {error && <p className="text-xs text-rose-400 px-2">{error}</p>}
        <div ref={endRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about tonight’s sky, planets, eclipses, or astrophysics..."
          className="flex-1 rounded-xl border border-white/15 bg-slate-950/80 px-4 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none min-h-[44px]"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          aria-label="Send astronomy question"
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-gradient-to-r from-sky-500 to-violet-600 px-4 text-white transition hover:brightness-110 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};
