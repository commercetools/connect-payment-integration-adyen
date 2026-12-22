import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@adyen-css", () => ({}));
vi.mock("@adyen/adyen-web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@adyen/adyen-web")>()),
  AdyenCheckout: vi.fn(async (options: Record<string, any>) => ({ options })),
}));

import { ProcessorApiClient } from "../../src/api/processor-api.client";
import { AdyenPaymentEnabler } from "../../src/payment-enabler/adyen-payment-enabler";

describe("AdyenPaymentEnabler stored payment methods", () => {
  const storedPaymentMethods = [
    { id: "pm-1", type: "card", token: "token-1", isDefault: true, createdAt: "2026-01-01T00:00:00Z", displayOptions: {} },
    { id: "pm-2", type: "paypal", token: "token-2", isDefault: false, createdAt: "2026-01-01T00:00:00Z", displayOptions: {} },
  ];

  beforeEach(() => {
    vi.spyOn(ProcessorApiClient.prototype, "getConfig").mockResolvedValue({
      environment: "test",
      clientKey: "client-key",
      storedPaymentMethodsConfig: { isEnabled: true },
    });
    vi.spyOn(ProcessorApiClient.prototype, "getStoredPaymentMethods").mockResolvedValue({ storedPaymentMethods });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("checks whether stored payment methods are enabled without creating a session", async () => {
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession");
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    expect(await enabler.isStoredPaymentMethodsEnabled()).toBe(true);
    expect(createSession).not.toHaveBeenCalled();
  });

  test("creates the session before returning the stored payment methods", async () => {
    const createSession = vi
      .spyOn(ProcessorApiClient.prototype, "createSession")
      .mockResolvedValue({ sessionData: { id: "adyen-session-id", sessionData: "adyen-session-data" } });
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    const result = await enabler.getStoredPaymentMethods({ allowedMethodTypes: ["card"] });

    expect(createSession).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      storedPaymentMethods: [{ id: "pm-1", type: "card", isDefault: true, createdAt: "2026-01-01T00:00:00Z", displayOptions: {} }],
    });
  });

  test("fails when the session cannot be created", async () => {
    vi.spyOn(ProcessorApiClient.prototype, "createSession").mockRejectedValue(new Error("Failed to create session"));
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    await expect(enabler.getStoredPaymentMethods({ allowedMethodTypes: ["card"] })).rejects.toThrow(
      "Failed to create session",
    );
  });

  test("does not create a session when there are no stored payment methods to return", async () => {
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession");
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    const result = await enabler.getStoredPaymentMethods({ allowedMethodTypes: ["embedded"] });

    expect(result).toEqual({ storedPaymentMethods: [] });
    expect(createSession).not.toHaveBeenCalled();
  });
});
