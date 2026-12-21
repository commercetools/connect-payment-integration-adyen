import { describe, test, expect, vi, beforeEach } from "vitest";

const getPaymentMethodConfig = vi.fn();
const expressConstructor = vi.fn();

vi.mock("@adyen-css", () => ({}));

vi.mock("../../src/payment-enabler/adyen-init-session", () => ({
  AdyenInitWithSessionFlow: class {
    init = vi.fn();
  },
}));

vi.mock("../../src/payment-enabler/adyen-init-advanced", () => ({
  AdyenInitWithAdvancedFlow: class {
    init = vi.fn().mockResolvedValue({ adyenCheckout: {} });
    getPaymentMethodConfig = getPaymentMethodConfig;
  },
}));

vi.mock("../../src/payment-enabler/constants", () => {
  class ExpressBuilder {
    constructor(options: unknown) {
      expressConstructor(options);
    }
  }
  return {
    SUPPORTED_METHODS: {},
    SUPPORTED_DROPIN_METHODS: {},
    SUPPORTED_STORED_METHODS: {},
    SUPPORTED_EXPRESS_METHODS: { applepay: ExpressBuilder, googlepay: ExpressBuilder },
  };
});

import { AdyenPaymentEnabler } from "../../src/payment-enabler/adyen-payment-enabler";

describe("AdyenPaymentEnabler.createExpressBuilder", () => {
  beforeEach(() => {
    getPaymentMethodConfig.mockReset();
    expressConstructor.mockReset();
  });

  const buildEnabler = () =>
    new AdyenPaymentEnabler({ processorUrl: "http://processor", sessionId: "session-id" } as any);

  test("passes the Adyen configuration of the method to the builder", async () => {
    getPaymentMethodConfig.mockReturnValue({ merchantId: "merchant", merchantName: "Merchant" });

    await buildEnabler().createExpressBuilder("applepay");

    expect(expressConstructor).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethodConfig: { merchantId: "merchant", merchantName: "Merchant" } })
    );
  });

  test("rejects with a clear error when Adyen does not return the method", async () => {
    getPaymentMethodConfig.mockReturnValue(undefined);

    await expect(buildEnabler().createExpressBuilder("applepay")).rejects.toThrow(
      "Express checkout type not available: applepay"
    );
    expect(expressConstructor).not.toHaveBeenCalled();
  });
});
