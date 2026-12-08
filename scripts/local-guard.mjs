// One guard for every request to the local hub / single-report server (127.0.0.1 only).
//   Host: must be 127.0.0.1:<port>, localhost:<port> or [::1]:<port> (GET included) -> blocks DNS rebinding, where a
//         web page points its own name at 127.0.0.1 and reads reports, comments or tokens.
//   Origin: when the browser sends one, it must be this server's own origin (any method, the SSE stream included)
//         -> another site open in the same browser cannot write here, or read the event stream.
//   Content-Type: a write with a body must be application/json -> blocks plain HTML-form posts.
// No CORS headers are ever sent, so no other origin can read a response.
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function hostsFor(port) { return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]; }

// -> null when allowed, else { status, error } in plain words
export function checkRequest(req, port = req.socket && req.socket.localPort) {
  const hosts = hostsFor(port);
  const host = String(req.headers.host || '').toLowerCase();
  if (!hosts.includes(host)) return { status: 403, error: `Blocked: this report hub only answers at http://127.0.0.1:${port}/ (the address "${host || 'none'}" is not allowed).` };
  const origin = req.headers.origin;
  if (origin !== undefined && !hosts.some((h) => origin.toLowerCase() === `http://${h}`)) {
    return { status: 403, error: 'Blocked: a request from another website is not allowed. Open the hub itself to make changes.' };
  }
  if (WRITE.has(req.method)) {
    const hasBody = Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    const type = String(req.headers['content-type'] || '').toLowerCase();
    if (hasBody && !type.startsWith('application/json')) return { status: 415, error: 'Blocked: changes must be sent as JSON (Content-Type: application/json).' };
  }
  return null;
}
