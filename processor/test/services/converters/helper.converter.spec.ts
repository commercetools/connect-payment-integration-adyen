import { describe, test, expect, afterEach, vi, beforeEach } from 'vitest';
import {
  convertPaymentMethodFromAdyenFormat,
  convertPaymentMethodToAdyenFormat,
  populateCartAddress,
  mapCoCoCartItemsToAdyenLineItems,
  mapCoCoLineItemToAdyenLineItem,
  mapCoCoCustomLineItemToAdyenLineItem,
  mapCoCoShippingInfoToAdyenLineItem,
  mapCoCoDiscountOnTotalPriceToAdyenLineItem,
  convertAdyenCardBrandToCTFormat,
  convertCTCardBrandToAdyenFormat,
  extractShopperName,
  getPaymentMethodsBlockedForRecurring,
  getBlockedPaymentMethods,
  extractCollapsedTypeFromBrand,
  isCollapsedTypePayment,
  extractCardBrand,
  alignAdyenLineItemsWithPaymentAmount,
  isKlarnaWidgetPayment,
  OTHER_PAYMENTS_LINE_ITEM_DESCRIPTION,
} from '../../../src/services/converters/helper.converter';
import * as StoredPaymentMethodsConfig from '../../../src/config/stored-payment-methods.config';
import { SUPPORTED_ADYEN_PAYMENT_METHOD_TYPES } from '../../../src/config/payment-method.config';
import { Address as AdyenAddress } from '@adyen/api-library/lib/src/typings/checkout/address';
import { Address } from '@commercetools/connect-payments-sdk';
import { GenericIssuerPaymentMethodDetails } from '@adyen/api-library/lib/src/typings/checkout/genericIssuerPaymentMethodDetails';
import { LineItem } from '@adyen/api-library/lib/src/typings/checkout/lineItem';
import { Cart, LineItem as CoCoLineItem, CustomLineItem, ShippingInfo } from '@commercetools/connect-payments-sdk';
import CoCoCartSimpleJSON from '../../data/coco-cart-simple-shipping.json';
import CoCoCartMultipleJSON from '../../data/coco-cart-multiple-shipping.json';
import CoCoCartCLPJSON from '../../data/coco-cart-clp.json';
import CartDiscounts from '../../data/cart-discounts.json';

describe('helper.converter', () => {
  beforeEach(() => {
    vi.setConfig({ testTimeout: 10000 });
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('convertPaymentMethodFromAdyenFormat', async () => {
    const inputTable = [
      ['scheme', 'card'],
      ['klarna', 'klarna_pay_later'],
      ['klarna_paynow', 'klarna_pay_now'],
      ['klarna_account', 'klarna_pay_overtime'],
      ['bcmc', 'bancontactcard'],
      ['bcmc_mobile', 'bancontactmobile'],
      ['klarna_b2b', 'klarna_billie'],
      [GenericIssuerPaymentMethodDetails.TypeEnum.OnlineBankingPl, 'przelewy24'],
      ['afterpaytouch', 'afterpay'],
      ['molpay_ebanking_fpx_MY', 'fpx'],
      ['unknown_method_should_return_this_value', 'unknown_method_should_return_this_value'],
    ];

    for (const testData of inputTable) {
      const adyenName = testData[0];
      const checkoutName = testData[1];

      const result = convertPaymentMethodFromAdyenFormat(adyenName);

      expect(result).toEqual(checkoutName);
    }
  });

  test('convertPaymentMethodToAdyenFormat', async () => {
    const inputTable = [
      ['card', 'scheme'],
      ['klarna_pay_later', 'klarna'],
      ['klarna_pay_now', 'klarna_paynow'],
      ['klarna_pay_overtime', 'klarna_account'],
      ['bancontactcard', 'bcmc'],
      ['bancontactmobile', 'bcmc_mobile'],
      ['klarna_billie', 'klarna_b2b'],
      ['przelewy24', GenericIssuerPaymentMethodDetails.TypeEnum.OnlineBankingPl],
      ['afterpay', 'afterpaytouch'],
      ['fpx', 'molpay_ebanking_fpx_MY'],
      ['unknown_method_should_return_this_value', 'unknown_method_should_return_this_value'],
    ];

    for (const testData of inputTable) {
      const adyenName = testData[0];
      const checkoutName = testData[1];

      const result = convertPaymentMethodToAdyenFormat(adyenName);

      expect(result).toEqual(checkoutName);
    }
  });

  test('convertCTCardBrandToAdyenFormat', async () => {
    const inputTable = [
      ['Amex', 'amex'],
      ['Bancontact', 'bcmc'],
      ['CartesBancaires', 'cartebancaire'],
      ['Diners', 'diners'],
      ['Discover', 'discover'],
      ['Jcb', 'jcb'],
      ['Maestro', 'maestro'],
      ['Mastercard', 'mc'],
      ['UnionPay', 'cup'],
      ['Visa', 'visa'],
      ['some-random-value-which-is-not-known', 'Unknown'],
      [undefined, 'Unknown'],
    ];

    for (const testData of inputTable) {
      const ctName = testData[0];
      const adyenName = testData[1];

      const result = convertCTCardBrandToAdyenFormat(ctName);

      expect(result).toEqual(adyenName);
    }
  });

  test('convertAdyenCardBrandToCTFormat', async () => {
    const inputTable = [
      ['amex', 'Amex'],
      ['bcmc', 'Bancontact'],
      ['cartebancaire', 'CartesBancaires'],
      ['diners', 'Diners'],
      ['discover', 'Discover'],
      ['jcb', 'Jcb'],
      ['maestro', 'Maestro'],
      ['mc', 'Mastercard'],
      ['cup', 'UnionPay'],
      ['visa', 'Visa'],
      ['some-random-value-which-is-not-known', 'Unknown'],
      [undefined, 'Unknown'],
    ];

    for (const testData of inputTable) {
      const adyenName = testData[0];
      const ctName = testData[1];

      const result = convertAdyenCardBrandToCTFormat(adyenName);

      expect(result).toEqual(ctName);
    }
  });

  test('populateCartAddress', async () => {
    const address1: Address = {
      country: 'Germany',
      city: 'Munich',
      streetName: 'Adam-Lehmann-Straße',
      streetNumber: '44',
      state: 'Bavaria',
      postalCode: '80797',
    };

    const result1: AdyenAddress = populateCartAddress(address1);

    expect(result1?.country).toStrictEqual('Germany');
    expect(result1?.city).toStrictEqual('Munich');
    expect(result1?.street).toStrictEqual('Adam-Lehmann-Straße');
    expect(result1?.stateOrProvince).toStrictEqual('Bavaria');
    expect(result1?.houseNumberOrName).toStrictEqual('44');
    expect(result1?.postalCode).toStrictEqual('80797');

    const address2: Address = {
      country: '',
    };

    const result2: AdyenAddress = populateCartAddress(address2);

    expect(result2?.country).toStrictEqual('');
    expect(result2?.city).toStrictEqual('');
    expect(result2?.street).toStrictEqual('');
    expect(result2?.stateOrProvince).toStrictEqual(undefined);
    expect(result2?.houseNumberOrName).toStrictEqual('');
    expect(result2?.postalCode).toStrictEqual('');
  });

  test('should map the CoCo line items to Adyen line items', () => {
    const input = CoCoCartSimpleJSON.lineItems as CoCoLineItem[];

    const actual = mapCoCoLineItemToAdyenLineItem(input[0]);
    const expected: LineItem = {
      id: 'WCSI-09',
      description: 'Walnut Counter Stool',
      quantity: 1,
      amountExcludingTax: 7562,
      amountIncludingTax: 8999,
      taxAmount: 1437,
      taxPercentage: 1900,
    };

    expect(actual).toEqual(expected);
  });

  test('should map the CoCo custom line items to Adyen line items', () => {
    const input: CustomLineItem[] = CoCoCartSimpleJSON.customLineItems as CustomLineItem[];

    const actual = mapCoCoCustomLineItemToAdyenLineItem(input[0]);
    const expected: LineItem = {
      id: 'fbb6ea54-e96b-4ebe-b4c9-ccad345bd5d6',
      description: 'Walnut Counter Stool',
      quantity: 1,
      amountExcludingTax: 7562,
      amountIncludingTax: 8999,
      taxAmount: 1437,
      taxPercentage: 1900,
    };
    expect(actual).toEqual(expected);
  });

  test('should map CoCo shipping info to Adyen line item', () => {
    const input: ShippingInfo = CoCoCartSimpleJSON.shippingInfo as ShippingInfo;

    const actual = mapCoCoShippingInfoToAdyenLineItem([
      { shippingInfo: input, shippingAddress: CoCoCartSimpleJSON.shippingAddress },
    ]);
    const expected: LineItem[] = [
      {
        description: 'Shipping - Standard Delivery',
        quantity: 1,
        amountExcludingTax: 1344,
        amountIncludingTax: 1599,
        taxAmount: 255,
        taxPercentage: 1900,
      },
    ];

    expect(actual).toEqual(expected);
  });

  test('should map CoCo shipping info to Adyen line item when multiple shipping', () => {
    const actual = mapCoCoShippingInfoToAdyenLineItem([
      {
        shippingInfo: CoCoCartMultipleJSON.shipping[0].shippingInfo as ShippingInfo,
        shippingAddress: CoCoCartMultipleJSON.shipping[0].shippingAddress,
      },
      {
        shippingInfo: CoCoCartMultipleJSON.shipping[1].shippingInfo as ShippingInfo,
        shippingAddress: CoCoCartMultipleJSON.shipping[1].shippingAddress,
      },
    ]);
    const expected: LineItem[] = [
      {
        amountExcludingTax: 9091,
        amountIncludingTax: 10000,
        description: 'Shipping - ddelizia-delivery',
        quantity: 1,
        taxAmount: 909,
        taxPercentage: 1000,
      },
      {
        amountExcludingTax: 870,
        amountIncludingTax: 1000,
        description: 'Shipping - Express Delivery',
        quantity: 1,
        taxAmount: 130,
        taxPercentage: 1500,
      },
    ];

    expect(actual).toEqual(expected);
  });

  test('should map CoCo discount info to Adyen line item', () => {
    const input = CoCoCartSimpleJSON.discountOnTotalPrice as any;

    const actual = mapCoCoDiscountOnTotalPriceToAdyenLineItem({ discountOnTotalPrice: input });
    const expected: LineItem = {
      description: 'Discount',
      quantity: 1,
      amountExcludingTax: -891,
      amountIncludingTax: -1060,
      taxAmount: -169,
    };

    expect(actual).toEqual(expected);
  });

  test('should map a CoCo cart to Adyen line items', () => {
    const input = CoCoCartSimpleJSON as Cart;

    const actual = mapCoCoCartItemsToAdyenLineItems(input);
    const expected: LineItem[] = [
      {
        id: 'WCSI-09',
        description: 'Walnut Counter Stool',
        quantity: 1,
        amountExcludingTax: 7562,
        amountIncludingTax: 8999,
        taxAmount: 1437,
        taxPercentage: 1900,
      },
      {
        id: 'fbb6ea54-e96b-4ebe-b4c9-ccad345bd5d6',
        description: 'Walnut Counter Stool',
        quantity: 1,
        amountExcludingTax: 7562,
        amountIncludingTax: 8999,
        taxAmount: 1437,
        taxPercentage: 1900,
      },
      {
        description: 'Shipping - Standard Delivery',
        quantity: 1,
        amountExcludingTax: 1344,
        amountIncludingTax: 1599,
        taxAmount: 255,
        taxPercentage: 1900,
      },
      {
        description: 'Discount',
        quantity: 1,
        amountExcludingTax: -891,
        amountIncludingTax: -1060,
        taxAmount: -169,
      },
    ];

    expect(actual).toEqual(expected);
  });

  test('should map a CoCo cart to Adyen line items when shipping mode is Multiple', () => {
    const input = CoCoCartMultipleJSON as Cart;

    const actual = mapCoCoCartItemsToAdyenLineItems(input);
    const expected: LineItem[] = [
      {
        amountExcludingTax: 817,
        amountIncludingTax: 899,
        description: 'Willow Teapot',
        id: 'WTP-09',
        quantity: 1,
        taxAmount: 82,
        taxPercentage: 0,
      },
      {
        amountExcludingTax: 9091,
        amountIncludingTax: 10000,
        description: 'Shipping - ddelizia-delivery',
        quantity: 1,
        taxAmount: 909,
        taxPercentage: 1000,
      },
      {
        amountExcludingTax: 870,
        amountIncludingTax: 1000,
        description: 'Shipping - Express Delivery',
        quantity: 1,
        taxAmount: 130,
        taxPercentage: 1500,
      },
    ];

    expect(actual).toEqual(expected);
  });

  test('should map the CoCo line items to Adyen line items taking into account Adyen deviations', () => {
    // CLP currencyCode according to ISO_4217 has 0 fractionDigits but Adyen expects 2 fractionDigits
    const input = CoCoCartCLPJSON.lineItems as CoCoLineItem[];

    const actual = mapCoCoLineItemToAdyenLineItem(input[0]);
    const expected: LineItem = {
      id: 'TST-02',
      description: 'Teak Serving Platter',
      quantity: 1,
      amountExcludingTax: 13400,
      amountIncludingTax: 15000,
      taxAmount: 1600,
      taxPercentage: 1200,
    };
    expect(actual).toEqual(expected);
  });

  /**
   * cart has the following discounts applied:
   * - direct product-discount with 10% off
   * - cart-discount which target the product with 5% off
   * - cart-discount which targets the total price with 10% off
   *
   * cart has single product with a quantity of 2
   * 200000 is the product price per one unit
   * 400000 is total product price without any discounts (200000 * 2 = 400000)
   *
   * Product discounts:
   *  20000 is the total product discounts (10% off, 200000 * 0.1 = 20000). Then on the remaining price, 180000 is the following cart-discount applied:
   *   9000 is the total cart-discount which targets the product (5% off, 180000 * 0.05 = 9000)
   *      +
   *  29000 is the total product related discounts on this cart, per one unit
   *
   * 342000 (lineItem.totalPrice, includes all product related discounts and multiplied by quantity) (400000 - 29000 * 2)
   *
   * Cart discount on totalPrice:
   *  34200 is the total discountOnTotalPrice (cart-discounts, 10% off on the total price of everything, 342000 * 0.1)
   *
   *  Final result:
   *  400000
   *   58000 (product-discount * quantity)
   *   34200 (total price discount)
   *       -
   * 307800 (cart.totalPrice user has to pay)
   */
  test('should map a CoCo cart which contains product-discounts and cart-discounts-which-target-products and cart-discounts on totalPrice to Adyen line items', () => {
    const cocoCartWithDiscountsApplied = CartDiscounts as Cart;

    const actual = mapCoCoCartItemsToAdyenLineItems(cocoCartWithDiscountsApplied, 'afterpaytouch');
    const expected: LineItem[] = [
      {
        id: 'MTSS-01',
        description: 'Modern Three Seater Sofa',
        quantity: 2,
        amountExcludingTax: 171500,
        amountIncludingTax: 200000,
        taxAmount: 28500,
        taxPercentage: 2000,
      },
      {
        id: 'MTSS-01-discount',
        description: 'Modern Three Seater Sofa discount',
        quantity: 2,
        amountIncludingTax: -29000,
      },
      {
        description: 'Discount',
        quantity: 1,
        amountExcludingTax: -28500,
        amountIncludingTax: -34200,
        taxAmount: -5700,
      },
    ];

    expect(actual).toEqual(expected);

    const totalPriceOfLineItem = actual[0]!.amountIncludingTax! * actual[0]!.quantity!;
    const totalProductDiscount = actual[1]!.amountIncludingTax! * actual[1]!.quantity!;
    const totalPriceDiscount = actual[2]!.amountIncludingTax!;

    const sum = totalPriceOfLineItem + totalProductDiscount + totalPriceDiscount;
    const cartTotalPrice = cocoCartWithDiscountsApplied.totalPrice.centAmount;

    expect(cocoCartWithDiscountsApplied.lineItems).toHaveLength(1);
    expect(sum).toEqual(cartTotalPrice);
  });

  test('should extract shopper name from billing or shipping address', () => {
    const cartWithBilling = {
      ...CoCoCartSimpleJSON,
      billingAddress: {
        firstName: 'John',
        lastName: 'Doe',
        country: 'US',
      },
      shippingAddress: {
        firstName: 'Jane',
        lastName: 'Doe',
        country: 'ES',
      },
    } as Cart;

    const cartWithShippingOnly = {
      ...CoCoCartSimpleJSON,
      billingAddress: undefined,
      shippingAddress: {
        firstName: 'Jane',
        lastName: 'Doe',
        country: 'ES',
      },
    } as Cart;

    const cartWithoutAddresses = {
      ...CoCoCartSimpleJSON,
      billingAddress: undefined,
      shippingAddress: undefined,
    } as Cart;
    expect(extractShopperName(cartWithBilling)).toEqual({
      firstName: cartWithBilling.billingAddress?.firstName,
      lastName: cartWithBilling.billingAddress?.lastName,
    });
    expect(extractShopperName(cartWithShippingOnly)).toEqual({
      firstName: cartWithShippingOnly.shippingAddress?.firstName,
      lastName: cartWithShippingOnly.shippingAddress?.lastName,
    });
    expect(extractShopperName(cartWithoutAddresses)).toEqual({
      firstName: '',
      lastName: '',
    });
  });

  test('getPaymentMethodsBlockedForRecurring returns the Adyen type keys not marked as recurringPayments', () => {
    vi.spyOn(StoredPaymentMethodsConfig, 'getStoredPaymentMethodsConfig').mockReturnValue({
      enabled: true,
      config: {
        paymentInterface: 'paymentInterface',
        interfaceAccount: 'interfaceAccount',
        supportedPaymentMethodTypes: {
          scheme: { oneOffPayments: true, recurringPayments: true },
          paypal: { oneOffPayments: false, recurringPayments: false },
        },
      },
    });

    const blocked = getPaymentMethodsBlockedForRecurring();

    expect(blocked).toContain('paypal');
    expect(blocked).not.toContain('scheme');
    // Types that aren't configured for tokenization at all can't be used for recurring either.
    expect(blocked).toContain('alipay');
  });

  test('getPaymentMethodsBlockedForRecurring returns an empty list when every supported type allows recurring payments', () => {
    const supportedPaymentMethodTypes = Object.fromEntries(
      SUPPORTED_ADYEN_PAYMENT_METHOD_TYPES.map((type) => [type, { oneOffPayments: true, recurringPayments: true }]),
    );
    vi.spyOn(StoredPaymentMethodsConfig, 'getStoredPaymentMethodsConfig').mockReturnValue({
      enabled: true,
      config: {
        paymentInterface: 'paymentInterface',
        interfaceAccount: 'interfaceAccount',
        supportedPaymentMethodTypes,
      },
    });

    expect(getPaymentMethodsBlockedForRecurring()).toEqual([]);
  });

  describe('isKlarnaWidgetPayment', () => {
    test.each(['klarna', 'klarna_account', 'klarna_paynow'])(
      'it should return true for a %s payment through the Klarna widget',
      (type) => {
        expect(isKlarnaWidgetPayment({ paymentMethod: { type, subtype: 'sdk' } })).toBe(true);
      },
    );

    test('it should return false for a Klarna B2B payment, which always redirects', () => {
      expect(isKlarnaWidgetPayment({ paymentMethod: { type: 'klarna_b2b', subtype: 'sdk' } })).toBe(false);
    });

    test('it should return false for a Klarna payment through the redirect', () => {
      expect(isKlarnaWidgetPayment({ paymentMethod: { type: 'klarna' } })).toBe(false);
    });

    test('it should return false for a PayPal payment, which also sends the sdk subtype', () => {
      expect(
        isKlarnaWidgetPayment({
          paymentMethod: { type: 'paypal', subtype: 'sdk' },
        }),
      ).toBe(false);
    });

    test('it should return false when there is no payment method', () => {
      expect(isKlarnaWidgetPayment({})).toBe(false);
    });
  });

  describe('alignAdyenLineItemsWithPaymentAmount', () => {
    const lineItems: LineItem[] = [
      {
        id: 'sku-1',
        description: 'Product',
        quantity: 2,
        amountExcludingTax: 2500,
        amountIncludingTax: 3000,
        taxAmount: 500,
        taxPercentage: 2000,
      },
      {
        id: 'shipping',
        description: 'Shipping',
        quantity: 1,
        amountExcludingTax: 1500,
        amountIncludingTax: 2122,
        taxAmount: 622,
        taxPercentage: 2000,
      },
    ];

    test('it should return the line items unchanged when their total matches the payment amount', () => {
      const actual = alignAdyenLineItemsWithPaymentAmount(lineItems, { centAmount: 8122, currencyCode: 'EUR' });

      expect(actual).toEqual(lineItems);
    });

    test('it should append a negative line item for the part of the cart covered by other payments', () => {
      const actual = alignAdyenLineItemsWithPaymentAmount(lineItems, { centAmount: 7122, currencyCode: 'EUR' });

      expect(actual).toEqual([
        ...lineItems,
        {
          description: OTHER_PAYMENTS_LINE_ITEM_DESCRIPTION,
          quantity: 1,
          amountExcludingTax: -1000,
          amountIncludingTax: -1000,
          taxAmount: 0,
          taxPercentage: 0,
        },
      ]);
    });

    test('it should convert the payment amount to the Adyen minor units before comparing', () => {
      const clpLineItems: LineItem[] = [{ id: 'sku-1', quantity: 1, amountIncludingTax: 10000 }];

      const actual = alignAdyenLineItemsWithPaymentAmount(clpLineItems, { centAmount: 80, currencyCode: 'CLP' });

      expect(actual[1]).toEqual(expect.objectContaining({ amountIncludingTax: -2000 }));
    });
  });

  describe('getBlockedPaymentMethods', () => {
    const mockRecurringConfig = () => {
      vi.spyOn(StoredPaymentMethodsConfig, 'getStoredPaymentMethodsConfig').mockReturnValue({
        enabled: true,
        config: {
          paymentInterface: 'paymentInterface',
          interfaceAccount: 'interfaceAccount',
          supportedPaymentMethodTypes: Object.fromEntries(
            SUPPORTED_ADYEN_PAYMENT_METHOD_TYPES.map((type) => [
              type,
              { oneOffPayments: true, recurringPayments: type !== 'paypal' },
            ]),
          ),
        },
      });
    };

    const buildCart = (fields?: Record<string, unknown>): Cart =>
      ({
        ...CoCoCartSimpleJSON,
        ...(fields && {
          custom: {
            type: { typeId: 'type', id: 'type-id' },
            fields,
          },
        }),
      }) as Cart;

    test('returns an empty list when the cart has no custom field and is not recurring', () => {
      expect(getBlockedPaymentMethods({ cart: buildCart(), isRecurringCart: false })).toEqual([]);
    });

    test('returns the payment methods from the cart custom field converted to Adyen format', () => {
      const cart = buildCart({ adyenBlockedPaymentMethods: ['card', 'klarna_pay_later', 'ideal'] });

      expect(getBlockedPaymentMethods({ cart, isRecurringCart: false })).toEqual(['scheme', 'klarna', 'ideal']);
    });

    test('accepts payment methods already in Adyen format', () => {
      const cart = buildCart({ adyenBlockedPaymentMethods: ['scheme', 'klarna_account'] });

      expect(getBlockedPaymentMethods({ cart, isRecurringCart: false })).toEqual(['scheme', 'klarna_account']);
    });

    test('ignores the cart custom field when it is not an array', () => {
      const cart = buildCart({ adyenBlockedPaymentMethods: 'card' });

      expect(getBlockedPaymentMethods({ cart, isRecurringCart: false })).toEqual([]);
    });

    test('ignores entries of the cart custom field that are not non-empty strings', () => {
      const cart = buildCart({ adyenBlockedPaymentMethods: ['card', 42, '', null] });

      expect(getBlockedPaymentMethods({ cart, isRecurringCart: false })).toEqual(['scheme']);
    });

    test('returns only the payment methods blocked for recurring when the recurring cart has no custom field', () => {
      mockRecurringConfig();

      expect(getBlockedPaymentMethods({ cart: buildCart(), isRecurringCart: true })).toEqual(['paypal']);
    });

    test('joins the cart custom field and the recurring blocked payment methods without duplicates', () => {
      mockRecurringConfig();
      const cart = buildCart({ adyenBlockedPaymentMethods: ['paypal', 'card'] });

      expect(getBlockedPaymentMethods({ cart, isRecurringCart: true })).toEqual(['paypal', 'scheme']);
    });

    test('does not compute the recurring blocked payment methods when the cart is not recurring', () => {
      const configSpy = vi.spyOn(StoredPaymentMethodsConfig, 'getStoredPaymentMethodsConfig');

      getBlockedPaymentMethods({ cart: buildCart(), isRecurringCart: false });

      expect(configSpy).not.toHaveBeenCalled();
    });
  });

  test('extractCollapsedTypeFromBrand recognizes brands that collapse into a generic "scheme" token', () => {
    expect(extractCollapsedTypeFromBrand('bcmc')).toEqual('bcmc');
    expect(extractCollapsedTypeFromBrand('amex_googlepay')).toEqual('googlepay');
    expect(extractCollapsedTypeFromBrand('visa_applepay')).toEqual('applepay');
    expect(extractCollapsedTypeFromBrand('visa')).toBeUndefined();
    expect(extractCollapsedTypeFromBrand(undefined)).toBeUndefined();
  });

  test('isCollapsedTypePayment', () => {
    expect(isCollapsedTypePayment('bcmc')).toStrictEqual(true);
    expect(isCollapsedTypePayment('amex_googlepay')).toStrictEqual(true);
    expect(isCollapsedTypePayment('visa')).toStrictEqual(false);
  });

  test('extractCardBrand reveals the underlying card brand only when the collapsed type carries one', () => {
    // Google Pay collapses "amex_googlepay" — the real card brand ("amex") is worth revealing.
    expect(extractCardBrand('amex_googlepay')).toEqual('amex');
    expect(extractCardBrand('visa_applepay')).toEqual('visa');
    // Bancontact's brand IS its own identity — there's no separate card brand to reveal.
    expect(extractCardBrand('bcmc')).toEqual('bcmc');
    expect(extractCardBrand('visa')).toEqual('visa');
    expect(extractCardBrand(undefined)).toBeUndefined();
  });
});
