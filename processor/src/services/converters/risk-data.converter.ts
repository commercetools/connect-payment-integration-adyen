import { Cart, CurrencyConverters, LocalizedString } from '@commercetools/connect-payments-sdk';
import { getConfig } from '../../config/config';
import { CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../../constants/currencies';
import { mapCoCoCustomLineItemToAdyenLineItem, mapCoCoLineItemToAdyenLineItem } from './helper.converter';

/**
 * Cart reference expansions needed to resolve the name, code and value of every discount applied to the cart.
 */
export const RISK_DATA_CART_EXPANSIONS = [
  'discountCodes[*].discountCode',
  'lineItems[*].price.discounted.discount',
  'lineItems[*].discountedPricePerQuantity[*].discountedPrice.includedDiscounts[*].discount',
  'customLineItems[*].discountedPricePerQuantity[*].discountedPrice.includedDiscounts[*].discount',
  'discountOnTotalPrice.includedDiscounts[*].discount',
  'shippingInfo.discountedPrice.includedDiscounts[*].discount',
  'shipping[*].shippingInfo.discountedPrice.includedDiscounts[*].discount',
];

export type AdyenRiskData = Record<string, string>;

type DiscountReference = {
  typeId: string;
  id: string;
  obj?: unknown;
};

type ExpandedDiscount = {
  name?: LocalizedString;
  value?: { type: string; permyriad?: number };
};

type ExpandedDiscountCode = {
  code: string;
  cartDiscounts: { id: string }[];
};

type DiscountPortion = {
  discount: DiscountReference;
  discountedAmount: { centAmount: number };
};

type Promotion = {
  discount: DiscountReference;
  centAmount: number;
};

type CartForRiskData = Pick<
  Cart,
  | 'locale'
  | 'lineItems'
  | 'customLineItems'
  | 'discountCodes'
  | 'discountOnTotalPrice'
  | 'shippingInfo'
  | 'shipping'
  | 'directDiscounts'
  | 'totalPrice'
>;

/**
 * Returns the cart expansions to request when the cart is fetched to build a payment request.
 *
 * @returns The risk data expansions when ADYEN_RISK_DATA_ENABLED is enabled, otherwise an empty list.
 */
export const getRiskDataCartExpansions = (): string[] => {
  return getConfig().adyenRiskDataEnabled ? RISK_DATA_CART_EXPANSIONS : [];
};

/**
 * Returns the `expand` option to pass to `getCart` so the risk data can resolve discount names and codes.
 *
 * @returns An object with the risk data expansions when ADYEN_RISK_DATA_ENABLED is enabled, otherwise an empty object.
 */
export const withRiskDataExpansions = (): { expand?: string[] } => {
  const expand = getRiskDataCartExpansions();
  return expand.length > 0 ? { expand } : {};
};

/**
 * Builds the Adyen `additionalData.riskdata.*` entries from the cart: one basket entry per line item and
 * custom line item, and one promotion entry per discount that reduced the cart total.
 * Fields without a value are omitted. Names and codes are only resolved when the cart was fetched
 * with {@link RISK_DATA_CART_EXPANSIONS}.
 *
 * @param cart - The cart being paid.
 * @returns The risk data entries, or an empty object when ADYEN_RISK_DATA_ENABLED is disabled.
 */
export const mapCoCoCartToAdyenRiskData = (cart: CartForRiskData): AdyenRiskData => {
  if (!getConfig().adyenRiskDataEnabled) {
    return {};
  }

  return {
    ...mapBasketItems(cart),
    ...mapPromotions(cart),
  };
};

/**
 * Adds the risk data to the additional data of an Adyen request, keeping any additional data already present.
 *
 * @param additionalData - The additional data already set on the request, if any.
 * @param riskData - The risk data entries to add.
 * @returns A partial request with the merged `additionalData`, or an empty object when there is nothing to send.
 */
export const withRiskData = (
  additionalData: Record<string, string> | undefined,
  riskData: AdyenRiskData,
): { additionalData?: Record<string, string> } => {
  if (Object.keys(riskData).length === 0) {
    return {};
  }

  return { additionalData: { ...additionalData, ...riskData } };
};

/**
 * Maps the line items and custom line items of the cart to `riskdata.basket.item<N>.*` entries.
 *
 * @param cart - The cart being paid.
 * @returns The basket entries, numbered from 1.
 */
const mapBasketItems = (cart: CartForRiskData): AdyenRiskData => {
  const lineItems = cart.lineItems.map((lineItem) => ({
    itemID: lineItem.productId,
    sku: lineItem.variant.sku,
    productTitle: getLocalizedValue(lineItem.name, cart.locale),
    quantity: lineItem.quantity,
    amountPerItem: mapCoCoLineItemToAdyenLineItem(lineItem).amountIncludingTax,
    currency: lineItem.totalPrice.currencyCode,
  }));

  const customLineItems = cart.customLineItems.map((customLineItem) => ({
    itemID: customLineItem.id,
    sku: undefined,
    productTitle: getLocalizedValue(customLineItem.name, cart.locale),
    quantity: customLineItem.quantity,
    amountPerItem: mapCoCoCustomLineItemToAdyenLineItem(customLineItem).amountIncludingTax,
    currency: customLineItem.totalPrice.currencyCode,
  }));

  return [...lineItems, ...customLineItems].reduce<AdyenRiskData>((riskData, item, index) => {
    return {
      ...riskData,
      ...toRiskDataEntries(`riskdata.basket.item${index + 1}`, item),
    };
  }, {});
};

/**
 * Maps every discount that reduced the cart total to `riskdata.promotions.promotion<N>.*` entries.
 * Product discounts, cart discounts and direct discounts are aggregated per discount over line items,
 * custom line items, the total price and shipping.
 *
 * @param cart - The cart being paid.
 * @returns The promotion entries, numbered from 1.
 */
const mapPromotions = (cart: CartForRiskData): AdyenRiskData => {
  const currencyCode = cart.totalPrice.currencyCode;

  return collectPromotions(cart)
    .filter((promotion) => promotion.centAmount > 0)
    .reduce<AdyenRiskData>((riskData, promotion, index) => {
      return {
        ...riskData,
        ...toRiskDataEntries(`riskdata.promotions.promotion${index + 1}`, {
          promotionCode: getPromotionCode(promotion.discount, cart),
          promotionName: getPromotionName(promotion.discount, cart.locale),
          promotionDiscountAmount: CurrencyConverters.convertWithMapping({
            mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
            amount: promotion.centAmount,
            currencyCode,
          }),
          promotionDiscountCurrency: currencyCode,
          promotionDiscountPercentage: getPromotionPercentage(promotion.discount, cart),
        }),
      };
    }, {});
};

/**
 * Collects the total discounted amount per discount, in the order the discounts first appear in the cart.
 *
 * @param cart - The cart being paid.
 * @returns One entry per discount with its aggregated discounted amount in cents.
 */
const collectPromotions = (cart: CartForRiskData): Promotion[] => {
  const promotions = new Map<string, Promotion>();

  const addAmount = (discount: DiscountReference, centAmount: number) => {
    const key = `${discount.typeId}:${discount.id}`;
    const promotion = promotions.get(key) ?? { discount, centAmount: 0 };
    promotions.set(key, { discount: promotion.discount, centAmount: promotion.centAmount + centAmount });
  };

  const addPortions = (portions: DiscountPortion[] | undefined, quantity = 1) => {
    portions?.forEach((portion) => addAmount(portion.discount, portion.discountedAmount.centAmount * quantity));
  };

  cart.lineItems.forEach((lineItem) => {
    const productDiscount = lineItem.price.discounted;
    if (productDiscount) {
      addAmount(
        productDiscount.discount,
        (lineItem.price.value.centAmount - productDiscount.value.centAmount) * lineItem.quantity,
      );
    }

    lineItem.discountedPricePerQuantity.forEach((portion) =>
      addPortions(portion.discountedPrice.includedDiscounts, portion.quantity),
    );
  });

  cart.customLineItems.forEach((customLineItem) =>
    customLineItem.discountedPricePerQuantity.forEach((portion) =>
      addPortions(portion.discountedPrice.includedDiscounts, portion.quantity),
    ),
  );

  addPortions(cart.discountOnTotalPrice?.includedDiscounts);
  addPortions(cart.shippingInfo?.discountedPrice?.includedDiscounts);
  cart.shipping?.forEach((shipping) => addPortions(shipping.shippingInfo.discountedPrice?.includedDiscounts));

  return [...promotions.values()];
};

/**
 * Resolves the code the customer entered for a cart discount that requires a discount code.
 *
 * @param discount - The discount reference.
 * @param cart - The cart being paid.
 * @returns The discount code, or undefined when the discount is not linked to an expanded discount code.
 */
const getPromotionCode = (discount: DiscountReference, cart: CartForRiskData): string | undefined => {
  if (discount.typeId !== 'cart-discount') {
    return undefined;
  }

  const discountCode = cart.discountCodes
    .map((discountCodeInfo) => discountCodeInfo.discountCode.obj as ExpandedDiscountCode | undefined)
    .find((code) => code?.cartDiscounts.some((cartDiscount) => cartDiscount.id === discount.id));

  return discountCode?.code;
};

/**
 * Resolves the name of a product discount or cart discount in the cart locale.
 *
 * @param discount - The discount reference.
 * @param locale - The cart locale, if any.
 * @returns The discount name, or undefined when the reference is not expanded or has no name.
 */
const getPromotionName = (discount: DiscountReference, locale?: string): string | undefined => {
  if (discount.typeId !== 'cart-discount' && discount.typeId !== 'product-discount') {
    return undefined;
  }

  return getLocalizedValue((discount.obj as ExpandedDiscount | undefined)?.name, locale);
};

/**
 * Resolves the percentage of a relative discount, for example 30 for a 30% discount.
 *
 * @param discount - The discount reference.
 * @param cart - The cart being paid, used to resolve direct discounts.
 * @returns The percentage, or undefined when the discount is not relative or its value cannot be resolved.
 */
const getPromotionPercentage = (discount: DiscountReference, cart: CartForRiskData): number | undefined => {
  const value =
    discount.typeId === 'direct-discount'
      ? cart.directDiscounts?.find((directDiscount) => directDiscount.id === discount.id)?.value
      : (discount.obj as ExpandedDiscount | undefined)?.value;

  return value?.type === 'relative' && value.permyriad !== undefined ? value.permyriad / 100 : undefined;
};

/**
 * Returns the value of a localized string in the given locale, falling back to the first non-empty value.
 *
 * @param localizedString - The localized string.
 * @param locale - The preferred locale, if any.
 * @returns The localized value, or undefined when every value is empty.
 */
const getLocalizedValue = (localizedString: LocalizedString | undefined, locale?: string): string | undefined => {
  if (!localizedString) {
    return undefined;
  }

  const preferredValue = locale ? localizedString[locale] : undefined;
  return preferredValue || Object.values(localizedString).find((value) => !!value);
};

/**
 * Converts the defined fields of an object to flat risk data entries under the given prefix.
 *
 * @param prefix - The risk data key prefix, for example `riskdata.basket.item1`.
 * @param fields - The fields to convert. Undefined and empty values are skipped.
 * @returns The flat risk data entries with string values.
 */
const toRiskDataEntries = (prefix: string, fields: Record<string, string | number | undefined>): AdyenRiskData => {
  return Object.entries(fields).reduce<AdyenRiskData>((riskData, [field, value]) => {
    if (value === undefined || value === '') {
      return riskData;
    }

    return { ...riskData, [`${prefix}.${field}`]: String(value) };
  }, {});
};
