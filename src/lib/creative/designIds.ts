// The ids of the layers a header or search design puts on its artboard. Each
// one names the part of the design the layer is, so laying the design out
// again (rebuildCreativeBoard) knows the design's layers from the ones the
// user added, copies of them included.

/** The part of a design a layer is, as the layer's id names it: `cr-<seed>-<kind>-<part>`, and a screen's number. */
export const PART = /^cr-(.+)-(?:header|search|universal)-(name|tagline|headline|subhead|phone)(?:-(\d+))?$/;

/** A seed for the ids of one design, unlike any other design's in the project. */
export function newDesignSeed(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * New ids for the layers of an artboard that is being copied, by old id. A
 * layer a design put there stays the same part of the design, under `seed`,
 * so the copy is laid out again as the design it shows, with the user's
 * layers left as theirs. Any other layer gets `fresh(index)`, its place in
 * the stack.
 */
export function copiedLayerIds(ids: readonly string[], fresh: (index: number) => string, seed: string): Map<string, string> {
  const seeds = new Map<string, string>();
  return new Map(
    ids.map((id, index) => {
      const match = PART.exec(id);
      if (!match) return [id, fresh(index)];
      let to = seeds.get(match[1]);
      if (to === undefined) {
        to = seeds.size === 0 ? seed : `${seed}${seeds.size}`;
        seeds.set(match[1], to);
      }
      return [id, `cr-${to}${id.slice(`cr-${match[1]}`.length)}`];
    })
  );
}
