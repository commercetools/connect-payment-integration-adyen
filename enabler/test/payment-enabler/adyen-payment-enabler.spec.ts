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

  test("answers the stored payment methods queries without creating an Adyen session or an advanced session", async () => {
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession");
    const createAdvancedSession = vi.spyOn(ProcessorApiClient.prototype, "createAdvancedSession");
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    const isEnabled = await enabler.isStoredPaymentMethodsEnabled();
    const result = await enabler.getStoredPaymentMethods({ allowedMethodTypes: ["card"] });

    expect(isEnabled).toBe(true);
    expect(result).toEqual({
      storedPaymentMethods: [{ id: "pm-1", type: "card", isDefault: true, createdAt: "2026-01-01T00:00:00Z", displayOptions: {} }],
    });
    expect(createSession).not.toHaveBeenCalled();
    expect(createAdvancedSession).not.toHaveBeenCalled();
  });
});
