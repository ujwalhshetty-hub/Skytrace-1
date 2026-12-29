// src/lib/aiClient.ts
// Resilient client helper for SkyTrace /api/ai/* endpoints with timeout protection & automatic transient retry.

export async function postAiJson<T>(
  url: string,
  body: Record<string, unknown>,
  options: { timeoutMs?: number; retries?: number; fallbackLabel?: string } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 65_000;
  const maxAttempts = (options.retries ?? 1) + 1;
  const label = options.fallbackLabel ?? 'SkyTrace AI';

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => controller.abort(new Error(`${label} timed out. Please try again.`)),
      timeoutMs,
    );

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: Record<string, unknown> = {};
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          if (!res.ok) {
            const retriable = res.status >= 500 || res.status === 429;
            const err = new Error(`${label} temporarily unavailable (HTTP ${res.status}).`);
            if (retriable && attempt < maxAttempts) {
              lastError = err;
              await new Promise((r) => window.setTimeout(r, 700));
              continue;
            }
            throw err;
          }
          throw new Error(`Received an unexpected response format from ${label}.`);
        }
      }

      if (!res.ok) {
        const serverErr =
          typeof parsed.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : `${label} request failed (HTTP ${res.status}).`;
        const retriable = res.status >= 500 || res.status === 429;
        if (retriable && attempt < maxAttempts) {
          lastError = new Error(serverErr);
          await new Promise((r) => window.setTimeout(r, 700));
          continue;
        }
        throw new Error(serverErr);
      }

      return parsed as T;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'string'
            ? err
            : `${label} request could not be completed.`;
      lastError = new Error(msg);
      if (attempt < maxAttempts) {
        await new Promise((r) => window.setTimeout(r, 700));
        continue;
      }
    } finally {
      window.clearTimeout(timer);
    }
  }

  throw lastError ?? new Error(`${label} request failed.`);
}
