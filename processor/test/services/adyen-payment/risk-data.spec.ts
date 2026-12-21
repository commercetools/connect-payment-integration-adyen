import { afterEach, describe, expect, test, vi } from 'vitest';
import { DefaultCartService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-cart.service';
import { DefaultPaymentService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-payment.service';
import { PaymentsApi } from '@adyen/api-library/lib/src/services/checkout/paymentsApi';
import { CardDetails } from '@adyen/api-library/lib/src/typings/checkout/cardDetails';
import * as Config from '../../../src/config/config';
import * as FastifyContext from '../../../src/libs/fastify/context/context';
import { CreatePaymentRequestDTO } from '../../../src/dtos/adyen-payment.dto';
import { AdyenPaymentService } from '../../../src/services/adyen-payment.service';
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
    const [lineItem] = cart.lineItems;
    vi.spyOn(DefaultCartService.prototype, 'getCart').mockResolvedValue(cart);
    vi.spyOn(DefaultCartService.prototype, 'getPaymentAmount').mockResolvedValue(mockGetPaymentAmount);
    vi.spyOn(DefaultPaymentService.prototype, 'createPayment').mockResolvedValue(mockGetPaymentResult);
    vi.spyOn(DefaultCartService.prototype, 'addPayment').mockResolvedValue({
      ...cart,
      lineItems: [{ ...lineItem, variant: { ...lineItem.variant, sku: 'sku-after-add-payment' } }],
    });
    vi.spyOn(FastifyContext, 'getProcessorUrlFromContext').mockReturnValue('http://127.0.0.1');
    vi.spyOn(FastifyContext, 'getMerchantReturnUrlFromContext').mockReturnValue('http://127.0.0.1/checkout/result');
    vi.spyOn(DefaultPaymentService.prototype, 'updatePayment').mockResolvedValue(mockGetPaymentResult);
    const paymentsSpy = vi.spyOn(PaymentsApi.prototype, 'payments').mockResolvedValue(mockAdyenCreatePaymentResponse);

    return { paymentsSpy };
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('createPayment should send the risk data of the cart returned when adding the payment', async () => {
    vi.spyOn(Config, 'getConfig').mockReturnValue({ ...Config.config, adyenRiskDataEnabled: true });
    const { paymentsSpy } = mockCreatePaymentFlow();

    await new AdyenPaymentService(opts).createPayment(createPaymentOpts);

    expect(paymentsSpy.mock.calls[0][0].additionalData).toMatchObject({
      'riskdata.basket.item1.sku': 'sku-after-add-payment',
      'riskdata.basket.item2.itemID': 'customLineItem-id-1',
    });
  });

  test('createPayment should not send risk data when the flag is disabled', async () => {
    vi.spyOn(Config, 'getConfig').mockReturnValue({ ...Config.config, adyenRiskDataEnabled: false });
    const { paymentsSpy } = mockCreatePaymentFlow();

    await new AdyenPaymentService(opts).createPayment(createPaymentOpts);

    expect(paymentsSpy.mock.calls[0][0]).not.toHaveProperty('additionalData');
  });
});
