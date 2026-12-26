import { InputError } from "../shared/input.js";
import { mediaUrl } from "../shared/validation.js";
import { transportError, UpstreamError } from "./errors.js";
import type { Transport } from "./instagram.js";
import { watchdog } from "./scheduler.js";

export const isAllowedMediaUrl = mediaUrl;
const REDIRECTS = new Set([301,302,303,307,308]);
const MAX_STREAMS = 4;

type Range = {start: number | null; end: number | null};
export function parseRange(raw: string | undefined): Range | null {
  if (raw === undefined) return null;
  const syntax = /^bytes=(\d*)-(\d*)$/.exec(raw);
  if (!syntax || raw.length > 40) throw new InputError("Invalid media byte range.");
  const start = syntax[1] ? Number(syntax[1]) : null;
  const end = syntax[2] ? Number(syntax[2]) : null;
  if ((start !== null && !Number.isSafeInteger(start)) || (end !== null && !Number.isSafeInteger(end)) ||
      (start === null ? !end : end !== null && end < start)) throw new InputError("Invalid media byte range.");
  return {start, end};
}

function validateRange(header: string | null, range: Range | null, length: number | null): number {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? "");
  if (!range || !match) throw new UpstreamError("bad_response");
  const start = Number(match[1]), end = Number(match[2]), total = Number(match[3]);
  if (![start,end,total].every(Number.isSafeInteger) || start > end || end >= total ||
      (length !== null && length !== end - start + 1)) throw new UpstreamError("bad_response");
  if (range.start === null ? (start !== Math.max(0, total - (range.end ?? 0)) || end !== total - 1) :
      (start !== range.start || (range.end !== null && end > range.end))) throw new UpstreamError("bad_response");
  return end - start + 1;
}

function mediaHeaders(res: Response, range: Range | null): {headers:Headers; length:number | null} {
  const headers = new Headers({
    "Content-Security-Policy":"default-src 'none'; sandbox",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
  });
  const contentRange = res.headers.get("content-range");
  if (res.status === 416 && range && contentRange && /^bytes \*\/\d{1,15}$/.test(contentRange)) {
    headers.set("content-range", contentRange);
    return {headers, length:0};
  }
  if (res.status === 403 || res.status === 401) throw new UpstreamError("denied");
  if (res.status === 404 || res.status === 410) throw new UpstreamError("not_found");
  if (res.status === 429) throw new UpstreamError("rate_limited");
  if (res.status >= 500) throw new UpstreamError("temporary");
  if (res.status !== 200 && res.status !== 206) throw new UpstreamError("bad_response");
  const type = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!type || !/^(?:image\/(?:jpeg|png|webp|gif|avif)|video\/(?:mp4|webm|quicktime))$/.test(type) ||
      (res.headers.get("content-encoding") ?? "identity") !== "identity") throw new UpstreamError("bad_response");
  headers.set("content-type", type);
  const raw = res.headers.get("content-length");
  let length = raw === null ? null : Number(raw);
  if (raw !== null && (!/^\d+$/.test(raw) || !Number.isSafeInteger(length) || length === 0)) throw new UpstreamError("bad_response");
  if (res.status === 206) {
    length = validateRange(contentRange,range,length);
    headers.set("content-range", String(contentRange));
  } else if (contentRange !== null) throw new UpstreamError("bad_response");
  if (length !== null) headers.set("content-length", String(length));
  if (res.headers.get("accept-ranges") === "bytes") headers.set("accept-ranges","bytes");
  return { headers, length };
}

/** CDN streaming has a separate bounded pool. A slot belongs to the body until completion or cancellation. */
export class MediaProxy {
  private active = 0;
  private readonly queue = new Set<() => void>();
  constructor(
    private readonly transport: Transport = (url,init) => fetch(url,init),
    private readonly hosted = false,
    private readonly headerMs = 15000,
    private readonly idleMs = 20000,
  ) {}

  private async acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.active < MAX_STREAMS) { this.active++; return; }
    if (this.queue.size >= (this.hosted ? 4 : 24)) throw new UpstreamError("temporary");
    return new Promise((resolve, reject) => {
      const cancel = () => { this.queue.delete(admit); reject(signal.reason); };
      const admit = () => { signal.removeEventListener("abort", cancel); resolve(); };
      this.queue.add(admit);
      signal.addEventListener("abort", cancel, {once:true});
    });
  }

  private release(): void {
    const next = this.queue.values().next().value;
    if (next) { this.queue.delete(next); next(); }
    else this.active--;
  }

  async stream(target: URL, rangeHeader?: string, caller = new AbortController().signal): Promise<Response> {
    const range = parseRange(rangeHeader);
    const controller = new AbortController();
    const timeout = () => controller.abort(new DOMException("Media deadline reached.","TimeoutError"));
    const deadline = watchdog(this.headerMs, timeout);
    const signal = AbortSignal.any([caller,controller.signal]);
    const max = (this.hosted ? 32 : 256) * 1024 * 1024;
    let acquired = false;
    let response: Response | undefined;
    const finish = () => {
      deadline.stop();
      if (acquired) this.release();
      acquired = false;
    };
    try {
      await this.acquire(signal);
      acquired = true;
      let next: URL | null = mediaUrl(target.href);
      for (let i=0; i<=3; i++) {
        if (!next) throw new UpstreamError("bad_response");
        signal.throwIfAborted();
        response = await this.transport(next.href, {
          headers: { "Accept-Encoding":"identity", Referer:"https://www.instagram.com/", ...(rangeHeader ? {Range:rangeHeader} : {}) },
          redirect:"manual", signal,
        });
        signal.throwIfAborted();
        if (!REDIRECTS.has(response.status)) break;
        void response.body?.cancel().catch(() => undefined);
        const location = response.headers.get("location");
        if (!location || i === 3) throw new UpstreamError("bad_response");
        try { next = mediaUrl(new URL(location,next).href); } catch { throw new UpstreamError("bad_response"); }
      }
      if (!response) throw new UpstreamError("bad_response");
      const { headers, length } = mediaHeaders(response,range);
      if (response.status === 416) {
        void response.body?.cancel().catch(() => undefined);
        finish();
        return new Response(null,{status:416, headers});
      }
      if (!response.body || (length !== null && length > max)) throw new UpstreamError("bad_response");
      const reader = response.body.getReader();
      deadline.stop();
      const idle = watchdog(this.idleMs, timeout);
      let bytes = 0;
      let done = false;
      const stop = () => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", stop);
        idle.stop();
        void reader.cancel().catch(() => undefined);
        finish();
      };
      signal.addEventListener("abort",stop,{once:true});
      const body = new ReadableStream<Uint8Array>({
        async pull(sink) {
          try {
            const result = await reader.read();
            signal.throwIfAborted();
            if (result.done) {
              if (length !== null && bytes !== length) throw new UpstreamError("bad_response");
              stop();
              sink.close();
            } else {
              bytes += result.value.byteLength;
              if (bytes > (length ?? max)) throw new UpstreamError("bad_response");
              idle.reset();
              sink.enqueue(result.value);
            }
          } catch {
            stop();
            sink.error(new Error("Media stream interrupted."));
          }
        },
        cancel() { stop(); controller.abort(); },
      });
      return new Response(body,{status:response.status,headers});
    } catch (error) {
      void response?.body?.cancel().catch(() => undefined);
      finish();
      transportError(error, signal);
    }
  }
}
