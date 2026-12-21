/**
 * Ports undici/browsers refuse on http:// URLs ("bad port", WHATWG fetch
 * spec). Derived empirically 2026-09-27: fetching every port 1–65535
 * against node 24.18.0 — 82 hits, all ≤ 10080, none above.
 *
 * This matters here because the machine's TCP dynamic range starts at 1024
 * (`netsh int ipv4 show dynamicport tcp`: start 1024, count 13977), not
 * Windows' default 49152, so `listen(0)` CAN hand out one of these: the
 * server binds fine, every fetch to its URL throws "bad port", and a browser
 * would refuse to open it too. Tests use `port: 0` as "any free port", so
 * they must notice and take a different one.
 *
 * On a default-range machine (Windows 49152+, Linux 32768+) none of these
 * can ever come out of `listen(0)` — the set is kept complete so the helper
 * stays honest on any host.
 */
const WHATWG_BAD_PORTS = new Set<number>([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
]);

export function isFetchHostilePort(port: number): boolean {
  return WHATWG_BAD_PORTS.has(port);
}
