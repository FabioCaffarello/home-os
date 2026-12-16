import { describe, expect, test } from "vitest";

import { SearchParams } from "../../../../../src/shared/domain/repository/search-params";

describe("SearchParams", () => {
  test.each([
    { page: null, expected: 1 },
    { page: undefined, expected: 1 },
    { page: "", expected: 1 },
    { page: "fake", expected: 1 },
    { page: 0, expected: 1 },
    { page: -1, expected: 1 },
    { page: 5.5, expected: 1 },
    { page: true, expected: 1 },
    { page: false, expected: 1 },
    { page: {}, expected: 1 },
    { page: 1, expected: 1 },
    { page: 2, expected: 2 },
  ])("page $page → $expected", ({ page, expected }) => {
    expect(new SearchParams().page).toBe(1);
    expect(new SearchParams({ page: page as never }).page).toBe(expected);
  });

  test.each([
    { per_page: null, expected: 15 },
    { per_page: undefined, expected: 15 },
    { per_page: "", expected: 15 },
    { per_page: "fake", expected: 15 },
    { per_page: 0, expected: 15 },
    { per_page: -1, expected: 15 },
    { per_page: 5.5, expected: 15 },
    { per_page: true, expected: 15 },
    { per_page: false, expected: 15 },
    { per_page: {}, expected: 15 },
    { per_page: 1, expected: 1 },
    { per_page: 2, expected: 2 },
    { per_page: 10, expected: 10 },
  ])("per_page $per_page → $expected", ({ per_page, expected }) => {
    expect(new SearchParams().per_page).toBe(15);
    expect(new SearchParams({ per_page: per_page as never }).per_page).toBe(
      expected,
    );
  });

  test.each([
    { sort: null, expected: null },
    { sort: undefined, expected: null },
    { sort: "", expected: null },
    { sort: 0, expected: "0" },
    { sort: -1, expected: "-1" },
    { sort: 5.5, expected: "5.5" },
    { sort: true, expected: "true" },
    { sort: false, expected: "false" },
    { sort: {}, expected: "[object Object]" },
    { sort: "field", expected: "field" },
  ])("sort $sort → $expected", ({ sort, expected }) => {
    expect(new SearchParams().sort).toBeNull();
    expect(new SearchParams({ sort: sort as never }).sort).toBe(expected);
  });

  test.each([
    { sort_dir: null, expected: "asc" },
    { sort_dir: undefined, expected: "asc" },
    { sort_dir: "", expected: "asc" },
    { sort_dir: 0, expected: "asc" },
    { sort_dir: "fake", expected: "asc" },
    { sort_dir: "asc", expected: "asc" },
    { sort_dir: "ASC", expected: "asc" },
    { sort_dir: "desc", expected: "desc" },
    { sort_dir: "DESC", expected: "desc" },
  ])(
    "sort_dir $sort_dir → $expected (com sort definido)",
    ({ sort_dir, expected }) => {
      expect(
        new SearchParams({ sort: "field", sort_dir: sort_dir as never })
          .sort_dir,
      ).toBe(expected);
    },
  );

  test.each([{ sort: null }, { sort: undefined }, { sort: "" }])(
    "sort_dir é null quando sort é $sort",
    ({ sort }) => {
      expect(new SearchParams({ sort: sort as never }).sort_dir).toBeNull();
    },
  );

  test("sort_dir é null por padrão", () => {
    expect(new SearchParams().sort_dir).toBeNull();
  });

  test.each([
    { filter: null, expected: null },
    { filter: undefined, expected: null },
    { filter: "", expected: null },
    { filter: 0, expected: "0" },
    { filter: -1, expected: "-1" },
    { filter: 5.5, expected: "5.5" },
    { filter: true, expected: "true" },
    { filter: false, expected: "false" },
    { filter: {}, expected: "[object Object]" },
    { filter: "field", expected: "field" },
  ])("filter $filter → $expected", ({ filter, expected }) => {
    expect(new SearchParams().filter).toBeNull();
    expect(new SearchParams({ filter: filter as never }).filter).toBe(expected);
  });
});
