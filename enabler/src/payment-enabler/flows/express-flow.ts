import {
  AdyenCheckout,
  AdyenCheckoutError,
  PaymentFailedData,
  UIElement,
} from "@adyen/adyen-web";
import { convertToAdyenLocale } from "../../converters/locale.converter";
import { AdyenEnablerOptions, BaseOptions } from "../adyen-payment-enabler";
import { getPaymentMethodType, hasNativeRetrySheet } from "../payment-method.helper";
import { ProcessorApiClient } from "../../api/processor-api.client";
import { AdyenInitError } from "./adyen-init-error";

/**
 * Starts Adyen Web without an Adyen session for the express checkout buttons (PayPal, Google Pay and Apple Pay).
 *
 * The processor provides the express configuration, and each express component makes its own payment calls,
 * so this flow only wires the failure and error callbacks.
 */
export class AdyenExpressFlow {
  private initOptions: AdyenEnablerOptions;
  private apiClient: ProcessorApiClient;
  private applePayConfig?: { usesOwnCertificate: boolean };
  private expressPaymentMethodsConfig: Map<string, { [key: string]: string }>;

  constructor(initOptions: AdyenEnablerOptions) {
    this.initOptions = initOptions;
    this.apiClient = new ProcessorApiClient({
      processorUrl: initOptions.processorUrl,
      sessionId: initOptions.sessionId,
    });
    this.expressPaymentMethodsConfig = new Map();
  }

  /**
   * Loads the express configuration through the processor and starts Adyen Web with it.
   *
   * @returns The base options for the express components
   */
  async init(): Promise<BaseOptions> {
    const adyenLocale = convertToAdyenLocale(this.initOptions.locale || "en-US");

    let configJson: Awaited<ReturnType<ProcessorApiClient["getExpressConfig"]>>;
    try {
      configJson = await this.apiClient.getExpressConfig({ countryCode: this.initOptions.countryCode });
    } catch {
      throw new AdyenInitError("Not able to initialize Adyen", this.initOptions.sessionId);
    }

    configJson.methods.forEach((method: any) => {
      this.expressPaymentMethodsConfig.set(method.type, method.configuration);
    });

    const adyenCheckout = await AdyenCheckout({
      onPaymentFailed: (_result: PaymentFailedData, component: UIElement) => {
        console.info("payment failed", _result.resultCode);
        if (hasNativeRetrySheet(this.resolveMethodType(component)?.type)) {
          return;
        }
        this.handleComplete({ isSuccess: false, component });
      },
      onError: (error: AdyenCheckoutError, component: UIElement) => {
        if (error.name === "CANCEL") {
          console.info("shopper canceled the payment attempt");
          component.setStatus("ready");
          if (hasNativeRetrySheet(this.resolveMethodType(component)?.type)) {
            this.handleComplete({ isSuccess: false, component });
          }
        } else {
          console.error(error.name, error.message, error.stack, component);
        }
        this.handleError({ error, component });
      },
      analytics: { enabled: true },
      locale: adyenLocale,
      environment: configJson.config.environment,
      clientKey: configJson.config.clientKey,
      countryCode: this.initOptions.countryCode,
    });

    if (configJson.config.applePayConfig) {
      this.applePayConfig = configJson.config.applePayConfig;
    }

    return {
      adyenCheckout,
      applePayConfig: this.applePayConfig,
      countryCode: this.initOptions.countryCode,
      currencyCode: this.initOptions.currencyCode,
      processorUrl: this.initOptions.processorUrl,
      sessionId: this.initOptions.sessionId,
      onComplete: this.initOptions.onComplete,
    };
  }

  /**
   * Returns the express configuration of a payment method, as the processor provided it.
   *
   * @param type The Adyen payment method type
   * @returns The configuration of the payment method, or undefined when the processor did not provide one
   */
  getPaymentMethodConfig(type: string): { [key: string]: string } {
    return this.expressPaymentMethodsConfig.get(type);
  }

  /**
   * Reports an error to the merchant.
   *
   * @param opts.error The error
   * @param opts.component The Adyen Web component that raised it
   */
  private handleError(opts: { error: any; component: UIElement }) {
    if (this.initOptions.onError) {
      this.initOptions.onError(opts.error, {
        method: this.resolveMethodType(opts.component),
      });
    }
  }

  /**
   * Reports the end of a payment to the merchant.
   *
   * @param opts.isSuccess Whether the payment succeeded
   * @param opts.component The Adyen Web component of the payment
   * @param opts.paymentReference The reference of the payment, when there is one
   */
  private handleComplete(opts: { isSuccess: boolean; component: UIElement; paymentReference?: string }) {
    if (this.initOptions.onComplete) {
      this.initOptions.onComplete({
        isSuccess: opts.isSuccess,
        paymentReference: opts?.paymentReference,
        method: this.resolveMethodType(opts.component),
      });
    }
  }

  /**
   * Resolves the payment method type to report to the merchant for a component.
   *
   * @param component The Adyen Web component
   * @returns The payment method type, or undefined when it is not supported
   */
  private resolveMethodType(component: UIElement): { type: string } | undefined {
    try {
      return { type: getPaymentMethodType(component?.type) };
    } catch {
      return undefined;
    }
  }
}
