import { describe, test, expect, vi, afterEach } from 'vitest';
import { Cart, CommercetoolsClient } from '@commercetools/connect-payments-sdk';
import * as Config from '../../../src/config/config';
import {
  RISK_DATA_DISCOUNTS_QUERY,
  RiskDataConverter,
  withRiskData,
} from '../../../src/services/converters/risk-data.converter';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';

const money = (centAmount: number) => ({
  type: 'centPrecision' as const,
  currencyCode: 'USD',
  centAmount,
  fractionDigits: 2,
});

const localized = (en: string) => [
  { locale: 'de', value: '' },
  { locale: 'en', value: en },
];

const discountsResponse = {
  data: {
    cartDiscounts: {
      results: [
        {
          id: 'cart-discount-code',
          nameAllLocales: localized('Ten percent off'),
          value: { type: 'relative', permyriad: 1000 },
        },
        { id: 'cart-discount-auto', nameAllLocales: localized('Five euro off'), value: { type: 'absolute' } },
      ],
    },
    discountCodes: {
      results: [{ id: 'discount-code-1', code: 'SUMMER10', cartDiscountRefs: [{ id: 'cart-discount-code' }] }],
    },
    productDiscounts: {
      results: [
        {
          id: 'product-discount-1',
          nameAllLocales: localized('Summer sale'),
          value: { type: 'relative', permyriad: 2000 },
        },
      ],
    },
  },
};

const buildClient = (execute: () => Promise<unknown>) => {
  const post = vi.fn().mockReturnValue({ execute });
  const client = { graphql: () => ({ post }) } as unknown as CommercetoolsClient;
  return { client, post };
};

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
            discount: { typeId: 'product-discount', id: 'product-discount-1' },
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
                  discount: { typeId: 'cart-discount', id: 'cart-discount-code' },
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
        discountCode: { typeId: 'discount-code', id: 'discount-code-1' },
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
      discountedAmount: money(500),
      includedDiscounts: [
        {
          discount: { typeId: 'cart-discount', id: 'cart-discount-auto' },
          discountedAmount: money(500),
        },
        {
          discount: { typeId: 'cart-discount', id: 'cart-discount-not-applied' },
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

  test('it should neither build risk data nor query commercetools when ADYEN_RISK_DATA_ENABLED is disabled', async () => {
    enableRiskData(false);
    const { client, post } = buildClient(async () => ({ body: discountsResponse }));

    const riskData = await new RiskDataConverter(client).convert(buildDiscountedCart());

    expect(riskData).toEqual({});
    expect(post).not.toHaveBeenCalled();
  });

  test('it should map the basket and every applied discount with a single query for the discount details', async () => {
    enableRiskData(true);
    const { client, post } = buildClient(async () => ({ body: discountsResponse }));

    const riskData = await new RiskDataConverter(client).convert(buildDiscountedCart());

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({
      body: {
        query: RISK_DATA_DISCOUNTS_QUERY,
        variables: {
          cartDiscountsWhere: 'id in ("cart-discount-code", "cart-discount-auto")',
          discountCodesWhere: 'id in ("discount-code-1")',
          productDiscountsWhere: 'id in ("product-discount-1")',
          withCartDiscounts: true,
          withDiscountCodes: true,
          withProductDiscounts: true,
        },
      },
    });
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

  test('it should fall back to the first non-empty name when the cart locale has no value', async () => {
    enableRiskData(true);
    const { client } = buildClient(async () => ({ body: discountsResponse }));

    const riskData = await new RiskDataConverter(client).convert({ ...buildDiscountedCart(), locale: 'de' });

    expect(riskData['riskdata.basket.item1.productTitle']).toBe('Rucksack');
    expect(riskData['riskdata.basket.item2.productTitle']).toBe('Gift wrapping');
    expect(riskData['riskdata.promotions.promotion4.promotionName']).toBe('Five euro off');
  });

  test('it should send the promotions without names, codes and fetched percentages when the query fails', async () => {
    enableRiskData(true);
    const { client } = buildClient(async () => {
      throw new Error('insufficient_scope');
    });

    const riskData = await new RiskDataConverter(client).convert(buildDiscountedCart());

    expect(riskData).toMatchObject({
      'riskdata.basket.item1.sku': 'variant-sku-1',
      'riskdata.promotions.promotion1.promotionDiscountAmount': '4000',
      'riskdata.promotions.promotion2.promotionDiscountAmount': '1600',
      'riskdata.promotions.promotion3.promotionDiscountPercentage': '5',
    });
    expect(riskData).not.toHaveProperty('riskdata.promotions.promotion1.promotionName');
    expect(riskData).not.toHaveProperty('riskdata.promotions.promotion2.promotionCode');
    expect(riskData).not.toHaveProperty('riskdata.promotions.promotion2.promotionDiscountPercentage');
  });

  test('it should only map the basket and not query commercetools when the cart has no discounts', async () => {
    enableRiskData(true);
    const { client, post } = buildClient(async () => ({ body: discountsResponse }));

    const riskData = await new RiskDataConverter(client).convert(mockGetCartResultShippingModeSimple());

    expect(post).not.toHaveBeenCalled();
    expect(Object.keys(riskData).some((key) => key.startsWith('riskdata.promotions'))).toBe(false);
    expect(riskData['riskdata.basket.item1.sku']).toBe('variant-sku-1');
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
