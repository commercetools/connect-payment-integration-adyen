import { NotificationRequestItem } from '@adyen/api-library/lib/src/typings/notification/notificationRequestItem';
import { Transaction } from '@commercetools/platform-sdk';
import { NotificationRequestDTO } from '../../dtos/adyen-payment.dto';
import {
  TransactionData,
  Money,
  CurrencyConverters,
  CommercetoolsPaymentService,
  Payment,
  CustomFieldsDraft,
  GenerateCardDetailsCustomFieldsDraft,
} from '@commercetools/connect-payments-sdk';
import { GenerateGiftCardDetailsCustomFieldsDraft } from '../../custom-types/gift-card-details';
import { UnsupportedNotificationError } from '../../errors/adyen-api.error';
import { getPaymentMethodConfig, GIFT_CARD_BRANDS } from '../../config/payment-method.config';
import { NotificationUpdatePayment } from '../types/service.type';
import { CURRENCIES_FROM_ADYEN_TO_ISO_MAPPING } from '../../constants/currencies';
import {
  convertAdyenCardBrandToCTFormat,
  convertAdyenGiftCardBrandToCTFormat,
  extractCardBrand,
} from './helper.converter';
import { getConfig } from '../../config/config';
import { getReversalTransactionType } from '../helper.service';
import { log } from '../../libs/logger';

export class NotificationConverter {
  private ctPaymentService: CommercetoolsPaymentService;

  constructor(ctPaymentService: CommercetoolsPaymentService) {
    this.ctPaymentService = ctPaymentService;
  }

  public async convert(opts: { data: NotificationRequestDTO }): Promise<NotificationUpdatePayment[]> {
    const item = opts.data.notificationItems[0].NotificationRequestItem;
    return this.populatePaymentUpdates(item);
  }

  private buildSingleUpdate(
    item: NotificationRequestItem,
    transactions: TransactionData[],
    paymentMethodInfoCustomField?: CustomFieldsDraft,
  ): NotificationUpdatePayment[] {
    return [
      {
        merchantReference: item.merchantReference,
        pspReference: item.originalReference || item.pspReference,
        paymentMethod: item.paymentMethod,
        transactions,
        paymentMethodInfoCustomField,
      },
    ];
  }

  private manageAuthorizationTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(
      item,
      [
        {
          type: 'Authorization',
          state: item.success === NotificationRequestItem.SuccessEnum.True ? 'Success' : 'Failure',
          amount: this.populateAmount(item),
          interactionId: item.pspReference,
        },
        ...(item.success === NotificationRequestItem.SuccessEnum.True && !this.isSeparateCaptureSupported(item)
          ? [{ type: 'Charge', state: 'Success', amount: this.populateAmount(item), interactionId: item.pspReference }]
          : []),
      ],
      this.convertNotificationItemToCustomType(item),
    );

  private manageExpireTransactionData = async (item: NotificationRequestItem): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      { type: 'Authorization', state: 'Failure', amount: this.populateAmount(item), interactionId: item.pspReference },
    ]);

  private manageOfferClosedTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      { type: 'Authorization', state: 'Failure', amount: this.populateAmount(item), interactionId: item.pspReference },
    ]);

  private manageCaptureTransactionData = async (item: NotificationRequestItem): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      {
        type: 'Charge',
        state: item.success === NotificationRequestItem.SuccessEnum.True ? 'Success' : 'Failure',
        amount: this.populateAmount(item),
        interactionId: item.pspReference,
      },
    ]);

  private manageCaptureFailedTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      { type: 'Charge', state: 'Failure', amount: this.populateAmount(item), interactionId: item.pspReference },
    ]);

  private manageCancelAuthorizationTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      {
        type: 'CancelAuthorization',
        state: item.success === NotificationRequestItem.SuccessEnum.True ? 'Success' : 'Failure',
        amount: this.populateAmount(item),
        interactionId: item.pspReference,
      },
    ]);

  private manageRefundTransactionData = async (item: NotificationRequestItem): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      {
        type: 'Refund',
        state: item.success === NotificationRequestItem.SuccessEnum.True ? 'Success' : 'Failure',
        amount: this.populateAmount(item),
        interactionId: item.pspReference,
      },
    ]);

  private manageRefundFailedTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      { type: 'Refund', state: 'Failure', amount: this.populateAmount(item), interactionId: item.pspReference },
    ]);

  private manageChargebackTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> =>
    this.buildSingleUpdate(item, [
      { type: 'Chargeback', state: 'Success', amount: this.populateAmount(item), interactionId: item.pspReference },
    ]);

  private manageCancelOrRefundTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> => {
    const action = item.additionalData?.['modification.action'];
    const interfaceId = item.originalReference || item.pspReference;
    const payment = await this.findPayment(interfaceId, item.merchantReference);
    if (!payment) return [];
    const transactionType = this.mapAdyenActionToCoCoTransactionType(action);
    const existingReverseTransaction = payment.transactions.find((tx) => tx.interactionId === item.pspReference);
    const isMismatchedType = transactionType !== existingReverseTransaction?.type;
    // HINT: This check is necessary because we add a transaction in coco depending on if the payment was authorized or captured previously, so if Adyen processes something else (refund)
    // we need to fail the initial transaction created and create a new transaction reflecting the operation taken by adyen.
    // If the check is falsey and adyen actually performs a cancel operation, we simply update the cancel transaction we have in coco from 'pending' to 'success | failure' depending
    // on state returned by adyen
    const transactions = isMismatchedType
      ? [
          {
            type: existingReverseTransaction?.type || 'CancelAuthorization',
            state: 'Failure',
            amount: this.populateAmount(item),
            interactionId: item.pspReference,
          },
          {
            type: transactionType,
            state: item.success === NotificationRequestItem.SuccessEnum.True ? 'Success' : 'Failure ',
            amount: this.populateAmount(item),
            interactionId: item.pspReference,
          },
        ]
      : [
          {
            type: transactionType,
            state: item.success === NotificationRequestItem.SuccessEnum.True ? 'Success' : 'Failure ',
            amount: this.populateAmount(item),
            interactionId: item.pspReference,
          },
        ];
    return this.buildSingleUpdate(item, transactions);
  };

  private manageOrderClosedTransactionData = async (
    item: NotificationRequestItem,
  ): Promise<NotificationUpdatePayment[]> => {
    // success: true — order closed after all payments completed.
    // Individual AUTHORISATION webhooks already processed each payment. Nothing to do.
    if (item.success === NotificationRequestItem.SuccessEnum.True) {
      return [];
    }

    // success: false — order expired or was cancelled. Adyen automatically refunds gift card partial
    // payments but does not send individual REFUND webhooks for them. We use ORDER_CLOSED as the
    // trigger to mark each partial payment as reversed in commercetools.
    //
    // A leg can be present on the order without ever having been approved — e.g. in a gift card +
    // card split payment, the card leg that failed (and triggered the order cancellation in the
    // first place) was never authorised/charged. There is nothing to reverse for that leg, so we
    // skip it rather than assuming every leg on the order was approved just because the order
    // itself carried the pspReference. See wasPartialPaymentApproved for how that's determined.
    const results: NotificationUpdatePayment[] = [];
    let n = 1;
    while (item.additionalData?.[`order-${n}-pspReference`]) {
      const partialPspReference = item.additionalData[`order-${n}-pspReference`] as string;
      const successFlag = item.additionalData[`order-${n}-success`] as string | undefined;

      // Fast path: Adyen told us explicitly this leg was never approved — nothing to reverse,
      // no need to even look up the commercetools payment for it.
      if (successFlag === NotificationRequestItem.SuccessEnum.False) {
        log.info('Skipping order-closed reversal for a partial payment that was never approved.', {
          merchantReference: item.merchantReference,
          pspReference: partialPspReference,
        });
        n++;
        continue;
      }

      const payments = await this.ctPaymentService.findPaymentsByInterfaceId({ interfaceId: partialPspReference });
      const ctPayment = payments[0];

      if (ctPayment && this.wasPartialPaymentApproved(successFlag, ctPayment)) {
        const transactionType = getReversalTransactionType(ctPayment);
        const originalTx = ctPayment.transactions.find(
          (tx) => (tx.type === 'Charge' || tx.type === 'Authorization') && tx.state === 'Success',
        );
        const amount = originalTx?.amount ?? this.populateAmount(item);
        const mismatchedPendingReversal = this.findMismatchedPendingReversal(
          ctPayment,
          item.pspReference,
          transactionType,
        );

        results.push({
          merchantReference: item.merchantReference,
          pspReference: partialPspReference,
          transactions: [
            ...(mismatchedPendingReversal
              ? [
                  {
                    type: mismatchedPendingReversal.type,
                    state: 'Failure',
                    amount: mismatchedPendingReversal.amount,
                    interactionId: item.pspReference,
                  },
                ]
              : []),
            {
              type: transactionType,
              state: 'Success',
              amount,
              interactionId: item.pspReference,
            },
          ],
        });
      } else if (ctPayment) {
        log.info('Skipping order-closed reversal for a partial payment that was never approved.', {
          merchantReference: item.merchantReference,
          pspReference: partialPspReference,
          paymentId: ctPayment.id,
        });
      }

      n++;
    }

    return results;
  };

  /**
   * Finds a pending reversal of the closed order whose type differs from the reversal that actually happened.
   *
   * The connector adds a pending reversal when it cancels the order, at the request of the shopper or when the
   * merchant reverses the payment. When its type no longer matches, for example a cancellation of the
   * authorization recorded before the charge reached commercetools, it is marked as failed and the actual
   * reversal is recorded next to it, as the CANCEL_OR_REFUND notification does.
   *
   * @param ctPayment The partial payment to reverse
   * @param orderPspReference The PSP reference of the closed order
   * @param transactionType The type of the reversal that actually happened
   * @returns The mismatched pending reversal, or undefined when there is none
   */
  private findMismatchedPendingReversal(
    ctPayment: Payment,
    orderPspReference: string,
    transactionType: 'Refund' | 'CancelAuthorization',
  ): Transaction | undefined {
    return ctPayment.transactions.find(
      (tx) =>
        (tx.type === 'Refund' || tx.type === 'CancelAuthorization') &&
        tx.type !== transactionType &&
        tx.state === 'Pending' &&
        (tx.interactionId === orderPspReference || tx.interfaceId === orderPspReference),
    );
  }

  /**
   * Whether a partial payment leg on a cancelled Adyen order was actually approved, and therefore
   * needs a Refund/CancelAuthorization reflected in commercetools.
   *
   * `order-N-success` is the authoritative signal, but Adyen only includes it in additionalData
   * when the merchant account has that field explicitly enabled — it cannot be relied upon to always be present.
   * When it's missing, we fall back to what commercetools already recorded for this leg: if there's no approved/pending
   * Charge or Authorization AND there's an explicit Failure, the leg was never approved. If neither
   * signal is available (e.g. no Charge/Authorization transaction at all yet), we default to
   * treating the leg as approved — silently skipping a leg that actually needs reversing is worse
   * than creating one extra transaction for a leg that turns out not to have needed it.
   */
  private wasPartialPaymentApproved(successFlag: string | undefined, ctPayment: Payment): boolean {
    if (successFlag !== undefined) {
      return successFlag === NotificationRequestItem.SuccessEnum.True;
    }

    const isChargeOrAuthorization = (tx: Transaction) => tx.type === 'Charge' || tx.type === 'Authorization';
    const hasApprovedOrPending = ctPayment.transactions.some(
      (tx) => isChargeOrAuthorization(tx) && (tx.state === 'Success' || tx.state === 'Pending'),
    );
    const hasFailure = ctPayment.transactions.some((tx) => isChargeOrAuthorization(tx) && tx.state === 'Failure');

    return hasApprovedOrPending || !hasFailure;
  }

  private POPULATE_TRANSACTIONS_MAPPER: Partial<
    Record<
      NotificationRequestItem.EventCodeEnum,
      (item: NotificationRequestItem) => Promise<NotificationUpdatePayment[]>
    >
  > = {
    [NotificationRequestItem.EventCodeEnum.Authorisation]: this.manageAuthorizationTransactionData,
    [NotificationRequestItem.EventCodeEnum.Expire]: this.manageExpireTransactionData,
    [NotificationRequestItem.EventCodeEnum.OfferClosed]: this.manageOfferClosedTransactionData,
    [NotificationRequestItem.EventCodeEnum.Capture]: this.manageCaptureTransactionData,
    [NotificationRequestItem.EventCodeEnum.CaptureFailed]: this.manageCaptureFailedTransactionData,
    [NotificationRequestItem.EventCodeEnum.Cancellation]: this.manageCancelAuthorizationTransactionData,
    [NotificationRequestItem.EventCodeEnum.Refund]: this.manageRefundTransactionData,
    [NotificationRequestItem.EventCodeEnum.RefundFailed]: this.manageRefundFailedTransactionData,
    [NotificationRequestItem.EventCodeEnum.Chargeback]: this.manageChargebackTransactionData,
    [NotificationRequestItem.EventCodeEnum.CancelOrRefund]: this.manageCancelOrRefundTransactionData,
    [NotificationRequestItem.EventCodeEnum.OrderClosed]: this.manageOrderClosedTransactionData,
  };

  private convertNotificationItemToCustomType(item: NotificationRequestItem): CustomFieldsDraft | undefined {
    if (!getConfig().adyenStorePaymentMethodDetailsEnabled) {
      return undefined;
    }

    const isAuthorisation = item.eventCode === NotificationRequestItem.EventCodeEnum.Authorisation;
    const isSuccess = item.success === NotificationRequestItem.SuccessEnum.True;
    const shoudGatherCustomFieldDraft = isAuthorisation && isSuccess;

    if (!shoudGatherCustomFieldDraft) {
      return undefined;
    }

    if (!item.paymentMethod) {
      return undefined;
    }

    const isSchemePayment = this.isSchemeCardBrand(extractCardBrand(item.paymentMethod));

    if (isSchemePayment) {
      return this.convertSchemePaymentToCustomField(item);
    }

    const isGiftCard = this.isGiftCardBrand(item.paymentMethod);
    if (isGiftCard) {
      // The full giftcard number, is only returned by Adyen when enabled for the merchant account.
      const giftCardNumber = item.additionalData?.giftcardDetails || item.additionalData?.StoredValueID;
      return GenerateGiftCardDetailsCustomFieldsDraft({
        brand: convertAdyenGiftCardBrandToCTFormat(item.paymentMethod),
        lastFour: item.additionalData?.cardSummary,
        ...(giftCardNumber && { giftCardNumber }),
      });
    }

    return undefined;
  }

  /**
   * Function to evaluate if the given text is one of the Adyen supported creditcard/scheme brands.
   * Wallet brand variants (e.g. "visa_googlepay") must be reduced to their card brand with `extractCardBrand` first.
   *
   * @see https://docs.adyen.com/payment-methods/cards/custom-card-integration#supported-card-types
   *
   * @param text the text to validate against
   * @returns true if the given text is one of the Adyen supported creditcard/scheme brands
   */
  private isSchemeCardBrand(text?: string): boolean {
    if (!text) {
      return false;
    }

    const schemeBrands = [
      'amex',
      'argencard',
      'bcmc',
      'bijcard',
      'cabal',
      'cartebancaire',
      'codensa',
      'cup',
      'dankort',
      'diners',
      'discover',
      'electron',
      'elo',
      'forbrugsforeningen',
      'hiper',
      'hipercard',
      'jcb',
      'karenmillen',
      'laser',
      'maestro',
      'maestrouk',
      'mc',
      'mcalphabankbonus',
      'mir',
      'naranja',
      'oasis',
      'rupay',
      'shopping',
      'solo',
      'troy',
      'uatp',
      'visa',
      'visaalphabankbonus',
      'visadankort',
      'warehouse',
    ];

    return schemeBrands.includes(text);
  }

  private isGiftCardBrand(text: string): boolean {
    return (GIFT_CARD_BRANDS as readonly string[]).includes(text);
  }

  private convertSchemePaymentToCustomField(item: NotificationRequestItem): CustomFieldsDraft {
    const lastFourDigits = item.additionalData?.cardSummary; // Needs to be enabled in "Additional data" settings in Adyen.
    const expiryDate = item.additionalData?.expiryDate; // Needs to be enabled in "Additional data" settings in Adyen. Returned as: '6/2016'.
    // For scheme payments the brand lives in two places. `additionalData.paymentMethod` is only present when the
    // corresponding "Additional data" setting is enabled in Adyen, whereas the top-level `paymentMethod` always
    // carries the brand (`visa`, `amex`, ...) rather than the payment method type `scheme` -- `isSchemeCardBrand`
    // has already asserted that. Falling back to it keeps the brand accurate without relying on that setting.
    // Wallet payments can be reported with a brand variant (e.g. `visa_googlepay`) in both places, so the wallet
    // suffix is stripped to recover the card brand.
    const brand = extractCardBrand(item.additionalData?.paymentMethod ?? item.paymentMethod);

    let expiryMonth: string | undefined = undefined;
    let expiryYear: string | undefined = undefined;

    if (expiryDate) {
      const expireMonthAndYear = expiryDate.split('/');
      expiryMonth = expireMonthAndYear[0];
      expiryYear = expireMonthAndYear[1];
    }

    return GenerateCardDetailsCustomFieldsDraft({
      brand: convertAdyenCardBrandToCTFormat(brand),
      lastFour: lastFourDigits,
      expiryMonth: Number(expiryMonth),
      expiryYear: Number(expiryYear),
    });
  }

  private async populatePaymentUpdates(item: NotificationRequestItem): Promise<NotificationUpdatePayment[]> {
    const transactionsMapper = this.POPULATE_TRANSACTIONS_MAPPER[item.eventCode];
    if (!transactionsMapper) {
      throw new UnsupportedNotificationError({ notificationEvent: item.eventCode.toString() });
    }
    return transactionsMapper(item);
  }

  private async findPayment(interfaceId: string, merchantReference: string): Promise<Payment | null> {
    const payments = await this.ctPaymentService.findPaymentsByInterfaceId({ interfaceId });
    return payments.length > 0 ? payments[0] : await this.ctPaymentService.getPayment({ id: merchantReference });
  }

  private mapAdyenActionToCoCoTransactionType(action?: string): string {
    switch (action) {
      case 'cancel':
        return 'CancelAuthorization';
      case 'refund':
        return 'Refund';
      case 'capture':
        return 'Charge';
      default:
        return 'CancelAuthorization';
    }
  }

  private populateAmount(item: NotificationRequestItem): Money {
    const isoCorrectedCentAmount = CurrencyConverters.convertWithMapping({
      mapping: CURRENCIES_FROM_ADYEN_TO_ISO_MAPPING,
      amount: item.amount.value as number,
      currencyCode: item.amount.currency as string,
    });

    return {
      centAmount: isoCorrectedCentAmount,
      currencyCode: item.amount.currency as string,
    };
  }

  private isSeparateCaptureSupported(item: NotificationRequestItem): boolean {
    const paymentMethodConfig = getPaymentMethodConfig();
    if (item.paymentMethod && paymentMethodConfig[item.paymentMethod]) {
      return paymentMethodConfig[item.paymentMethod].supportSeparateCapture;
    }

    return true;
  }
}
