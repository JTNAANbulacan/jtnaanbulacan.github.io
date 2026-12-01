import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

const bucketName = "jtnaan-church-media-staging";
const manifestPath = "backup/storage_manifest.json";
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (manifest.source_project !== "sbrnofctchqotcjteqxr" || !Array.isArray(manifest.objects)) {
  throw new Error("Storage manifest is not the expected JTNAAN public website export.");
}
if (manifest.object_count !== manifest.objects.length || manifest.object_count !== 28) {
  throw new Error("Expected a complete manifest of all 28 source media objects. R2 import stopped.");
}
const root = resolve("backup/storage");
const output = [];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const mimeFor = (name, metadata) => {
  const supplied = metadata?.mimetype || metadata?.mimeType || metadata?.contentType;
  if (typeof supplied === "string" && supplied.includes("/")) return supplied;
  const ext = name.split(".").pop().toLowerCase();
  return ({jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",svg:"image/svg+xml",mp4:"video/mp4",webm:"video/webm",pdf:"application/pdf",mp3:"audio/mpeg",woff2:"font/woff2"})[ext] || "application/octet-stream";
};
const run = args => execFileSync("npx",["--yes","wrangler@4.169.1",...args],{stdio:"inherit"});
await mkdir(resolve("backup/r2-verify"),{recursive:true});
for (const item of manifest.objects) {
  const sourceBucket=String(item.bucket||"");
  const name=String(item.name||"");
  const parts=name.split("/");
  if (!name || !sourceBucket || parts.some(p=>!p||p==="."||p==="..")) throw new Error("Unsafe or incomplete source object path.");
  const file=resolve(root,sourceBucket,...parts);
  if (!file.startsWith(root+sep)) throw new Error("Storage path escaped the media export directory.");
  const info=await stat(file);
  if (!info.isFile() || info.size!==Number(item.bytes)) throw new Error("A media file is missing or its byte size differs from the verified source manifest.");
  const bytes=await readFile(file);
  if (sha(bytes)!==item.sha256) throw new Error("A media file failed its SHA-256 source check.");
  let key;
  if(sourceBucket==="church-media") key=name;
  else if(sourceBucket==="jtnaanbulacan-github-io") key="private/"+sourceBucket+"/"+name;
  else throw new Error("Unexpected source storage bucket; refusing an ambiguous R2 mapping.");
  const mime=mimeFor(name,item.metadata);
  const cache=key.startsWith("private/")?"private, no-store":"public, max-age=31536000, immutable";
  run(["r2","object","put",bucketName+"/"+key,"--file="+file,"--content-type="+mime,"--cache-control="+cache,"--remote","--force"]);
  const verifyFile=resolve("backup/r2-verify",String(output.length)+".bin");
  run(["r2","object","get",bucketName+"/"+key,"--file="+verifyFile,"--remote"]);
  const verified=await readFile(verifyFile);
  if(verified.byteLength!==bytes.byteLength||sha(verified)!==item.sha256) throw new Error("R2 read-back verification failed for a migrated media object.");
  output.push({source_bucket:sourceBucket,source_name:name,r2_key:key,bytes:bytes.byteLength,sha256:item.sha256,content_type:mime});
}
await writeFile(resolve("backup/r2-import-manifest.json"),JSON.stringify({target_bucket:bucketName,object_count:output.length,objects:output},null,2)+"\n");
console.log("R2 media import verified: "+output.length+" objects; every uploaded object was read back and SHA-256 checked.");
