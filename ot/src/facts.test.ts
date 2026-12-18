import { expect, test } from "bun:test"
import { FACTS, randomFact } from "./facts"

test("exactly 100 distinct, non-empty facts without dashes", () => {
  expect(FACTS.length).toBe(100)
  expect(new Set(FACTS).size).toBe(100)
  for (const f of FACTS) {
    expect(f.trim().length).toBeGreaterThan(10)
    expect(f).not.toMatch(/[—–]/)
  }
})

test("randomFact picks by the given generator", () => {
  expect(randomFact(() => 0)).toBe(FACTS[0])
  expect(randomFact(() => 0.999999)).toBe(FACTS[99])
})
