import { expect, test, type Page } from "@playwright/test";

// A loopback-only frontend contract test. The challenge provider and auth/data
// API are deliberately intercepted; this does NOT prove real hosted sign-in.
const origin = "http://127.0.0.1:3138";
const provider = "https://cw-fixture.invalid";
const userId = "00000000-0000-4000-8000-000000000001";
const email = "pilot@example.test";
const password = "SyntheticOnly123!";
const policyKeys = ["terms_of_service", "privacy_policy", "pilot_participation_notice", "no_medical_information_policy"];
const policyRows = policyKeys.map(policy_key => ({ policy_key, version: "pilot-safe-v1" }));
const user = { id: userId, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-12-29T00:00:00Z" };
function fakeSession() {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return { access_token: part({alg:"HS256",typ:"JWT"})+"."+part({sub:userId,role:"authenticated",aud:"authenticated",exp:Math.floor(Date.now()/1000)+3600,iat:Math.floor(Date.now()/1000)})+".synthetic", token_type:"bearer", refresh_token:"synthetic-refresh", expires_in:3600, user };
}
type FixtureOptions = { failLogin?: boolean; firstReadFails?: boolean; incompleteAfterWrite?: boolean; alreadyAccepted?: boolean };
async function setup(page: Page, options: FixtureOptions = {}) {
  const seen: {path: string; body: any; prefer: string; conflict: string | null}[] = [];
  let reads=0;
  let rejectPolicyReads=Boolean(options.firstReadFails);
  let saved=options.alreadyAccepted ? policyRows : [];
  await page.route("**/*", async route => {
    const url=new URL(route.request().url());
    if (url.origin===origin) return route.continue();
    if (url.hostname==="challenges.cloudflare.com" && url.pathname.endsWith("/api.js")) {
      return route.fulfill({status:200,contentType:"application/javascript",body:`
        let opts;
        window.turnstile={render(el,o){opts=o;el.innerText="Synthetic challenge fixture";return "fixture";},reset(){},remove(){opts=null;}};
        window.cwSolve=()=>opts?.callback("synthetic-token");
      `});
    }
    if (url.origin!==provider) return route.abort();
    const method=route.request().method();
    const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Content-Type":"application/json"};
    const reply=(status:number,data:unknown)=>route.fulfill({status,headers,body:JSON.stringify(data)});
    if(method==="OPTIONS") return route.fulfill({status:204,headers});
    if(method==="POST") seen.push({path:url.pathname, body:route.request().postDataJSON(),prefer:route.request().headers().prefer??"",conflict:url.searchParams.get("on_conflict")});
    if(url.pathname==="/auth/v1/token") return options.failLogin ? reply(400,{code:"invalid_credentials",msg:"Invalid login credentials"}) : reply(200,fakeSession());
    if(url.pathname==="/auth/v1/signup") return reply(200,{user,session:null});
    if(url.pathname==="/auth/v1/recover") return reply(200,{});
    if(url.pathname==="/auth/v1/logout") return reply(200,{});
    if(url.pathname==="/auth/v1/user") return reply(200,user);
    if(url.pathname==="/rest/v1/policy_acceptances") {
      if(method==="GET") {
        reads++;
        if(rejectPolicyReads) return reply(403,{message:"Fixture acceptance read denied",code:"42501"});
        return reply(200,saved);
      }
      if(method==="POST") {
        // Simulate a concurrent identical acceptance after the initial read.
        // Plain insert would encounter the real unique-key violation.
        if(!route.request().headers().prefer?.includes("resolution=ignore-duplicates")) return reply(409,{message:"duplicate key value violates unique constraint",code:"23505"});
        saved=options.incompleteAfterWrite ? policyRows.slice(0,3) : policyRows;
        return reply(201,[]);
      }
    }
    if(url.pathname.startsWith("/rest/v1/rpc/")) return reply(200,{});
    if(url.pathname.startsWith("/rest/v1/")) return reply(200,[]);
    return reply(404,{message:"Unexpected fixture route"});
  });
  await page.goto("/pilot");
  return {seen,readCount:()=>reads,allowPolicyReads:()=>{rejectPolicyReads=false;}};
}
async function solve(page:Page) {
  await expect(page.getByText("Synthetic challenge fixture")).toBeVisible();
  await page.evaluate(()=>(window as unknown as {cwSolve:()=>void}).cwSolve());
}
async function login(page:Page) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await solve(page);
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
}
test("fresh pilot login needs CAPTCHA and submits its token; failed login requires a new challenge",async({page})=>{
  const f=await setup(page,{failLogin:true});
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await expect(page.getByRole("button",{name:"Sign in",exact:true})).toBeDisabled();
  expect(f.seen).toHaveLength(0);
  await solve(page);
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page.getByText("Invalid login credentials")).toBeVisible();
  await expect(page.getByRole("button",{name:"Sign in",exact:true})).toBeDisabled();
  expect(f.seen.filter(x=>x.path==="/auth/v1/token")).toHaveLength(1);
  expect(f.seen.find(x=>x.path==="/auth/v1/token")?.body.gotrue_meta_security.captcha_token).toBe("synthetic-token");
});
test("password recovery also requires and forwards a CAPTCHA token",async({page})=>{
  const f=await setup(page);
  await page.getByRole("button",{name:"Forgot password?"}).click();
  await page.getByLabel("Email").fill(email);
  await expect(page.getByRole("button",{name:"Send password reset link"})).toBeDisabled();
  await solve(page);
  await page.getByRole("button",{name:"Send password reset link"}).click();
  await expect(page.getByText("Check your email for the password reset link.")).toBeVisible();
  expect(f.seen.find(x=>x.path==="/auth/v1/recover")?.body.gotrue_meta_security.captcha_token).toBe("synthetic-token");
});
test("pilot signup sends CAPTCHA and does not invent a signed-in session",async({page})=>{
  const f=await setup(page);
  await page.getByRole("button",{name:"Need an account? Create one"}).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await expect(page.getByRole("button",{name:"Create pilot account"})).toBeDisabled();
  await solve(page);
  await page.getByRole("button",{name:"Create pilot account"}).click();
  await expect(page.getByText("Check your email to confirm the account before signing in.")).toBeVisible();
  expect(f.seen.find(x=>x.path==="/auth/v1/signup")?.body.gotrue_meta_security.captcha_token).toBe("synthetic-token");
  await expect(page.getByRole("heading",{name:"ChurchWork Admin",exact:true})).toHaveCount(0);
});
test("duplicate policy acknowledgments are idempotent and re-read before entry",async({page})=>{
  const f=await setup(page);
  await login(page);
  await expect(page.getByRole("heading",{name:"Review before entering Pilot Safe v1."})).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(4);
  await expect(page.getByRole("checkbox").first()).toBeEnabled();
  for(const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button",{name:"Accept and continue"}).click();
  await expect(page.getByRole("heading",{name:"ChurchWork Admin",exact:true})).toBeVisible();
  const write=f.seen.find(x=>x.path==="/rest/v1/policy_acceptances");
  expect(write?.prefer).toContain("resolution=ignore-duplicates");
  expect(write?.conflict).toBe("user_id,policy_key,version");
  expect(f.readCount()).toBeGreaterThanOrEqual(2);
});
test("existing accepted policies open the workspace without another insert",async({page})=>{
  const f=await setup(page,{alreadyAccepted:true});
  await login(page);
  await expect(page.getByRole("heading",{name:"ChurchWork Admin",exact:true})).toBeVisible();
  expect(f.seen.filter(x=>x.path==="/rest/v1/policy_acceptances")).toHaveLength(0);
});
test("failed read stays closed and can be rechecked",async({page})=>{
  const f=await setup(page,{firstReadFails:true});
  await login(page);
  await expect(page.getByText("Fixture acceptance read denied")).toBeVisible();
  await expect(page.getByRole("button",{name:"Accept and continue"})).toBeDisabled();
  await expect(page.getByRole("heading",{name:"ChurchWork Admin",exact:true})).toHaveCount(0);
  f.allowPolicyReads();
  await page.getByRole("button",{name:"Retry acknowledgment check"}).click();
  await expect(page.getByText("Review required pilot acknowledgments.")).toBeVisible();
  expect(f.readCount()).toBeGreaterThanOrEqual(2);
});
test("successful write with incomplete verified read cannot unlock the workspace",async({page})=>{
  await setup(page,{incompleteAfterWrite:true});
  await login(page);
  await expect(page.getByRole("checkbox")).toHaveCount(4);
  await expect(page.getByRole("checkbox").first()).toBeEnabled();
  for(const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button",{name:"Accept and continue"}).click();
  await expect(page.getByText("Some acknowledgments are still missing. Review them and try again.")).toBeVisible();
  await expect(page.getByRole("heading",{name:"ChurchWork Admin",exact:true})).toHaveCount(0);
});

// A previously loaded Next Script must initialize the widget after sign-out.
test("sign out and create-account remount the CAPTCHA without page reload",async({page})=>{
  await setup(page,{alreadyAccepted:true});
  await login(page);
  await expect(page.getByRole("heading",{name:"ChurchWork Admin",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(page.getByRole("button",{name:"Sign in",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Need an account? Create one"}).click();
  await expect(page.getByRole("button",{name:"Create pilot account"})).toBeDisabled();
  await solve(page);
  await expect(page.getByRole("button",{name:"Create pilot account"})).toBeEnabled();
});
