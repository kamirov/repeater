import { describe, expect, it } from "vitest";

import { getMoveDrop, getReorderedMoveIds } from "@/components/SortableMoveList";

describe("getReorderedMoveIds", () => {
  it("moves an item to the drop target", () => {
    expect(getReorderedMoveIds(["a", "b", "c"], "a", "c")).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  it("preserves order for missing or identical targets", () => {
    expect(getReorderedMoveIds(["a", "b"], "a", "a")).toEqual(["a", "b"]);
    expect(getReorderedMoveIds(["a", "b"], "missing", "b")).toEqual(["a", "b"]);
  });
});

describe("getMoveDrop", () => {
  const moves = [
    { id: "a", learned: false },
    { id: "b", learned: false },
    { id: "c", learned: true },
    { id: "d", learned: true },
  ];

  it("reorders within a section", () => {
    expect(getMoveDrop(moves, "a", "b")).toEqual({
      orderedMoveIds: ["b", "a", "c", "d"],
      learnedMoveIds: ["c", "d"],
    });
  });

  it("moves a move into the other section at the hovered position", () => {
    expect(getMoveDrop(moves, "a", "d")).toEqual({
      orderedMoveIds: ["b", "c", "a", "d"],
      learnedMoveIds: ["c", "a", "d"],
    });
  });

  it("appends to a section when dropped on its empty area", () => {
    expect(getMoveDrop(moves, "c", "section:learning")).toEqual({
      orderedMoveIds: ["a", "b", "c", "d"],
      learnedMoveIds: ["d"],
    });
  });

  it("can fill an empty section", () => {
    const learning = [{ id: "a", learned: false }];
    expect(getMoveDrop(learning, "a", "section:learned")).toEqual({
      orderedMoveIds: ["a"],
      learnedMoveIds: ["a"],
    });
  });

  it("ignores no-op or unknown drops", () => {
    expect(getMoveDrop(moves, "a", "a")).toBeNull();
    expect(getMoveDrop(moves, "a", "section:learning")).toBeNull();
    expect(getMoveDrop(moves, "missing", "b")).toBeNull();
    expect(getMoveDrop(moves, "a", "missing")).toBeNull();
  });
});
