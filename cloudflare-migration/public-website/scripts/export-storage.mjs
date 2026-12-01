import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

const projectRef = "sbrnofctchqotcjteqxr";
const supabaseUrl = `https://${projectRef}.supabase.co`;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!serviceKey) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY.");

const objectsPath = "backup/storage-objects.json";
const bucketsPath = "backup/storage-buckets.json";
const objects = JSON.parse(await readFile(objectsPath, "utf8"));
const buckets = JSON.parse(await readFile(bucketsPath, "utf8"));
if (!Array.isArray(objects) || !Array.isArray(buckets)) throw new Error("Storage metadata export is invalid.");

const root = resolve("backup/storage");
await mkdir(root, { recursive: true });
const manifest = [];
let totalBytes = 0;

for (const object of objects) {
  const bucket = String(object.bucket_id || "");
  const name = String(object.name || "");
  const parts = name.split("/");
  if (!bucket || !name || bucket === "." || bucket === ".." ||
      parts.some(part => !part || part === "." || part === "..")) {
    throw new Error("Unsafe or empty storage object path encountered; export stopped.");
  }

  const target = resolve(root, bucket, ...parts);
  if (!target.startsWith(root + sep)) throw new Error("Storage path escaped backup directory.");
  await mkdir(dirname(target), { recursive: true });

  const encodedPath = parts.map(encodeURIComponent).join("/");
  const url = `${supabaseUrl}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodedPath}`;
  const response = await fetch(url, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`Storage download failed for one object in bucket ${bucket} (HTTP ${response.status}). No partial backup will be marked successful.`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(target, bytes, { flag: "wx" });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  totalBytes += bytes.byteLength;
  manifest.push({
    bucket,
    name,
    bytes: bytes.byteLength,
    sha256,
    metadata: object.metadata ?? null,
    created_at: object.created_at ?? null,
    updated_at: object.updated_at ?? null
  });
}

await writeFile("backup/storage_manifest.json", JSON.stringify({
  source_project: projectRef,
  bucket_count: buckets.length,
  object_count: manifest.length,
  total_bytes: totalBytes,
  objects: manifest
}, null, 2) + "\n");

console.log(`Storage backup verified: ${manifest.length} objects across ${buckets.length} buckets; ${totalBytes} bytes. SHA-256 checksums recorded.`);
