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

  test("tells whether stored payment methods are enabled without creating an Adyen session or an advanced session", async () => {
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession");
    const createAdvancedSession = vi.spyOn(ProcessorApiClient.prototype, "createAdvancedSession");
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    const isEnabled = await enabler.isStoredPaymentMethodsEnabled();

    expect(isEnabled).toBe(true);
    expect(createSession).not.toHaveBeenCalled();
    expect(createAdvancedSession).not.toHaveBeenCalled();
  });

  test("returns the stored payment methods once the Adyen session is ready, so their components can be built", async () => {
    let resolveSession: (value: { sessionData: { id: string; sessionData: string } }) => void = () => {};
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession").mockReturnValue(
      new Promise((resolve) => {
        resolveSession = resolve;
      }),
    );
    const createAdvancedSession = vi.spyOn(ProcessorApiClient.prototype, "createAdvancedSession");
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    let result: Awaited<ReturnType<AdyenPaymentEnabler["getStoredPaymentMethods"]>> | undefined;
    const pending = enabler.getStoredPaymentMethods({ allowedMethodTypes: ["card"] }).then((value) => {
      result = value;
    });
    await vi.waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(result).toBeUndefined();

    resolveSession({ sessionData: { id: "adyen-session-id", sessionData: "adyen-session-data" } });
    await pending;

    expect(result).toEqual({
      storedPaymentMethods: [{ id: "pm-1", type: "card", isDefault: true, createdAt: "2026-01-01T00:00:00Z", displayOptions: {} }],
    });
    await expect(enabler.createStoredPaymentMethodBuilder("card")).resolves.toBeDefined();
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createAdvancedSession).not.toHaveBeenCalled();
  });

  test("does not return the stored payment methods when the Adyen session cannot be created", async () => {
    vi.spyOn(ProcessorApiClient.prototype, "createSession").mockRejectedValue(new Error("Failed to create session"));
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    await expect(enabler.getStoredPaymentMethods({ allowedMethodTypes: ["card"] })).rejects.toThrow(
      "Failed to create session",
    );
  });

  test("does not create an Adyen session when no stored payment method has an allowed type, as for the Drop-in", async () => {
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession");
    const createAdvancedSession = vi.spyOn(ProcessorApiClient.prototype, "createAdvancedSession");
    const enabler = new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" });

    const result = await enabler.getStoredPaymentMethods({ allowedMethodTypes: ["embedded"] });

    expect(result).toEqual({ storedPaymentMethods: [] });
    expect(createSession).not.toHaveBeenCalled();
    expect(createAdvancedSession).not.toHaveBeenCalled();
  });
});
