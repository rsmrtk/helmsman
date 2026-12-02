import { execFile } from "node:child_process"
import { cliError } from "./cli/util"

// The cloud browser's data: what is in an AWS, Google Cloud or Azure account, read through the provider CLIs you are
// already signed in with. helmsman stores no credentials; every call is a list/describe, and acting on a row goes through
// the provider's own tools.

export type Provider = "aws" | "gcp" | "azure"
export const PROVIDERS: Provider[] = ["aws", "gcp", "azure"]
export const providerOf = (word: string): Provider | undefined => ({ aws: "aws", amazon: "aws", gcp: "gcp", gcloud: "gcp", google: "gcp", azure: "azure", az: "azure" } as Record<string, Provider>)[word.toLowerCase()]

type Service = {
  key: string
  label: string
  command: string[] // CLI args, minus the output flag
  path: string // dotted path into the response; "" = the response is the list; a `[]` segment explodes an array
  columns: [string, string][] // [header, field path]; `|last` keeps what follows the final "/"
  noun: string
  /** set on the services whose rows are clusters that `import` can add to the kubeconfig */
  clusters?: boolean
}

export const SERVICES: Record<Provider, Service[]> = {
  aws: [
    { key: "ec2", label: "EC2 instances", command: ["ec2", "describe-instances"], path: "Reservations[].Instances[]", columns: [["id", "InstanceId"], ["type", "InstanceType"], ["state", "State.Name"], ["az", "Placement.AvailabilityZone"]], noun: "EC2 instance" },
    { key: "eks", label: "EKS clusters", command: ["eks", "list-clusters"], path: "clusters", columns: [["name", ""]], noun: "EKS cluster", clusters: true },
    { key: "s3", label: "S3 buckets", command: ["s3api", "list-buckets"], path: "Buckets", columns: [["name", "Name"], ["created", "CreationDate"]], noun: "S3 bucket" },
    { key: "rds", label: "RDS databases", command: ["rds", "describe-db-instances"], path: "DBInstances", columns: [["id", "DBInstanceIdentifier"], ["engine", "Engine"], ["class", "DBInstanceClass"], ["status", "DBInstanceStatus"]], noun: "RDS instance" },
    { key: "msk", label: "MSK (Kafka) clusters", command: ["kafka", "list-clusters"], path: "ClusterInfoList", columns: [["name", "ClusterName"], ["state", "State"], ["kafka", "CurrentBrokerSoftwareInfo.KafkaVersion"]], noun: "MSK cluster" },
    { key: "lambda", label: "Lambda functions", command: ["lambda", "list-functions"], path: "Functions", columns: [["name", "FunctionName"], ["runtime", "Runtime"], ["memory", "MemorySize"]], noun: "Lambda function" },
    { key: "elb", label: "Load balancers", command: ["elbv2", "describe-load-balancers"], path: "LoadBalancers", columns: [["name", "LoadBalancerName"], ["type", "Type"], ["state", "State.Code"], ["scheme", "Scheme"]], noun: "load balancer" },
    { key: "ebs", label: "EBS volumes", command: ["ec2", "describe-volumes"], path: "Volumes", columns: [["id", "VolumeId"], ["size GiB", "Size"], ["state", "State"], ["type", "VolumeType"]], noun: "EBS volume" },
    { key: "vpc", label: "VPCs", command: ["ec2", "describe-vpcs"], path: "Vpcs", columns: [["id", "VpcId"], ["cidr", "CidrBlock"], ["state", "State"]], noun: "VPC" },
  ],
  gcp: [
    { key: "vm", label: "Compute instances", command: ["compute", "instances", "list", "--format=json"], path: "", columns: [["name", "name"], ["state", "status"], ["type", "machineType|last"], ["zone", "zone|last"], ["internal ip", "networkInterfaces.networkIP"]], noun: "VM instance" },
    { key: "gke", label: "GKE clusters", command: ["container", "clusters", "list", "--format=json"], path: "", columns: [["name", "name"], ["state", "status"], ["location", "location"], ["version", "currentMasterVersion"]], noun: "GKE cluster", clusters: true },
    { key: "buckets", label: "Storage buckets", command: ["storage", "buckets", "list", "--format=json"], path: "", columns: [["name", "name"], ["location", "location"], ["class", "default_storage_class"]], noun: "bucket" },
  ],
  azure: [
    { key: "vm", label: "Virtual machines", command: ["vm", "list", "-d", "-o", "json"], path: "", columns: [["name", "name"], ["state", "powerState"], ["size", "hardwareProfile.vmSize"], ["group", "resourceGroup"], ["location", "location"]], noun: "virtual machine" },
    { key: "aks", label: "AKS clusters", command: ["aks", "list", "-o", "json"], path: "", columns: [["name", "name"], ["state", "provisioningState"], ["version", "kubernetesVersion"], ["group", "resourceGroup"], ["location", "location"]], noun: "AKS cluster", clusters: true },
    { key: "storage", label: "Storage accounts", command: ["storage", "account", "list", "-o", "json"], path: "", columns: [["name", "name"], ["state", "provisioningState"], ["group", "resourceGroup"], ["location", "location"]], noun: "storage account" },
    { key: "group", label: "Resource groups", command: ["group", "list", "-o", "json"], path: "", columns: [["name", "name"], ["state", "properties.provisioningState"], ["location", "location"]], noun: "resource group" },
  ],
}

export const cliFor = (p: Provider) => (p === "aws" ? "aws" : p === "gcp" ? "gcloud" : "az")

// Walks a dotted path, flattening any `[]` segment: "Reservations[].Instances[]" yields every instance in every reservation.
export function dig(obj: any, path: string): any[] {
  if (!path) return Array.isArray(obj) ? obj : [obj]
  let current: any[] = [obj]
  for (const segment of path.split(".")) {
    const explode = segment.endsWith("[]")
    const key = explode ? segment.slice(0, -2) : segment
    const next: any[] = []
    for (const item of current) {
      if (typeof item !== "object" || item === null) continue
      const value = item[key]
      if (value === undefined || value === null) continue
      if (explode && Array.isArray(value)) next.push(...value)
      else next.push(value)
    }
    current = next
  }
  return current.flatMap((item) => (Array.isArray(item) ? item : [item]))
}

// One column of one item, tolerant of the field being absent: cloud responses vary with the age of a resource.
export function fieldValue(item: any, path: string): string {
  let last = false
  if (path.endsWith("|last")) {
    last = true
    path = path.slice(0, -5)
  }
  let current = item
  for (const segment of path.split(".")) {
    if (Array.isArray(current)) current = current[0]
    if (typeof current !== "object" || current === null) return ""
    current = current[segment]
    if (current === undefined || current === null) return ""
  }
  let text = Array.isArray(current) ? current.slice(0, 3).map(String).join(", ") : String(current)
  if (last) text = text.slice(text.lastIndexOf("/") + 1)
  return text
}

export function tableOf(service: Service, payload: unknown): { columns: string[]; rows: { key: string; cells: string[] }[] } {
  const rows = dig(payload, service.path)
    .map((item) => service.columns.map(([, path]) => (path ? fieldValue(item, path) : String(item))))
    .map((cells) => ({ key: cells[0] || "?", cells }))
    .sort((a, b) => a.key.localeCompare(b.key))
  return { columns: service.columns.map(([header]) => header), rows }
}

function run(cli: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(cli, args, { timeout: 30_000, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
        return reject(new Error(missing ? `${cli} is not installed` : cliError(String(stderr), error.message)))
      }
      resolve(String(stdout))
    }),
  )
}

const json = async (cli: string, args: string[]) => {
  const text = await run(cli, args)
  try {
    return JSON.parse(text || "{}")
  } catch {
    throw new Error(`${cli} returned output that is not JSON`)
  }
}

export type CloudContext = { profile: string; account: string; identity: string; region: string }

export async function contextFor(p: Provider): Promise<CloudContext> {
  if (p === "aws") {
    const identity = await json("aws", ["sts", "get-caller-identity", "--output", "json"]).catch(() => ({}) as Record<string, unknown>)
    const configured = await run("aws", ["configure", "get", "region"]).then((t) => t.trim(), () => "")
    return { profile: process.env.AWS_PROFILE ?? "default", account: String(identity.Account ?? ""), identity: String(identity.Arn ?? ""), region: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? configured }
  }
  if (p === "gcp") {
    const account = await run("gcloud", ["config", "get-value", "account"]).then((t) => t.trim(), () => "")
    const project = await run("gcloud", ["config", "get-value", "project"]).then((t) => t.trim(), () => "")
    return { profile: "gcloud", account, identity: account, region: project }
  }
  const doc = await json("az", ["account", "show", "-o", "json"]).catch(() => ({}) as any)
  return { profile: String(doc.name ?? "az"), account: String(doc.id ?? ""), identity: String(doc.user?.name ?? ""), region: String(doc.tenantId ?? "") }
}

export const servicesOf = (p: Provider) => SERVICES[p].map((s) => ({ key: s.key, label: s.label, noun: s.noun, clusters: !!s.clusters }))

export async function resourcesOf(p: Provider, key: string, region?: string) {
  const service = SERVICES[p].find((s) => s.key === key)
  if (!service) throw new Error(`Unknown ${p} service '${key}'`)
  const args = p === "aws" ? [...service.command, "--output", "json", ...(region ? ["--region", region] : [])] : service.command
  return tableOf(service, await json(cliFor(p), args))
}

// What `:import` does for a cluster row: the command that adds it to the kubeconfig (see `helmsman init`).
export function importCommand(p: Provider, row: { cells: string[] }, region: string, project: string): [string, string[]] {
  const name = row.cells[0]!
  if (p === "aws") {
    if (!region) throw new Error("no AWS region: pick one with key 6")
    return ["aws", ["eks", "update-kubeconfig", "--name", name, "--region", region, "--alias", name]]
  }
  if (p === "gcp") return ["gcloud", ["container", "clusters", "get-credentials", name, "--location", row.cells[2] ?? "", ...(project ? ["--project", project] : [])]]
  return ["az", ["aks", "get-credentials", "--name", name, "--resource-group", row.cells[3] ?? "", "--overwrite-existing"]]
}

export async function runImport(cli: string, args: string[]) {
  await run(cli, args)
}

export const cloud = {
  context: (q: { provider?: Provider } = {}) => reply(() => contextFor(q.provider ?? "aws")),
  services: (q: { provider?: Provider } = {}) => reply(async () => servicesOf(q.provider ?? "aws")),
  resources: (q: { provider?: Provider; service: string; region?: string }) => reply(() => resourcesOf(q.provider ?? "aws", q.service, q.region)),
}

type Reply<T> = Promise<{ data: T; error?: undefined } | { data?: undefined; error: { message: string } }>
const reply = <T>(f: () => Promise<T>): Reply<T> =>
  f().then(
    (data) => ({ data }),
    (error) => ({ error: { message: error instanceof Error ? error.message : String(error) } }),
  )
