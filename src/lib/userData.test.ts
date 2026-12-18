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
