// words.ts — speakable IDs. Two short common words that speech-to-text spells right and that
// don't sound like each other, picked by a fingerprint so the same content always gets the same name.

const ADJECTIVES = `amber brave bright calm clever cosmic crisp curly dusty eager early fancy fiery fluffy
frosty fuzzy gentle giant glossy golden grassy happy hidden hollow humble icy jolly juicy kind lazy
lemon little lively lucky lunar magic mellow merry mighty misty modern muddy noble olive orange
patient peachy plain plucky polar proud purple quick quiet rapid rocky rosy rusty salty sandy shiny
silent silver simple sleepy slow smoky snowy solar spicy steady stormy sturdy sunny swift tidy tiny
velvet violet wavy windy wise witty woolly young zesty bold breezy cheery chilly cozy dainty dizzy
fearless friendly frozen gloomy grumpy hasty hearty honest jumpy keen loud loyal mossy nimble odd
painted pebbly playful polished quirky rainy rugged scarlet shy silky sneaky sparkly speedy spotted
sugary tender thirsty wild`
  .split(/\s+/)
  .filter(Boolean);

const NOUNS = `falcon otter badger beacon bison canyon cactus comet coral crane dolphin dragon eagle
ember fern ferret forest fox garden glacier harbor hawk heron island jaguar kettle koala lantern
lemur lily llama lotus magnet maple meadow meteor moose nebula needle oak ocean orchid owl panda
parrot pebble pepper pine planet pony puffin quarry rabbit raven reef river robin rocket saddle
salmon sparrow spider squirrel summit tiger tomato tortoise tulip turtle valley violin walrus whale
willow wizard yak zebra anchor apple arrow bagel banjo barrel basket biscuit blanket bridge bucket
button candle castle cherry cloud cookie crayon crystal dune feather fiddle flute gecko goblin
hammock helmet hippo igloo jacket kayak kite ladder mango marble mitten muffin noodle onion
pickle pillow pirate pumpkin`
  .split(/\s+/)
  .filter(Boolean);

/** Two words from the first bytes of a hex fingerprint, after `extra` more adjectives for a clash. */
export function words(fp: string, extra = 0): string {
  const n = (i: number) => parseInt(fp.slice(i * 4, i * 4 + 4), 16);
  const adjs = Array.from({ length: extra }, (_, i) => ADJECTIVES[n(extra + 1 - i) % ADJECTIVES.length]);
  return [...adjs, ADJECTIVES[n(0) % ADJECTIVES.length], NOUNS[n(1) % NOUNS.length]].join(" ");
}

/**
 * Names every fingerprint with the fewest words no other one here shares. Every member of a clash
 * gets the longer name, so a name depends only on which fingerprints are present, never on their
 * order, and a stale short name finds nothing instead of the wrong hunk.
 */
export function nameAll(fps: Iterable<string>): Map<string, string> {
  const names = new Map<string, string>();
  let left = [...new Set(fps)];
  for (let extra = 0; left.length; extra++) {
    const count = new Map<string, number>();
    for (const fp of left) count.set(words(fp, extra), (count.get(words(fp, extra)) ?? 0) + 1);
    // A clash still standing at 6 words is near impossible; the cap only guarantees the loop ends.
    for (const fp of left) if (count.get(words(fp, extra)) === 1 || extra === 4) names.set(fp, words(fp, extra));
    left = left.filter((fp) => !names.has(fp));
  }
  return names;
}

/** Normalize what someone said or typed ("Amber-Falcon", "amber  falcon") to an ID's form. */
export function normalizeId(spoken: string): string {
  return spoken.toLowerCase().replace(/[^a-z]+/g, " ").trim();
}

export const WORD_COUNTS = { adjectives: ADJECTIVES.length, nouns: NOUNS.length };
