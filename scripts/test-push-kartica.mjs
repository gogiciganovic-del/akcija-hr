/**
 * Push kartica: prikaz, nepodržan lanac, 14d dismiss, soft prioritet,
 * jedna po sesiji, fallback na preferred.
 * Pokreni: npm run test:push-kartica
 */
import assert from "node:assert/strict";
import {
  PUSH_KARTICA_DISMISS_KEY,
  PUSH_KARTICA_DISMISS_MS,
  actionChainFromProduct,
  firstPreferredFlyerChain,
  isPushKarticaDismissed,
  markPushKarticaDismissed,
  pushKarticaMessage,
  resolvePushKarticaChain,
  shouldShowPushKartica,
} from "../src/lib/pushKartica.js";
import { shouldShowSoftPushPrompt } from "../src/lib/softPushPrompt.js";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
  };
}

// --- message ---
assert.equal(
  pushKarticaMessage("Kaufland"),
  "Javi mi kad Kaufland ima novi letak"
);

// --- actionChainFromProduct ---
assert.equal(actionChainFromProduct({ chain: "Eurospin" }), "Eurospin");
assert.equal(
  actionChainFromProduct({ store: "Lidl Sv. Nedelja" }),
  "Lidl"
);

// --- firstPreferredFlyerChain ---
assert.equal(
  firstPreferredFlyerChain(["Konzum", "Kaufland", "Plodine"]),
  "Konzum"
);
assert.equal(firstPreferredFlyerChain(["Lidl", "Konzum"]), "Lidl");
assert.equal(firstPreferredFlyerChain(["Konzum", "Spar"]), "Konzum");
assert.equal(firstPreferredFlyerChain(["Konzum"]), "Konzum");
assert.equal(firstPreferredFlyerChain(["Tommy"]), null);
assert.equal(firstPreferredFlyerChain([]), null);

// --- resolvePushKarticaChain ---
{
  const r = resolvePushKarticaChain({
    actionChain: "Plodine",
    preferredStores: ["Eurospin"],
  });
  assert.equal(r.chain, "Plodine");
  assert.equal(r.unsupportedActionChain, null);
}
{
  const r = resolvePushKarticaChain({
    actionChain: "Lidl",
    preferredStores: ["Konzum", "Kaufland"],
  });
  assert.equal(r.chain, "Lidl");
  assert.equal(r.unsupportedActionChain, null);
}
{
  const r = resolvePushKarticaChain({
    actionChain: "Spar",
    preferredStores: ["Konzum"],
  });
  assert.equal(r.chain, "Spar");
  assert.equal(r.unsupportedActionChain, null);
}
{
  const r = resolvePushKarticaChain({
    actionChain: "Studenac",
    preferredStores: ["Tommy"],
  });
  assert.equal(r.chain, "Studenac");
  assert.equal(r.unsupportedActionChain, null);
}
{
  const r = resolvePushKarticaChain({
    actionChain: "Konzum",
    preferredStores: ["Kaufland"],
  });
  assert.equal(r.chain, "Konzum");
  assert.equal(r.unsupportedActionChain, null);
}
{
  const r = resolvePushKarticaChain({
    actionChain: "Tommy",
    preferredStores: ["Kaufland"],
  });
  assert.equal(r.chain, "Kaufland", "fallback preferred");
  assert.equal(r.unsupportedActionChain, "Tommy");
}
{
  const r = resolvePushKarticaChain({
    actionChain: "Tommy",
    preferredStores: ["Dm"],
  });
  assert.equal(r.chain, null);
  assert.equal(r.unsupportedActionChain, "Tommy");
}
{
  const r = resolvePushKarticaChain({
    actionChain: null,
    preferredStores: ["Eurospin"],
  });
  assert.equal(r.chain, "Eurospin");
  assert.equal(r.unsupportedActionChain, null);
}

// --- 14d dismiss ---
{
  const storage = memoryStorage();
  const now = 1_700_000_000_000;
  assert.equal(isPushKarticaDismissed(storage, now), false);
  markPushKarticaDismissed(storage, now);
  assert.equal(
    storage.getItem(PUSH_KARTICA_DISMISS_KEY),
    String(now + PUSH_KARTICA_DISMISS_MS)
  );
  assert.equal(isPushKarticaDismissed(storage, now + 1000), true);
  assert.equal(
    isPushKarticaDismissed(storage, now + PUSH_KARTICA_DISMISS_MS),
    false
  );
}

// --- shouldShowPushKartica: happy path ---
{
  const storage = memoryStorage();
  assert.equal(
    shouldShowPushKartica({
      pushStatus: "prompt",
      chain: "Eurospin",
      followedChains: [],
      storage,
      sessionShown: false,
      onboardingOpen: false,
      homeGraceActive: false,
      softTakesPriority: false,
      softOfferOpen: false,
    }),
    true,
    "prikaz"
  );
}

// --- followed / subscribed / session / soft / grace / onboarding ---
{
  const storage = memoryStorage();
  const base = {
    pushStatus: "prompt",
    chain: "Eurospin",
    followedChains: [],
    storage,
    sessionShown: false,
    onboardingOpen: false,
    homeGraceActive: false,
    softTakesPriority: false,
    softOfferOpen: false,
  };
  assert.equal(
    shouldShowPushKartica({ ...base, followedChains: ["Eurospin"] }),
    false,
    "already followed"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, pushStatus: "subscribed" }),
    false,
    "subscribed"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, sessionShown: true }),
    false,
    "jedna po sesiji"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, softTakesPriority: true }),
    false,
    "soft prioritet"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, softOfferOpen: true }),
    false,
    "soft open"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, homeGraceActive: true }),
    false,
    "home grace 3s"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, onboardingOpen: true }),
    false,
    "onboarding open"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, chain: "Lidl" }),
    true,
    "Lidl dopušten"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, chain: "Spar" }),
    true,
    "Spar dopušten"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, chain: "Studenac" }),
    true,
    "Studenac dopušten"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, chain: "Konzum" }),
    true,
    "Konzum dopušten"
  );
  assert.equal(
    shouldShowPushKartica({ ...base, chain: "Tommy" }),
    false,
    "nepodržan lanac UI"
  );
}

// soft prioritet: favorit s barkodom → soft može, kartica ne
{
  const storage = memoryStorage();
  const product = {
    barcode: "3850123456789",
    chain: "Eurospin",
    name: "Mlijeko",
  };
  const softWins = shouldShowSoftPushPrompt({
    pushStatus: "prompt",
    product,
    storage,
  });
  assert.equal(softWins, true, "soft može");
  assert.equal(
    shouldShowPushKartica({
      pushStatus: "prompt",
      chain: "Eurospin",
      followedChains: [],
      storage: memoryStorage(),
      softTakesPriority: softWins,
    }),
    false,
    "kartica ne kad soft može"
  );
}

// flyer-only favorit: soft može flyer — i dalje soft prioritet
{
  const storage = memoryStorage();
  const product = { barcode: null, chain: "Kaufland", name: "Letak" };
  const softWins = shouldShowSoftPushPrompt({
    pushStatus: "prompt",
    product,
    storage,
  });
  assert.equal(softWins, true);
  assert.equal(
    shouldShowPushKartica({
      pushStatus: "prompt",
      chain: "Kaufland",
      followedChains: [],
      storage: memoryStorage(),
      softTakesPriority: softWins,
    }),
    false
  );
}

// favorit bez softa (npr. Tommy bez barkoda) + preferred Kaufland → kartica OK
{
  const softStorage = memoryStorage();
  const product = { barcode: "12", chain: "Tommy", name: "X" };
  const softWins = shouldShowSoftPushPrompt({
    pushStatus: "prompt",
    product,
    storage: softStorage,
  });
  assert.equal(softWins, false, "soft ne može");
  const resolved = resolvePushKarticaChain({
    actionChain: "Tommy",
    preferredStores: ["Kaufland"],
  });
  assert.equal(resolved.unsupportedActionChain, "Tommy");
  assert.equal(resolved.chain, "Kaufland");
  assert.equal(
    shouldShowPushKartica({
      pushStatus: "prompt",
      chain: resolved.chain,
      followedChains: [],
      storage: memoryStorage(),
      softTakesPriority: softWins,
    }),
    true,
    "fallback preferred prikaz"
  );
}

// Konzum bez barkoda: kartica se smije ponuditi za Konzum
{
  const resolved = resolvePushKarticaChain({
    actionChain: "Konzum",
    preferredStores: ["Kaufland"],
  });
  assert.equal(resolved.chain, "Konzum");
  assert.equal(resolved.unsupportedActionChain, null);
  assert.equal(
    shouldShowPushKartica({
      pushStatus: "prompt",
      chain: resolved.chain,
      followedChains: [],
      storage: memoryStorage(),
      softTakesPriority: false,
    }),
    true,
    "kartica za Konzum"
  );
}

// Lidl bez barkoda: kartica se smije ponuditi za Lidl
{
  const resolved = resolvePushKarticaChain({
    actionChain: "Lidl",
    preferredStores: ["Kaufland"],
  });
  assert.equal(resolved.chain, "Lidl");
  assert.equal(resolved.unsupportedActionChain, null);
  assert.equal(
    shouldShowPushKartica({
      pushStatus: "prompt",
      chain: resolved.chain,
      followedChains: [],
      storage: memoryStorage(),
      softTakesPriority: false,
    }),
    true,
    "kartica za Lidl"
  );
}

console.log("OK push-kartica");
