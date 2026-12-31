import { describe, it, expect } from "vitest";
import { compare, highlights, citedPassage } from "@/lib/reading";
import type { DocumentItem } from "@/lib/types";

const doc = { id: "a", title: "Project plan", doc_slug: "project-plan" } as DocumentItem;
const passages = [
  {
    id: "one",
    page: 1,
    section: "Plan",
    text: "Project plan - Page 1\nThe launch date is September 10. The expected number of visitors is 100.",
  },
];
describe("Reading tools", () => {
  it("keeps source locations and skips repeated page titles", () => {
    const result = highlights(doc, passages, 4);
    expect(result).toHaveLength(2);
    expect(result.every((r) => r.key === "project-plan:p.1" && !r.quote.includes("Page"))).toBe(
      true,
    );
  });
  it("finds the cited sentence inside the original page", () => {
    const source = highlights(doc, passages, 1)[0]!;
    expect(
      citedPassage({ ...source, hint: "The launch date is September 10." }, passages).quote,
    ).toBe("The launch date is September 10.");
  });
  it("pairs related excerpts without matching unrelated documents", () => {
    const left = highlights(doc, passages, 2);
    const right = highlights(
      { ...doc, id: "b" },
      [{ ...passages[0]!, text: "The launch date is September 25." }],
      2,
    );
    expect(compare(left, right, "").map((r) => r.doc)).toEqual(["a", "b"]);
    expect(
      compare(left, [{ ...right[0]!, quote: "The notice concerns product returns." }], ""),
    ).toHaveLength(0);
  });
});
