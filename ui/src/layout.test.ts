import { describe, expect, it } from "vitest";
import { pageOf, shiftAfterBreak } from "./layout";

describe("pages in columns", () => {
  it("page_of_counts_n_text_columns_to_a_page", () => {
    expect([0, 1, 2, 3, 4].map((k) => pageOf(k, 2, 0))).toEqual([1, 1, 2, 2, 3]);
    expect([0, 1, 2, 3].map((k) => pageOf(k, 3, 0))).toEqual([1, 1, 1, 2]);
    expect([0, 1, 2].map((k) => pageOf(k, 1, 0)), "one column is a column per page, as it always was").toEqual([1, 2, 3]);
  });
  it("a_page_break_in_the_first_column_puts_the_next_leaf_on_the_next_page", () => {
    // A break in measure column 0 of two: the next leaf is in measure column 1 and must be on page 2.
    const shifts = shiftAfterBreak(0, 2, 0);
    expect(pageOf(1, 2, shifts)).toBe(2);
    expect(pageOf(2, 2, shifts)).toBe(2);
  });
  it("a_page_break_in_the_last_column_of_a_page_adds_nothing", () => {
    expect(shiftAfterBreak(1, 2, 0)).toBe(0);
    expect(pageOf(2, 2, shiftAfterBreak(1, 2, 0))).toBe(2);
  });
  it("breaks_add_up", () => {
    // Three columns: a break in column 0 skips two; the next page's break in its first column skips two more.
    let shifts = shiftAfterBreak(0, 3, 0);
    expect(shifts).toBe(2);
    expect(pageOf(1, 3, shifts)).toBe(2);
    shifts = shiftAfterBreak(1, 3, shifts);
    expect(shifts).toBe(4);
    expect(pageOf(2, 3, shifts)).toBe(3);
  });
});
