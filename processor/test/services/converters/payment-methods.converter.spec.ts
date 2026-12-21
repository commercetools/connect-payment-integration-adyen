import { afterEach, describe, expect, test, vi } from 'vitest';
import { CartRest, type TCartRest } from '@commercetools/composable-commerce-test-data/cart';
import { Cart } from '@commercetools/connect-payments-sdk';
import { PaymentMethodsConverter } from '../../../src/services/converters/payment-methods.converter';
import * as Helpers from '../../../src/services/converters/helper.converter';
import { paymentSDK } from '../../../src/payment-sdk';

describe('payment-methods.converter', () => {
  const converter = new PaymentMethodsConverter(paymentSDK.ctCartService);

  const cart = CartRest.random().lineItems([]).customLineItems([]).buildRest<TCartRest>({}) as Cart;

  const amountPlanned = { centAmount: 1000, currencyCode: 'EUR' };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('amount', () => {
    test('requests the payment methods for the amount that is left to pay', () => {
      const result = converter.convertRequest({
        data: {},
        cart,
        amountPlanned: { centAmount: 2550, currencyCode: 'EUR' },
      });

      expect(result.amount).toEqual({ value: 2550, currency: 'EUR' });
    });
  });

  describe('countryCode', () => {
    test('uses the country of the request when it is sent', () => {
      const result = converter.convertRequest({ data: { countryCode: 'NL' }, cart, amountPlanned });

      expect(result.countryCode).toBe('NL');
    });

    test('resolves the country from the cart, as the session and payment requests do, when the request has none', () => {
      vi.spyOn(Helpers, 'getCountryCodeFromCart').mockReturnValue('DE');

      const result = converter.convertRequest({ data: {}, cart, amountPlanned });

      expect(Helpers.getCountryCodeFromCart).toHaveBeenCalledWith(cart);
      expect(result.countryCode).toBe('DE');
    });
  });

  describe('blockedPaymentMethods', () => {
    test('passes the cart and its recurring flag to getBlockedPaymentMethods', () => {
      vi.spyOn(paymentSDK.ctCartService, 'isRecurringCart').mockReturnValue(true);
      const blockedSpy = vi.spyOn(Helpers, 'getBlockedPaymentMethods').mockReturnValue([]);

      converter.convertRequest({ data: {}, cart, amountPlanned });

      expect(blockedSpy).toHaveBeenCalledWith({ cart, isRecurringCart: true });
    });

    test('sets blockedPaymentMethods when getBlockedPaymentMethods returns payment methods', () => {
      vi.spyOn(paymentSDK.ctCartService, 'isRecurringCart').mockReturnValue(false);
      vi.spyOn(Helpers, 'getBlockedPaymentMethods').mockReturnValue(['scheme', 'paypal']);

      const result = converter.convertRequest({ data: {}, cart, amountPlanned });

      expect(result.blockedPaymentMethods).toEqual(['scheme', 'paypal']);
    });

    test('omits blockedPaymentMethods when getBlockedPaymentMethods returns no payment methods', () => {
      vi.spyOn(paymentSDK.ctCartService, 'isRecurringCart').mockReturnValue(false);
      vi.spyOn(Helpers, 'getBlockedPaymentMethods').mockReturnValue([]);

      const result = converter.convertRequest({ data: {}, cart, amountPlanned });

      expect(result).not.toHaveProperty('blockedPaymentMethods');
    });
  });
});
