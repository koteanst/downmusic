export type TrackRequest = { title: string; artist: string; duration: number };

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/ё/g, "е").replace(/\s+/gu, " ").trim();

export function exactMatch(request: TrackRequest, candidate: TrackRequest) {
  return !!request.title.trim() && !!request.artist.trim() &&
    normalize(request.title) === normalize(candidate.title) &&
    normalize(request.artist) === normalize(candidate.artist) &&
    (!request.duration || (candidate.duration > 0 && Math.abs(request.duration - candidate.duration) <= 2));
}

export function parseRequests(text: string): TrackRequest[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [artist, title, ...rest] = line.split("|").map((part) => part.trim());
    return artist && title && !rest.length ? [{ artist, title, duration: 0 }] : [];
  }).slice(0, 100);
}

export function availableModes(count: number) {
  return [1, 4, 8].filter((mode) => mode <= count && count <= 8);
}

export function uniqueSelection<T extends { id: string }>(existing: T[], candidates: T[], limit = 100): T[] {
  if (limit <= 0) return [];
  const unique = new Map<string,T>();
  for (const row of [...existing, ...candidates]) {
    if (!unique.has(row.id)) unique.set(row.id, row);
    if (unique.size >= limit) break;
  }
  return [...unique.values()];
}

export function unambiguousMatches<T extends { id: string }>(matches: { exact: T[] }[]) {
  return uniqueSelection([], matches.flatMap(row => row.exact.length === 1 ? row.exact : []));
}
