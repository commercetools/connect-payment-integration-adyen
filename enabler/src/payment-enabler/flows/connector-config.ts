import { ProcessorApiClient } from "../../api/processor-api.client";
import { ConfigResponse } from "../../api/processor-api.type";
import { StoredPaymentMethodsConfig } from "../adyen-payment-enabler";

/**
 * Loads the connector configuration and the stored payment methods of the shopper from the processor,
 * once per enabler.
 *
 * The flows and the stored payment methods queries of the enabler share it, so asking whether stored
 * payment methods are enabled does not start Adyen Web.
 */
export class ConnectorConfigProvider {
  private apiClient: ProcessorApiClient;
  private config: Promise<ConfigResponse> | null = null;
  private storedPaymentMethodsConfig: Promise<StoredPaymentMethodsConfig | undefined> | null = null;

  constructor(apiClient: ProcessorApiClient) {
    this.apiClient = apiClient;
  }

  /**
   * Returns the connector configuration, loading it on first use.
   *
   * @returns The connector configuration
   */
  getConfig(): Promise<ConfigResponse> {
    if (!this.config) {
      this.config = this.apiClient.getConfig();
    }
    return this.config;
  }

  /**
   * Returns the stored payment methods configuration, loading the stored payment methods of the shopper
   * on first use when the feature is enabled.
   *
   * @returns The stored payment methods configuration, or undefined when the connector does not send one
   */
  getStoredPaymentMethodsConfig(): Promise<StoredPaymentMethodsConfig | undefined> {
    if (!this.storedPaymentMethodsConfig) {
      this.storedPaymentMethodsConfig = this.loadStoredPaymentMethodsConfig();
    }
    return this.storedPaymentMethodsConfig;
  }

  /**
   * Builds the stored payment methods configuration from the connector configuration.
   *
   * @returns The stored payment methods configuration, or undefined when the connector does not send one
   */
  private async loadStoredPaymentMethodsConfig(): Promise<StoredPaymentMethodsConfig | undefined> {
    const config = await this.getConfig();
    if (!config.storedPaymentMethodsConfig) {
      return undefined;
    }

    const isEnabled = config.storedPaymentMethodsConfig.isEnabled;
    const storedPaymentMethods =
      isEnabled === true ? (await this.apiClient.getStoredPaymentMethods()).storedPaymentMethods : [];

    return { isEnabled, storedPaymentMethods };
  }
}
