import fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  CommercetoolsCartService,
  CommercetoolsOrderService,
  CommercetoolsPaymentMethodService,
  CommercetoolsPaymentService,
  CommercetoolsRecurringPaymentJobService,
  CommercetoolsDiscountService,
  SessionHeaderAuthenticationHook,
  SessionQueryParamAuthenticationHook,
} from '@commercetools/connect-payments-sdk';
import { adyenPaymentRoutes } from '../../src/routes/adyen-payment.route';
import { AdyenPaymentService } from '../../src/services/adyen-payment.service';
import { AdyenOrderService } from '../../src/services/adyen-order.service';
import { AdyenDonationService } from '../../src/services/adyen-donation.service';
import { HmacAuthHook } from '../../src/libs/fastify/hooks/hmac-auth.hook';
import { HmacHeaderAuthHook } from '../../src/libs/fastify/hooks/hmac-header-auth.hook';
import { CreateAdvancedSessionResponseDTO } from '../../src/dtos/adyen-payment.dto';

describe('adyen payment routes', () => {
  const app = fastify({ logger: false });
  const authenticatedSessions: string[] = [];

  const sessionHeaderAuthHook = {
    authenticate: () => async (request: { headers: Record<string, string | string[] | undefined> }) => {
      authenticatedSessions.push(String(request.headers['x-session-id']));
    },
  } as unknown as SessionHeaderAuthenticationHook;

  const noopHook = { authenticate: () => async () => {} };

  const paymentService = new AdyenPaymentService({
    ctCartService: vi.fn() as unknown as CommercetoolsCartService,
    ctPaymentService: vi.fn() as unknown as CommercetoolsPaymentService,
    ctOrderService: vi.fn() as unknown as CommercetoolsOrderService,
    ctPaymentMethodService: vi.fn() as unknown as CommercetoolsPaymentMethodService,
    ctRecurringPaymentJobService: vi.fn() as unknown as CommercetoolsRecurringPaymentJobService,
    ctDiscountService: vi.fn() as unknown as CommercetoolsDiscountService,
    orderService: vi.fn() as unknown as ConstructorParameters<typeof AdyenPaymentService>[0]['orderService'],
  });

  beforeAll(async () => {
    await app.register(adyenPaymentRoutes, {
      paymentService,
      orderService: vi.fn() as unknown as AdyenOrderService,
      donationService: vi.fn() as unknown as AdyenDonationService,
      sessionHeaderAuthHook,
      sessionQueryParamAuthHook: noopHook as unknown as SessionQueryParamAuthenticationHook,
      hmacAuthHook: noopHook as unknown as HmacAuthHook,
      donationHmacAuthHook: noopHook as unknown as HmacAuthHook,
      hmacHeaderAuthHook: noopHook as unknown as HmacHeaderAuthHook,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /advanced-sessions', () => {
    test('authenticates the session and returns the advanced session', async () => {
      const advancedSession: CreateAdvancedSessionResponseDTO = {
        amount: { value: 1000, currency: 'EUR' },
        countryCode: 'DE',
        shopperEmail: 'shopper@example.com',
        paymentMethods: { paymentMethods: [{ type: 'scheme', name: 'Cards' }] },
      };
      const createSpy = vi.spyOn(paymentService, 'createAdvancedSession').mockResolvedValue(advancedSession);

      const response = await app.inject({
        method: 'POST',
        url: '/advanced-sessions',
        headers: { 'x-session-id': 'session-id', 'content-type': 'application/json' },
        payload: { shopperLocale: 'en-US' },
      });

      expect(response.statusCode).toEqual(200);
      expect(response.json()).toEqual(advancedSession);
      expect(createSpy).toHaveBeenCalledWith({ data: { shopperLocale: 'en-US' } });
      expect(authenticatedSessions).toContain('session-id');
    });
  });
});
