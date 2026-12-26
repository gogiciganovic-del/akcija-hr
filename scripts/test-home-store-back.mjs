/**
 * Početna: Natrag s odabranog lanca → push / replace / back.
 * Pokreni: npm run test:home-store-back
 */
import {
  historyStateWithStore,
  historyStateWithoutStore,
  homeStoreDeepLinkPlan,
  homeStoreHistoryAction,
  readHomeStoreFromHistory,
} from "../src/lib/homeStoreBack.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const lids = ["Lidl", "Konzum", "Tommy"];

const first = homeStoreHistoryAction({
  clickedStore: "Lidl",
  selectedStore: null,
  historyStore: null,
});
assert(first.type === "push" && first.store === "Lidl", `first select → push, got ${JSON.stringify(first)}`);

const swap = homeStoreHistoryAction({
  clickedStore: "Konzum",
  selectedStore: "Lidl",
  historyStore: "Lidl",
});
assert(swap.type === "replace" && swap.store === "Konzum", `switch chain → replace, got ${JSON.stringify(swap)}`);

const deselectBack = homeStoreHistoryAction({
  clickedStore: "Lidl",
  selectedStore: "Lidl",
  historyStore: "Lidl",
});
assert(deselectBack.type === "back", `deselect with history store → back, got ${JSON.stringify(deselectBack)}`);

const deselectClear = homeStoreHistoryAction({
  clickedStore: "Lidl",
  selectedStore: "Lidl",
  historyStore: null,
});
assert(deselectClear.type === "clear", `deselect without history store → clear, got ${JSON.stringify(deselectClear)}`);

assert(
  readHomeStoreFromHistory({ tab: "home", store: "Lidl" }, lids) === "Lidl",
  "mount reads store from history"
);
assert(readHomeStoreFromHistory({ tab: "home" }, lids) === null, "mount without store → null");
assert(readHomeStoreFromHistory({ store: "Nepoznato" }, lids) === null, "unknown store ignored");

const deep = homeStoreDeepLinkPlan({
  queryStore: "Tommy",
  historyStore: null,
  validIds: lids,
});
assert(deep.apply === true && deep.store === "Tommy", `?trgovina → apply, got ${JSON.stringify(deep)}`);

const deepAlready = homeStoreDeepLinkPlan({
  queryStore: "Tommy",
  historyStore: "Tommy",
  validIds: lids,
});
assert(deepAlready.apply === false, "deep link already in history → no second push");

const kept = historyStateWithStore({ tab: "home", sheet: true }, "Lidl");
assert(kept.tab === "home" && kept.store === "Lidl" && kept.sheet === true, "push keeps existing state");

const cleared = historyStateWithoutStore({ tab: "home", store: "Lidl", scanner: true });
assert(cleared.store === undefined && cleared.tab === "home" && cleared.scanner === true, "replace drops store only");

console.log("OK home-store-back");
