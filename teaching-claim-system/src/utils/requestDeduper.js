const inFlightRequests = new Map();

export function dedupeInFlightRequest(key, request) {
  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const pending = Promise.resolve()
    .then(request)
    .finally(() => {
      if (inFlightRequests.get(key) === pending) {
        inFlightRequests.delete(key);
      }
    });

  inFlightRequests.set(key, pending);
  return pending;
}
