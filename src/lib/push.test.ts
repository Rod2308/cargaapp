import { expect, it, vi } from "vitest";
import { secondsLeft } from "./countdown";
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
import { isDeadSubscription } from "./push-send.server";

it("descarta só inscrições que não têm conserto", () => {
  expect(isDeadSubscription(410, "")).toBe(true);
  expect(isDeadSubscription(400, '{"reason":"VapidPkHashMismatch"}')).toBe(true);
  expect(isDeadSubscription(403, "credentials ... do not correspond to the credentials used")).toBe(true);
  expect(isDeadSubscription(403, '{"reason":"BadJwtToken"}')).toBe(false);
  expect(isDeadSubscription(500, "")).toBe(false);
});

it("contagem segue o relógio mesmo com a página congelada", () => {
  expect(secondsLeft(100_000, 10_000)).toBe(90);
  expect(secondsLeft(100_000, 99_500)).toBe(1);
  expect(secondsLeft(100_000, 200_000)).toBe(0);
});
