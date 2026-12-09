import { expect, test } from "@playwright/test";

test("public ChurchWork entries point to distinct guest and staff routes", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Request Care", exact: true }).first()).toHaveAttribute("href", "/request");
  await expect(page.locator('a[href="/facility-login"]').first()).toBeAttached();
  await expect(page.locator('a[href="/partner-login"]').first()).toBeAttached();
  await expect(page.locator('a[href="/demo/synthetic"]')).toHaveCount(0);
});

test("signed-out users get no staff request data or action access", async ({ request }) => {
  for (const path of ["/api/facility-requests", "/api/partner-requests"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"] ?? "").not.toContain("public");
    const body = await response.json();
    expect(Array.isArray(body)).toBe(false);
    expect(body).not.toHaveProperty("requests");
  }
  const response = await request.post("/api/partner-requests", {
    data: { requestId: "00000000-0000-4000-8000-000000000001", outcome: "accepted" },
  });
  expect(response.status()).toBe(401);
});

test("guest requests reject unapproved choices and non-room labels", async ({ request }) => {
  const base = {
    facilityId: "00000000-0000-4000-8000-000000000002",
    partnerId: "00000000-0000-4000-8000-000000000003",
    locationLabel: "101",
    support: ["Prayer"],
  };
  const unsupported = await request.post("/api/guest-requests", { data: { ...base, support: ["Not a supported option"] } });
  expect(unsupported.status()).toBe(400);
  expect((await unsupported.json()).message).toMatch(/unsupported request option/i);
  const badRoom = await request.post("/api/guest-requests", { data: { ...base, locationLabel: "not-a-room" } });
  expect(badRoom.status()).toBe(400);
  expect((await badRoom.json()).message).toMatch(/room number|location code/i);
});
