import { AdyenCheckout, PaymentMethodsRequestData, PaymentMethodsResponse } from "@adyen/adyen-web";
import { ProcessorApiClient } from "../../api/processor-api.client";
import { convertToAdyenLocale } from "../../converters/locale.converter";
import { AdyenEnablerOptions, BaseOptions } from "../adyen-payment-enabler";
import { CheckoutCallbacks } from "./checkout-callbacks";
import { ConnectorConfigProvider } from "./connector-config";
import { AdyenInitError } from "./adyen-init-error";

/**
 * Starts Adyen Web with the advanced flow for a full checkout, without an Adyen session. The Drop-in uses it.
 *
 * The processor provides the payment methods, the amount and the country through an advanced session, and
 * every payment, payment details, gift card balance and order call goes through the processor. Without a
 * session, Adyen Web refreshes the payment methods of an ongoing partial payment through
 * `onPaymentMethodsRequest` instead of the Adyen session setup, so orders created with the Adyen orders API
 * keep working.
 */
export class AdyenAdvancedFlow {
  private initOptions: AdyenEnablerOptions;
  private apiClient: ProcessorApiClient;
  private connectorConfig: ConnectorConfigProvider;
  private lastPaymentMethods: PaymentMethodsResponse | undefined;

  constructor(opts: { initOptions: AdyenEnablerOptions; connectorConfig: ConnectorConfigProvider }) {
    this.initOptions = opts.initOptions;
    this.connectorConfig = opts.connectorConfig;
    this.apiClient = new ProcessorApiClient({
      processorUrl: opts.initOptions.processorUrl,
      sessionId: opts.initOptions.sessionId,
    });
  }

  /**
   * Creates an advanced session through the processor and starts Adyen Web with its payment methods.
   *
   * @returns The base options for the Drop-in
   */
  async init(): Promise<BaseOptions> {
    const adyenLocale = convertToAdyenLocale(this.initOptions.locale || "en-US");

    const [advancedSession, configJson, storedPaymentMethodsConfig] = await Promise.all([
      this.apiClient.createAdvancedSession({ shopperLocale: adyenLocale }),
      this.connectorConfig.getConfig(),
      this.connectorConfig.getStoredPaymentMethodsConfig(),
    ]);

    if (!advancedSession?.paymentMethods) {
      throw new AdyenInitError("Not able to initialize Adyen, advanced session missing", this.initOptions.sessionId);
    }

    this.lastPaymentMethods = advancedSession.paymentMethods;

    const callbacks = new CheckoutCallbacks({ initOptions: this.initOptions, apiClient: this.apiClient, adyenLocale });

    const adyenCheckout = await AdyenCheckout({
      ...callbacks.build(),
      onPaymentMethodsRequest: (data, actions) => this.refreshPaymentMethods({ data, actions, adyenLocale }),
      analytics: { enabled: true },
      locale: adyenLocale,
      environment: configJson.environment,
      clientKey: configJson.clientKey,
      paymentMethodsResponse: advancedSession.paymentMethods,
      amount: advancedSession.amount,
      countryCode: advancedSession.countryCode ?? this.initOptions.countryCode,
    });

    return {
      adyenCheckout,
      sessionId: this.initOptions.sessionId,
      shopperEmail: advancedSession.shopperEmail,
      processorUrl: this.initOptions.processorUrl,
      getRemainingAmount: callbacks.getRemainingAmount,
      currencyCode: this.initOptions.currencyCode,
      applePayConfig: configJson.applePayConfig,
      paymentComponentsConfigOverride: configJson.paymentComponentsConfig,
      storedPaymentMethodsConfig,
      setStorePaymentDetails: callbacks.setStorePaymentDetails,
    };
  }

  /**
   * Loads the payment methods again when Adyen Web asks for them, after a gift card starts a partial payment
   * or after the shopper cancels it. It only reads, so it never cancels the orders of the cart.
   *
   * When the processor cannot load them, the shopper keeps the payment methods loaded last, so a temporary
   * failure does not end the checkout. Adyen Web would report a rejection as an implementation error.
   *
   * @param opts.data The request of Adyen Web, with the order of the partial payment when there is one
   * @param opts.actions The actions to resolve or reject the request
   * @param opts.adyenLocale The locale of Adyen Web
   */
  private async refreshPaymentMethods(opts: {
    data: PaymentMethodsRequestData;
    actions: { resolve: (response: PaymentMethodsResponse) => void; reject: () => void };
    adyenLocale: string;
  }): Promise<void> {
    try {
      const paymentMethods = await this.apiClient.getPaymentMethods({
        shopperLocale: opts.adyenLocale,
        ...(opts.data.order && {
          order: { orderData: opts.data.order.orderData, pspReference: opts.data.order.pspReference },
        }),
      });
      this.lastPaymentMethods = paymentMethods;
      opts.actions.resolve(paymentMethods);
    } catch (error) {
      console.warn("Not able to refresh the payment methods, keeping the last ones", error);
      if (this.lastPaymentMethods) {
        opts.actions.resolve(this.lastPaymentMethods);
      } else {
        opts.actions.reject();
      }
    }
  }
}
