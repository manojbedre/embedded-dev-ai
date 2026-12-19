import { describe, expect, it } from "vitest";
import { mergeItems } from "./userData";

describe("merging learner data", () => {
  it("keeps the newest copy of each note and every finished lesson", () => {
    const here = { "eda.notes.v1": [{ id: "a", updated: 5, body: "new" }, { id: "b", updated: 1 }], "eda.progress.v1": { gpio: { done: true }, blink: { done: false, code: "x" } } };
    const inc = { "eda.notes.v1": [{ id: "a", updated: 2, body: "old" }, { id: "c", updated: 3 }], "eda.progress.v1": { gpio: { done: false }, blink: { done: true } }, "eda.tutor.v1": { apiKey: "k" } };
    const m = mergeItems(here, inc) as Record<string, any>;
    expect(m["eda.notes.v1"].map((n: any) => n.id).sort()).toEqual(["a", "b", "c"]);
    expect(m["eda.notes.v1"].find((n: any) => n.id === "a").body).toBe("new");
    expect(m["eda.progress.v1"].gpio.done).toBe(true);
    expect(m["eda.progress.v1"].blink).toEqual({ done: true, code: "x" });
    expect(m["eda.tutor.v1"]).toBeUndefined();
  });
});

import { syncMerge } from "./userData";
describe("syncMerge", () => {
  const n = (id: string, updated: number, title = id) => ({ id, updated, title });
  it("keeps local edits, takes remote edits, and honours deletions", () => {
    const base = { "eda.code": "a", "eda.pin": 1, "eda.old": "x" };
    const local = { "eda.code": "a-local", "eda.pin": 1, "eda.old": "x", "eda.notes.v1": [n("1", 5), n("2", 1)], "eda.notes.deleted.v1": ["3"] };
    const remote = { "eda.code": "a", "eda.pin": 2, "eda.notes.v1": [n("1", 9, "newer"), n("3", 1)] };
    const m = syncMerge(local, remote, base);
    expect(m["eda.code"]).toBe("a-local");
    expect(m["eda.pin"]).toBe(2);
    expect("eda.old" in m).toBe(false);
    expect((m["eda.notes.v1"] as { id: string; title: string }[]).map((x) => x.id + x.title).sort()).toEqual(["1newer", "22"]);
  });
  it("adopts the account's data on a fresh browser", () => {
    const m = syncMerge({}, { "eda.progress.v1": { "linux/gpio": { done: true } } }, {});
    expect(m["eda.progress.v1"]).toEqual({ "linux/gpio": { done: true } });
  });
});
