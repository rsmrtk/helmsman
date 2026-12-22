import { expect, test } from "bun:test"
import { FACTS, FACTS_EN, randomFact } from "./facts"

test("exactly 100 distinct, non-empty facts without dashes", () => {
  expect(FACTS.length).toBe(100)
  expect(new Set(FACTS).size).toBe(100)
  for (const f of FACTS) {
    expect(f.trim().length).toBeGreaterThan(10)
    expect(f).not.toMatch(/[—–]/)
  }
})

test("randomFact picks by the given generator", () => {
  expect(randomFact(() => 0)).toBe(`${FACTS[0]}\n  ${FACTS_EN[0]}`)
  expect(randomFact(() => 0.999999)).toBe(`${FACTS[99]}\n  ${FACTS_EN[99]}`)
})

test("every fact has its English twin, same order, no dashes", () => {
  expect(FACTS_EN.length).toBe(FACTS.length)
  expect(new Set(FACTS_EN).size).toBe(100)
  for (const f of FACTS_EN) expect(f).not.toMatch(/[—–]/)
  expect(FACTS_EN[18]).toContain("kubectl")
  expect(FACTS_EN[27]).toContain("Raft")
})
