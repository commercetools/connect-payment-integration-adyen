import { afterEach, describe, expect, test, vi } from 'vitest';
import { DefaultCartService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-cart.service';
import { DefaultPaymentService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-payment.service';
import { PaymentsApi } from '@adyen/api-library/lib/src/services/checkout/paymentsApi';
import { CardDetails } from '@adyen/api-library/lib/src/typings/checkout/cardDetails';
import * as Config from '../../../src/config/config';
import * as FastifyContext from '../../../src/libs/fastify/context/context';
import { CreatePaymentRequestDTO } from '../../../src/dtos/adyen-payment.dto';
import { AdyenPaymentService } from '../../../src/services/adyen-payment.service';
import { RISK_DATA_CART_EXPANSIONS } from '../../../src/services/converters/risk-data.converter';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';
import {
  mockAdyenCreatePaymentResponse,
  mockGetPaymentAmount,
  mockGetPaymentResult,
} from '../../utils/mock-payment-data';
import { createPaymentServiceOptions, setupMockAgent } from './test-setup';

describe('adyen-payment.service - risk data', () => {
  setupMockAgent();
  const opts = createPaymentServiceOptions();

  const createPaymentOpts: { data: CreatePaymentRequestDTO } = {
    data: {
      paymentMethod: { type: CardDetails.TypeEnum.Scheme },
    },
  };

  const mockCreatePaymentFlow = () => {
    const cart = mockGetCartResultShippingModeSimple();
    const getCartSpy = vi.spyOn(DefaultCartService.prototype, 'getCart').mockResolvedValue(cart);
    vi.spyOn(DefaultCartService.prototype, 'getPaymentAmount').mockResolvedValue(mockGetPaymentAmount);
    vi.spyOn(DefaultPaymentService.prototype, 'createPayment').mockResolvedValue(mockGetPaymentResult);
    vi.spyOn(DefaultCartService.prototype, 'addPayment').mockResolvedValue({
      ...cart,
      lineItems: [],
      customLineItems: [],
    });
    vi.spyOn(FastifyContext, 'getProcessorUrlFromContext').mockReturnValue('http://127.0.0.1');
    vi.spyOn(FastifyContext, 'getMerchantReturnUrlFromContext').mockReturnValue('http://127.0.0.1/checkout/result');
    vi.spyOn(DefaultPaymentService.prototype, 'updatePayment').mockResolvedValue(mockGetPaymentResult);
    const paymentsSpy = vi.spyOn(PaymentsApi.prototype, 'payments').mockResolvedValue(mockAdyenCreatePaymentResponse);

    return { getCartSpy, paymentsSpy };
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('createPayment should expand the cart discounts and send the risk data of the fetched cart', async () => {
    vi.spyOn(Config, 'getConfig').mockReturnValue({ ...Config.config, adyenRiskDataEnabled: true });
    const { getCartSpy, paymentsSpy } = mockCreatePaymentFlow();

    await new AdyenPaymentService(opts).createPayment(createPaymentOpts);

    expect(getCartSpy).toHaveBeenCalledWith(expect.objectContaining({ expand: RISK_DATA_CART_EXPANSIONS }));
    expect(paymentsSpy.mock.calls[0][0].additionalData).toMatchObject({
      'riskdata.basket.item1.sku': 'variant-sku-1',
      'riskdata.basket.item2.itemID': 'customLineItem-id-1',
    });
  });

  test('createPayment should neither expand the cart nor send risk data when the flag is disabled', async () => {
    vi.spyOn(Config, 'getConfig').mockReturnValue({ ...Config.config, adyenRiskDataEnabled: false });
    const { getCartSpy, paymentsSpy } = mockCreatePaymentFlow();

    await new AdyenPaymentService(opts).createPayment(createPaymentOpts);

    expect(getCartSpy).toHaveBeenCalledWith(expect.not.objectContaining({ expand: expect.anything() }));
    expect(paymentsSpy.mock.calls[0][0]).not.toHaveProperty('additionalData');
  });
});
