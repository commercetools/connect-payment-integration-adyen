import { ICore } from "@adyen/adyen-web";
import "@adyen-css";
import {
  CocoStoredPaymentMethod,
  DropinType,
  EnablerOptions,
  OnComplete,
  PaymentComponentBuilder,
  PaymentDropinBuilder,
  PaymentEnabler,
  PaymentExpressBuilder,
  StoredComponentBuilder,
} from "./payment-enabler";
import { AdyenSessionFlow } from "./flows/session-flow";
import { AdyenAdvancedFlow } from "./flows/advanced-flow";
import { AdyenExpressFlow } from "./flows/express-flow";
import { ConnectorConfigProvider } from "./flows/connector-config";
import { ProcessorApiClient } from "../api/processor-api.client";
import { SUPPORTED_DROPIN_METHODS, SUPPORTED_EXPRESS_METHODS, SUPPORTED_METHODS, SUPPORTED_STORED_METHODS, SupportedExpressMethod, SupportedMethod, SupportedStoredMethod } from "./constants";

export type AdyenEnablerOptions = EnablerOptions & {
  onActionRequired?: (action: any) => Promise<void>;
};

export type StoredPaymentMethodsConfig = {
  isEnabled: boolean;
  storedPaymentMethods: CocoStoredPaymentMethod[];
};

export type BaseOptions = {
  adyenCheckout: ICore;
  sessionId: string;
  processorUrl: string;
  countryCode?: string;
  currencyCode?: string;
  applePayConfig?: {
    usesOwnCertificate: boolean;
  };
  paymentMethodConfig?: { [key: string]: string };
  paymentComponentsConfigOverride?: Record<string, any>;
  storedPaymentMethodsConfig?: StoredPaymentMethodsConfig;
  setStorePaymentDetails?: (enabled: boolean) => void;
  setSessionId?: (sessionId: string) => void;
  onComplete?: OnComplete;
  shopperEmail?: string;
  getRemainingAmount?: () => number;
};

/**
 * The Adyen payment enabler. Each kind of builder runs on its own Adyen Web flow, started on first use:
 *
 * - Web components and stored payment method components use the session flow ({@link AdyenSessionFlow}).
 * - The Drop-in uses the advanced flow ({@link AdyenAdvancedFlow}), so partial payments with orders created
 *   through the processor keep working.
 * - Express checkout buttons use the express flow ({@link AdyenExpressFlow}).
 *
 * Asking whether stored payment methods are enabled reads the connector configuration and does not start any
 * flow. Listing them starts the session flow when there is something to list, as their components need it.
 */
export class AdyenPaymentEnabler implements PaymentEnabler {
  private sessionFlow: AdyenSessionFlow;
  private advancedFlow: AdyenAdvancedFlow;
  private expressFlow: AdyenExpressFlow;
  private connectorConfig: ConnectorConfigProvider;
  private sessionFlowBaseOptions: Promise<BaseOptions> | null = null;
  private advancedFlowBaseOptions: Promise<BaseOptions> | null = null;
  private expressFlowBaseOptions: Promise<BaseOptions> | null = null;

  constructor(options: AdyenEnablerOptions) {
    this.connectorConfig = new ConnectorConfigProvider(
      new ProcessorApiClient({ processorUrl: options.processorUrl, sessionId: options.sessionId }),
    );
    this.sessionFlow = new AdyenSessionFlow({ initOptions: options, connectorConfig: this.connectorConfig });
    this.advancedFlow = new AdyenAdvancedFlow({ initOptions: options, connectorConfig: this.connectorConfig });
    this.expressFlow = new AdyenExpressFlow(options);
  }

  /**
   * Returns the base options of the session flow, starting it on first use.
   *
   * @returns The base options for the web components and the stored payment method components
   */
  private getSessionFlowBaseOptions(): Promise<BaseOptions> {
    if (!this.sessionFlowBaseOptions) {
      this.sessionFlowBaseOptions = this.sessionFlow.init();
    }
    return this.sessionFlowBaseOptions;
  }

  /**
   * Returns the base options of the advanced flow, starting it on first use.
   *
   * @returns The base options for the Drop-in
   */
  private getAdvancedFlowBaseOptions(): Promise<BaseOptions> {
    if (!this.advancedFlowBaseOptions) {
      this.advancedFlowBaseOptions = this.advancedFlow.init();
    }
    return this.advancedFlowBaseOptions;
  }

  /**
   * Returns the base options of the express flow, starting it on first use.
   *
   * @returns The base options for the express checkout buttons
   */
  private getExpressFlowBaseOptions(): Promise<BaseOptions> {
    if (!this.expressFlowBaseOptions) {
      this.expressFlowBaseOptions = this.expressFlow.init();
    }
    return this.expressFlowBaseOptions;
  }

  async createComponentBuilder(type: SupportedMethod): Promise<PaymentComponentBuilder> {
    const baseOptions = await this.getSessionFlowBaseOptions();
    if (!baseOptions.adyenCheckout) {
      throw new Error("AdyenPaymentEnabler not initialized");
    }

    if (!(type in SUPPORTED_METHODS)) {
      throw new Error(
        `Component type not supported: ${type}. Supported types: ${Object.keys(
          SUPPORTED_METHODS
        ).join(", ")}`
      );
    }

    return new SUPPORTED_METHODS[type](baseOptions);
  }

  async createDropinBuilder(type: DropinType): Promise<PaymentDropinBuilder> {
    const baseOptions = await this.getAdvancedFlowBaseOptions();
    if (!baseOptions.adyenCheckout) {
      throw new Error("AdyenPaymentEnabler not initialized");
    }

    if (!(type in SUPPORTED_DROPIN_METHODS)) {
      throw new Error(
        `Dropin type not supported: ${type}. Supported types: ${Object.keys(
          SUPPORTED_DROPIN_METHODS
        ).join(", ")}`
      );
    }

    return new SUPPORTED_DROPIN_METHODS[type](baseOptions);
  }

  async createExpressBuilder(type: SupportedExpressMethod): Promise<PaymentExpressBuilder> {
    const baseOptions = await this.getExpressFlowBaseOptions();
    const paymentMethodConfig =
      this.expressFlow.getPaymentMethodConfig(type);
    if (!baseOptions.adyenCheckout) {
      throw new Error("AdyenPaymentEnabler not initialized");
    }

    if (!(type in SUPPORTED_EXPRESS_METHODS)) {
      throw new Error(
        `Express checkout type not supported: ${type}. Supported types: ${Object.keys(
          SUPPORTED_EXPRESS_METHODS
        ).join(", ")}`
      );
    }

    return new SUPPORTED_EXPRESS_METHODS[type]({ ...baseOptions, paymentMethodConfig });
  }

  async createStoredPaymentMethodBuilder(
    type: SupportedStoredMethod
  ): Promise<StoredComponentBuilder | never> {
    const baseOptions = await this.getSessionFlowBaseOptions();
    if (!baseOptions.adyenCheckout) {
      throw new Error("AdyenPaymentEnabler not initialized");
    }

    if (!baseOptions.storedPaymentMethodsConfig?.isEnabled) {
      throw new Error(
        "Stored payment methods is not enabled and thus cannot be used to build a new component"
      );
    }

    if (!Object.keys(SUPPORTED_STORED_METHODS).includes(type)) {
      throw new Error(
        `Component type not supported: ${type}. Supported types: ${Object.keys(
          SUPPORTED_STORED_METHODS
        ).join(", ")}`
      );
    }

    return new SUPPORTED_STORED_METHODS[type](baseOptions);
  }

  async isStoredPaymentMethodsEnabled(): Promise<boolean> {
    const storedPaymentMethodsConfig = await this.connectorConfig.getStoredPaymentMethodsConfig();
    return !!storedPaymentMethodsConfig?.isEnabled;
  }

  /**
   * Returns the stored payment methods of the shopper of the given types, without their tokens.
   *
   * When there is at least one to return, it waits for the session flow first. Their components can only be
   * built on it, so the stored payment methods are never returned before they can be built and mounted, and
   * are not returned at all when Adyen Web cannot start. When there is none, as for the Drop-in, it does not
   * start the session flow, so no Adyen session is created and the active orders of the cart are kept.
   *
   * @param opts.allowedMethodTypes The payment method types to return
   * @returns The stored payment methods of the given types
   */
  async getStoredPaymentMethods({ allowedMethodTypes }: { allowedMethodTypes: string[] }) {
    const storedPaymentMethodsConfig = await this.connectorConfig.getStoredPaymentMethodsConfig();
    const storedPaymentMethods =
      storedPaymentMethodsConfig?.storedPaymentMethods
        .map(({ token, ...storedPaymentMethod }) => storedPaymentMethod)
        .filter((method) => allowedMethodTypes.includes(method.type));

    if (storedPaymentMethods?.length) {
      await this.getSessionFlowBaseOptions();
    }

    return { storedPaymentMethods };
  }
}
