import { describe, test, expect, vi, afterEach } from 'vitest';
import { Cart, CommercetoolsDiscountService } from '@commercetools/connect-payments-sdk';
import * as Config from '../../../src/config/config';
import { RiskDataConverter, withRiskData } from '../../../src/services/converters/risk-data.converter';
import { mockGetCartResultShippingModeSimple } from '../../utils/mock-cart-data';

const money = (centAmount: number) => ({
  type: 'centPrecision' as const,
  currencyCode: 'USD',
  centAmount,
  fractionDigits: 2,
});

const localized = (en: string) => ({ de: '', en });

const cartDiscounts = [
  { id: 'cart-discount-code', name: localized('Ten percent off'), value: { type: 'relative', permyriad: 1000 } },
  { id: 'cart-discount-auto', name: localized('Five euro off'), value: { type: 'absolute', money: [] } },
];

const productDiscounts = [
  { id: 'product-discount-1', name: localized('Summer sale'), value: { type: 'relative', permyriad: 2000 } },
];

const discountCodes = [
  { id: 'discount-code-1', code: 'SUMMER10', cartDiscounts: [{ typeId: 'cart-discount', id: 'cart-discount-code' }] },
];

const buildDiscountService = () => {
  const discountService = {
    getCartDiscountsByIds: vi.fn().mockResolvedValue(cartDiscounts),
    getProductDiscountsByIds: vi.fn().mockResolvedValue(productDiscounts),
    getDiscountCodesByIds: vi.fn().mockResolvedValue(discountCodes),
  };

  return {
    discountService,
    converter: new RiskDataConverter(discountService as unknown as CommercetoolsDiscountService),
  };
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
    const { converter, discountService } = buildDiscountService();

    const riskData = await converter.convert(buildDiscountedCart());

    expect(riskData).toEqual({});
    expect(discountService.getCartDiscountsByIds).not.toHaveBeenCalled();
    expect(discountService.getProductDiscountsByIds).not.toHaveBeenCalled();
    expect(discountService.getDiscountCodesByIds).not.toHaveBeenCalled();
  });

  test('it should map the basket and every applied discount with the discount details', async () => {
    enableRiskData(true);
    const { converter, discountService } = buildDiscountService();

    const riskData = await converter.convert(buildDiscountedCart());

    expect(discountService.getCartDiscountsByIds).toHaveBeenCalledWith({
      ids: ['cart-discount-code', 'cart-discount-auto'],
    });
    expect(discountService.getProductDiscountsByIds).toHaveBeenCalledWith({ ids: ['product-discount-1'] });
    expect(discountService.getDiscountCodesByIds).toHaveBeenCalledWith({ ids: ['discount-code-1'] });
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

  test('it should only fetch the discount codes that match the cart', async () => {
    enableRiskData(true);
    const { converter, discountService } = buildDiscountService();
    const cart = buildDiscountedCart();

    const riskData = await converter.convert({
      ...cart,
      discountCodes: [
        { discountCode: { typeId: 'discount-code', id: 'discount-code-stale' }, state: 'DoesNotMatchCart' },
        ...cart.discountCodes,
      ],
    });

    expect(discountService.getDiscountCodesByIds).toHaveBeenCalledWith({ ids: ['discount-code-1'] });
    expect(riskData['riskdata.promotions.promotion2.promotionCode']).toBe('SUMMER10');
  });

  test('it should fall back to the first non-empty name when the cart locale has no value', async () => {
    enableRiskData(true);
    const { converter } = buildDiscountService();

    const riskData = await converter.convert({ ...buildDiscountedCart(), locale: 'de' });

    expect(riskData['riskdata.basket.item1.productTitle']).toBe('Rucksack');
    expect(riskData['riskdata.basket.item2.productTitle']).toBe('Gift wrapping');
    expect(riskData['riskdata.promotions.promotion4.promotionName']).toBe('Five euro off');
  });

  test('it should send the promotions without names, codes and fetched percentages when fetching the discounts fails', async () => {
    enableRiskData(true);
    const { converter, discountService } = buildDiscountService();
    discountService.getCartDiscountsByIds.mockRejectedValue(new Error('insufficient_scope'));

    const riskData = await converter.convert(buildDiscountedCart());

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
    const { converter, discountService } = buildDiscountService();

    const riskData = await converter.convert(mockGetCartResultShippingModeSimple());

    expect(discountService.getCartDiscountsByIds).not.toHaveBeenCalled();
    expect(discountService.getProductDiscountsByIds).not.toHaveBeenCalled();
    expect(discountService.getDiscountCodesByIds).not.toHaveBeenCalled();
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
