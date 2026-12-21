import { afterEach, describe, expect, test, vi } from "vitest";
import { ProcessorApiClient } from "../../../src/api/processor-api.client";
import { ConnectorConfigProvider } from "../../../src/payment-enabler/flows/connector-config";
import { ConfigResponse } from "../../../src/api/processor-api.type";

describe("ConnectorConfigProvider", () => {
  const apiClient = new ProcessorApiClient({ processorUrl: "http://processor", sessionId: "session-id" });
  const storedPaymentMethods = [
    { id: "pm-1", type: "card", token: "token-1", isDefault: true, createdAt: "2026-01-01T00:00:00Z", displayOptions: {} },
  ];

  const mockConfig = (config: Partial<ConfigResponse>) =>
    vi.spyOn(ProcessorApiClient.prototype, "getConfig").mockResolvedValue({
      environment: "test",
      clientKey: "client-key",
      ...config,
    });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("loads the configuration once and shares it", async () => {
    const getConfig = mockConfig({});
    const provider = new ConnectorConfigProvider(apiClient);

    await Promise.all([provider.getConfig(), provider.getConfig(), provider.getStoredPaymentMethodsConfig()]);

    expect(getConfig).toHaveBeenCalledOnce();
  });

  test("loads the stored payment methods once when the feature is enabled", async () => {
    mockConfig({ storedPaymentMethodsConfig: { isEnabled: true } });
    const getStored = vi
      .spyOn(ProcessorApiClient.prototype, "getStoredPaymentMethods")
      .mockResolvedValue({ storedPaymentMethods });
    const provider = new ConnectorConfigProvider(apiClient);

    await provider.getStoredPaymentMethodsConfig();
    const result = await provider.getStoredPaymentMethodsConfig();

    expect(result).toEqual({ isEnabled: true, storedPaymentMethods });
    expect(getStored).toHaveBeenCalledOnce();
  });

  test("does not load the stored payment methods when the feature is disabled", async () => {
    mockConfig({ storedPaymentMethodsConfig: { isEnabled: false } });
    const getStored = vi.spyOn(ProcessorApiClient.prototype, "getStoredPaymentMethods");
    const provider = new ConnectorConfigProvider(apiClient);

    const result = await provider.getStoredPaymentMethodsConfig();

    expect(result).toEqual({ isEnabled: false, storedPaymentMethods: [] });
    expect(getStored).not.toHaveBeenCalled();
  });

  test("returns undefined when the connector sends no stored payment methods configuration", async () => {
    mockConfig({});
    const provider = new ConnectorConfigProvider(apiClient);

    await expect(provider.getStoredPaymentMethodsConfig()).resolves.toBeUndefined();
  });
});
