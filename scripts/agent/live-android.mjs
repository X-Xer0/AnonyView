import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { assertValidUsername } from "../../dist-server/shared/input.js";

export async function liveAndroid(raw, count="2") {
  const username = assertValidUsername(raw);
  if (!/^[123]$/.test(count)) throw Error("Select one to three pages");
  const serial = process.env.ANDROID_SERIAL;
  const args = [...(serial ? ["-s",serial] : ["-d"]), "shell","am","instrument","-w","-r",
    "-e","class","com.anonyview.app.LiveFeedTest", "-e","avDriver","live",
    "-e","avProfile",username,"-e","avPages",count,
    "com.anonyview.app.debug.test/androidx.test.runner.AndroidJUnitRunner"];
  const {stdout}=await promisify(execFile)("adb",args,{timeout:160000}).catch(()=>{
    throw Error("Unable to run the Android diagnostic. Check USB debugging and the debug test package.");
  });
  const stages=[...stdout.matchAll(/^INSTRUMENTATION_STATUS: avResult=([\w =-]+)/gm)].map(m=>m[1]);
  const ok=stages.some(stage=>stage.startsWith("page ")) && /OK \(1 test\)/.test(stdout);
  console.log(JSON.stringify({ok,stages}));
  if (!ok) process.exitCode=1;
}
