import { Cart, CommercetoolsClient, CurrencyConverters, LocalizedString } from '@commercetools/connect-payments-sdk';
import { getConfig } from '../../config/config';
import { CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../../constants/currencies';
import { log } from '../../libs/logger';
import { mapCoCoCustomLineItemToAdyenLineItem, mapCoCoLineItemToAdyenLineItem } from './helper.converter';

/**
 * Fetches, in a single request, the details of the discounts applied to a cart that the cart itself
 * does not carry: the name and value of cart and product discounts, and the code of discount codes.
 */
export const RISK_DATA_DISCOUNTS_QUERY = `query RiskDataDiscounts(
  $cartDiscountsWhere: String!
  $discountCodesWhere: String!
  $productDiscountsWhere: String!
  $withCartDiscounts: Boolean!
  $withDiscountCodes: Boolean!
  $withProductDiscounts: Boolean!
) {
  cartDiscounts(where: $cartDiscountsWhere, limit: 500) @include(if: $withCartDiscounts) {
    results {
      id
      nameAllLocales { locale value }
      value { type ... on RelativeDiscountValue { permyriad } }
    }
  }
  discountCodes(where: $discountCodesWhere, limit: 500) @include(if: $withDiscountCodes) {
    results {
      id
      code
      cartDiscountRefs { id }
    }
  }
  productDiscounts(where: $productDiscountsWhere, limit: 500) @include(if: $withProductDiscounts) {
    results {
      id
      nameAllLocales { locale value }
      value { type ... on RelativeDiscountValue { permyriad } }
    }
  }
}`;

export type AdyenRiskData = Record<string, string>;

type CartForRiskData = Pick<
  Cart,
  | 'id'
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

type DiscountReference = {
  typeId: string;
  id: string;
};

type DiscountPortion = {
  discount: DiscountReference;
  discountedAmount: { centAmount: number };
};

type Promotion = {
  discount: DiscountReference;
  centAmount: number;
};

type DiscountValue = {
  type: string;
  permyriad?: number;
};

type DiscountDetails = {
  name?: LocalizedString;
  value?: DiscountValue;
};

type FetchedDiscounts = {
  cartDiscounts: Map<string, DiscountDetails>;
  productDiscounts: Map<string, DiscountDetails>;
  codesByCartDiscountId: Map<string, string>;
};

type GraphQLDiscount = {
  id: string;
  nameAllLocales: { locale: string; value: string }[];
  value: DiscountValue;
};

type GraphQLDiscountCode = {
  id: string;
  code: string;
  cartDiscountRefs: { id: string }[];
};

type RiskDataDiscountsResponse = {
  data?: {
    cartDiscounts?: { results: GraphQLDiscount[] };
    discountCodes?: { results: GraphQLDiscountCode[] };
    productDiscounts?: { results: GraphQLDiscount[] };
  };
};

/**
 * Builds the Adyen `additionalData.riskdata.*` entries of a payment request from the cart.
 */
export class RiskDataConverter {
  private readonly ctClient: CommercetoolsClient;

  constructor(ctClient: CommercetoolsClient) {
    this.ctClient = ctClient;
  }

  /**
   * Builds one basket entry per line item and custom line item, and one promotion entry per discount
   * that reduced the cart total. Fields without a value are omitted.
   * The names, codes and percentages of the discounts are fetched in a single GraphQL request, only when
   * the cart has discounts. If that request fails, the promotions are sent without them.
   *
   * @param cart - The cart being paid.
   * @returns The risk data entries, or an empty object when ADYEN_RISK_DATA_ENABLED is disabled.
   */
  public async convert(cart: CartForRiskData): Promise<AdyenRiskData> {
    if (!getConfig().adyenRiskDataEnabled) {
      return {};
    }

    const promotions = collectPromotions(cart).filter((promotion) => promotion.centAmount > 0);
    const discounts = await this.fetchDiscounts(cart, promotions);

    return {
      ...mapBasketItems(cart),
      ...mapPromotions(cart, promotions, discounts),
    };
  }

  /**
   * Fetches the cart discounts, product discounts and discount codes referenced by the promotions.
   *
   * @param cart - The cart being paid.
   * @param promotions - The promotions applied to the cart.
   * @returns The fetched discount details, empty when there is nothing to fetch or the request fails.
   */
  private async fetchDiscounts(cart: CartForRiskData, promotions: Promotion[]): Promise<FetchedDiscounts> {
    const fetchedDiscounts: FetchedDiscounts = {
      cartDiscounts: new Map(),
      productDiscounts: new Map(),
      codesByCartDiscountId: new Map(),
    };

    const cartDiscountIds = getDiscountIds(promotions, 'cart-discount');
    const productDiscountIds = getDiscountIds(promotions, 'product-discount');
    const discountCodeIds = cartDiscountIds.length > 0 ? cart.discountCodes.map((code) => code.discountCode.id) : [];

    if (cartDiscountIds.length === 0 && productDiscountIds.length === 0) {
      return fetchedDiscounts;
    }

    try {
      const response = await this.ctClient
        .graphql()
        .post({
          body: {
            query: RISK_DATA_DISCOUNTS_QUERY,
            variables: {
              cartDiscountsWhere: buildIdPredicate(cartDiscountIds),
              discountCodesWhere: buildIdPredicate(discountCodeIds),
              productDiscountsWhere: buildIdPredicate(productDiscountIds),
              withCartDiscounts: cartDiscountIds.length > 0,
              withDiscountCodes: discountCodeIds.length > 0,
              withProductDiscounts: productDiscountIds.length > 0,
            },
          },
        })
        .execute();

      const data = (response.body as RiskDataDiscountsResponse).data;

      data?.cartDiscounts?.results.forEach((discount) =>
        fetchedDiscounts.cartDiscounts.set(discount.id, toDiscountDetails(discount)),
      );
      data?.productDiscounts?.results.forEach((discount) =>
        fetchedDiscounts.productDiscounts.set(discount.id, toDiscountDetails(discount)),
      );
      data?.discountCodes?.results.forEach((discountCode) =>
        discountCode.cartDiscountRefs.forEach((cartDiscount) =>
          fetchedDiscounts.codesByCartDiscountId.set(cartDiscount.id, discountCode.code),
        ),
      );
    } catch (error) {
      log.warn('Could not fetch the cart discounts for the Adyen risk data, sending promotions without names.', {
        cartId: cart.id,
        error,
      });
    }

    return fetchedDiscounts;
  }
}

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
 * Maps the promotions to `riskdata.promotions.promotion<N>.*` entries.
 *
 * @param cart - The cart being paid.
 * @param promotions - The promotions applied to the cart, with their aggregated amount.
 * @param discounts - The fetched details of the discounts.
 * @returns The promotion entries, numbered from 1.
 */
const mapPromotions = (cart: CartForRiskData, promotions: Promotion[], discounts: FetchedDiscounts): AdyenRiskData => {
  const currencyCode = cart.totalPrice.currencyCode;

  return promotions.reduce<AdyenRiskData>((riskData, promotion, index) => {
    const details = getDiscountDetails(promotion.discount, cart, discounts);

    return {
      ...riskData,
      ...toRiskDataEntries(`riskdata.promotions.promotion${index + 1}`, {
        promotionCode:
          promotion.discount.typeId === 'cart-discount'
            ? discounts.codesByCartDiscountId.get(promotion.discount.id)
            : undefined,
        promotionName: getLocalizedValue(details?.name, cart.locale),
        promotionDiscountAmount: CurrencyConverters.convertWithMapping({
          mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
          amount: promotion.centAmount,
          currencyCode,
        }),
        promotionDiscountCurrency: currencyCode,
        promotionDiscountPercentage:
          details?.value?.type === 'relative' && details.value.permyriad !== undefined
            ? details.value.permyriad / 100
            : undefined,
      }),
    };
  }, {});
};

/**
 * Collects the total discounted amount per discount over line items, custom line items, the total price and
 * shipping, in the order the discounts first appear in the cart. Product discounts, cart discounts and direct
 * discounts are all included, whether they apply to items or to the whole cart.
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
 * Returns the name and value of a discount: from the fetched discounts for cart and product discounts,
 * and from the cart for direct discounts, which have no name.
 *
 * @param discount - The discount reference.
 * @param cart - The cart being paid.
 * @param discounts - The fetched details of the discounts.
 * @returns The discount details, or undefined when they are not available.
 */
const getDiscountDetails = (
  discount: DiscountReference,
  cart: CartForRiskData,
  discounts: FetchedDiscounts,
): DiscountDetails | undefined => {
  switch (discount.typeId) {
    case 'cart-discount':
      return discounts.cartDiscounts.get(discount.id);
    case 'product-discount':
      return discounts.productDiscounts.get(discount.id);
    case 'direct-discount':
      return { value: cart.directDiscounts?.find((directDiscount) => directDiscount.id === discount.id)?.value };
    default:
      return undefined;
  }
};

/**
 * Returns the IDs of the promotions that reference the given discount type.
 *
 * @param promotions - The promotions applied to the cart, one per discount.
 * @param typeId - The discount reference type, for example `cart-discount`.
 * @returns The discount IDs.
 */
const getDiscountIds = (promotions: Promotion[], typeId: string): string[] => {
  return promotions
    .filter((promotion) => promotion.discount.typeId === typeId)
    .map((promotion) => promotion.discount.id);
};

/**
 * Builds a query predicate that matches the given IDs.
 *
 * @param ids - The resource IDs.
 * @returns The predicate, or a predicate that matches nothing when there are no IDs.
 */
const buildIdPredicate = (ids: string[]): string => {
  return ids.length > 0 ? `id in (${ids.map((id) => JSON.stringify(id)).join(', ')})` : 'id = ""';
};

/**
 * Converts a discount returned by GraphQL to its name and value.
 *
 * @param discount - The GraphQL discount.
 * @returns The discount details with the name as a localized string.
 */
const toDiscountDetails = (discount: GraphQLDiscount): DiscountDetails => {
  return {
    name: Object.fromEntries(discount.nameAllLocales.map((name) => [name.locale, name.value])),
    value: discount.value,
  };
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
