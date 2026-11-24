export type CitationWriter = (ids: ReadonlyArray<string>, at: string) => Promise<number>;

type CitationTurnState = { turnIndex: number | undefined; seen: Set<string> };

export function createCitationTurnRecorder() {
  const state: CitationTurnState = {
    turnIndex: undefined,
    seen: new Set<string>(),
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
