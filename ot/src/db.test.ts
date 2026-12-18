import { expect, test } from "bun:test"
import { dbReport, DB_SQL, parseSections, podByIp } from "./db"
import { groupItems } from "./graph"

// what `mysql -B` prints for the five statements: a marker column, its value, then the header and the rows
const out = [
  "section_connections", "1", "max_connections\tused", "60\t55",
  "section_transactions", "1", "thread\tstate\topen_seconds\trows_locked\tquery", "331\tRUNNING\t904\t401\t", "1242\tLOCK WAIT\t51\t1\tUPDATE seats SET status='held'",
  "section_waits", "1", "waiting_pid\tblocking_pid\tseconds\twaiting_query", "1242\t331\t50\tUPDATE seats SET status='held'", "1243\t331\t49\tUPDATE seats SET status='held'",
  "section_clients", "1", "ip\tuser\tconnections\tlongest_seconds\tsleeping", "10.20.2.14\tinventory\t51\t50\t0", "10.20.31.66\tinventory\t1\t904\t0",
  "section_threads", "1", "thread\tip", "331\t10.20.31.66", "1242\t10.20.2.14", "1243\t10.20.2.14",
].join("\n")

const pod = (name: string, ip: string, owner = true) => ({ kind: "Pod", metadata: { name, namespace: "ticketrush", ownerReferences: owner ? [{ kind: "ReplicaSet", name: "x" }] : undefined }, status: { podIP: ip } })
const it = groupItems([pod("inventory-1", "10.20.2.14"), pod("ops-maintenance", "10.20.31.66", false)])

test("the SQL travels in a shell-quoted argument, so it has no double quotes, dollars or backticks", () => {
  expect(DB_SQL).not.toMatch(/["`$]/)
})

test("the output is cut into its parts, with the marker rows left out", () => {
  const s = parseSections(out)
  expect(Object.keys(s)).toEqual(["connections", "transactions", "waits", "clients", "threads"])
  expect(s.transactions!.columns).toEqual(["thread", "state", "open_seconds", "rows_locked", "query"])
  expect(s.transactions!.rows[0]).toEqual(["331", "RUNNING", "904", "401", ""])
  expect(s.waits!.rows.length).toBe(2)
})

test("a pod is found by its IP, and a pod nothing owns is marked", () => {
  const m = podByIp(it)
  expect(m.get("10.20.2.14")).toEqual({ name: "ticketrush/inventory-1", owned: true })
  expect(m.get("10.20.31.66")!.owned).toBe(false)
})

test("the report names the transaction that blocks the others and the pod it comes from (the game day 3 case)", () => {
  const text = dbReport(parseSections(out), it).join("\n")
  expect(text).toContain("connections 55 of 60 (92%)")
  expect(text).toContain("Too many connections")
  expect(text).toContain("thread 331   open 15 min   401 rows locked   RUNNING   BLOCKS 2 others")
  expect(text).toContain("from ticketrush/ops-maintenance  (no owner: nothing manages this pod)")
  expect(text).toContain("thread 1242 waits 50s for thread 331")
  expect(text).toContain("ticketrush/inventory-1")
})

test("a healthy database says so, and an empty answer does not crash", () => {
  const ok = parseSections(["section_connections", "1", "max_connections\tused", "60\t5", "section_transactions", "1", "thread\tstate\topen_seconds\trows_locked\tquery", "section_waits", "1", "waiting_pid\tblocking_pid\tseconds\twaiting_query"].join("\n"))
  const text = dbReport(ok, it).join("\n")
  expect(text).toContain("connections 5 of 60 (8%)")
  expect(text).toContain("none")
  expect(text).toContain("nobody waits")
  expect(() => dbReport({}, it)).not.toThrow()
})

test("a missing instance is absent, a refusal is not", async () => {
  const { absent } = await import("./db")
  expect(absent("An error occurred (DBInstanceNotFound) when calling DescribeDBInstances")).toBe(true)
  expect(absent("ERROR 1040: Too many connections")).toBe(false)
})

test("the home row of the database is grey when absent, red when it refuses, plain when it answers", async () => {
  const { homeTable } = await import("./pages")
  const { rowTone } = await import("./model")
  const row = (db?: any) => { const t = homeTable({}, undefined, 1, 0, db); return { t, r: t.rows.find((x) => x.name === "database")! } }
  let x = row({ state: "absent" }); expect(rowTone(x.t, x.r)).toBe("muted")
  x = row({ state: "error", text: "✖ Too many connections" }); expect(rowTone(x.t, x.r)).toBe("error")
  x = row({ state: "ok" }); expect(rowTone(x.t, x.r)).toBe("ok")
})
