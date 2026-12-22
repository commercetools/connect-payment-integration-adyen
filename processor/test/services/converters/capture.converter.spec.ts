import { describe, test, expect, vi, afterEach } from 'vitest';
import {
  CapturePaymentConverter,
  METHODS_REQUIRE_LINE_ITEMS,
} from '../../../src/services/converters/capture-payment.converter';
import { paymentSDK } from '../../../src/payment-sdk';
import { mockGetPaymentResult } from '../../utils/mock-payment-data';
import { config } from '../../../src/config/config';
import { mockGetOrderResult } from '../../utils/mock-order-data';
import { OTHER_PAYMENTS_LINE_ITEM_DESCRIPTION } from '../../../src/services/converters/helper.converter';
import { DefaultOrderService } from '@commercetools/connect-payments-sdk/dist/commercetools/services/ct-order.service';
import { Payment } from '@commercetools/connect-payments-sdk';

describe('capture.converter', () => {
  const converter = new CapturePaymentConverter(paymentSDK.ctCartService, paymentSDK.ctOrderService);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('METHODS_REQUIRE_LINE_ITEMS', () => {
    const expected = ['klarna', 'klarna_account', 'klarna_paynow', 'klarna_b2b'];
    expect(METHODS_REQUIRE_LINE_ITEMS).toEqual(expected);
  });

  test('convert with checkout merchant reference', async () => {
    // Arrange
    const payment = mockGetPaymentResult;
    const data = {
      amount: mockGetPaymentResult.amountPlanned,
      payment,
    };

    // Act
    const result = await converter.convertRequest(data);

    // Assert
    expect(result).toEqual({
      merchantAccount: config.adyenMerchantAccount,
      reference: mockGetPaymentResult.id,
      amount: {
        currency: mockGetPaymentResult.amountPlanned.currencyCode,
        value: mockGetPaymentResult.amountPlanned.centAmount,
      },
    });
  });

  test('convert with custom merchant reference', async () => {
    // Arrange
    const payment = mockGetPaymentResult;
    const data = {
      amount: mockGetPaymentResult.amountPlanned,
      payment,
      merchantReference: 'merchantReference',
    };

    // Act
    const result = await converter.convertRequest(data);

    // Assert
    expect(result).toEqual({
      merchantAccount: config.adyenMerchantAccount,
      reference: 'merchantReference',
      amount: {
        currency: mockGetPaymentResult.amountPlanned.currencyCode,
        value: mockGetPaymentResult.amountPlanned.centAmount,
      },
    });
  });
  test('convert a Klarna payment that covers only part of the order', async () => {
    // Arrange
    vi.spyOn(DefaultOrderService.prototype, 'getOrderByPaymentId').mockResolvedValue(mockGetOrderResult);
    const payment: Payment = {
      ...mockGetPaymentResult,
      paymentMethodInfo: { ...mockGetPaymentResult.paymentMethodInfo, method: 'klarna' },
      amountPlanned: { type: 'centPrecision', currencyCode: 'EUR', centAmount: 7999, fractionDigits: 2 },
    };

    // Act
    const result = await converter.convertRequest({ amount: payment.amountPlanned, payment });

    // Assert
    const lineItemsTotal = (result.lineItems ?? []).reduce(
      (total, lineItem) => total + (lineItem.amountIncludingTax ?? 0) * (lineItem.quantity ?? 1),
      0,
    );
    expect(lineItemsTotal).toBe(7999);
    expect(result.lineItems?.at(-1)).toEqual({
      description: OTHER_PAYMENTS_LINE_ITEM_DESCRIPTION,
      quantity: 1,
      amountExcludingTax: -1000,
      amountIncludingTax: -1000,
      taxAmount: 0,
      taxPercentage: 0,
    });
  });
});
