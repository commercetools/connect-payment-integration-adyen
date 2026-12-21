import { AdyenCheckout } from "@adyen/adyen-web";
import { ProcessorApiClient } from "../../api/processor-api.client";
import { convertToAdyenLocale } from "../../converters/locale.converter";
import { AdyenEnablerOptions, BaseOptions } from "../adyen-payment-enabler";
import { CheckoutCallbacks } from "./checkout-callbacks";
import { ConnectorConfigProvider } from "./connector-config";
import { AdyenInitError } from "./adyen-init-error";

/**
 * Starts Adyen Web with an Adyen session. The web components and the stored payment method components use it.
 *
 * The session provides the payment methods, the amount and the country, but the payment, payment details,
 * gift card balance and order calls still go through the processor, as in the advanced flow.
 */
export class AdyenSessionFlow {
  private initOptions: AdyenEnablerOptions;
  private apiClient: ProcessorApiClient;
  private connectorConfig: ConnectorConfigProvider;

  constructor(opts: { initOptions: AdyenEnablerOptions; connectorConfig: ConnectorConfigProvider }) {
    this.initOptions = opts.initOptions;
    this.connectorConfig = opts.connectorConfig;
    this.apiClient = new ProcessorApiClient({
      processorUrl: opts.initOptions.processorUrl,
      sessionId: opts.initOptions.sessionId,
    });
  }

  /**
   * Creates an Adyen session through the processor and starts Adyen Web with it.
   *
   * @returns The base options for the web components and the stored payment method components
   */
  async init(): Promise<BaseOptions> {
    const adyenLocale = convertToAdyenLocale(this.initOptions.locale || "en-US");

    const [sessionJson, configJson, storedPaymentMethodsConfig] = await Promise.all([
      this.apiClient.createSession({ shopperLocale: adyenLocale }),
      this.connectorConfig.getConfig(),
      this.connectorConfig.getStoredPaymentMethodsConfig(),
    ]);

    const { sessionData: data } = sessionJson;
    if (!data || !data.id) {
      throw new AdyenInitError("Not able to initialize Adyen, session data missing", this.initOptions.sessionId);
    }

    const callbacks = new CheckoutCallbacks({ initOptions: this.initOptions, apiClient: this.apiClient, adyenLocale });

    const adyenCheckout = await AdyenCheckout({
      ...callbacks.build(),
      analytics: { enabled: true },
      locale: adyenLocale,
      environment: configJson.environment,
      clientKey: configJson.clientKey,
      session: {
        id: data.id,
        sessionData: data.sessionData,
        shopperEmail: data.shopperEmail,
      },
    });

    return {
      adyenCheckout,
      sessionId: this.initOptions.sessionId,
      shopperEmail: data.shopperEmail,
      processorUrl: this.initOptions.processorUrl,
      getRemainingAmount: callbacks.getRemainingAmount,
      currencyCode: this.initOptions.currencyCode,
      applePayConfig: configJson.applePayConfig,
      paymentComponentsConfigOverride: configJson.paymentComponentsConfig,
      storedPaymentMethodsConfig,
      setStorePaymentDetails: callbacks.setStorePaymentDetails,
    };
  }
}
