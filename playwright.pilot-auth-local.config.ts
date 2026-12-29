import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir:"./tests/pilot-auth",
  testMatch:"churchwork-pilot-auth-regression.spec.ts",
  timeout:45000, workers:1, reporter:"list",
  use:{baseURL:"http://127.0.0.1:3138",serviceWorkers:"block",launchOptions:{executablePath:process.env.CW_CHROMIUM_PATH??undefined,args:["--no-sandbox","--disable-dev-shm-usage"]}},
  webServer:{command:"npm run dev -- --hostname 127.0.0.1 --port 3138",url:"http://127.0.0.1:3138",reuseExistingServer:false,timeout:120000,env:{NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_SUPABASE_URL:"https://cw-fixture.invalid",NEXT_PUBLIC_SUPABASE_ANON_KEY:"synthetic-only-key-not-valid",NEXT_PUBLIC_TURNSTILE_SITE_KEY:"synthetic-fixture-only",NEXT_PUBLIC_CHURCHWORK_SYNTH_ADMIN:"false"}}
});
