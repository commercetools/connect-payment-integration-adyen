import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const adyenCheckout = vi.fn(async (options: Record<string, any>) => ({ options }));

vi.mock("@adyen/adyen-web", () => ({
  AdyenCheckout: (options: Record<string, any>) => adyenCheckout(options),
}));

import { ProcessorApiClient } from "../../../src/api/processor-api.client";
import { AdyenAdvancedFlow } from "../../../src/payment-enabler/flows/advanced-flow";
import { ConnectorConfigProvider } from "../../../src/payment-enabler/flows/connector-config";

describe("AdyenAdvancedFlow", () => {
  const initOptions = { processorUrl: "http://processor", sessionId: "session-id", countryCode: "US" };
  const advancedSession = {
    amount: { value: 10000, currency: "EUR" },
    countryCode: "NL",
    shopperEmail: "shopper@example.com",
    paymentMethods: { paymentMethods: [{ type: "scheme", name: "Cards" }] },
  };

  const buildFlow = () =>
    new AdyenAdvancedFlow({
      initOptions,
      connectorConfig: new ConnectorConfigProvider(new ProcessorApiClient(initOptions)),
    });

  beforeEach(() => {
    adyenCheckout.mockClear();
    vi.spyOn(ProcessorApiClient.prototype, "getConfig").mockResolvedValue({
      environment: "test",
      clientKey: "client-key",
    });
    vi.spyOn(ProcessorApiClient.prototype, "createAdvancedSession").mockResolvedValue(advancedSession);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("starts Adyen Web with the payment methods, amount and country of the advanced session, without a session", async () => {
    const createSession = vi.spyOn(ProcessorApiClient.prototype, "createSession");

    const baseOptions = await buildFlow().init();
    const options = adyenCheckout.mock.calls[0][0];

    expect(options.session).toBeUndefined();
    expect(options.paymentMethodsResponse).toEqual(advancedSession.paymentMethods);
    expect(options.amount).toEqual(advancedSession.amount);
    expect(options.countryCode).toBe("NL");
    expect(baseOptions.shopperEmail).toBe("shopper@example.com");
    expect(createSession).not.toHaveBeenCalled();
  });

  test("refreshes the payment methods of an order through the payment methods endpoint, without a new advanced session", async () => {
    const getPaymentMethods = vi
      .spyOn(ProcessorApiClient.prototype, "getPaymentMethods")
      .mockResolvedValue({ paymentMethods: [{ type: "scheme", name: "Cards" }] });
    const resolve = vi.fn();
    await buildFlow().init();
    const { onPaymentMethodsRequest } = adyenCheckout.mock.calls[0][0];

    await onPaymentMethodsRequest(
      { order: { orderData: "order-data", pspReference: "order-psp", remainingAmount: { value: 4000 } } },
      { resolve, reject: vi.fn() },
    );

    expect(getPaymentMethods).toHaveBeenCalledWith({
      shopperLocale: "en-US",
      order: { orderData: "order-data", pspReference: "order-psp" },
    });
    expect(ProcessorApiClient.prototype.createAdvancedSession).toHaveBeenCalledOnce();
    expect(resolve).toHaveBeenCalledWith({ paymentMethods: [{ type: "scheme", name: "Cards" }] });
  });

  test("refreshes the payment methods without an order after the shopper cancels it", async () => {
    const getPaymentMethods = vi
      .spyOn(ProcessorApiClient.prototype, "getPaymentMethods")
      .mockResolvedValue({ paymentMethods: [] });
    await buildFlow().init();
    const { onPaymentMethodsRequest } = adyenCheckout.mock.calls[0][0];

    await onPaymentMethodsRequest({}, { resolve: vi.fn(), reject: vi.fn() });

    expect(getPaymentMethods).toHaveBeenCalledWith({ shopperLocale: "en-US" });
    expect(ProcessorApiClient.prototype.createAdvancedSession).toHaveBeenCalledOnce();
  });

  test("keeps the payment methods loaded last when the refresh fails", async () => {
    vi.spyOn(ProcessorApiClient.prototype, "getPaymentMethods").mockRejectedValue(new Error("network"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolve = vi.fn();
    const reject = vi.fn();
    await buildFlow().init();
    const { onPaymentMethodsRequest } = adyenCheckout.mock.calls[0][0];

    await onPaymentMethodsRequest({}, { resolve, reject });

    expect(resolve).toHaveBeenCalledWith(advancedSession.paymentMethods);
    expect(reject).not.toHaveBeenCalled();
  });
});
