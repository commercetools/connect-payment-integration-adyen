import {
  Cart,
  CommercetoolsCartService,
  CommercetoolsPaymentService,
  Payment,
} from '@commercetools/connect-payments-sdk';
import { AdyenApi, wrapAdyenError } from '../clients/adyen.client';
import { CancelOrderRequestDTO, CancelOrderResponseDTO, CreateOrderResponseDTO } from '../dtos/adyen-payment.dto';
import { getCartIdFromContext } from '../libs/fastify/context/context';
import { log } from '../libs/logger';
import { CancelOrderConverter } from './converters/cancel-order.converter';
import { CreateOrderConverter } from './converters/create-order.converter';
import { getReversalTransactionType, isPaymentApproved } from './helper.service';

export type AdyenOrderServiceOptions = {
  ctCartService: CommercetoolsCartService;
  ctPaymentService: CommercetoolsPaymentService;
};

export class AdyenOrderService {
  private ctCartService: CommercetoolsCartService;
  private ctPaymentService: CommercetoolsPaymentService;
  private createOrderConverter: CreateOrderConverter;
  private cancelOrderConverter: CancelOrderConverter;

  constructor(opts: AdyenOrderServiceOptions) {
    this.ctCartService = opts.ctCartService;
    this.ctPaymentService = opts.ctPaymentService;
    this.createOrderConverter = new CreateOrderConverter(this.ctCartService);
    this.cancelOrderConverter = new CancelOrderConverter();
  }

  async createOrder(): Promise<CreateOrderResponseDTO> {
    const ctCart = await this.ctCartService.getCart({ id: getCartIdFromContext() });
    const request = await this.createOrderConverter.convertRequest({ cart: ctCart });

    log.info('Creating Adyen order for multi payments', { cartId: ctCart.id });
    try {
      const response = await AdyenApi().OrdersApi.orders(request);
      log.info('Adyen order created for multi payments', { pspReference: response.pspReference });
      return response;
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }

  /**
   * Asks Adyen to cancel an order. It does not touch the payments in commercetools: the caller decides how to
   * reflect the cancellation, and the ORDER_CLOSED notification reverses the payments in the end.
   *
   * @param opts.data The order to cancel
   * @returns The response of Adyen
   */
  async cancelOrder(opts: { data: CancelOrderRequestDTO }): Promise<CancelOrderResponseDTO> {
    const request = this.cancelOrderConverter.convertRequest({ data: opts.data });

    log.info('Cancelling Adyen order.', { pspReference: opts.data.pspReference });
    try {
      const response = await AdyenApi().OrdersApi.cancelOrder(request);
      log.info('Adyen order cancelled.', { pspReference: response.pspReference });
      return response;
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }

  /**
   * Cancels an Adyen order of the cart at the request of the shopper, for example when the shopper removes a
   * gift card from the Drop-in.
   *
   * Adyen cancels the order asynchronously and confirms it with the ORDER_CLOSED notification. Until then the
   * payments of the order would still count as paid, so they are marked as reversed right away with a pending
   * reversal, which the notification later completes.
   *
   * When the payments cannot be marked, the cancellation fails, so the shopper does not go on to pay a new
   * order whose amount still counts the released gift card.
   *
   * @param opts.data The order to cancel
   * @returns The response of Adyen
   * @throws When Adyen rejects the cancellation or the payments cannot be marked as reversed
   */
  async cancelOrderAndReversePayments(opts: { data: CancelOrderRequestDTO }): Promise<CancelOrderResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
      expand: ['paymentInfo.payments[*]'],
    });

    const response = await this.cancelOrder({ data: opts.data });
    await this.markOrderPaymentsAsReversed({ cart: ctCart, adyenOrderPspReference: opts.data.pspReference });

    return response;
  }

  /**
   * Cancels any active Adyen orders found on the cart's payments.
   * A payment has an active order when it is approved (authorized/captured and not reverted)
   * and carries adyenOrderData + adyenOrderPspReference custom fields.
   * Called before creating a new session so the previous order does not conflict.
   * The payments of each order are marked as reversed right away, as in {@link cancelOrderAndReversePayments},
   * even when Adyen rejects the cancellation: an order that is already closed cannot be cancelled again, and an
   * order that stays open expires, so its payments are reversed in both cases.
   * Failures are logged but do not abort session creation.
   */
  async cancelCartActiveOrders(cart: Cart): Promise<void> {
    if (!cart.paymentInfo || cart.paymentInfo.payments.length === 0) {
      return;
    }

    const activeOrders = this.getActiveOrders(cart);

    const cancellations = [...activeOrders.entries()].map(async ([pspReference, { orderData, paymentId }]) => {
      try {
        await this.cancelOrder({ data: { orderData, pspReference } });
      } catch (e) {
        log.error('Failed to cancel Adyen order before session creation — continuing anyway', {
          paymentId,
          pspReference,
          error: e,
        });
      }

      try {
        await this.markOrderPaymentsAsReversed({ cart, adyenOrderPspReference: pspReference });
      } catch (e) {
        log.error('Failed to mark the payments of an Adyen order as reversed before session creation', {
          pspReference,
          error: e,
        });
      }
    });

    await Promise.all(cancellations);
  }

  /**
   * Adds a pending reversal to the approved payments of the cart that belong to a cancelled Adyen order, so
   * they stop counting as paid before the ORDER_CLOSED notification arrives.
   *
   * The reversal carries the PSP reference of the order, the same one the notification uses, so the
   * notification moves it to success instead of adding a second one. Every payment is attempted, and each
   * failure is logged before the error is thrown, so the caller decides whether the checkout can go on.
   *
   * @param opts.cart The cart, with `paymentInfo.payments[*]` expanded
   * @param opts.adyenOrderPspReference The PSP reference of the cancelled order
   * @throws When at least one payment cannot be marked as reversed
   */
  private async markOrderPaymentsAsReversed(opts: { cart: Cart; adyenOrderPspReference: string }): Promise<void> {
    const orderPayments = (opts.cart.paymentInfo?.payments ?? [])
      .map((ref) => ref.obj)
      .filter(
        (payment): payment is Payment =>
          payment !== undefined &&
          isPaymentApproved(payment) &&
          payment.custom?.fields?.['adyenOrderPspReference'] === opts.adyenOrderPspReference,
      );

    const results = await Promise.allSettled(
      orderPayments.map((payment) =>
        this.ctPaymentService.updatePayment({
          id: payment.id,
          transaction: {
            type: getReversalTransactionType(payment),
            amount: payment.amountPlanned,
            interactionId: opts.adyenOrderPspReference,
            interfaceId: opts.adyenOrderPspReference,
            state: 'Pending',
          },
        }),
      ),
    );

    const failures = results.flatMap((result, index) =>
      result.status === 'rejected' ? [{ paymentId: orderPayments[index].id, error: result.reason }] : [],
    );
    failures.forEach((failure) =>
      log.error('Failed to mark the payment of a cancelled Adyen order as reversed', {
        ...failure,
        pspReference: opts.adyenOrderPspReference,
      }),
    );

    if (failures.length > 0) {
      throw failures[0].error;
    }
  }

  /**
   * Returns a map of distinct active Adyen orders found on the cart's payments, keyed by
   * adyenOrderPspReference. A payment has an active order when it is approved (authorized or
   * captured, not reverted) and carries both adyenOrderData and adyenOrderPspReference custom
   * fields. Payments sharing the same pspReference are deduplicated automatically by the Map.
   */
  private getActiveOrders(cart: Cart): Map<string, { orderData: string; paymentId: string }> {
    const activeOrders = new Map<string, { orderData: string; paymentId: string }>();
    for (const ref of cart.paymentInfo!.payments) {
      const payment = ref.obj;
      if (
        payment !== undefined &&
        isPaymentApproved(payment) &&
        payment.custom?.fields?.['adyenOrderData'] !== undefined &&
        payment.custom?.fields?.['adyenOrderPspReference'] !== undefined
      ) {
        const pspReference = payment.custom.fields['adyenOrderPspReference'] as string;
        activeOrders.set(pspReference, {
          orderData: payment.custom.fields['adyenOrderData'] as string,
          paymentId: payment.id,
        });
      }
    }
    return activeOrders;
  }
}
