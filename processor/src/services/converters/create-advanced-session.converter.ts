import { Amount } from '@adyen/api-library/lib/src/typings/checkout/amount';
import { PaymentMethodsRequest } from '@adyen/api-library/lib/src/typings/checkout/paymentMethodsRequest';
import { PaymentMethodsResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentMethodsResponse';
import { Cart, CommercetoolsCartService, CurrencyConverters } from '@commercetools/connect-payments-sdk';
import { config } from '../../config/config';
import { isTokenizationEnabled } from '../../config/stored-payment-methods.config';
import { CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../../constants/currencies';
import { CreateAdvancedSessionRequestDTO, CreateAdvancedSessionResponseDTO } from '../../dtos/adyen-payment.dto';
import {
  convertAllowedPaymentMethodsToAdyenFormat,
  getBlockedPaymentMethods,
  getCountryCodeFromCart,
} from './helper.converter';

export type AdvancedSessionAdyenRequest = PaymentMethodsRequest & { amount: Amount };

/**
 * Builds the Adyen payment methods request that starts an advanced flow payment attempt, and the response
 * that the enabler uses to start Adyen Web without an Adyen session.
 *
 * It mirrors what the session request sends to Adyen, so the advanced flow offers the same payment methods
 * for the same amount and country as the session flow.
 */
export class CreateAdvancedSessionConverter {
  private ctCartService: CommercetoolsCartService;

  constructor(ctCartService: CommercetoolsCartService) {
    this.ctCartService = ctCartService;
  }

  /**
   * Converts the advanced session request into an Adyen payment methods request.
   *
   * @param opts.data The advanced session request
   * @param opts.cart The cart that is being paid
   * @param opts.amountPlanned The amount that is left to pay, in commercetools units
   * @returns The Adyen payment methods request
   */
  public convertRequest(opts: {
    data: CreateAdvancedSessionRequestDTO;
    cart: Cart;
    amountPlanned: { centAmount: number; currencyCode: string };
  }): AdvancedSessionAdyenRequest {
    const allowedPaymentMethods = convertAllowedPaymentMethodsToAdyenFormat();
    const blockedPaymentMethods = getBlockedPaymentMethods({
      cart: opts.cart,
      isRecurringCart: this.ctCartService.isRecurringCart(opts.cart),
    });

    return {
      ...(opts.data.shopperLocale && { shopperLocale: opts.data.shopperLocale }),
      amount: {
        value: CurrencyConverters.convertWithMapping({
          mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
          amount: opts.amountPlanned.centAmount,
          currencyCode: opts.amountPlanned.currencyCode,
        }),
        currency: opts.amountPlanned.currencyCode,
      },
      merchantAccount: config.adyenMerchantAccount,
      countryCode: getCountryCodeFromCart(opts.cart),
      channel: opts.data.channel ?? PaymentMethodsRequest.ChannelEnum.Web,
      ...(allowedPaymentMethods.length > 0 && { allowedPaymentMethods }),
      ...(blockedPaymentMethods.length > 0 && { blockedPaymentMethods }),
      ...(isTokenizationEnabled() && opts.cart.customerId && { shopperReference: opts.cart.customerId }),
    };
  }

  /**
   * Converts the Adyen payment methods response into the advanced session response.
   *
   * The amount stays in Adyen units, the same units Adyen Web and the Adyen orders use.
   *
   * @param opts.request The Adyen payment methods request that was sent
   * @param opts.response The Adyen payment methods response
   * @param opts.cart The cart that is being paid
   * @returns The advanced session response for the enabler
   */
  public convertResponse(opts: {
    request: AdvancedSessionAdyenRequest;
    response: PaymentMethodsResponse;
    cart: Cart;
  }): CreateAdvancedSessionResponseDTO {
    return {
      amount: opts.request.amount,
      countryCode: opts.request.countryCode,
      shopperEmail: opts.cart.customerEmail,
      paymentMethods: opts.response,
    };
  }
}
