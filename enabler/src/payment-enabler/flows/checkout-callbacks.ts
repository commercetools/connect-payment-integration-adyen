import {
  AdditionalDetailsActions,
  AdditionalDetailsData,
  AdyenCheckoutError,
  CoreConfiguration,
  PaymentCompletedData,
  PaymentFailedData,
  SubmitActions,
  SubmitData,
  UIElement,
} from "@adyen/adyen-web";
import { ProcessorApiClient } from "../../api/processor-api.client";
import { AdyenEnablerOptions } from "../adyen-payment-enabler";
import { DropinType } from "../payment-enabler";
import { getPaymentMethodType, hasNativeRetrySheet } from "../payment-method.helper";

export type CheckoutCallbacksConfiguration = Pick<
  CoreConfiguration,
  | "onPaymentCompleted"
  | "onPaymentFailed"
  | "onError"
  | "onSubmit"
  | "onAdditionalDetails"
  | "onBalanceCheck"
  | "onOrderRequest"
  | "onOrderCancel"
>;

/**
 * The Adyen Web callbacks of a full checkout, where every payment, payment details, gift card balance and
 * order call goes through the processor.
 *
 * The session flow and the advanced flow share them. One instance belongs to one Adyen Checkout instance,
 * because it keeps the state of the ongoing payment: its reference, the last submitted payment method,
 * and the amounts of an ongoing partial payment.
 */
export class CheckoutCallbacks {
  private initOptions: AdyenEnablerOptions;
  private apiClient: ProcessorApiClient;
  private adyenLocale: string;
  private paymentReference = "";
  private lastSubmittedMethodType: string | undefined;
  private orderAmount: { value: number; currency: string } | undefined;
  private remainingAmount = 0;
  private storePaymentDetails = false;

  constructor(opts: { initOptions: AdyenEnablerOptions; apiClient: ProcessorApiClient; adyenLocale: string }) {
    this.initOptions = opts.initOptions;
    this.apiClient = opts.apiClient;
    this.adyenLocale = opts.adyenLocale;
  }

  /**
   * Returns the callbacks to pass to the Adyen Checkout instance.
   *
   * @returns The Adyen Web callbacks of a full checkout
   */
  build(): CheckoutCallbacksConfiguration {
    return {
      onPaymentCompleted: (result: PaymentCompletedData, _component: UIElement) => {
        console.info("payment completed", result.resultCode);
      },
      onPaymentFailed: (result: PaymentFailedData, _component: UIElement) => {
        console.info("payment failed", result.resultCode, this.lastSubmittedMethodType);
        if (hasNativeRetrySheet(this.lastSubmittedMethodType)) {
          return;
        }
        this.handleComplete({
          isSuccess: false,
          component: _component,
        });
      },
      onError: (error: AdyenCheckoutError, component: UIElement) => {
        if (error.name === "CANCEL") {
          console.info("shopper canceled the payment attempt");
          component.setStatus("ready");
          if (hasNativeRetrySheet(this.lastSubmittedMethodType)) {
            this.handleComplete({
              isSuccess: false,
              component,
            });
          }
        } else {
          console.error(error.name, error.message, error.stack, component);
        }
        this.handleError({ error, component });
      },
      onSubmit: async (state: SubmitData, component: UIElement, actions: SubmitActions) => {
        this.lastSubmittedMethodType = state.data.paymentMethod?.type;
        try {
          const reqData = {
            ...state.data,
            shopperLocale: this.adyenLocale,
            channel: "Web",
            ...(this.storePaymentDetails ? { storePaymentMethod: true } : {}),
          };

          const data = await this.apiClient.createPayment(reqData);
          this.paymentReference = data.paymentReference;
          this.remainingAmount = data.order?.remainingAmount?.value ?? 0;
          if (data.action) {
            if (["threeDS2", "qrCode"].includes(data.action.type) && this.initOptions.onActionRequired) {
              this.initOptions.onActionRequired({ type: "fullscreen" });
            }
            component.handleAction(data.action);
          } else {
            if (data.resultCode === "Authorised" || data.resultCode === "Pending") {
              const remainingAmount = data.order?.remainingAmount?.value ?? 0;
              if (remainingAmount === 0) {
                component.setStatus("success");
                this.handleComplete({
                  isSuccess: true,
                  component: component,
                });
              }
            } else if (!hasNativeRetrySheet(this.lastSubmittedMethodType)) {
              this.handleComplete({
                isSuccess: false,
                component: component,
              });
              component.setStatus("error");
            }
          }

          actions.resolve({
            resultCode: data.resultCode,
            action: data.action,
            ...(data.order?.orderData && { order: data.order }),
          });
        } catch (e) {
          this.handleError({ error: e, component });
          component.setStatus("ready");
          actions.reject(e);
        }
      },
      onAdditionalDetails: async (
        state: AdditionalDetailsData,
        component: UIElement,
        actions: AdditionalDetailsActions,
      ) => {
        try {
          const data = await this.apiClient.confirmPaymentDetails({
            ...state.data,
            paymentReference: this.paymentReference,
          });
          if (data.resultCode === "Authorised" || data.resultCode === "Pending") {
            component.setStatus("success");
            this.handleComplete({
              isSuccess: true,
              component: component,
            });
          } else {
            this.handleComplete({
              isSuccess: false,
              component: component,
            });
            component.setStatus("error");
          }
          actions.resolve({ resultCode: data.resultCode });
        } catch (e) {
          console.error("Not able to submit the payment details", e);
          this.handleError({ error: e, component });
          component.setStatus("ready");
          actions.reject();
        }
      },
      onBalanceCheck: async (resolve, reject, data) => {
        try {
          const result = await this.apiClient.checkGiftCardBalance(data);
          resolve(result);
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      },
      onOrderRequest: async (resolve, reject) => {
        try {
          const order = await this.apiClient.createOrder();
          this.orderAmount = order.amount;
          this.remainingAmount = order.remainingAmount?.value ?? 0;
          resolve({
            orderData: order.orderData,
            pspReference: order.pspReference ?? "",
            remainingAmount: order.remainingAmount,
          });
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      },
      onOrderCancel: async (data, actions) => {
        try {
          await this.apiClient.cancelOrder({
            orderData: data.order.orderData,
            pspReference: data.order.pspReference,
          });
          actions.resolve({ amount: this.orderAmount! });
        } catch {
          actions.reject("Failed to cancel gift card order");
        }
      },
    };
  }

  /**
   * Returns the amount that is left to pay of the ongoing partial payment, in Adyen units.
   *
   * @returns The remaining amount, or 0 when there is no partial payment
   */
  getRemainingAmount = (): number => {
    return this.remainingAmount;
  };

  /**
   * Sets whether the next payment asks Adyen to store the payment method of the shopper.
   *
   * @param enabled Whether to store the payment method
   */
  setStorePaymentDetails = (enabled: boolean): void => {
    this.storePaymentDetails = enabled;
  };

  /**
   * Resolves the payment method type to report to the merchant for a component.
   *
   * @param component The Adyen Web component
   * @returns The Drop-in type for the Drop-in, the payment method type otherwise, or "unknown"
   */
  private resolveMethodType(component: UIElement): string {
    try {
      if (component?.props?.isDropin) return DropinType.embedded;
      return getPaymentMethodType(component?.props?.type);
    } catch {
      return "unknown";
    }
  }

  /**
   * Reports an error to the merchant.
   *
   * @param opts.error The error
   * @param opts.component The Adyen Web component that raised it
   */
  private handleError(opts: { error: any; component: UIElement }) {
    if (!this.initOptions.onError) return;
    const methodType = this.resolveMethodType(opts.component);
    this.initOptions.onError(opts.error, {
      paymentReference: this.paymentReference,
      ...(methodType && { method: { type: methodType } }),
    });
  }

  /**
   * Reports the end of a payment to the merchant.
   *
   * @param opts.isSuccess Whether the payment succeeded
   * @param opts.component The Adyen Web component of the payment
   */
  private handleComplete(opts: { isSuccess: boolean; component: UIElement }) {
    if (!this.initOptions.onComplete) return;
    this.initOptions.onComplete({
      isSuccess: opts.isSuccess,
      paymentReference: this.paymentReference,
      method: { type: this.resolveMethodType(opts.component) },
    });
  }
}
