import { describe, test, expect, vi, beforeEach } from 'vitest';
import { config } from '../../../src/config/config';
import { CreateOrderConverter } from '../../../src/services/converters/create-order.converter';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';
import { mockGetPaymentAmount } from '../../utils/mock-payment-data';

describe('create-order.converter', () => {
  const converter = new CreateOrderConverter();

  beforeEach(() => {
    vi.resetAllMocks();
  });

  test('should build a valid Adyen create order request from a cart', () => {
    // Arrange
    const cart = mockGetCartResultShippingModeSimple();

    // Act
    const result = converter.convertRequest({ cart, amountPlanned: mockGetPaymentAmount });

    // Assert
    expect(result.merchantAccount).toEqual(config.adyenMerchantAccount);
    expect(result.reference).toEqual(cart.id);
    expect(result.amount).toEqual({
      currency: mockGetPaymentAmount.currencyCode,
      value: mockGetPaymentAmount.centAmount,
    });
    expect(result.expiresAt).toBeDefined();
    expect(new Date(result.expiresAt as string).getTime()).toBeGreaterThan(Date.now());
  });

  test('should set expiresAt based on adyenOrderExpiryMinutes config', () => {
    // Arrange
    const cart = mockGetCartResultShippingModeSimple();

    const before = Date.now();
    const result = converter.convertRequest({ cart, amountPlanned: mockGetPaymentAmount });
    const after = Date.now();

    const expiresAtMs = new Date(result.expiresAt as string).getTime();
    const expectedMinMs = before + config.adyenOrderExpiryMinutes * 60 * 1000;
    const expectedMaxMs = after + config.adyenOrderExpiryMinutes * 60 * 1000;

    expect(expiresAtMs).toBeGreaterThanOrEqual(expectedMinMs);
    expect(expiresAtMs).toBeLessThanOrEqual(expectedMaxMs);
  });
});
