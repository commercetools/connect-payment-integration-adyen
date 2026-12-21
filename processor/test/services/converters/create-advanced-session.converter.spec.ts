import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CartRest, type TCartRest } from '@commercetools/composable-commerce-test-data/cart';
import { Cart } from '@commercetools/connect-payments-sdk';
import { PaymentMethodsRequest } from '@adyen/api-library/lib/src/typings/checkout/paymentMethodsRequest';
import { CreateAdvancedSessionConverter } from '../../../src/services/converters/create-advanced-session.converter';
import * as Helpers from '../../../src/services/converters/helper.converter';
import * as StoredPaymentMethodsConfig from '../../../src/config/stored-payment-methods.config';
import { paymentSDK } from '../../../src/payment-sdk';

describe('create-advanced-session.converter', () => {
  const converter = new CreateAdvancedSessionConverter(paymentSDK.ctCartService);

  const cart = CartRest.random()
    .lineItems([])
    .customLineItems([])
    .buildRest<TCartRest>({
      omitFields: ['billingAddress', 'shippingAddress'],
    }) as Cart;

  const amountPlanned = { centAmount: 1000, currencyCode: 'EUR' };

  beforeEach(() => {
    vi.spyOn(Helpers, 'convertAllowedPaymentMethodsToAdyenFormat').mockReturnValue([]);
    vi.spyOn(Helpers, 'getBlockedPaymentMethods').mockReturnValue([]);
    vi.spyOn(paymentSDK.ctCartService, 'isRecurringCart').mockReturnValue(false);
    vi.spyOn(StoredPaymentMethodsConfig, 'isTokenizationEnabled').mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('convertRequest', () => {
    test('sends the planned amount in Adyen units, the country of the cart and the Web channel', () => {
      const result = converter.convertRequest({ data: { shopperLocale: 'en-US' }, cart, amountPlanned });

      expect(result.amount).toEqual({ value: 1000, currency: 'EUR' });
      expect(result.countryCode).toBe(cart.country);
      expect(result.channel).toBe(PaymentMethodsRequest.ChannelEnum.Web);
      expect(result.shopperLocale).toBe('en-US');
    });

    test('sets the allowed and blocked payment methods when there are any', () => {
      vi.spyOn(Helpers, 'convertAllowedPaymentMethodsToAdyenFormat').mockReturnValue(['scheme', 'giftcard']);
      vi.spyOn(Helpers, 'getBlockedPaymentMethods').mockReturnValue(['paypal']);

      const result = converter.convertRequest({ data: {}, cart, amountPlanned });

      expect(result.allowedPaymentMethods).toEqual(['scheme', 'giftcard']);
      expect(result.blockedPaymentMethods).toEqual(['paypal']);
    });

    test('omits the allowed and blocked payment methods when there are none', () => {
      const result = converter.convertRequest({ data: {}, cart, amountPlanned });

      expect(result).not.toHaveProperty('allowedPaymentMethods');
      expect(result).not.toHaveProperty('blockedPaymentMethods');
    });

    test('sets the shopper reference only when tokenization is enabled and the cart has a customer', () => {
      const cartWithCustomer = { ...cart, customerId: 'customer-123' } as Cart;

      const withoutTokenization = converter.convertRequest({ data: {}, cart: cartWithCustomer, amountPlanned });
      vi.spyOn(StoredPaymentMethodsConfig, 'isTokenizationEnabled').mockReturnValue(true);
      const withTokenization = converter.convertRequest({ data: {}, cart: cartWithCustomer, amountPlanned });

      expect(withoutTokenization).not.toHaveProperty('shopperReference');
      expect(withTokenization.shopperReference).toBe('customer-123');
    });

    test('ignores request fields that the client is not allowed to set', () => {
      const data = {
        shopperLocale: 'en-US',
        shopperReference: 'other-customer',
        blockedPaymentMethods: ['scheme'],
        allowedPaymentMethods: ['paypal'],
      };

      const result = converter.convertRequest({ data, cart, amountPlanned });

      expect(result.shopperLocale).toBe('en-US');
      expect(result).not.toHaveProperty('shopperReference');
      expect(result).not.toHaveProperty('blockedPaymentMethods');
      expect(result).not.toHaveProperty('allowedPaymentMethods');
    });
  });

  describe('convertResponse', () => {
    test('returns the amount and country that were sent, the shopper email and the payment methods', () => {
      const request = converter.convertRequest({ data: {}, cart, amountPlanned });
      const response = { paymentMethods: [{ type: 'scheme', name: 'Cards' }] };

      const result = converter.convertResponse({ request, response, cart });

      expect(result).toEqual({
        amount: { value: 1000, currency: 'EUR' },
        countryCode: cart.country,
        shopperEmail: cart.customerEmail,
        paymentMethods: response,
      });
    });
  });
});
