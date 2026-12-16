// Self-check for the Claude plan link: proves OpenSEO (inside the container) reaches this bridge
// with its own settings, a call without the token is refused, and (unless QUICK=1) Claude answers
// a plain question and a tool call. usage: [QUICK=1] node claude-ai-bridge/self-check.cjs
// Exit 0 = all passed. The full check spends two small Sonnet calls on John's plan.
const { execFileSync } = require("node:child_process");

const CONTAINER = process.env.OPENSEO_CONTAINER || "openseo-open-seo-1";
const PORT = Number(process.env.AI_BRIDGE_PORT || 4320);

// Runs inside the container with the app's own OPENROUTER_* settings, the same path its AI features use.
const inContainer = (js) =>
  JSON.parse(
    execFileSync("docker", ["exec", "-i", CONTAINER, "node", "-"], {
      input: `(async()=>{const B=process.env.OPENROUTER_BASE_URL,K=process.env.OPENROUTER_API_KEY;
const call=(p,o={})=>fetch(B+p,{...o,headers:{authorization:"Bearer "+K,"content-type":"application/json"},signal:AbortSignal.timeout(240000)});
try{console.log(JSON.stringify(await (${js})()))}catch(e){console.log(JSON.stringify({error:String(e)}))}})()`,
      encoding: "utf8",
      timeout: 300_000,
    }),
  );

const checks = [
  [
    "app settings point at this bridge",
    () => {
      const r = inContainer(
        `async()=>({base:process.env.OPENROUTER_BASE_URL,hasKey:!!process.env.OPENROUTER_API_KEY})`,
      );
      return r.hasKey && r.base?.includes(`:${PORT}/`)
        ? true
        : `base=${r.base} key=${r.hasKey}`;
    },
  ],
  [
    "app reaches the bridge with its key",
    () => {
      const r = inContainer(`async()=>{const r=await call("/models");return {s:r.status}}`);
      return r.s === 200 || `status ${r.s ?? r.error}`;
    },
  ],
  [
    "a call without the key is refused",
    async () => {
      const r = await fetch(`http://127.0.0.1:${PORT}/v1/models`);
      return r.status === 401 || `status ${r.status}`;
    },
  ],
];
if (process.env.QUICK !== "1")
  checks.push(
    [
      "Claude answers a plain question",
      () => {
        const r = inContainer(`async()=>(await call("/chat/completions",{method:"POST",body:JSON.stringify({model:"x",
messages:[{role:"user",content:"Reply with exactly the word PONG."}]})})).json()`);
        const t = r.choices?.[0]?.message?.content ?? "";
        return /PONG/.test(t) || JSON.stringify(r).slice(0, 200);
      },
    ],
    [
      "Claude calls a tool when asked",
      () => {
        const r = inContainer(`async()=>(await call("/chat/completions",{method:"POST",body:JSON.stringify({model:"x",
messages:[{role:"user",content:"What is the weather in Tamarindo?"}],tool_choice:"required",
tools:[{type:"function",function:{name:"get_weather",parameters:{type:"object",properties:{city:{type:"string"}},required:["city"]}}}]})})).json()`);
        const c = r.choices?.[0];
        return (
          (c?.finish_reason === "tool_calls" &&
            c.message.tool_calls?.[0]?.function?.name === "get_weather") ||
          JSON.stringify(r).slice(0, 200)
        );
      },
    ],
  );

(async () => {
  let failed = 0;
  for (const [name, fn] of checks) {
    let res;
    try {
      res = await fn();
    } catch (e) {
      res = String(e.message || e).slice(0, 200);
    }
    if (res !== true) failed++;
    console.log(`${res === true ? "ok  " : "FAIL"} ${name}${res === true ? "" : `: ${res}`}`);
  }
  process.exit(failed ? 1 : 0);
})();
