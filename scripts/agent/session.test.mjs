import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, rm } from "node:fs/promises";
import { parsePort } from "../../dist-server/shared/config.js";
import { startTime } from "./session.mjs";
const exec=promisify(execFile);
const drive=(port,...args)=>exec(process.execPath,["scripts/agent/drive.mjs",...args],{
  env:{...process.env,DRIVE_PORT:String(port)},timeout:12000,
});
test("startup rejects unrelated live/fixture listeners and stalling health",async()=>{
  for(const mode of ["live","fixture","stall"]) {
    let calls=0;
    const server=createServer((req,res)=>{
      if (req.url!=="/api/health") calls++;
      if (mode!=="stall") res.end(JSON.stringify({ok:true,fixture:mode==="fixture",app:"AnonyView",port:server.address().port}));
    });
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    try {
      await assert.rejects(drive(server.address().port,"up"));
      await assert.rejects(drive(server.address().port,"do","profile","fixtureuser"));
      assert.equal(calls,0);
    } finally {server.closeAllConnections();server.close();}
  }
});
test("strict ports and safe fallback only on omission",()=>{
  for(const raw of ["", "0", "1.0", "+44", " 8","65536","1e3","0123"]) assert.throws(()=>parsePort(raw));
  assert.equal(parsePort(undefined),8787);
});
test("a fixture exiting during a proc read counts as gone, permission failures do not",async()=>{
  const fail = code => async () => { throw Object.assign(Error(code),{code}); };
  for (const code of ["ENOENT","ESRCH"]) assert.equal(await startTime(process.pid,fail(code)),null);
  await assert.rejects(startTime(process.pid,fail("EACCES")),{code:"EACCES"});
  await assert.rejects(startTime(1,fail("ESRCH")),/Invalid recorded PID/);
});
test("owned session is reusable and refuses tampered PID without discarding the record",async()=>{
  const listener=createServer();
  await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));
  const {port}=listener.address();
  await new Promise(resolve=>listener.close(resolve));
  const state=".agent/driver-"+port+".json";
  const up=await drive(port,"up");
  assert.equal(JSON.parse(up.stdout).created,true);
  const original=await readFile(state,"utf8");
  try {
    assert.equal(JSON.parse((await drive(port,"up")).stdout).created,false);
    await drive(port,"expect","profile.username=fixtureuser");
    await assert.rejects(drive(port,"expect","profile.unknown=undefined"));
    await assert.rejects(drive(port,"do","profile","wronguser"));
    const other={...JSON.parse(original),pid:process.pid};
    await writeFile(state,JSON.stringify(other));
    await assert.rejects(drive(port,"down"));
    assert.deepEqual(JSON.parse(await readFile(state,"utf8")),other);
  } finally {
    await writeFile(state,original);
    await drive(port,"down");
    await assert.rejects(readFile(state));
    await drive(port,"reset");
    await rm(state,{force:true});
  }
});
