export function createSearchIndex(items, fields) {
  return new Map(
    items.map((item) => [
      item.id,
      fields.map((field) => String(item[field] ?? "").toLowerCase()),
    ]),
  );
}

export function normalizeSearchQuery(query) {
  return String(query ?? "").trim().toLowerCase();
}

export function matchesSearch(index, id, query) {
  if (!query) return true;

  return (index.get(id) || []).some((value) => value.includes(query));
}
