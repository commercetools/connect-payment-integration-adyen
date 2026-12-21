import { CreateOrderRequest } from '@adyen/api-library/lib/src/typings/checkout/createOrderRequest';
import { Cart, CurrencyConverters } from '@commercetools/connect-payments-sdk';
import { PaymentAmount } from '@commercetools/connect-payments-sdk/dist/commercetools/types/payment.type';
import { config } from '../../config/config';
import { CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../../constants/currencies';

export class CreateOrderConverter {
  /**
   * Converts a cart into the Adyen request that creates an order for a gift card split payment.
   *
   * @param opts.cart The cart that is being paid
   * @param opts.amountPlanned The amount that is left to pay, in commercetools units
   * @returns The Adyen create order request
   */
  public convertRequest(opts: { cart: Cart; amountPlanned: PaymentAmount }): CreateOrderRequest {
    return {
      merchantAccount: config.adyenMerchantAccount,
      amount: {
        value: CurrencyConverters.convertWithMapping({
          mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
          amount: opts.amountPlanned.centAmount,
          currencyCode: opts.amountPlanned.currencyCode,
        }),
        currency: opts.amountPlanned.currencyCode,
      },
      reference: opts.cart.id,
      // Configurable expiry window for split payments (ADYEN_ORDER_EXPIRY_MINUTES, default 60).
      // When the order expires Adyen sends an ORDER_CLOSED webhook which we use to clean up the CT payment.
      expiresAt: new Date(Date.now() + config.adyenOrderExpiryMinutes * 60 * 1000).toISOString(),
    };
  }
}
