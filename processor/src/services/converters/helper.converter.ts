import { Address } from '@adyen/api-library/lib/src/typings/checkout/address';
import { LineItem } from '@adyen/api-library/lib/src/typings/checkout/lineItem';
import {
  Cart,
  LineItem as CoCoLineItem,
  CustomLineItem,
  Address as CartAddress,
  Order,
  NormalizedShipping,
  CurrencyConverters,
  TaxRateConverter,
} from '@commercetools/connect-payments-sdk';
import {
  getAllowedPaymentMethodsFromContext,
  getCheckoutTransactionItemIdFromContext,
  getCtSessionIdFromContext,
  getProcessorUrlFromContext,
} from '../../libs/fastify/context/context';
import { paymentSDK } from '../../payment-sdk';
import { CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../../constants/currencies';
import { GenericIssuerPaymentMethodDetails } from '@adyen/api-library/lib/src/typings/checkout/genericIssuerPaymentMethodDetails';
import { ApplicationInfo } from '@adyen/api-library/lib/src/typings/applicationInfo';
import { config } from '../../config/config';
import { GIFT_CARD_BRANDS, SUPPORTED_ADYEN_PAYMENT_METHOD_TYPES } from '../../config/payment-method.config';
import { getStoredPaymentMethodsConfig } from '../../config/stored-payment-methods.config';
import { log } from '../../libs/logger';

/**
 * These payment methods require product line item discounts to be send seperately as a new (negative value) line item
 */
export const PAYMENT_METHODS_REQUIRE_SEPERATE_DISCOUNT = ['afterpaytouch', 'clearpay'];

export const mapCoCoLineItemToAdyenLineItem = (lineItem: CoCoLineItem): LineItem => {
  return {
    id: lineItem.variant.sku,
    description: Object.values(lineItem.name)[0], //TODO: get proper locale
    quantity: lineItem.quantity,
    amountExcludingTax: getItemAmount(getAmountExcludingTax(lineItem), lineItem.quantity),
    amountIncludingTax: getItemAmount(getAmountIncludingTax(lineItem), lineItem.quantity),
    taxAmount: getItemAmount(getTaxAmount(lineItem), lineItem.quantity),
    taxPercentage: TaxRateConverter.convertCoCoTaxPercentage(lineItem.taxRate?.amount),
  };
};

export const mapCoCoCustomLineItemToAdyenLineItem = (customLineItem: CustomLineItem): LineItem => {
  return {
    id: customLineItem.id,
    description: Object.values(customLineItem.name)[0], //TODO: get proper locale
    quantity: customLineItem.quantity,
    amountExcludingTax: getItemAmount(getAmountExcludingTax(customLineItem), customLineItem.quantity),
    amountIncludingTax: getItemAmount(getAmountIncludingTax(customLineItem), customLineItem.quantity),
    taxAmount: getItemAmount(getTaxAmount(customLineItem), customLineItem.quantity),
    taxPercentage: TaxRateConverter.convertCoCoTaxPercentage(customLineItem.taxRate?.amount),
  };
};

const mapOverAmountsOfLineItemToSingleQuantityPricing = (lineItem: CoCoLineItem | CustomLineItem) => {
  const amountExcludingTaxForOneQuantity = getItemAmount(getAmountExcludingTax(lineItem), lineItem.quantity);
  const amountIncludingTaxForOneQuantity = getItemAmount(getAmountIncludingTax(lineItem), lineItem.quantity);
  const taxAmountForOneQuantity = getItemAmount(getTaxAmount(lineItem), lineItem.quantity);

  const isLineItem = 'price' in lineItem;

  const productPriceWithoutProductDiscounts = isLineItem ? lineItem.price.value.centAmount : lineItem.money.centAmount;

  const discountedAmountForOneQuantity = productPriceWithoutProductDiscounts - amountIncludingTaxForOneQuantity;
  const hasLineItemBeenDiscounted = discountedAmountForOneQuantity !== 0;

  return {
    amountExcludingTaxForOneQuantity,
    amountIncludingTaxForOneQuantity,
    taxAmountForOneQuantity,
    discountedAmountForOneQuantity,
    hasLineItemBeenDiscounted,
  };
};

const mapCoCoLineItemToAdyenLineItemSeperateProductDiscounts = (
  lineItem: CoCoLineItem | CustomLineItem,
): LineItem[] => {
  const lineItems: LineItem[] = [];

  const amounts = mapOverAmountsOfLineItemToSingleQuantityPricing(lineItem);

  const isLineItem = 'price' in lineItem;
  const id = isLineItem ? lineItem.variant.sku : lineItem.id;

  const lineItemMapped = {
    id: id,
    description: Object.values(lineItem.name)[0], //TODO: get proper locale
    quantity: lineItem.quantity,
    amountExcludingTax: amounts.amountExcludingTaxForOneQuantity + amounts.discountedAmountForOneQuantity,
    amountIncludingTax: amounts.amountIncludingTaxForOneQuantity + amounts.discountedAmountForOneQuantity,
    taxAmount: amounts.taxAmountForOneQuantity,
    taxPercentage: TaxRateConverter.convertCoCoTaxPercentage(lineItem.taxRate?.amount),
  };

  lineItems.push(lineItemMapped);

  if (amounts.hasLineItemBeenDiscounted) {
    const discountedLineItem: LineItem = {
      id: `${id}-discount`,
      description: `${Object.values(lineItem.name)[0]} discount`, //TODO: get proper locale
      quantity: lineItem.quantity,
      amountIncludingTax: -amounts.discountedAmountForOneQuantity,
    };

    lineItems.push(discountedLineItem);
  }

  return lineItems;
};

export const mapCoCoShippingInfoToAdyenLineItem = (normalizedShippings: NormalizedShipping[]): LineItem[] => {
  return normalizedShippings.map((shipping) => {
    let amountExcludingTaxValue = 0;
    let amountIncludingTaxValue = 0;

    if (shipping.shippingInfo.taxedPrice) {
      amountExcludingTaxValue = CurrencyConverters.convertWithMapping({
        mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
        amount: shipping.shippingInfo.taxedPrice.totalNet.centAmount,
        currencyCode: shipping.shippingInfo.taxedPrice.totalNet.currencyCode,
      });

      amountIncludingTaxValue = CurrencyConverters.convertWithMapping({
        mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
        amount: shipping.shippingInfo.taxedPrice.totalGross.centAmount,
        currencyCode: shipping.shippingInfo.taxedPrice.totalGross.currencyCode,
      });
    }

    let taxAmountValue = 0;

    if (shipping.shippingInfo.taxedPrice?.totalTax?.centAmount) {
      taxAmountValue = CurrencyConverters.convertWithMapping({
        mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
        amount: shipping.shippingInfo.taxedPrice.totalTax.centAmount,
        currencyCode: shipping.shippingInfo.taxedPrice.totalTax.currencyCode,
      });
    }

    return {
      description: `Shipping - ${shipping.shippingInfo.shippingMethodName}`,
      quantity: 1,
      amountExcludingTax: amountExcludingTaxValue,
      amountIncludingTax: amountIncludingTaxValue,
      taxAmount: taxAmountValue,
      taxPercentage: TaxRateConverter.convertCoCoTaxPercentage(shipping.shippingInfo.taxRate?.amount),
    };
  });
};

export const mapCoCoDiscountOnTotalPriceToAdyenLineItem = (
  cart: Required<Pick<Cart, 'discountOnTotalPrice'>>,
): LineItem => {
  let amountExcludingTaxValue = 0;
  let amountIncludingTaxValue = 0;

  if (cart.discountOnTotalPrice.discountedNetAmount) {
    amountExcludingTaxValue = CurrencyConverters.convertWithMapping({
      mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
      amount: cart.discountOnTotalPrice.discountedNetAmount.centAmount,
      currencyCode: cart.discountOnTotalPrice.discountedNetAmount.currencyCode,
    });
  }

  if (cart.discountOnTotalPrice.discountedGrossAmount) {
    amountIncludingTaxValue = CurrencyConverters.convertWithMapping({
      mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
      amount: cart.discountOnTotalPrice.discountedGrossAmount.centAmount,
      currencyCode: cart.discountOnTotalPrice.discountedGrossAmount.currencyCode,
    });
  }

  const taxAmountValue = amountIncludingTaxValue - amountExcludingTaxValue;

  return {
    description: 'Discount',
    quantity: 1,
    amountExcludingTax: -amountExcludingTaxValue,
    amountIncludingTax: -amountIncludingTaxValue,
    taxAmount: -taxAmountValue,
  };
};

/**
 * Maps over a CoCo order items (like lineItems, discounts, shipping, etc) over to the Adyen line items.
 *
 * Mapping logic is mainly based upon the Adyen `adyen-commercetools` connector.
 *
 * @param cart The CoCo order to map over
 * @returns List of lineitems to be send to Adyen
 */
export const mapCoCoOrderItemsToAdyenLineItems = (
  order: Pick<
    Order,
    | 'lineItems'
    | 'customLineItems'
    | 'shippingMode'
    | 'shippingAddress'
    | 'shippingInfo'
    | 'shipping'
    | 'discountOnTotalPrice'
  >,
  paymentMethod?: string,
): LineItem[] => {
  // CoCo model between these attributes is shared between a Cart and Order hence we can re-use the existing mapping logic.
  return mapCoCoCartItemsToAdyenLineItems(order, paymentMethod);
};

/**
 * Maps over a CoCo cart items (like lineItems, discounts, shipping, etc) over to the Adyen line items.
 *
 * Mapping logic is mainly based upon the Adyen `adyen-commercetools` connector.
 *
 * @param cart The CoCo cart to map over
 * @returns List of lineitems to be send to Adyen
 */
export const mapCoCoCartItemsToAdyenLineItems = (
  cart: Pick<
    Cart,
    | 'lineItems'
    | 'customLineItems'
    | 'shippingMode'
    | 'shippingAddress'
    | 'shippingInfo'
    | 'shipping'
    | 'discountOnTotalPrice'
  >,
  paymentMethod?: string,
): LineItem[] => {
  const seperateProductDiscounts = paymentMethod && PAYMENT_METHODS_REQUIRE_SEPERATE_DISCOUNT.includes(paymentMethod);

  const adyenLineItems: LineItem[] = [];

  for (const lineItem of cart.lineItems) {
    if (seperateProductDiscounts) {
      adyenLineItems.push(...mapCoCoLineItemToAdyenLineItemSeperateProductDiscounts(lineItem));
    } else {
      adyenLineItems.push(mapCoCoLineItemToAdyenLineItem(lineItem));
    }
  }

  for (const customLineItem of cart.customLineItems) {
    if (seperateProductDiscounts) {
      adyenLineItems.push(...mapCoCoLineItemToAdyenLineItemSeperateProductDiscounts(customLineItem));
    } else {
      adyenLineItems.push(mapCoCoCustomLineItemToAdyenLineItem(customLineItem));
    }
  }

  adyenLineItems.push(...mapCoCoShippingInfoToAdyenLineItem(paymentSDK.ctCartService.getNormalizedShipping({ cart })));

  if (cart.discountOnTotalPrice) {
    adyenLineItems.push(
      mapCoCoDiscountOnTotalPriceToAdyenLineItem({ discountOnTotalPrice: cart.discountOnTotalPrice }),
    );
  }

  return adyenLineItems;
};

/**
 * Description of the line item that represents the part of the cart covered by other payments.
 */
export const OTHER_PAYMENTS_LINE_ITEM_DESCRIPTION = 'Paid with other payment methods';

/**
 * Aligns the Adyen line items with the amount of a single payment.
 *
 * The line items always describe the whole cart, but a payment can cover only part of it when
 * the cart is split across several payments (for example a gift card plus Klarna). Payment
 * methods such as Klarna compute the order amount from the line items, so when their total
 * exceeds the payment amount, a negative line item for the difference is appended.
 *
 * @param lineItems The Adyen line items that describe the whole cart
 * @param amount The amount of the payment the line items are sent with
 * @returns The line items whose total matches the payment amount
 */
export const alignAdyenLineItemsWithPaymentAmount = (
  lineItems: LineItem[],
  amount: { centAmount: number; currencyCode: string },
): LineItem[] => {
  const paymentAmountValue = CurrencyConverters.convertWithMapping({
    mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
    amount: amount.centAmount,
    currencyCode: amount.currencyCode,
  });

  const lineItemsTotalValue = lineItems.reduce(
    (total, lineItem) => total + (lineItem.amountIncludingTax ?? 0) * (lineItem.quantity ?? 1),
    0,
  );

  const coveredByOtherPaymentsValue = lineItemsTotalValue - paymentAmountValue;
  if (coveredByOtherPaymentsValue <= 0) {
    return lineItems;
  }

  return [
    ...lineItems,
    {
      description: OTHER_PAYMENTS_LINE_ITEM_DESCRIPTION,
      quantity: 1,
      amountExcludingTax: -coveredByOtherPaymentsValue,
      amountIncludingTax: -coveredByOtherPaymentsValue,
      taxAmount: 0,
      taxPercentage: 0,
    },
  ];
};

export const populateCartAddress = (address?: CartAddress): Address => {
  return {
    country: address?.country || '',
    city: address?.city || '',
    street: address?.streetName || '',
    houseNumberOrName: address?.streetNumber || '',
    stateOrProvince: address?.region || address?.state || undefined,
    postalCode: address?.postalCode || '',
  };
};

export const convertAllowedPaymentMethodsToAdyenFormat = (): string[] => {
  const allowedPaymentMethods: string[] = getAllowedPaymentMethodsFromContext();
  const adyenAllowedPaymentMethods: string[] = [];
  allowedPaymentMethods.forEach((paymentMethod) => {
    adyenAllowedPaymentMethods.push(convertPaymentMethodToAdyenFormat(paymentMethod));
  });

  return adyenAllowedPaymentMethods;
};

const PAYMENT_METHOD_TO_ADYEN_MAPPING: Record<string, string> = {
  afterpay: 'afterpaytouch',
  bancontactcard: 'bcmc',
  bancontactmobile: 'bcmc_mobile',
  card: 'scheme',
  klarna_billie: 'klarna_b2b',
  klarna_pay_later: 'klarna',
  klarna_pay_now: 'klarna_paynow',
  klarna_pay_overtime: 'klarna_account',
  przelewy24: GenericIssuerPaymentMethodDetails.TypeEnum.OnlineBankingPl,
  fpx: 'molpay_ebanking_fpx_MY',
  wechatpay: 'wechatpayQR',
  jcs: 'econtext_stores',
};

const ADYEN_TO_PAYMENT_METHOD_MAPPING: Record<string, string> = Object.entries(PAYMENT_METHOD_TO_ADYEN_MAPPING).reduce(
  (acc, [key, value]) => {
    acc[value] = key;
    return acc;
  },
  {} as Record<string, string>,
);

export const convertPaymentMethodToAdyenFormat = (paymentMethod: string): string => {
  return PAYMENT_METHOD_TO_ADYEN_MAPPING[paymentMethod] ?? paymentMethod;
};

export const convertPaymentMethodFromAdyenFormat = (paymentMethod: string): string => {
  return ADYEN_TO_PAYMENT_METHOD_MAPPING[paymentMethod] ?? paymentMethod;
};

export const buildReturnUrl = (paymentReference: string): string => {
  const url = new URL('/payments/details', getProcessorUrlFromContext());
  url.searchParams.append('paymentReference', paymentReference);
  url.searchParams.append('ctsid', getCtSessionIdFromContext());
  return url.toString();
};

export const populateApplicationInfo = (): ApplicationInfo => {
  return {
    externalPlatform: {
      name: 'commercetools-connect',
      integrator: 'commercetools',
    },
    merchantApplication: {
      name: 'adyen-commercetools',
    },
  };
};

/**
 * Get the shopper statement and applies rules defined in the Adyen documentation.
 * https://docs.adyen.com/api-explorer/Checkout/71/post/payments#request-shopperStatement
 *
 * @returns The shopper statement
 */
export const getShopperStatement = (): string | undefined => {
  // Allowed characters: a-z, A-Z, 0-9, spaces, and special characters . , ' _ - ? + * /.
  const allowedCharacters = /[^a-zA-Z0-9 .,'_\-?+*/]/g;

  const shopperStatement = config.adyenShopperStatement?.trim();
  if (!shopperStatement) {
    return undefined;
  }

  const filteredShopperStatement = shopperStatement.replace(allowedCharacters, '');

  return filteredShopperStatement || undefined;
};

const getItemAmount = (totalAmount: number, quantity: number): number => {
  return parseFloat((totalAmount / quantity).toFixed(0));
};

const getAmountIncludingTax = (lineItem: CoCoLineItem | CustomLineItem): number => {
  const centAmount = lineItem.taxedPrice ? lineItem.taxedPrice.totalGross.centAmount : lineItem.totalPrice.centAmount;
  const currencyCode = lineItem.taxedPrice
    ? lineItem.taxedPrice.totalGross.currencyCode
    : lineItem.totalPrice.currencyCode;

  return CurrencyConverters.convertWithMapping({
    mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
    amount: centAmount,
    currencyCode,
  });
};

const getAmountExcludingTax = (lineItem: CoCoLineItem | CustomLineItem): number => {
  const centAmount = lineItem.taxedPrice ? lineItem.taxedPrice.totalNet.centAmount : lineItem.totalPrice.centAmount;
  const currencyCode = lineItem.taxedPrice
    ? lineItem.taxedPrice.totalNet.currencyCode
    : lineItem.totalPrice.currencyCode;

  return CurrencyConverters.convertWithMapping({
    mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
    amount: centAmount,
    currencyCode,
  });
};

const getTaxAmount = (lineItem: CoCoLineItem | CustomLineItem): number => {
  if (!lineItem.taxedPrice || !lineItem.taxedPrice.totalTax) {
    return 0;
  }

  return CurrencyConverters.convertWithMapping({
    mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
    amount: lineItem.taxedPrice.totalTax.centAmount,
    currencyCode: lineItem.taxedPrice.totalTax.currencyCode,
  });
};

const CT_CARD_BRAND_TO_ADYEN_MAPPING: Record<string, string> = {
  Amex: 'amex',
  Bancontact: 'bcmc',
  CartesBancaires: 'cartebancaire',
  Diners: 'diners',
  Discover: 'discover',
  Jcb: 'jcb',
  Maestro: 'maestro',
  Mastercard: 'mc',
  UnionPay: 'cup',
  Visa: 'visa',
};

const ADYEN_CARD_BRAND_TO_CT_MAPPING: Record<string, string> = Object.entries(CT_CARD_BRAND_TO_ADYEN_MAPPING).reduce(
  (acc, [key, value]) => {
    acc[value] = key;
    return acc;
  },
  {} as Record<string, string>,
);

/**
 * Converts CT brand to the Adyen style. Will return "Unknown" if the brand mapping is not in place or a undefined value is provided.
 */
export const convertCTCardBrandToAdyenFormat = (brand?: string): string => {
  if (!brand) {
    return 'Unknown';
  }

  return CT_CARD_BRAND_TO_ADYEN_MAPPING[brand] ?? 'Unknown';
};

/**
 * Converts Adyen brand to the CT style. Will return "Unknown" if the brand mapping is not in place or a undefined value is provided.
 */
export const convertAdyenCardBrandToCTFormat = (brand?: string): string => {
  if (!brand) {
    return 'Unknown';
  }

  return ADYEN_CARD_BRAND_TO_CT_MAPPING[brand] ?? 'Unknown';
};

type CollapsedTypeBrandPattern = {
  suffix: string;
  // True when the suffix wraps a real card brand that should be revealed once stripped, e.g.
  // "visa" from "visa_googlepay". False when the brand *is* the method's own identity with no
  // separate underlying card brand to reveal, e.g. Bancontact's "bcmc".
  revealsUnderlyingCardBrand: boolean;
};

// Adyen tokenizes some payment methods as a generic "scheme" token, encoding the original payment
// method type in the brand string instead of a distinct `type`. Depending on the merchant account,
// Adyen also reports wallet payments in notifications with these brand variants (e.g.
// "visa_googlepay") instead of the plain card brand.
const COLLAPSED_TYPE_BRAND_PATTERNS: Record<string, CollapsedTypeBrandPattern> = {
  googlepay: { suffix: '_googlepay', revealsUnderlyingCardBrand: true },
  applepay: { suffix: '_applepay', revealsUnderlyingCardBrand: true },
  bcmc: { suffix: 'bcmc', revealsUnderlyingCardBrand: false },
};

/**
 * Returns the real payment method type encoded in the brand (e.g. "googlepay" from
 * "amex_googlepay", or "bcmc" from "bcmc"), or undefined if the brand carries none.
 */
export const extractCollapsedTypeFromBrand = (brand?: string): string | undefined => {
  if (!brand) {
    return undefined;
  }

  return Object.entries(COLLAPSED_TYPE_BRAND_PATTERNS).find(([, pattern]) => brand.endsWith(pattern.suffix))?.[0];
};

/**
 * @param brand The Adyen brand string to verify if it is for a type-collapsed payment method (e.g. Google Pay, Bancontact card)
 * @returns true if the Adyen brand carries a collapsed payment method type, otherwise false
 */
export const isCollapsedTypePayment = (brand?: string): boolean => {
  return extractCollapsedTypeFromBrand(brand) !== undefined;
};

/**
 * Strips a wallet suffix (see extractCollapsedTypeFromBrand) to recover the underlying card brand,
 * e.g. "amex" from "amex_googlepay". Returns the brand unchanged if it carries no such suffix, or
 * if the suffix's brand has no underlying card brand to reveal (e.g. "bcmc").
 */
export const extractCardBrand = (brand?: string): string | undefined => {
  if (!brand) {
    return brand;
  }

  const pattern = Object.values(COLLAPSED_TYPE_BRAND_PATTERNS).find((p) => brand.endsWith(p.suffix));
  return pattern?.revealsUnderlyingCardBrand ? brand.slice(0, -pattern.suffix.length) : brand;
};

const ADYEN_GIFT_CARD_BRAND_TO_CT_MAPPING: Record<string, string> = Object.fromEntries(
  GIFT_CARD_BRANDS.map((brand) => [brand, brand.charAt(0).toUpperCase() + brand.slice(1)]),
);

/**
 * Converts an Adyen gift card brand to the CT style. Will return "Unknown" if the brand is not recognised.
 */
export const convertAdyenGiftCardBrandToCTFormat = (brand?: string): string => {
  if (!brand) {
    return 'Unknown';
  }

  return ADYEN_GIFT_CARD_BRAND_TO_CT_MAPPING[brand] ?? 'Unknown';
};

/**
 * From the given cart it returns the countryCode (if present) based on the following order of checks:
 * 1. `cart.billingAddress.country`
 * 2. `cart.shippingAddress.country`
 * 3. `cart.country`
 *
 * Each field is optional on the cart.
 *
 * @param cart the cart to try and fetcht the countryCode from
 * @returns the country code or undefined if it cannot be found
 */
export const getCountryCodeFromCart = (cart: Cart): string | undefined => {
  return cart.billingAddress?.country || cart.shippingAddress?.country || cart.country;
};

export const extractShopperName = (cart: Cart): { firstName: string; lastName: string } | undefined => {
  const { billingAddress, shippingAddress } = cart;
  const firstName = billingAddress?.firstName ?? shippingAddress?.firstName;
  const lastName = billingAddress?.lastName ?? shippingAddress?.lastName;
  return {
    firstName: firstName ?? '',
    lastName: lastName ?? '',
  };
};

/**
 * `storedPaymentMethodId` only exists on some variants of Adyen's payment method union type, so it
 * can't be accessed directly without narrowing every variant.
 */
export const extractStoredPaymentMethodId = (paymentMethod: object): string | undefined => {
  return Object.entries(paymentMethod).find(([key]) => key === 'storedPaymentMethodId')?.[1];
};

/**
 * Payment method types (Adyen format) that must be hidden from the shopper on a recurring cart,
 * since they can't be tokenized for recurring use. Blocking them at session/payment-methods
 * creation time means Adyen never offers them, so nothing else needs to validate this later.
 */
export const getPaymentMethodsBlockedForRecurring = (): string[] => {
  const { supportedPaymentMethodTypes } = getStoredPaymentMethodsConfig().config;

  const blocked = SUPPORTED_ADYEN_PAYMENT_METHOD_TYPES.filter(
    (type) => !supportedPaymentMethodTypes[type]?.recurringPayments,
  );

  if (blocked.length > 0) {
    log.info('Blocking payment methods not eligible for recurring payments on a recurring cart', { blocked });
  }

  return blocked;
};

/**
 * Name of the optional cart custom field (Set of String) that merchants can use
 * to block payment methods for a specific cart.
 */
export const CART_BLOCKED_PAYMENT_METHODS_FIELD = 'adyenBlockedPaymentMethods';

/**
 * Reads the payment methods that the merchant blocked through the cart custom field and
 * converts them to Adyen format. Values that are not non-empty strings are ignored.
 *
 * @param cart - Cart whose custom field is read.
 * @returns Blocked payment methods in Adyen format, or an empty list when the field is absent or invalid.
 */
const getPaymentMethodsBlockedByCart = (cart: Cart): string[] => {
  const value = cart.custom?.fields?.[CART_BLOCKED_PAYMENT_METHODS_FIELD];

  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    log.warn('Ignoring cart custom field with blocked payment methods because it is not a list', {
      cartId: cart.id,
      field: CART_BLOCKED_PAYMENT_METHODS_FIELD,
    });
    return [];
  }

  return value
    .filter((paymentMethod): paymentMethod is string => typeof paymentMethod === 'string' && paymentMethod !== '')
    .map(convertPaymentMethodToAdyenFormat);
};

/**
 * Payment method types (Adyen format) that Adyen must not offer for the given cart. It joins the
 * payment methods blocked through the cart custom field with the ones that can't be used on a
 * recurring cart, without duplicates.
 *
 * @param opts.cart - Cart the session or payment methods request is created for.
 * @param opts.isRecurringCart - Whether the cart is a recurring cart.
 * @returns Blocked payment methods in Adyen format.
 */
export const getBlockedPaymentMethods = (opts: { cart: Cart; isRecurringCart: boolean }): string[] => {
  const blockedByCart = getPaymentMethodsBlockedByCart(opts.cart);
  const blockedForRecurring = opts.isRecurringCart ? getPaymentMethodsBlockedForRecurring() : [];

  return [...new Set([...blockedByCart, ...blockedForRecurring])];
};

export function isGiftCardSplitPayment(data: { paymentMethod?: { type?: string }; order?: unknown }): boolean {
  return data.paymentMethod?.type === 'giftcard' && data.order != null;
}

const KLARNA_WIDGET_PAYMENT_METHOD_TYPES = ['klarna', 'klarna_account', 'klarna_paynow'];

/**
 * Tells whether the payment is made through the Klarna widget, which Adyen Web marks with the `sdk` subtype.
 */
export function isKlarnaWidgetPayment(data: { paymentMethod?: { type?: string; subtype?: string } }): boolean {
  const { type, subtype } = data.paymentMethod ?? {};
  return !!type && KLARNA_WIDGET_PAYMENT_METHOD_TYPES.includes(type) && subtype === 'sdk';
}

/**
 * Marker appended to checkoutTransactionItemId when a connector processes
 * multiple CT payments for the same checkout transaction item (e.g. gift card
 * partial payment + remaining credit card payment).
 *
 * All payments in the split share the same base checkoutTransactionItemId;
 * the marker signals to the checkout platform that more payments may follow
 * for this item without the connector needing to track any state.
 */
const SPLIT_PAYMENT_MARKER = '#split';

/**
 * Resolves the checkoutTransactionItemId for a CT payment in the context of
 * the commercetools Checkout (CTC) integration.
 *
 * Standard flow:   checkoutTransactionItemId = "uuid"           (no marker)
 * Split payment:   checkoutTransactionItemId = "uuid#split"     (marker appended)
 *
 * All payments in a split share the same base UUID so CTC can associate them
 * with the same transaction item. The marker is stripped by the checkout before
 * querying — see the design decision comment on SPLIT_PAYMENT_MARKER above.
 */
export function buildCheckoutTransactionItemId(paymentData: {
  paymentMethod?: { type?: string };
  order?: unknown;
}): string | undefined {
  const baseId = getCheckoutTransactionItemIdFromContext();
  if (!baseId) return baseId;

  if (isGiftCardSplitPayment(paymentData) || paymentData.order != null) {
    return `${baseId}${SPLIT_PAYMENT_MARKER}`;
  }

  return baseId;
}
