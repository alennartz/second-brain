export type CitationWriter = (ids: ReadonlyArray<string>, at: string) => Promise<number>;

export function createCitationTurnRecorder() {
  const state: { turnIndex: number | undefined; seen: Set<string> } = {
    turnIndex: undefined,
    seen: new Set(),
  };
  return {
    startTurn(turnIndex: number) {
      if (state.turnIndex === turnIndex) {return;}
      state.turnIndex = turnIndex;
      state.seen.clear();
    },
    reset() {
      state.turnIndex = undefined;
      state.seen.clear();
    },
    async record(ids: ReadonlyArray<string>, at: string, write: CitationWriter): Promise<number> {
      if (state.turnIndex === undefined) {throw new Error("Citation recording requires an active assistant turn");}
      const unseen = [...new Set(ids)].filter(id => !state.seen.has(id));
      if (!unseen.length) {return 0;}
      const recorded = await write(unseen, at);
      unseen.forEach(id => state.seen.add(id));
      return recorded;
    },
  };
}
