import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import vm from "node:vm";

const htmlPath=resolve(process.cwd(),"../../jtnaan-web-page/index.html");
const html=await readFile(htmlPath,"utf8");
const blocks=[...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)];
const inline=blocks.map(match=>match[1]).filter(source=>source.trim());
if(!inline.length)throw new Error("No inline JavaScript blocks were found in the staging frontend.");
for(let i=0;i<inline.length;i++)new vm.Script(inline[i],{filename:`jtnaan-web-page/index.html:inline-script-${i+1}`});
console.log(`PASS: parsed ${inline.length} inline frontend JavaScript block(s).`);
