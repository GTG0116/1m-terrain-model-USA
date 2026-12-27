// One door for all data. With the Python server it is plain fetch; on a static host a worker answers instead.
export const SERVER = !!document.querySelector('meta[name=backend]');
let core, crew = [], seq = 0; const wait = new Map();
const worker = f => { const w = new Worker(new URL(`./local/${f}.js`, import.meta.url), { type: 'module' }); w.onerror = fail; return w; };
/** Starts a worker that talks to the coordinator over its own channel. */
function helper(f) { const w = worker(f), c = new MessageChannel(); w.postMessage({ port: c.port1 }, [c.port1]); return [w, c.port2]; }
function fail(e) { [core, ...crew].forEach(w => w?.terminate()); core = null; crew = []; for (const p of wait.values()) p[1](new Error(e?.message || 'The data reader could not start. Reload the page to try again.')); wait.clear(); }
function boot() {
  core = worker('core'); const own = new Map();
  core.onmessage = ({ data: d }) => {
    if (d.spawn) { const [w, port] = helper('objects'); own.set(d.spawn, w); crew.push(w); return core.postMessage({ helper: d.spawn, port }, [port]); }
    if (d.end) { const w = own.get(d.end); own.delete(d.end); w?.terminate(); crew = crew.filter(x => x !== w); return; }
    const p = wait.get(d.id); wait.delete(d.id); d.e ? p?.[1](new Error(d.e)) : p?.[0](d.r);
  };
  const n = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)), hs = Array.from({ length: n }, () => helper('decode')); crew = hs.map(h => h[0]); const ports = hs.map(h => h[1]); core.postMessage({ ports }, ports);
}
function send(m, signal) {
  if (!core) boot();
  return new Promise((ok, no) => {
    const id = ++seq, stop = () => { wait.delete(id); core?.postMessage({ cancel: id }); no(new DOMException('Aborted', 'AbortError')); }; if (signal?.aborted) return no(new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', stop, { once: true }); wait.set(id, [r => { signal?.removeEventListener('abort', stop); ok(r); }, e => { signal?.removeEventListener('abort', stop); no(e); }]); core.postMessage({ id, ...m });
  });
}
/** fetch() for /api/... paths; always resolves to a Response. */
export async function api(path, { signal } = {}) {
  if (SERVER) return fetch(path, { signal });
  try { const r = await send({ path }, signal); return r instanceof Blob ? new Response(r) : Response.json(r); } catch (e) { if (e.name === 'AbortError') throw e; return Response.json({ error: e.message }, { status: 502 }); }
}
export const coverageUrl = SERVER ? '/api/coverage' : new URL('../data/coverage.json', import.meta.url).href;
export const tile = (kind, z, x, y, signal) => send({ tile: [kind, z, x, y] }, signal);
/** MapLibre protocol "om://dem/z/x/y". */
export async function protocol({ url }, ac) { const [k, z, x, y] = url.slice(5).split('/'); return { data: await tile(k, +z, +x, +y, ac.signal) }; }
