import { beforeEach, describe, expect, test, vi } from 'vitest';
import { DefaultCartService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-cart.service';
import { PaymentsApi } from '@adyen/api-library/lib/src/services/checkout/paymentsApi';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';
import { mockGetPaymentAmount } from '../../utils/mock-payment-data';
import * as FastifyContext from '../../../src/libs/fastify/context/context';
import { AdyenPaymentService } from '../../../src/services/adyen-payment.service';
import { createPaymentServiceOptions, setupMockAgent, setupMockConfig } from './test-setup';

describe('adyen-payment.service - getPaymentMethods', () => {
  setupMockAgent();
  const opts = createPaymentServiceOptions();

  const order = { orderData: 'order-data', pspReference: 'order-psp-reference' };

  beforeEach(() => {
    vi.spyOn(FastifyContext, 'getAllowedPaymentMethodsFromContext').mockReturnValue([]);
    vi.spyOn(FastifyContext, 'getGiftCardPlannedCentAmountFromContext').mockReturnValue(0);
    vi.spyOn(DefaultCartService.prototype, 'getCart').mockResolvedValue(mockGetCartResultShippingModeSimple());
    vi.spyOn(DefaultCartService.prototype, 'getPlannedPaymentAmount').mockResolvedValue(mockGetPaymentAmount);
    vi.spyOn(PaymentsApi.prototype, 'paymentMethods').mockResolvedValue({ paymentMethods: [] });
  });

  test('passes the order of an ongoing partial payment to Adyen', async () => {
    setupMockConfig({});

    await new AdyenPaymentService(opts).getPaymentMethods({ data: { order } });

    expect(PaymentsApi.prototype.paymentMethods).toHaveBeenCalledWith(expect.objectContaining({ order }));
  });

  test('when adyenPartialPaymentsEnabled is enabled: uses calculateRemainingAmount and never cancels orders', async () => {
    setupMockConfig({ adyenPartialPaymentsEnabled: true });
    const cancelSpy = vi.spyOn(opts.orderService, 'cancelCartActiveOrders').mockResolvedValue(undefined);
    const service = new AdyenPaymentService(opts);
    const calcSpy = vi.spyOn(service, 'calculateRemainingAmount').mockReturnValue({
      centAmount: 2550,
      currencyCode: 'EUR',
    });

    await service.getPaymentMethods({ data: { order } });

    expect(calcSpy).toHaveBeenCalledOnce();
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(PaymentsApi.prototype.paymentMethods).toHaveBeenCalledWith(
      expect.objectContaining({ amount: { value: 2550, currency: 'EUR' } }),
    );
  });
});
