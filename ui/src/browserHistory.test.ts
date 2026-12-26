import { expect, it } from "vitest";
import { editHistory } from "./browserHistory";
function browser() {
  let value: string | null = null;
  return {getItem:() => value, setItem: (_key: string, raw:string) => { value=raw; }};
}
it("isolates browsers, expires at 24 hours and fences late visits after clearing", () => {
  const a = browser(), b = browser();
  const visit = {type:"visit",username:"test",revision:0} as const;
  editHistory(a,0,visit);
  expect(editHistory(b,0).usernames).toEqual([]);
  expect(editHistory(a,86399999).usernames).toEqual(["test"]);
  expect(editHistory(a,86400000).usernames).toEqual([]);
  editHistory(a,86400001,{type:"clear"});
  expect(editHistory(a,86400002,visit).usernames).toEqual([]);
});
it("stores only eight distinct most recent handles, erases on disable", () => {
  const a = browser();
  for(let i=0;i<10;i++) editHistory(a,i,{type:"visit",username:"u"+i,revision:0});
  const result = editHistory(a,11,{type:"visit",username:"u4",revision:0});
  expect(result.usernames).toEqual(["u4","u9","u8","u7","u6","u5","u3","u2"]);
  editHistory(a,12,{type:"enable", enabled:false});
  expect(a.getItem()).not.toContain("u4");
  expect(editHistory(a,13,{type:"visit",username:"u5",revision:1}).usernames).toEqual([]);
});
