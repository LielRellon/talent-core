// SSE consumer for the extension host (no EventSource in Node host). Uses fetch +
// ReadableStream, parses `id:` and `data:` frames, supports `Last-Event-ID` resume.
// Exports a pure `parseSseChunk` so the line parser is unit-testable on its own.

/**
 * Parse an SSE buffer; returns { events, leftover }.
 * `events` are { id, type, data } objects; `leftover` is partial trailing input.
 */
export function parseSseChunk(buffer) {
  const events = [];
  let leftover = buffer;
  let i;
  while ((i = leftover.indexOf("\n\n")) !== -1) {
    const frame = leftover.slice(0, i);
    leftover = leftover.slice(i + 2);
    let id = null, type = "message", data = "";
    for (const raw of frame.split("\n")) {
      const line = raw.replace(/\r$/, "");
      if (!line || line.startsWith(":")) continue;
      const idx = line.indexOf(":");
      const field = idx === -1 ? line : line.slice(0, idx);
      const value = idx === -1 ? "" : line.slice(idx + 1).replace(/^ /, "");
      if (field === "id") id = value;
      else if (field === "event") type = value;
      else if (field === "data") data += (data ? "\n" : "") + value;
    }
    // Skip comment/heartbeat frames that carry no data (and no explicit id).
    if (data === "" && id === null) continue;
    events.push({ id, type, data });
  }
  return { events, leftover };
}

/**
 * Subscribe to a run's events. Reconnects automatically on transport drop, sending
 * `Last-Event-ID` so the backend replays from the next seq.
 *
 * @returns {{ close(): void }}
 */
export function subscribeRun(runId, baseUrl, { onEvent, onConnection } = {}) {
  const url = `${baseUrl.replace(/\/$/, "")}/runs/${runId}/events`;
  let lastEventId = null;
  let closed = false;
  let reader = null;

  async function loop() {
    while (!closed) {
      try {
        onConnection?.("connecting");
        const headers = { Accept: "text/event-stream" };
        if (lastEventId !== null) headers["Last-Event-ID"] = String(lastEventId);
        const res = await fetch(url, { headers });
        if (!res.ok || !res.body) {
          onConnection?.("closed");
          return;
        }
        onConnection?.("open");
        reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buf = "";
        while (!closed) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const { events, leftover } = parseSseChunk(buf);
          buf = leftover;
          for (const f of events) {
            if (f.id !== null) lastEventId = f.id;
            if (!f.data) continue;
            try { onEvent?.(JSON.parse(f.data)); } catch { /* malformed frame */ }
          }
        }
      } catch {
        // transport drop — fall through to reconnect after a short backoff
      }
      if (closed) return;
      onConnection?.("reconnecting");
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  loop();

  return {
    close() {
      closed = true;
      try { reader?.cancel(); } catch { /* ignore */ }
      onConnection?.("closed");
    },
  };
}
