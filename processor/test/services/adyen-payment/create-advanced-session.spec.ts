import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DefaultCartService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-cart.service';
import { PaymentsApi } from '@adyen/api-library/lib/src/services/checkout/paymentsApi';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';
import { mockGetPaymentAmount } from '../../utils/mock-payment-data';
import * as FastifyContext from '../../../src/libs/fastify/context/context';
import { AdyenPaymentService } from '../../../src/services/adyen-payment.service';
import { createPaymentServiceOptions, setupMockAgent, setupMockConfig } from './test-setup';

describe('adyen-payment.service - createAdvancedSession', () => {
  setupMockAgent();
  const opts = createPaymentServiceOptions();

  const paymentMethodsResponse = { paymentMethods: [{ type: 'scheme', name: 'Cards' }] };

  beforeEach(() => {
    vi.spyOn(FastifyContext, 'getAllowedPaymentMethodsFromContext').mockReturnValue([]);
    vi.spyOn(FastifyContext, 'getGiftCardPlannedCentAmountFromContext').mockReturnValue(0);
    vi.spyOn(DefaultCartService.prototype, 'getCart').mockResolvedValue(mockGetCartResultShippingModeSimple());
    vi.spyOn(DefaultCartService.prototype, 'getPlannedPaymentAmount').mockResolvedValue(mockGetPaymentAmount);
    vi.spyOn(PaymentsApi.prototype, 'paymentMethods').mockResolvedValue(paymentMethodsResponse);
  });

  test('returns the amount, country and payment methods to start Adyen Web with', async () => {
    setupMockConfig({});

    const result = await new AdyenPaymentService(opts).createAdvancedSession({ data: {} });

    expect(result.amount).toEqual({
      value: mockGetPaymentAmount.centAmount,
      currency: mockGetPaymentAmount.currencyCode,
    });
    expect(result.paymentMethods).toEqual(paymentMethodsResponse);
  });

  test('when adyenPartialPaymentsEnabled is disabled: does not cancel orders', async () => {
    setupMockConfig({});
    const cancelSpy = vi.spyOn(opts.orderService, 'cancelCartActiveOrders').mockResolvedValue(undefined);

    await new AdyenPaymentService(opts).createAdvancedSession({ data: {} });

    expect(cancelSpy).not.toHaveBeenCalled();
  });

  test('when adyenPartialPaymentsEnabled is enabled: cancels the active orders of the cart and uses calculateRemainingAmount', async () => {
    setupMockConfig({ adyenPartialPaymentsEnabled: true });
    const cancelSpy = vi.spyOn(opts.orderService, 'cancelCartActiveOrders').mockResolvedValue(undefined);
    const service = new AdyenPaymentService(opts);
    const calcSpy = vi.spyOn(service, 'calculateRemainingAmount').mockReturnValue(mockGetPaymentAmount);

    await service.createAdvancedSession({ data: {} });

    expect(cancelSpy).toHaveBeenCalledOnce();
    expect(calcSpy).toHaveBeenCalledOnce();
  });
});
