import { expect, test } from "bun:test"
import { isScaledToZero, ownsReplicaSet } from "./inspect"
import { KINDS, CLUSTER_SCOPED, resolveKind } from "./model"

test("isScaledToZero: only workloads that can be scaled", () => {
  expect(isScaledToZero("deployments", "0/0")).toBe(true)
  expect(isScaledToZero("statefulsets", "0/0")).toBe(true)
  expect(isScaledToZero("deployments", "1/1")).toBe(false)
  expect(isScaledToZero("replicasets", "0/0")).toBe(false) // old revisions are normal
  expect(isScaledToZero("pods", "0/0")).toBe(false)
})

test("a replica set belongs to a deployment only by <name>-<hash>", () => {
  expect(ownsReplicaSet("inventory", "inventory-5f8fd49bbd")).toBe(true)
  expect(ownsReplicaSet("inventory", "inventory-api-5f8fd49bbd")).toBe(false)
  expect(ownsReplicaSet("inventory", "checkout-5f8fd49bbd")).toBe(false)
})

