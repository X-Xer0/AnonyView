import { describe, expect, it, vi } from "vitest";
import { anonymousTokens, InstagramClient, retryAfterMs } from "./instagram.js";
import { RateGate } from "./scheduler.js";
import { toProfile } from "../domain/normalize.js";

const now = 1760000000000;
const profile = toProfile({username:"testuser",pk:"111",id:"222",is_private:false},now);
const home = () => new Response("anonymous", {headers:{"set-cookie":"csrftoken=public; Secure; Path=/"}});
const story = () => Response.json({reels:{"111":{items:[]}}});
const page = {data:{node:{id:"222",polaris_ordered_timeline_connection:{edges:[],page_info:{has_next_page:false}}}}};
const signal = () => new AbortController().signal;

function harness(replies: Response[]) {
  let mono = 0;
  let wall = now;
  const starts: number[] = [];
  const calls: {url:string;headers:Headers}[] = [];
  const gate = new RateGate(700,{now:()=>mono,wait:async ms=>{mono += ms; wall -= ms;}});
  const client = new InstagramClient(async (url,init) => {
    starts.push(mono);
    calls.push({url,headers:new Headers(init.headers)});
    const res = replies.shift();
    if (!res) throw new Error("Unexpected synthetic request");
    return res;
  },gate,()=>wall);
  return {client,starts,calls,advance:(ms:number)=>{mono += ms; wall += ms;}};
}

describe("metadata dispatch", () => {
  it("paces bootstrap, redirect, query, retry and invalidates tokens after every throttle", async () => {
    const throttle = () => new Response(null,{status:429,headers:{"retry-after":"1"}});
    const {client,starts,calls} = harness([
      new Response(null,{status:302,headers:{Location:"/public/"}}),home(),throttle(),home(),throttle(),home(),story(),
    ]);
    await expect(client.story(profile,null,signal())).rejects.toMatchObject({code:"rate_limited"});
    await expect(client.story(profile,null,signal())).resolves.toMatchObject({code:"empty"});
    expect(starts).toHaveLength(7);
    expect(starts.every((start,i)=>i===0 || start-(starts[i-1] ?? 0)>=700)).toBe(true);
    expect(calls[5]?.url).toBe("https://www.instagram.com/");
    expect([...calls[2]!.headers.keys()].sort()).toEqual(["cookie","user-agent","x-ig-app-id"]);
    expect(calls[2]?.headers.get("cookie")).toBe("csrftoken=public");
  });

  it("publishes a 600-second deadline without dispatching any other metadata early", async () => {
    const {client,advance,calls} = harness([new Response(null,{status:429,headers:{"retry-after":"600"}}),new Response(null,{status:404})]);
    await expect(client.profile("one",signal())).rejects.toMatchObject({code:"rate_limited"});
    advance(599000 - 2000);
    await expect(client.profile("two",signal())).rejects.toMatchObject({code:"rate_limited"});
    expect(calls).toHaveLength(1);
    advance(4000);
    await expect(client.profile("two",signal())).rejects.toMatchObject({code:"not_found"});
    expect(calls).toHaveLength(2);
  });

  it("parses valid dates and overflow safely", () => {
    expect(retryAfterMs(new Date(now+600000).toUTCString(),now)).toBe(600000);
    expect(retryAfterMs("9".repeat(500),now)).toBe(Number.MAX_SAFE_INTEGER);
    for (const bad of ["0.1","-1","NaN","0x5","garbage",null]) expect(retryAfterMs(bad,now)).toBeNull();
  });

  it("classifies unexpected successes and explicit denial without retrying and drops the rejected jar", async () => {
    const {client,calls} = harness([new Response(null,{status:204}),home(),new Response(null,{status:403}),home(),story()]);
    await expect(client.profile("one",signal())).rejects.toMatchObject({code:"bad_response"});
    expect(calls).toHaveLength(1);
    await expect(client.story(profile,null,signal())).rejects.toMatchObject({code:"denied"});
    expect(calls).toHaveLength(3);
    await client.story(profile,null,signal());
    expect(calls[3]?.url).toBe("https://www.instagram.com/");
  });

  it.each(["https://evil.example/","https://user@www.instagram.com/","http://instagram.com/","https://instagram.com:444/","/accounts/login/"])("refuses %s on pages and bootstrap", async location => {
    const {client,calls} = harness([1,2].map(()=>new Response(null,{status:302,headers:{location}})));
    const code = location.startsWith("/") ? "login_required" : "bad_response";
    await expect(client.profile("one",signal())).rejects.toMatchObject({code});
    await expect(client.story(profile,null,signal())).rejects.toMatchObject({code});
    expect(calls).toHaveLength(2);
  });

  it("checks GraphQL errors with partial data and stops repeating an incompatible operation", async () => {
    const {client,calls} = harness([
      home(),Response.json({...page,errors:[{message:"cannot generate data"}]}),
      Response.json({data:{node:{renamed_connection:{}}}}),
    ]);
    const posts = () => client.page(profile,"posts","x",signal());
    await expect(posts()).rejects.toMatchObject({code:"bad_response"});
    await expect(posts()).rejects.toMatchObject({code:"unsupported"});
    await expect(posts()).rejects.toMatchObject({code:"unsupported"});
    expect(calls).toHaveLength(3);
  });

  it("requests JSON on continuation without forwarding a login cookie or document headers", async () => {
    const {client,calls} = harness([home(),Response.json({...page,error:null,errors:null})]);
    await expect(client.page(profile,"posts","cursor",signal())).resolves.toMatchObject({continuation:"end"});
    expect(calls[0]?.headers.has("cookie")).toBe(false);
    const query = calls[1]?.headers;
    expect(query?.get("accept")).toBe("application/json");
    expect(query?.get("sec-fetch-mode")).toBe("cors");
    expect(query?.get("sec-fetch-site")).toBe("same-origin");
    expect(query?.get("sec-fetch-dest")).toBe("empty");
    expect(query?.get("cookie")).toBe("csrftoken=public; ig_pr=1; ig_vw=1920");
  });

  it("recognizes structured throttling and retries at most once", async () => {
    const result = () => Response.json({...page,errors:[{extensions:{code:"RATE_LIMITED"}}]});
    const {client,calls} = harness([home(),result(),home(),result()]);
    await expect(client.page(profile,"posts","x",signal())).rejects.toMatchObject({code:"rate_limited"});
    expect(calls).toHaveLength(4);
  });

  it("propagates cancellation through a body read while the surviving listener completes", async () => {
    let deliver!: () => void;
    let started!: () => void;
    const active = new Promise<void>(resolve=>{started=resolve;});
    const response = new Response(new ReadableStream({
      pull(sink) {
        started();
        deliver=()=>{sink.enqueue(new TextEncoder().encode('{"reels":{"111":{"items":[]}}}'));sink.close();};
      },
    },{highWaterMark:0}));
    const {client,calls} = harness([home(),response]);
    const controller = new AbortController();
    const a = client.story(profile,null,controller.signal);
    const b = client.story(profile,null,signal());
    await active;
    controller.abort();
    deliver();
    await expect(a).rejects.toMatchObject({name:"AbortError"});
    await expect(b).resolves.toMatchObject({code:"empty"});
    expect(calls).toHaveLength(2);
  });

  it("distinguishes network failure, parse failure, timeout and cancellation on reads", async () => {
    const failure = (error:Error)=>new Response(new ReadableStream({start(sink){sink.error(error);}}));
    const {client} = harness([
      home(), failure(new TypeError("transport marker")), new Response("{broken"), failure(new DOMException("timeout","TimeoutError")),
      failure(new DOMException("disconnect","AbortError")),
    ]);
    const request = () => client.story(profile,null,signal());
    await expect(request()).rejects.toMatchObject({code:"network"});
    await expect(request()).rejects.toMatchObject({code:"bad_response"});
    await expect(request()).rejects.toMatchObject({code:"timeout"});
    await expect(request()).rejects.toMatchObject({name:"AbortError"});
  });

  it("a deadline can expire in the queue without starting a request", async () => {
    const controller = new AbortController();
    const transport = vi.fn(async () => new Response("not JSON"));
    const client = new InstagramClient(transport,new RateGate(700));
    const work = client.profile("one",controller.signal);
    controller.abort(new DOMException("timeout","TimeoutError"));
    await expect(work).rejects.toMatchObject({code:"timeout"});
    expect(transport).not.toHaveBeenCalled();
  });
});

it("drops unrelated, cross-origin, expired, deleted and authentication cookies", () => {
  const parse = (cookies:string[]) => {
    const headers = new Headers();
    for (const cookie of cookies) headers.append("set-cookie",cookie);
    return anonymousTokens(headers,"","https://www.instagram.com/",now);
  };
  expect(parse(["sessionid=secret","csrftoken=ok; Max-Age=60","ds_user_id=private"])).toEqual({csrf:"ok",expiresAt:now+60000});
  for (const attr of ["Max-Age=0","Domain=other.test","Path=/accounts/","Expires=Thu, 01 Jan 1970 00:00:00 GMT"]) {
    expect(()=>parse(["csrftoken=x; "+attr])).toThrow();
  }
  expect(()=>parse(["csrftoken=x","csrftoken=; Max-Age=0"])).toThrow();
});

it("requests only anonymous document navigation and rejects a logged-out shell", async () => {
  const {client,calls} = harness([new Response("<html><script type=\"application/json\">{}</script></html>")]);
  await expect(client.profile("test",signal())).rejects.toMatchObject({code:"unsupported"});
  const document = calls[0]?.headers;
  expect(document?.get("sec-fetch-mode")).toBe("navigate");
  expect(document?.get("sec-fetch-dest")).toBe("document");
  expect(document?.get("cookie")).toBe("ig_pr=1; ig_vw=1920");
});
