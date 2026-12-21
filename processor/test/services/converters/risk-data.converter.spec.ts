import { describe, test, expect, vi, afterEach } from 'vitest';
import { Cart } from '@commercetools/connect-payments-sdk';
import * as Config from '../../../src/config/config';
import {
  getRiskDataCartExpansions,
  mapCoCoCartToAdyenRiskData,
  RISK_DATA_CART_EXPANSIONS,
  withRiskData,
  withRiskDataExpansions,
} from '../../../src/services/converters/risk-data.converter';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';

const money = (centAmount: number) => ({
  type: 'centPrecision' as const,
  currencyCode: 'USD',
  centAmount,
  fractionDigits: 2,
});

const enableRiskData = (enabled: boolean) => {
  vi.spyOn(Config, 'getConfig').mockReturnValue({ ...Config.config, adyenRiskDataEnabled: enabled });
};

const buildDiscountedCart = (): Cart => {
  const baseCart = mockGetCartResultShippingModeSimple();
  const [baseLineItem] = baseCart.lineItems;
  const [baseCustomLineItem] = baseCart.customLineItems;

  return {
    ...baseCart,
    locale: 'en',
    lineItems: [
      {
        ...baseLineItem,
        name: { de: 'Rucksack', en: 'Backpack' },
        quantity: 2,
        price: {
          ...baseLineItem.price,
          value: money(10000),
          discounted: {
            value: money(8000),
            discount: {
              typeId: 'product-discount',
              id: 'product-discount-1',
              obj: { name: { en: 'Summer sale' }, value: { type: 'relative', permyriad: 2000 } },
            },
          },
        },
        totalPrice: money(14400),
        discountedPricePerQuantity: [
          {
            quantity: 2,
            discountedPrice: {
              value: money(7200),
              includedDiscounts: [
                {
                  discount: {
                    typeId: 'cart-discount',
                    id: 'cart-discount-code',
                    obj: {
                      name: { en: 'Ten percent off' },
                      value: { type: 'relative', permyriad: 1000 },
                      requiresDiscountCode: true,
                    },
                  },
                  discountedAmount: money(800),
                },
              ],
            },
          },
        ],
      },
    ],
    customLineItems: [
      {
        ...baseCustomLineItem,
        name: { de: '', en: 'Gift wrapping' },
        quantity: 1,
        money: money(500),
        totalPrice: money(475),
        discountedPricePerQuantity: [
          {
            quantity: 1,
            discountedPrice: {
              value: money(475),
              includedDiscounts: [
                {
                  discount: { typeId: 'direct-discount', id: 'direct-discount-1' },
                  discountedAmount: money(25),
                },
              ],
            },
          },
        ],
      },
    ],
    discountCodes: [
      {
        discountCode: {
          typeId: 'discount-code',
          id: 'discount-code-1',
          obj: { code: 'SUMMER10', cartDiscounts: [{ typeId: 'cart-discount', id: 'cart-discount-code' }] },
        },
        state: 'MatchesCart',
      },
    ],
    directDiscounts: [
      {
        id: 'direct-discount-1',
        value: { type: 'relative', permyriad: 500 },
        target: { type: 'customLineItems', predicate: 'true' },
      },
    ],
    discountOnTotalPrice: {
      discountedAmount: money(800),
      includedDiscounts: [
        {
          discount: {
            typeId: 'cart-discount',
            id: 'cart-discount-auto',
            obj: { name: { de: '', en: 'Five euro off' }, value: { type: 'absolute', money: [money(500)] } },
          },
          discountedAmount: money(500),
        },
        {
          discount: {
            typeId: 'cart-discount',
            id: 'cart-discount-not-applied',
            obj: { name: { en: 'Not applied' }, value: { type: 'relative', permyriad: 100 } },
          },
          discountedAmount: money(0),
        },
      ],
    },
    shippingInfo: {
      ...baseCart.shippingInfo!,
      discountedPrice: {
        value: money(700),
        includedDiscounts: [
          {
            discount: { typeId: 'cart-discount', id: 'cart-discount-auto' },
            discountedAmount: money(300),
          },
        ],
      },
    },
  } as Cart;
};

describe('risk-data.converter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('when ADYEN_RISK_DATA_ENABLED is disabled', () => {
    test('it should not request any cart expansion', () => {
      enableRiskData(false);

      expect(getRiskDataCartExpansions()).toEqual([]);
      expect(withRiskDataExpansions()).toEqual({});
    });

    test('it should not build any risk data', () => {
      enableRiskData(false);

      expect(mapCoCoCartToAdyenRiskData(buildDiscountedCart())).toEqual({});
    });
  });

  describe('when ADYEN_RISK_DATA_ENABLED is enabled', () => {
    test('it should request the discount expansions', () => {
      enableRiskData(true);

      expect(getRiskDataCartExpansions()).toEqual(RISK_DATA_CART_EXPANSIONS);
      expect(withRiskDataExpansions()).toEqual({ expand: RISK_DATA_CART_EXPANSIONS });
    });

    test('it should map the basket items and every applied discount', () => {
      enableRiskData(true);

      const riskData = mapCoCoCartToAdyenRiskData(buildDiscountedCart());

      expect(riskData).toEqual({
        'riskdata.basket.item1.itemID': 'product-id-1',
        'riskdata.basket.item1.sku': 'variant-sku-1',
        'riskdata.basket.item1.productTitle': 'Backpack',
        'riskdata.basket.item1.quantity': '2',
        'riskdata.basket.item1.amountPerItem': '7200',
        'riskdata.basket.item1.currency': 'USD',
        'riskdata.basket.item2.itemID': 'customLineItem-id-1',
        'riskdata.basket.item2.productTitle': 'Gift wrapping',
        'riskdata.basket.item2.quantity': '1',
        'riskdata.basket.item2.amountPerItem': '475',
        'riskdata.basket.item2.currency': 'USD',
        'riskdata.promotions.promotion1.promotionName': 'Summer sale',
        'riskdata.promotions.promotion1.promotionDiscountAmount': '4000',
        'riskdata.promotions.promotion1.promotionDiscountCurrency': 'USD',
        'riskdata.promotions.promotion1.promotionDiscountPercentage': '20',
        'riskdata.promotions.promotion2.promotionCode': 'SUMMER10',
        'riskdata.promotions.promotion2.promotionName': 'Ten percent off',
        'riskdata.promotions.promotion2.promotionDiscountAmount': '1600',
        'riskdata.promotions.promotion2.promotionDiscountCurrency': 'USD',
        'riskdata.promotions.promotion2.promotionDiscountPercentage': '10',
        'riskdata.promotions.promotion3.promotionDiscountAmount': '25',
        'riskdata.promotions.promotion3.promotionDiscountCurrency': 'USD',
        'riskdata.promotions.promotion3.promotionDiscountPercentage': '5',
        'riskdata.promotions.promotion4.promotionName': 'Five euro off',
        'riskdata.promotions.promotion4.promotionDiscountAmount': '800',
        'riskdata.promotions.promotion4.promotionDiscountCurrency': 'USD',
      });
    });

    test('it should fall back to the first non-empty name when the cart locale has no value', () => {
      enableRiskData(true);
      const cart = { ...buildDiscountedCart(), locale: 'de' };

      const riskData = mapCoCoCartToAdyenRiskData(cart);

      expect(riskData['riskdata.basket.item1.productTitle']).toBe('Rucksack');
      expect(riskData['riskdata.basket.item2.productTitle']).toBe('Gift wrapping');
      expect(riskData['riskdata.promotions.promotion4.promotionName']).toBe('Five euro off');
    });

    test('it should omit names, codes and percentages when the discount references are not expanded', () => {
      enableRiskData(true);
      const cart = buildDiscountedCart();
      const [lineItem] = cart.lineItems;
      const unexpandedCart = {
        ...cart,
        discountCodes: [{ ...cart.discountCodes[0], discountCode: { typeId: 'discount-code', id: 'discount-code-1' } }],
        lineItems: [
          {
            ...lineItem,
            price: {
              ...lineItem.price,
              discounted: { ...lineItem.price.discounted!, discount: { typeId: 'product-discount', id: 'pd-1' } },
            },
            discountedPricePerQuantity: [
              {
                quantity: 2,
                discountedPrice: {
                  value: money(7200),
                  includedDiscounts: [
                    { discount: { typeId: 'cart-discount', id: 'cart-discount-code' }, discountedAmount: money(800) },
                  ],
                },
              },
            ],
          },
        ],
      } as Cart;

      const riskData = mapCoCoCartToAdyenRiskData(unexpandedCart);

      expect(riskData).toMatchObject({
        'riskdata.promotions.promotion1.promotionDiscountAmount': '4000',
        'riskdata.promotions.promotion2.promotionDiscountAmount': '1600',
      });
      expect(riskData).not.toHaveProperty('riskdata.promotions.promotion1.promotionName');
      expect(riskData).not.toHaveProperty('riskdata.promotions.promotion2.promotionCode');
      expect(riskData).not.toHaveProperty('riskdata.promotions.promotion2.promotionDiscountPercentage');
    });

    test('it should only map the basket when the cart has no discounts', () => {
      enableRiskData(true);

      const riskData = mapCoCoCartToAdyenRiskData(mockGetCartResultShippingModeSimple());

      expect(Object.keys(riskData).some((key) => key.startsWith('riskdata.promotions'))).toBe(false);
      expect(riskData['riskdata.basket.item1.sku']).toBe('variant-sku-1');
    });
  });

  describe('withRiskData', () => {
    test('it should keep the existing additional data and add the risk data', () => {
      expect(withRiskData({ 'existing.key': 'value' }, { 'riskdata.basket.item1.sku': 'sku' })).toEqual({
        additionalData: { 'existing.key': 'value', 'riskdata.basket.item1.sku': 'sku' },
      });
    });

    test('it should not set additional data when there is no risk data', () => {
      expect(withRiskData({ 'existing.key': 'value' }, {})).toEqual({});
    });
  });
});
