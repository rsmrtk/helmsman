import { expect, test } from "bun:test"
import { SERVICES, dig, fieldValue, importCommand, providerOf, tableOf } from "./cloud-data"

test("a response is walked through nested lists", () => {
  const ec2 = { Reservations: [{ Instances: [{ InstanceId: "i-2", State: { Name: "running" } }] }, { Instances: [{ InstanceId: "i-1", State: { Name: "stopped" } }] }] }
  const t = tableOf(SERVICES.aws[0]!, ec2)
  expect(t.columns).toEqual(["id", "type", "state", "az"])
  expect(t.rows.map((r) => r.cells[0])).toEqual(["i-1", "i-2"]) // sorted by name
  expect(t.rows[1]!.cells[2]).toBe("running")
  expect(dig({ clusters: ["a", "b"] }, "clusters")).toEqual(["a", "b"])
})

test("fields: missing is empty, `|last` keeps the tail of a path, a list shows its first values", () => {
  expect(fieldValue({}, "A.B")).toBe("")
  expect(fieldValue({ machineType: "https://x/zones/z1/machineTypes/e2-small" }, "machineType|last")).toBe("e2-small")
  expect(fieldValue({ networkInterfaces: [{ networkIP: "10.0.0.5" }] }, "networkInterfaces.networkIP")).toBe("10.0.0.5")
  expect(fieldValue({ x: [1, 2, 3, 4] }, "x")).toBe("1, 2, 3")
})

test("google and azure services read their own shapes", () => {
  const gke = tableOf(SERVICES.gcp[1]!, [{ name: "b", status: "RUNNING", location: "europe-west1", currentMasterVersion: "1.30" }, { name: "a", status: "RUNNING", location: "us-east1" }])
  expect(gke.rows.map((r) => r.cells[0])).toEqual(["a", "b"])
  const vm = tableOf(SERVICES.azure[0]!, [{ name: "vm1", powerState: "VM running", hardwareProfile: { vmSize: "Standard_B2s" }, resourceGroup: "rg", location: "westeurope" }])
  expect(vm.rows[0]!.cells).toEqual(["vm1", "VM running", "Standard_B2s", "rg", "westeurope"])
})

test("provider names", () => {
  expect(providerOf("Google")).toBe("gcp")
  expect(providerOf("az")).toBe("azure")
  expect(providerOf("nope")).toBeUndefined()
})

test("importing a cluster row builds the provider's own command", () => {
  expect(importCommand("aws", { cells: ["prod"] }, "eu-north-1", "")).toEqual(["aws", ["eks", "update-kubeconfig", "--name", "prod", "--region", "eu-north-1", "--alias", "prod"]])
  expect(() => importCommand("aws", { cells: ["prod"] }, "", "")).toThrow("no AWS region")
  expect(importCommand("gcp", { cells: ["g", "RUNNING", "europe-west1"] }, "", "p1")[1]).toContain("--project")
  expect(importCommand("azure", { cells: ["a", "s", "v", "rg"] }, "", "")[1]).toEqual(["aks", "get-credentials", "--name", "a", "--resource-group", "rg", "--overwrite-existing"])
})
