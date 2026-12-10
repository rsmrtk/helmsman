import { expect, test } from "bun:test"
import { auditQuery, auditReport, eksOf, parseAuditRows } from "./audit"

const event = { user: { username: "arn:aws:sts::886312445846:assumed-role/AccountFullAccessRole/14d87478-90d1" }, verb: "patch", userAgent: "kubectl/v1.33.9 (darwin/arm64) kubernetes/69220b6", requestURI: "/apis/autoscaling/v2/namespaces/ticketrush/horizontalpodautoscalers/checkout?fieldManager=kubectl-patch&fieldValidation=Strict", requestObject: { spec: { maxReplicas: 4 } } }
const answer = JSON.stringify({ results: [[{ field: "@timestamp", value: "2026-12-10 07:43:34.479" }, { field: "@message", value: JSON.stringify(event) }, { field: "@ptr", value: "x" }], [{ field: "@message", value: "not json" }]] })

test("the query asks for real writes to this object only: not status updates, not dry runs, and a name cannot end its string", () => {
  const q = auditQuery("horizontalpodautoscalers", 'check"out', "ticketrush")
  expect(q).toContain('objectRef.name = "checkout"')
  expect(q).toContain('objectRef.namespace = "ticketrush"')
  expect(q).toContain("not ispresent(objectRef.subresource)")
  expect(q).toContain("requestURI not like /dryRun=/")
  expect(auditQuery("clusterroles", "admin")).not.toContain("objectRef.namespace")
})

test("a row says when, what, by which tool and who, which field manager, and the body that was sent", () => {
  const rows = parseAuditRows(answer)
  expect(rows).toHaveLength(1) // the row whose message is not an event is skipped
  const text = auditReport("hpa/checkout", rows, "last 24 h").join("\n")
  expect(text).toContain("patch")
  expect(text).toContain("kubectl 1.33")
  expect(text).toContain("AccountFullAccessRole/…") // the role, not the session
  expect(text).toContain("manager kubectl-patch")
  expect(text).toContain('{"spec":{"maxReplicas":4}}')
})

test("an empty window says nothing wrote, a broken answer is no rows, and the cluster comes from the exec plugin", () => {
  expect(auditReport("x", [], "src").join("\n")).toContain("nothing wrote to this object")
  expect(parseAuditRows("not json")).toEqual([])
  expect(eksOf(JSON.stringify({ users: [{ user: { exec: { args: ["--region", "eu-north-1", "eks", "get-token", "--cluster-name", "ticketrush-stage"] } } }] }))).toEqual({ cluster: "ticketrush-stage", region: "eu-north-1" })
  expect(eksOf("{}")).toEqual({})
})

test("the cluster feed asks for people's writes only, per namespace when asked, and names the object of each write", async () => {
  const { feedQuery } = await import("./audit")
  const q = feedQuery("ticketrush")
  expect(q).toContain('objectRef.namespace = "ticketrush"')
  expect(q).toContain("not like /^system:/")
  expect(q).toContain("not ispresent(objectRef.subresource)")
  expect(feedQuery()).not.toContain("objectRef.namespace")
  expect(feedQuery('a"; drop')).toContain('objectRef.namespace = "a; drop"') // a quote cannot end the string
  const message = JSON.stringify({ verb: "patch", user: { username: "arn:aws:sts::1:assumed-role/Admin/me" }, userAgent: "kubectl/v1.33.0 (darwin/arm64)", requestURI: "/x?fieldManager=kubectl-patch", objectRef: { resource: "deployments", namespace: "ticketrush", name: "checkout" } })
  const rows = parseAuditRows(JSON.stringify({ results: [[{ field: "@timestamp", value: "2026-12-10 08:00:00.000" }, { field: "@message", value: message }]] }))
  expect(rows[0]!.object).toBe("deployments/ticketrush/checkout")
  expect(auditReport("cluster", rows, "src", "this cluster").join("\n")).toContain("deployments/ticketrush/checkout")
  expect(auditReport("cluster", [], "src", "this cluster").join("\n")).toContain("nothing wrote to this cluster")
})
