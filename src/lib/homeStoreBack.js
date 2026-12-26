/**
 * History odluke za odabir lanca na Početnoj.
 * Android Natrag: prvi put vrati na „Sve trgovine“, tek drugi izlazi.
 */

export function currentHistoryState(state) {
  return state && typeof state === "object" ? { ...state } : {};
}

export function historyStateWithoutStore(state) {
  const next = currentHistoryState(state);
  delete next.store;
  return next;
}

export function historyStateWithStore(state, store) {
  return {
    ...currentHistoryState(state),
    tab: "home",
    store,
  };
}

export function readHomeStoreFromHistory(state, validIds) {
  const store = currentHistoryState(state).store;
  if (!store) return null;
  if (Array.isArray(validIds) && !validIds.includes(store)) return null;
  return store;
}

/**
 * @returns {{ type: "push" | "replace" | "back" | "clear", store: string | null }}
 */
export function homeStoreHistoryAction({
  clickedStore,
  selectedStore,
  historyStore,
}) {
  if (selectedStore === clickedStore) {
    if (historyStore) return { type: "back", store: null };
    return { type: "clear", store: null };
  }
  if (!selectedStore) return { type: "push", store: clickedStore };
  return { type: "replace", store: clickedStore };
}

/** Deep link ?trgovina=: prvo stanje bez lanca, zatim entry s lancem. */
export function homeStoreDeepLinkPlan({ queryStore, historyStore, validIds }) {
  const store = readHomeStoreFromHistory({ store: queryStore }, validIds);
  if (!store) return { apply: false };
  if (historyStore === store) return { apply: false, store };
  return { apply: true, store };
}
