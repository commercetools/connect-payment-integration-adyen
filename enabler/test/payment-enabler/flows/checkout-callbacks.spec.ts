import { afterEach, describe, expect, test, vi } from "vitest";
import { ProcessorApiClient } from "../../../src/api/processor-api.client";
import { CheckoutCallbacks } from "../../../src/payment-enabler/flows/checkout-callbacks";

describe("CheckoutCallbacks", () => {
  const apiClient = new ProcessorApiClient({ processorUrl: "http://processor", sessionId: "session-id" });
  const order = {
    orderData: "order-data",
    pspReference: "order-psp",
    amount: { value: 10000, currency: "EUR" },
    remainingAmount: { value: 10000, currency: "EUR" },
  };

  const buildCallbacks = () =>
    new CheckoutCallbacks({
      initOptions: { processorUrl: "http://processor", sessionId: "session-id" },
      apiClient,
      adyenLocale: "en-US",
    });

  const buildComponent = () => ({ setStatus: vi.fn(), handleAction: vi.fn(), props: { type: "giftcard" } });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("keeps the remaining amount of a new order and of each payment made against it", async () => {
    vi.spyOn(ProcessorApiClient.prototype, "createOrder").mockResolvedValue(order);
    vi.spyOn(ProcessorApiClient.prototype, "createPayment").mockResolvedValue({
      resultCode: "Authorised",
      paymentReference: "payment-1",
      order: { orderData: "order-data-2", pspReference: "order-psp", remainingAmount: { value: 4000, currency: "EUR" } },
    });
    const callbacks = buildCallbacks();
    const { onOrderRequest, onSubmit } = callbacks.build();

    await onOrderRequest!(vi.fn(), vi.fn(), { paymentMethod: { type: "giftcard" } });
    const afterOrder = callbacks.getRemainingAmount();
    await onSubmit!(
      { data: { paymentMethod: { type: "giftcard" } }, isValid: true },
      buildComponent() as any,
      { resolve: vi.fn(), reject: vi.fn() },
    );

    expect(afterOrder).toBe(10000);
    expect(callbacks.getRemainingAmount()).toBe(4000);
  });

  test("shows the success status only when nothing is left to pay", async () => {
    const createPayment = vi.spyOn(ProcessorApiClient.prototype, "createPayment");
    const { onSubmit } = buildCallbacks().build();
    const partialComponent = buildComponent();
    const finalComponent = buildComponent();

    createPayment.mockResolvedValueOnce({
      resultCode: "Authorised",
      paymentReference: "payment-1",
      order: { orderData: "order-data-2", pspReference: "order-psp", remainingAmount: { value: 4000, currency: "EUR" } },
    });
    await onSubmit!(
      { data: { paymentMethod: { type: "giftcard" } }, isValid: true },
      partialComponent as any,
      { resolve: vi.fn(), reject: vi.fn() },
    );
    createPayment.mockResolvedValueOnce({ resultCode: "Authorised", paymentReference: "payment-2" });
    await onSubmit!(
      { data: { paymentMethod: { type: "scheme" } }, isValid: true },
      finalComponent as any,
      { resolve: vi.fn(), reject: vi.fn() },
    );

    expect(partialComponent.setStatus).not.toHaveBeenCalled();
    expect(finalComponent.setStatus).toHaveBeenCalledWith("success");
  });

  test("resolves a cancelled order with the amount of the order", async () => {
    vi.spyOn(ProcessorApiClient.prototype, "createOrder").mockResolvedValue(order);
    vi.spyOn(ProcessorApiClient.prototype, "cancelOrder").mockResolvedValue({ pspReference: "order-psp", resultCode: "Received" });
    const { onOrderRequest, onOrderCancel } = buildCallbacks().build();
    const resolve = vi.fn();

    await onOrderRequest!(vi.fn(), vi.fn(), { paymentMethod: { type: "giftcard" } });
    await onOrderCancel!({ order: { orderData: "order-data", pspReference: "order-psp" } }, { resolve, reject: vi.fn() });

    expect(resolve).toHaveBeenCalledWith({ amount: order.amount });
  });

  test("asks to store the payment method only after the shopper opts in", async () => {
    const createPayment = vi
      .spyOn(ProcessorApiClient.prototype, "createPayment")
      .mockResolvedValue({ resultCode: "Authorised", paymentReference: "payment-1" });
    const callbacks = buildCallbacks();
    const { onSubmit } = callbacks.build();
    const submit = () =>
      onSubmit!({ data: { paymentMethod: { type: "scheme" } }, isValid: true }, buildComponent() as any, {
        resolve: vi.fn(),
        reject: vi.fn(),
      });

    await submit();
    callbacks.setStorePaymentDetails(true);
    await submit();

    expect(createPayment.mock.calls[0][0]).not.toHaveProperty("storePaymentMethod");
    expect(createPayment.mock.calls[1][0]).toHaveProperty("storePaymentMethod", true);
  });
});
