import { CreateCheckoutSessionRequest } from '@adyen/api-library/lib/src/typings/checkout/createCheckoutSessionRequest';
import { config } from '../../config/config';
import {
  buildReturnUrl,
  convertAllowedPaymentMethodsToAdyenFormat,
  populateCartAddress,
  mapCoCoCartItemsToAdyenLineItems,
  populateApplicationInfo,
  getShopperStatement,
  getCountryCodeFromCart,
  extractShopperName,
  getBlockedPaymentMethods,
} from './helper.converter';
import { CreateSessionRequestDTO } from '../../dtos/adyen-payment.dto';
import { Cart, CommercetoolsCartService, CurrencyConverters } from '@commercetools/connect-payments-sdk';
import { getFutureOrderNumberFromContext } from '../../libs/fastify/context/context';
import { CURRENCIES_FROM_ADYEN_TO_ISO_MAPPING, CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../../constants/currencies';
import { CreateCheckoutSessionResponse } from '@adyen/api-library/lib/src/typings/checkout/createCheckoutSessionResponse';
import { isTokenizationEnabled } from '../../config/stored-payment-methods.config';
import { mapCoCoCartToAdyenRiskData, withRiskData } from './risk-data.converter';

export class CreateSessionConverter {
  private ctCartService: CommercetoolsCartService;

  constructor(ctCartService: CommercetoolsCartService) {
    this.ctCartService = ctCartService;
  }

  public convertRequest(opts: {
    data: CreateSessionRequestDTO;
    cart: Cart;
    amountPlanned: { centAmount: number; currencyCode: string };
  }): CreateCheckoutSessionRequest {
    const allowedPaymentMethods = convertAllowedPaymentMethodsToAdyenFormat();
    const futureOrderNumber = getFutureOrderNumberFromContext();
    const deliveryAddress = this.ctCartService.getOneShippingAddress({ cart: opts.cart });
    const shopperStatement = getShopperStatement();
    const shopperName = extractShopperName(opts.cart);
    const isCurrentCartRecurringOrder = this.ctCartService.isRecurringCart(opts.cart);
    const blockedPaymentMethods = getBlockedPaymentMethods({
      cart: opts.cart,
      isRecurringCart: isCurrentCartRecurringOrder,
    });
    const riskData = mapCoCoCartToAdyenRiskData(opts.cart);

    return {
      ...opts.data,
      amount: {
        value: CurrencyConverters.convertWithMapping({
          mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
          amount: opts.amountPlanned.centAmount,
          currencyCode: opts.amountPlanned.currencyCode,
        }),
        currency: opts.amountPlanned.currencyCode,
      },
      reference: opts.cart.id,
      merchantAccount: config.adyenMerchantAccount,
      countryCode: getCountryCodeFromCart(opts.cart),
      returnUrl: buildReturnUrl(opts.cart.id),
      channel: opts.data.channel ? opts.data.channel : CreateCheckoutSessionRequest.ChannelEnum.Web,
      ...(allowedPaymentMethods.length > 0 && { allowedPaymentMethods }),
      ...(blockedPaymentMethods.length > 0 && { blockedPaymentMethods }),
      lineItems: mapCoCoCartItemsToAdyenLineItems(opts.cart),
      ...(opts.cart.billingAddress && {
        billingAddress: populateCartAddress(opts.cart.billingAddress),
      }),
      ...(deliveryAddress && {
        deliveryAddress: populateCartAddress(deliveryAddress),
      }),
      shopperEmail: opts.cart.customerEmail,
      ...(futureOrderNumber && { merchantOrderReference: futureOrderNumber }),
      applicationInfo: populateApplicationInfo(),
      ...(shopperStatement && { shopperStatement }),
      ...(shopperName && { shopperName }),
      ...(isTokenizationEnabled() &&
        opts.cart.customerId && {
          shopperReference: opts.cart.customerId,
          recurringProcessingModel: isCurrentCartRecurringOrder
            ? CreateCheckoutSessionRequest.RecurringProcessingModelEnum.Subscription
            : CreateCheckoutSessionRequest.RecurringProcessingModelEnum.CardOnFile,
          storePaymentMethodMode: CreateCheckoutSessionRequest.StorePaymentMethodModeEnum.AskForConsent,
        }),
      ...withRiskData(opts.data.additionalData, riskData),
    };
  }

  public convertResponse(opts: { response: CreateCheckoutSessionResponse }): CreateCheckoutSessionResponse {
    return {
      ...opts.response,
      amount: {
        value: CurrencyConverters.convertWithMapping({
          mapping: CURRENCIES_FROM_ADYEN_TO_ISO_MAPPING,
          amount: opts.response.amount.value,
          currencyCode: opts.response.amount.currency,
        }),
        currency: opts.response.amount.currency,
      },
    };
  }
}
