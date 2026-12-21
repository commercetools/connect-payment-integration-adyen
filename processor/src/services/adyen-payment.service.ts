import {
  CommercetoolsCartService,
  CommercetoolsPaymentService,
  ErrorInvalidOperation,
  healthCheckCommercetoolsPermissions,
  statusHandler,
  Cart,
  Payment,
  CommercetoolsOrderService,
  Errorx,
  TransactionType,
  TransactionState,
  CommercetoolsPaymentMethodService,
  CommercetoolsRecurringPaymentJobService,
  ErrorRequiredField,
  ErrorResourceNotFound,
  PaymentMethod,
  TransactionData,
  ErrorInvalidField,
  ErrorInternalConstraintViolated,
  CurrencyConverters,
  CustomFieldsDraft,
  GenerateCardDetailsCustomFieldsDraft,
} from '@commercetools/connect-payments-sdk';
import { AdyenOrderService } from './adyen-order.service';
import { CheckoutOrderResponse } from '@adyen/api-library/lib/src/typings/checkout/checkoutOrderResponse';
import {
  ConfirmPaymentRequestDTO,
  ConfirmPaymentResponseDTO,
  CreateApplePaySessionRequestDTO,
  CreateApplePaySessionResponseDTO,
  CreatePaymentRequestDTO,
  CreatePaymentResponseDTO,
  CreateSessionRequestDTO,
  CreateAdvancedSessionRequestDTO,
  CreateAdvancedSessionResponseDTO,
  CreateSessionResponseDTO,
  NotificationTokenizationDTO,
  NotificationRequestDTO,
  PaymentMethodsRequestDTO,
  PaymentMethodsResponseDTO,
  GetExpressPaymentDataResponseDTO,
  GetExpressConfigResponseDTO,
  GetExpressConfigRequestDTO,
  UpdatePayPalExpressPaymentRequestDTO,
  UpdatePayPalExpressPaymentResponseDTO,
  CreateExpressPaymentResponseDTO,
  GiftCardBalanceRequestDTO,
  GiftCardBalanceResponseDTO,
} from '../dtos/adyen-payment.dto';
import { AdyenApi, isAdyenApiError, wrapAdyenError } from '../clients/adyen.client';
import { PaymentAmount } from '@commercetools/connect-payments-sdk/dist/commercetools/types/payment.type';
import {
  getCartIdFromContext,
  getCheckoutTransactionItemIdFromContext,
  getMerchantReturnUrlFromContext,
} from '../libs/fastify/context/context';
import { CreateSessionConverter } from './converters/create-session.converter';
import { CreateAdvancedSessionConverter } from './converters/create-advanced-session.converter';
import { CreatePaymentConverter } from './converters/create-payment.converter';
import { ConfirmPaymentConverter } from './converters/confirm-payment.converter';
import { NotificationConverter } from './converters/notification.converter';
import { PaymentMethodsConverter } from './converters/payment-methods.converter';
import { PaymentComponentsConverter } from './converters/payment-components.converter';
import { CapturePaymentConverter } from './converters/capture-payment.converter';
import { PaymentResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentResponse';
import {
  CancelPaymentRequest,
  CapturePaymentRequest,
  ConfigResponse,
  PaymentProviderModificationResponse,
  RefundPaymentRequest,
  ReversePaymentRequest,
  StatusResponse,
} from './types/operation.type';
import { getConfig, config } from '../config/config';
import { appLogger, paymentSDK } from '../payment-sdk';
import { AmountSchemaDTO, PaymentModificationStatus } from '../dtos/operations/payment-intents.dto';
import { AbstractPaymentService } from './abstract-payment.service';
import { SupportedPaymentComponentsSchemaDTO } from '../dtos/operations/payment-componets.dto';
import { PaymentDetailsResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentDetailsResponse';
import { CancelPaymentConverter } from './converters/cancel-payment.converter';
import { RefundPaymentConverter } from './converters/refund-payment.converter';
import { ReversePaymentConverter } from './converters/reverse-payment.converter';
import { BalanceCheckConverter } from './converters/balance-check.converter';
import { log } from '../libs/logger';
import { ApplePayPaymentSessionError, UnsupportedNotificationError } from '../errors/adyen-api.error';
import { fetch as undiciFetch, Agent, Dispatcher } from 'undici';
import { NotificationUpdatePayment } from './types/service.type';
import { PaymentCaptureResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentCaptureResponse';
import { PaymentCancelResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentCancelResponse';
import { PaymentRefundResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentRefundResponse';
import { getStoredPaymentMethodsConfig, isTokenizationEnabled } from '../config/stored-payment-methods.config';
import { StoredPaymentMethod, StoredPaymentMethodsResponse } from '../dtos/stored-payment-methods.dto';
import { NotificationTokenizationConverter } from './converters/notification-recurring.converter';
import {
  buildCheckoutTransactionItemId,
  convertAdyenCardBrandToCTFormat,
  convertPaymentMethodFromAdyenFormat,
  convertPaymentMethodToAdyenFormat,
  extractCardBrand,
  extractCollapsedTypeFromBrand,
  isCollapsedTypePayment,
  isGiftCardSplitPayment,
} from './converters/helper.converter';
import {
  AdyenPaymentCustomFieldsUpdate,
  AdyenRequestPayload,
  buildAdyenPaymentCustomFields,
  buildInterfaceInteraction,
  calculateCartRemainingAmount,
  calculatePaidCentAmount,
} from './helper.service';
import { AdyenPaymentDetailsFields } from '../custom-types/adyen-payment-details';
import { PaypalUpdateOrderRequest } from '@adyen/api-library/lib/src/typings/checkout/paypalUpdateOrderRequest';
import { randomUUID } from 'node:crypto';
import { TransactionDraftDTO, TransactionResponseDTO } from '../dtos/operations/transaction.dto';
import { CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING } from '../constants/currencies';
import { StoredPaymentMethodResource } from '@adyen/api-library/lib/src/typings/checkout/storedPaymentMethodResource';
import { CommercetoolsPaymentMethodTypes } from '@commercetools/connect-payments-sdk';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const packageJSON = require('../../package.json');

const MODIFICATION_TYPE_MAP = {
  capture: 'CapturePayment',
  refund: 'RefundPayment',
  cancel: 'CancelPayment',
  reverse: 'ReversePayment',
} as const;

export type AdyenPaymentServiceOptions = {
  ctCartService: CommercetoolsCartService;
  ctPaymentService: CommercetoolsPaymentService;
  ctOrderService: CommercetoolsOrderService;
  ctPaymentMethodService: CommercetoolsPaymentMethodService;
  ctRecurringPaymentJobService: CommercetoolsRecurringPaymentJobService;
  orderService: AdyenOrderService;
};

export class AdyenPaymentService extends AbstractPaymentService {
  private paymentMethodsConverter: PaymentMethodsConverter;
  private createSessionConverter: CreateSessionConverter;
  private createAdvancedSessionConverter: CreateAdvancedSessionConverter;
  private createPaymentConverter: CreatePaymentConverter;
  private confirmPaymentConverter: ConfirmPaymentConverter;
  private notificationConverter: NotificationConverter;
  private notificationTokenizationConverter: NotificationTokenizationConverter;
  private paymentComponentsConverter: PaymentComponentsConverter;
  private cancelPaymentConverter: CancelPaymentConverter;
  private capturePaymentConverter: CapturePaymentConverter;
  private refundPaymentConverter: RefundPaymentConverter;
  private reversePaymentConverter: ReversePaymentConverter;
  private balanceCheckConverter: BalanceCheckConverter;
  private orderService: AdyenOrderService;

  constructor(opts: AdyenPaymentServiceOptions) {
    super(
      opts.ctCartService,
      opts.ctPaymentService,
      opts.ctOrderService,
      opts.ctPaymentMethodService,
      opts.ctRecurringPaymentJobService,
    );
    this.orderService = opts.orderService;
    this.paymentMethodsConverter = new PaymentMethodsConverter(this.ctCartService);
    this.createSessionConverter = new CreateSessionConverter(this.ctCartService);
    this.createAdvancedSessionConverter = new CreateAdvancedSessionConverter(this.ctCartService);
    this.createPaymentConverter = new CreatePaymentConverter(this.ctPaymentMethodService, this.ctCartService);
    this.confirmPaymentConverter = new ConfirmPaymentConverter();
    this.notificationConverter = new NotificationConverter(this.ctPaymentService);
    this.notificationTokenizationConverter = new NotificationTokenizationConverter();
    this.paymentComponentsConverter = new PaymentComponentsConverter();
    this.cancelPaymentConverter = new CancelPaymentConverter();
    this.capturePaymentConverter = new CapturePaymentConverter(this.ctCartService, this.ctOrderService);
    this.refundPaymentConverter = new RefundPaymentConverter();
    this.balanceCheckConverter = new BalanceCheckConverter();
    this.reversePaymentConverter = new ReversePaymentConverter();
  }

  async isStoredPaymentMethodsEnabled(): Promise<boolean> {
    if (!getStoredPaymentMethodsConfig().enabled) {
      return false;
    }

    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });

    return ctCart.customerId !== undefined;
  }

  async config(): Promise<ConfigResponse> {
    const usesOwnCertificate = getConfig().adyenApplePayOwnCerticate?.length > 0;

    return {
      clientKey: getConfig().adyenClientKey,
      environment: getConfig().adyenClientEnvironment,
      applePayConfig: {
        usesOwnCertificate,
      },
      paymentComponentsConfig: this.getPaymentComponentsConfig(),
      storedPaymentMethodsConfig: {
        isEnabled: await this.isStoredPaymentMethodsEnabled(),
      },
    };
  }

  async expressConfig(opts: { data: GetExpressConfigRequestDTO }): Promise<GetExpressConfigResponseDTO> {
    const usesOwnCertificate = getConfig().adyenApplePayOwnCerticate?.length > 0;
    const config = {
      clientKey: getConfig().adyenClientKey,
      environment: getConfig().adyenClientEnvironment,
      applePayConfig: {
        usesOwnCertificate,
      },
    };

    try {
      const res = await AdyenApi().PaymentsApi.paymentMethods({
        merchantAccount: getConfig().adyenMerchantAccount,
        allowedPaymentMethods: ['paypal', 'googlepay', 'applepay'],
        countryCode: opts.data.countryCode,
      });

      return {
        config,
        methods: res.paymentMethods,
      };
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }

  async status(): Promise<StatusResponse> {
    const requiredPermissions = [
      'manage_payments',
      'view_sessions',
      'view_api_clients',
      'manage_orders',
      'introspect_oauth_tokens',
    ];

    if (isTokenizationEnabled()) {
      requiredPermissions.push('manage_payment_methods');
    }

    if (getConfig().adyenStorePaymentMethodDetailsEnabled) {
      requiredPermissions.push('manage_types');
    }

    if (getConfig().adyenRecurringPaymentsEnabled) {
      requiredPermissions.push('manage_recurring_payment_jobs');
    }

    const handler = await statusHandler({
      timeout: config.healthCheckTimeout,
      log: appLogger,
      checks: [
        healthCheckCommercetoolsPermissions({
          requiredPermissions: requiredPermissions,
          ctAuthorizationService: paymentSDK.ctAuthorizationService,
          projectKey: config.projectKey,
        }),
        async () => {
          try {
            const result = await AdyenApi().PaymentsApi.paymentMethods({
              merchantAccount: config.adyenMerchantAccount,
            });
            return {
              name: 'Adyen Status check',
              status: 'UP',
              details: {
                paymentMethods: result.paymentMethods,
              },
            };
          } catch (e) {
            return {
              name: 'Adyen Status check',
              status: 'DOWN',
              message: `Not able to talk to the Adyen API`,
              details: {
                error: e,
              },
            };
          }
        },
        () => {
          const config = getConfig();
          const usesApplePayOwnCertificate = config.adyenApplePayOwnCerticate?.length > 0;

          let status: 'UP' | 'DOWN' = 'UP';
          if (usesApplePayOwnCertificate) {
            const { adyenApplePayOwnMerchantId, adyenApplePayOwnDisplayName, adyenApplePayOwnMerchantDomain } = config;
            status =
              adyenApplePayOwnMerchantId?.length > 0 &&
              adyenApplePayOwnDisplayName?.length > 0 &&
              adyenApplePayOwnMerchantDomain?.length > 0
                ? 'UP'
                : 'DOWN';
          }

          return {
            name: 'Adyen Apple Pay config check',
            status,
            ...(status === 'DOWN' && {
              message:
                'Apple Pay configuration is not complete, please fill in all the Apple Pay "own" environment variables',
              details: {
                error:
                  'Apple Pay configuration is not complete, please fill in all the Apple Pay "own" environment variables',
              },
            }),
          };
        },
      ],
      metadataFn: async () => ({
        name: packageJSON.name,
        description: packageJSON.description,
        '@commercetools/sdk-client-v2': packageJSON.dependencies['@commercetools/sdk-client-v2'],
        '@adyen/api-library': packageJSON.dependencies['@adyen/api-library'],
      }),
    })();

    return handler.body;
  }

  async getSupportedPaymentComponents(): Promise<SupportedPaymentComponentsSchemaDTO> {
    return this.paymentComponentsConverter.convertResponse();
  }

  /**
   * Returns the payment methods for the amount that is left to pay on the cart.
   *
   * It only reads: unlike {@link createAdvancedSession}, it never cancels the active Adyen orders of the cart,
   * so the Drop-in can call it to refresh the payment methods of an ongoing partial payment.
   *
   * @param opts.data The payment methods request
   * @returns The Adyen payment methods response, filtered by the allowed payment methods
   */
  async getPaymentMethods(opts: { data: PaymentMethodsRequestDTO }): Promise<PaymentMethodsResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
      expand: ['paymentInfo.payments[*]'],
    });
    const amountPlanned = await this.getPaymentPlannedAmount(ctCart);
    const data = this.paymentMethodsConverter.convertRequest({
      data: opts.data,
      cart: ctCart,
      amountPlanned,
    });

    try {
      const res = await AdyenApi().PaymentsApi.paymentMethods(data);
      return this.paymentMethodsConverter.convertResponse({
        data: res,
      });
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }

  async createSession(opts: { data: CreateSessionRequestDTO }): Promise<CreateSessionResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
      expand: ['paymentInfo.payments[*]'],
    });

    // When partial payments are enabled, optimistically cancel any active Adyen orders (gift card
    // orders that have been partially applied but not yet fully settled). The session amount is
    // computed excluding those gift card payments — we assume the ORDER_CLOSED webhook will arrive
    // and finalise the cancellation. Payments without adyenOrderData (e.g. regular card payments)
    // are still deducted as they represent settled amounts.
    if (getConfig().adyenPartialPaymentsEnabled) {
      await this.orderService.cancelCartActiveOrders(ctCart);
    }

    const amountPlanned = await this.getPaymentPlannedAmount(ctCart);

    const adyenRequestData = this.createSessionConverter.convertRequest({
      data: opts.data,
      cart: ctCart,
      amountPlanned,
    });

    try {
      const res = await AdyenApi().PaymentsApi.sessions(adyenRequestData);
      return {
        sessionData: this.createSessionConverter.convertResponse({ response: res }),
      };
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }

  /**
   * Starts an advanced flow payment attempt, the counterpart of {@link createSession} for integrations that
   * start Adyen Web without an Adyen session.
   *
   * When partial payments are enabled it first cancels the active Adyen orders of the cart, as the session
   * creation does, because a partial payment cannot be resumed and has to start again.
   *
   * @param opts.data The advanced session request
   * @returns The amount, country, shopper email and payment methods to start Adyen Web with
   */
  async createAdvancedSession(opts: {
    data: CreateAdvancedSessionRequestDTO;
  }): Promise<CreateAdvancedSessionResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
      expand: ['paymentInfo.payments[*]'],
    });

    if (getConfig().adyenPartialPaymentsEnabled) {
      await this.orderService.cancelCartActiveOrders(ctCart);
    }

    const amountPlanned = await this.getPaymentPlannedAmount(ctCart);
    const request = this.createAdvancedSessionConverter.convertRequest({
      data: opts.data,
      cart: ctCart,
      amountPlanned,
    });

    try {
      const response = await AdyenApi().PaymentsApi.paymentMethods(request);
      return this.createAdvancedSessionConverter.convertResponse({ request, response, cart: ctCart });
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }

  private async getPaymentPlannedAmount(cart: Cart): Promise<PaymentAmount> {
    if (getConfig().adyenPartialPaymentsEnabled) {
      return this.calculateRemainingAmount(cart);
    }
    return this.ctCartService.getPlannedPaymentAmount({ cart });
  }

  /**
   * Calculates the remaining amount to be paid in the session after optimistic order cancellation.
   *
   * Gift card payments with an Adyen order are excluded because their orders are being cancelled and the
   * actual deduction will happen once the ORDER_CLOSED webhook arrives.
   *
   * @param cart The cart, with `paymentInfo.payments[*]` expanded
   * @returns The amount that is left to pay
   */
  public calculateRemainingAmount(cart: Cart): PaymentAmount {
    return calculateCartRemainingAmount(cart);
  }

  public async createPayment(opts: { data: CreatePaymentRequestDTO }): Promise<CreatePaymentResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
      expand: ['paymentInfo.payments[*]'],
    });
    const isSplitPayment = isGiftCardSplitPayment(opts.data);
    const amountPlanned = await this.getAmountToPay({
      isSplitPayment,
      paymentMethod: opts.data.paymentMethod as Record<string, string>,
      cart: ctCart,
      adyenOrderPspReference: opts.data.order?.pspReference,
    });

    const ctPayment = await this.ctPaymentService.createPayment({
      amountPlanned,
      paymentMethodInfo: {
        paymentInterface: getConfig().paymentInterface,
        method: opts.data.paymentMethod?.type,
      },
      checkoutTransactionItemId: buildCheckoutTransactionItemId(opts.data),
      ...(ctCart.customerId && { customer: { typeId: 'customer', id: ctCart.customerId } }),
      ...(!ctCart.customerId && ctCart.anonymousId && { anonymousId: ctCart.anonymousId }),
    });

    const updatedCart = await this.ctCartService.addPayment({
      resource: { id: ctCart.id, version: ctCart.version },
      paymentId: ctPayment.id,
    });

    const data = await this.createPaymentConverter.convertRequest({
      data: opts.data,
      cart: updatedCart,
      payment: ctPayment,
    });

    let res!: PaymentResponse;
    try {
      res = await AdyenApi().PaymentsApi.payments(data);
    } catch (e) {
      throw wrapAdyenError(e);
    }

    const txState = this.convertAdyenResultCode(
      res.resultCode as PaymentResponse.ResultCodeEnum,
      this.isActionRequired(res),
    );

    const interfaceInteraction = buildInterfaceInteraction('CreatePayment', data, res);
    const adyenCustomFields = await this.buildAdyenCustomFieldsUpdate(ctPayment, res);

    const updatedPayment = await this.ctPaymentService.updatePayment({
      id: ctPayment.id,
      pspReference: res.pspReference,
      transaction: {
        type: 'Authorization', //TODO: is there any case where this could be a direct charge?
        amount: ctPayment.amountPlanned,
        interactionId: res.pspReference, // Deprecated but kept for backward compatibility
        interfaceId: res.pspReference,
        state: txState,
      },
      ...('storedPaymentMethodId' in data.paymentMethod &&
        data.paymentMethod.storedPaymentMethodId && {
          paymentMethodInfo: { token: { value: data.paymentMethod.storedPaymentMethodId } },
        }),
      ...adyenCustomFields,
      pspInteractions: interfaceInteraction,
    });

    log.info(`Payment authorization processed.`, {
      paymentId: updatedPayment.id,
      interactionId: res.pspReference,
      interfaceId: res.pspReference,
      result: res.resultCode,
    });

    return {
      ...res,
      paymentReference: updatedPayment.id,
      ...(txState === 'Success' || txState === 'Pending'
        ? { merchantReturnUrl: this.buildRedirectMerchantUrl(updatedPayment.id, res.resultCode) }
        : {}),
    } as CreatePaymentResponseDTO;
  }

  public async confirmPayment(opts: { data: ConfirmPaymentRequestDTO }): Promise<ConfirmPaymentResponseDTO> {
    const ctPayment = await this.ctPaymentService.getPayment({
      id: opts.data.paymentReference,
    });

    const data = this.confirmPaymentConverter.convertRequest({
      data: opts.data,
    });

    let res!: PaymentDetailsResponse;
    try {
      res = await AdyenApi().PaymentsApi.paymentsDetails(data);
    } catch (e) {
      throw wrapAdyenError(e);
    }

    const interfaceInteraction = buildInterfaceInteraction('ConfirmPayment', data, res);
    const adyenCustomFields = await this.buildAdyenCustomFieldsUpdate(ctPayment, res);

    const updatedPayment = await this.ctPaymentService.updatePayment({
      id: ctPayment.id,
      pspReference: res.pspReference,
      transaction: {
        type: 'Authorization',
        amount: ctPayment.amountPlanned,
        interactionId: res.pspReference, // Deprecated but kept for backward compatibility
        interfaceId: res.pspReference,
        state: this.convertAdyenResultCode(res.resultCode as PaymentResponse.ResultCodeEnum, false),
      },
      ...adyenCustomFields,
      pspInteractions: interfaceInteraction,
    });

    log.info(`Payment confirmation processed.`, {
      paymentId: updatedPayment.id,
      interactionId: res.pspReference,
      interfaceId: res.pspReference,
      result: res.resultCode,
    });

    return {
      ...res,
      paymentReference: updatedPayment.id,
      merchantReturnUrl: this.buildRedirectMerchantUrl(updatedPayment.id, res.resultCode),
    } as ConfirmPaymentResponseDTO;
  }

  public async createExpressPayment(opts: { data: CreatePaymentRequestDTO }): Promise<CreateExpressPaymentResponseDTO> {
    if (opts.data.paymentMethod?.type === 'paypal') {
      return this.processPaypalExpress(opts.data);
    }

    return this.processOtherExpressMethods(opts.data);
  }

  public async confirmExpressPayment(opts: { data: ConfirmPaymentRequestDTO }): Promise<ConfirmPaymentResponseDTO> {
    let ctCart;
    ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });

    const amountPlanned = await this.ctCartService.getPaymentAmount({ cart: ctCart });

    const ctPayment = await this.ctPaymentService.createPayment({
      amountPlanned,
      paymentMethodInfo: {
        paymentInterface: getConfig().paymentInterface,
        method: opts.data.paymentMethod,
      },
      checkoutTransactionItemId: getCheckoutTransactionItemIdFromContext(),
      ...(ctCart.customerId && {
        customer: {
          typeId: 'customer',
          id: ctCart.customerId,
        },
      }),
      ...(!ctCart.customerId &&
        ctCart.anonymousId && {
          anonymousId: ctCart.anonymousId,
        }),
    });

    ctCart = await this.ctCartService.addPayment({
      resource: {
        id: ctCart.id,
        version: ctCart.version,
      },
      paymentId: ctPayment.id,
    });

    const data = this.confirmPaymentConverter.convertRequest({
      data: opts.data,
    });

    let res!: PaymentDetailsResponse;
    try {
      res = await AdyenApi().PaymentsApi.paymentsDetails(data);
    } catch (e) {
      throw wrapAdyenError(e);
    }

    const interfaceInteraction = buildInterfaceInteraction('ConfirmPayment', data, res);
    const adyenCustomFields = await this.buildAdyenCustomFieldsUpdate(ctPayment, res);

    const updatedPayment = await this.ctPaymentService.updatePayment({
      id: ctPayment.id,
      pspReference: res.pspReference,
      transaction: {
        type: 'Authorization',
        amount: {
          centAmount: res.amount?.value || ctPayment.amountPlanned.centAmount,
          currencyCode: res.amount?.currency || ctPayment.amountPlanned.currencyCode,
        },
        interactionId: res.pspReference, // Deprecated but kept for backward compatibility
        interfaceId: res.pspReference,
        state: this.convertAdyenResultCode(res.resultCode as PaymentResponse.ResultCodeEnum, false),
      },
      ...adyenCustomFields,
      pspInteractions: interfaceInteraction,
    });

    log.info(`Payment confirmation processed.`, {
      cartId: ctCart.id,
      paymentId: updatedPayment.id,
      interactionId: res.pspReference,
      interfaceId: res.pspReference,
      result: res.resultCode,
    });

    return {
      ...res,
      paymentReference: updatedPayment.id,
      merchantReturnUrl: this.buildRedirectMerchantUrl(updatedPayment.id, res.resultCode),
    } as ConfirmPaymentResponseDTO;
  }

  public async processNotification(opts: { data: NotificationRequestDTO }): Promise<void> {
    log.info('Processing notification', { notification: JSON.stringify(opts.data) });
    try {
      const updateDataList = await this.notificationConverter.convert(opts);

      for (const updateData of updateDataList) {
        await this.applyNotificationUpdate(updateData, opts.data);
      }
    } catch (e) {
      if (e instanceof UnsupportedNotificationError) {
        log.info('Unsupported notification received', { notification: JSON.stringify(opts.data) });
        return;
      } else if (e instanceof Errorx && e.code === 'ResourceNotFound') {
        log.info('Payment not found hence accepting the notification', { notification: JSON.stringify(opts.data) });
        return;
      }

      log.error('Error processing notification', { error: e });
      throw e;
    }
  }

  public async processNotificationTokenization(opts: { data: NotificationTokenizationDTO }): Promise<void> {
    const notificationLogObject = {
      notification: {
        createdAt: opts.data.createdAt,
        environment: opts.data.environment,
        eventId: opts.data.eventId,
        type: opts.data.type,
        version: opts.data.version,
        data: {
          merchantAccount: opts.data.data.merchantAccount,
          shopperReference: opts.data.data.shopperReference,
          type: opts.data.data.type,
        },
      },
    };

    log.info('Processing notification tokenization', notificationLogObject);

    try {
      const actions = await this.notificationTokenizationConverter.convert(opts);

      if (!actions.draft) {
        return;
      }

      const paymentMethod = await this.getOrCreateTokenizedPaymentMethod(actions.draft, notificationLogObject);

      const payment = await this.linkPaymentToTokenizedPaymentMethod({
        eventId: opts.data.eventId,
        tokenValue: actions.draft.token,
        notificationLogObject,
      });

      if (payment) {
        await this.createRecurringPaymentJobIfEnabled(payment, paymentMethod);
      }
    } catch (e) {
      if (e instanceof UnsupportedNotificationError) {
        log.info('Unsupported notification received', {
          notificationLogObject,
        });

        return;
      }

      log.error('Error processing notification', { error: e, notificationLogObject });
      throw e;
    }
  }

  private async getOrCreateTokenizedPaymentMethod(
    draft: CommercetoolsPaymentMethodTypes.SavePaymentMethodDraft,
    notificationLogObject: object,
  ): Promise<PaymentMethod> {
    try {
      const existingPaymentMethod = await this.ctPaymentMethodService.getByTokenValue({
        customerId: draft.customerId,
        paymentInterface: draft.paymentInterface,
        interfaceAccount: draft.interfaceAccount,
        tokenValue: draft.token,
      });

      log.info(
        'Stored payment method already exists in CT for the given customer, paymentInterface, interfaceAccount and token combination. Reusing it instead of creating a new one.',
        {
          notification: notificationLogObject,
          paymentMethod: {
            id: existingPaymentMethod.id,
            customer: draft.customerId,
            paymentInterface: draft.paymentInterface,
            interfaceAccount: draft.interfaceAccount,
            method: draft.method,
          },
        },
      );

      return existingPaymentMethod;
    } catch (e) {
      if (!(e instanceof ErrorResourceNotFound)) {
        throw e;
      }
    }

    const newlyCreatedPaymentMethod = await this.ctPaymentMethodService.save(draft);

    log.info('Created new payment method used for tokenization', {
      notification: notificationLogObject,
      paymentMethod: {
        id: newlyCreatedPaymentMethod.id,
        customer: newlyCreatedPaymentMethod.customer,
        paymentInterface: newlyCreatedPaymentMethod.paymentInterface,
        interfaceAccount: newlyCreatedPaymentMethod.interfaceAccount,
        method: newlyCreatedPaymentMethod.method,
      },
    });

    return newlyCreatedPaymentMethod;
  }

  /**
   * Sets the token value on the payment that triggered this notification. Must run regardless of
   * whether the payment method was just created or already existed, since a shopper can re-use an
   * already-tokenized payment method on a new order.
   */
  private async linkPaymentToTokenizedPaymentMethod(opts: {
    eventId: string;
    tokenValue: string;
    notificationLogObject: object;
  }): Promise<Payment | undefined> {
    const payments = await this.ctPaymentService.findPaymentsByInterfaceId({ interfaceId: opts.eventId });

    if (payments.length !== 1) {
      log.warn('0 or more then 1 payments for the given Adyen PsP reference which should not happen', {
        notification: opts.notificationLogObject,
        paymentCount: payments.length,
        payments: payments.map((pm) => pm.id),
      });

      return undefined;
    }

    await this.ctPaymentService.updatePayment({
      id: payments[0].id,
      paymentMethodInfo: {
        token: {
          value: opts.tokenValue,
        },
      },
    });

    return payments[0];
  }

  private async createRecurringPaymentJobIfEnabled(payment: Payment, paymentMethod: PaymentMethod): Promise<void> {
    if (!getConfig().adyenRecurringPaymentsEnabled) {
      return;
    }

    const recurringPaymentJob = await this.ctRecurringPaymentJobService.createRecurringPaymentJobIfApplicable({
      originPayment: {
        id: payment.id,
        typeId: 'payment',
      },
      paymentMethod: {
        id: paymentMethod.id,
        typeId: 'payment-method',
      },
    });

    if (recurringPaymentJob) {
      log.info('Created recurring payment job for stored payment method', {
        recurringPaymentJobId: recurringPaymentJob.id,
        paymentMethodId: paymentMethod.id,
      });
    }
  }

  async capturePayment(request: CapturePaymentRequest): Promise<PaymentProviderModificationResponse> {
    log.info(`Processing payment modification.`, {
      paymentId: request.payment.id,
      action: 'capturePayment',
    });

    const response = await this.processPaymentModificationInternal({
      request,
      transactionType: 'Charge',
      adyenOperation: 'capture',
      amount: request.amount,
    });

    log.info(`Payment modification completed.`, {
      paymentId: request.payment.id,
      action: 'capturePayment',
      result: response.outcome,
    });

    return response;
  }

  async cancelPayment(request: CancelPaymentRequest): Promise<PaymentProviderModificationResponse> {
    log.info(`Processing payment modification.`, {
      paymentId: request.payment.id,
      action: 'cancelPayment',
    });

    const response = await this.processPaymentModificationInternal({
      request,
      transactionType: 'CancelAuthorization',
      adyenOperation: 'cancel',
      amount: request.payment.amountPlanned,
    });

    log.info(`Payment modification completed.`, {
      paymentId: request.payment.id,
      action: 'cancelPayment',
      result: response.outcome,
    });

    return response;
  }

  async refundPayment(request: RefundPaymentRequest): Promise<PaymentProviderModificationResponse> {
    log.info(`Processing payment modification.`, {
      paymentId: request.payment.id,
      action: 'refundPayment',
    });

    const response = await this.processPaymentModificationInternal({
      request,
      transactionType: 'Refund',
      adyenOperation: 'refund',
      amount: request.amount,
    });

    log.info(`Payment modification completed.`, {
      paymentId: request.payment.id,
      action: 'refundPayment',
      result: response.outcome,
    });

    return response;
  }

  async reversePayment(request: ReversePaymentRequest): Promise<PaymentProviderModificationResponse> {
    log.info(`Processing payment modification.`, {
      paymentId: request.payment.id,
      action: 'reversePayment',
    });

    const transactionStateChecker = (transactionType: TransactionType, states: TransactionState[]) =>
      this.ctPaymentService.hasTransactionInState({ payment: request.payment, transactionType, states });

    const hasCharge = transactionStateChecker('Charge', ['Success']);
    const hasAuthorization = transactionStateChecker('Authorization', ['Success']);

    let transactionType: 'Refund' | 'CancelAuthorization';
    if (hasCharge) {
      transactionType = 'Refund';
    } else if (hasAuthorization) {
      transactionType = 'CancelAuthorization';
    } else {
      throw new ErrorInvalidOperation(`There is no successful payment transaction to reverse.`);
    }

    const adyenOrder = this.getAdyenOrderReference(request.payment);

    const response = adyenOrder
      ? await this.reverseOrderPayment({ request, transactionType, ...adyenOrder })
      : await this.processPaymentModificationInternal({
          request,
          transactionType,
          adyenOperation: 'reverse',
          amount: request.payment.amountPlanned,
        });

    log.info(`Payment modification completed.`, {
      paymentId: request.payment.id,
      action: 'reversePayment',
      result: response.outcome,
    });

    return response;
  }

  /**
   * Returns the Adyen order reference for a payment that is part of a partial/multi payment
   * (gift card + card), or undefined if the payment was not created as part of such an order.
   */
  private getAdyenOrderReference(
    payment: Payment,
  ): { adyenOrderData: string; adyenOrderPspReference: string } | undefined {
    const adyenOrderData = payment.custom?.fields?.['adyenOrderData'] as string | undefined;
    const adyenOrderPspReference = payment.custom?.fields?.['adyenOrderPspReference'] as string | undefined;

    return adyenOrderData && adyenOrderPspReference ? { adyenOrderData, adyenOrderPspReference } : undefined;
  }

  /**
   * Reverses a payment that belongs to an Adyen order (partial/multi payments, e.g. gift card + card)
   * by cancelling the order itself instead of calling the modification API on the individual payment.
   */
  private async reverseOrderPayment(opts: {
    request: ReversePaymentRequest;
    transactionType: 'Refund' | 'CancelAuthorization';
    adyenOrderData: string;
    adyenOrderPspReference: string;
  }): Promise<PaymentProviderModificationResponse> {
    const { request, transactionType, adyenOrderData, adyenOrderPspReference } = opts;

    await this.ctPaymentService.updatePayment({
      id: request.payment.id,
      transaction: {
        type: transactionType,
        amount: request.payment.amountPlanned,
        state: 'Initial',
      },
    });

    const adyenResponse = await this.orderService.cancelOrder({
      data: { orderData: adyenOrderData, pspReference: adyenOrderPspReference },
    });

    log.info(`Adyen order cancellation requested as part of payment reversal.`, {
      paymentId: request.payment.id,
      adyenOrderPspReference,
      cancellationRequestPspReference: adyenResponse.pspReference,
    });

    await this.ctPaymentService.updatePayment({
      id: request.payment.id,
      transaction: {
        type: transactionType,
        amount: request.payment.amountPlanned,
        interactionId: adyenOrderPspReference, // Deprecated but kept for backward compatibility
        interfaceId: adyenOrderPspReference,
        state: this.convertPaymentModificationOutcomeToState(PaymentModificationStatus.RECEIVED),
      },
    });

    return { outcome: PaymentModificationStatus.RECEIVED, pspReference: adyenOrderPspReference };
  }

  private async handleTransactionRecurringType(transactionDraft: TransactionDraftDTO): Promise<TransactionResponseDTO> {
    // Perform validations
    if (!isTokenizationEnabled()) {
      throw new ErrorInvalidOperation(
        'The stored-payment-methods feature is disabled and thus cannot request an transaction using stored-payment-methods',
      );
    }

    const ctCart = await this.ctCartService.getCart({ id: transactionDraft.cartId });

    if (!ctCart.customerId) {
      throw new ErrorInternalConstraintViolated(
        'The cart associated with this transaction does not have a customerId set.',
        {
          privateFields: {
            cart: {
              id: ctCart.id,
            },
            checkoutTransactionItemId: transactionDraft.checkoutTransactionItemId,
          },
        },
      );
    }

    const cartAmount = await this.ctCartService.getPaymentAmount({ cart: ctCart });

    if (transactionDraft.amount) {
      if (transactionDraft.amount.currencyCode !== cartAmount.currencyCode) {
        throw new ErrorInvalidField(
          'amount.currencyCode',
          transactionDraft.amount.currencyCode,
          cartAmount.currencyCode,
        );
      }

      if (transactionDraft.amount.centAmount > cartAmount.centAmount) {
        throw new ErrorInvalidField(
          'amount.centAmount',
          String(transactionDraft.amount.centAmount),
          `<= ${cartAmount.centAmount}`,
        );
      }
    }

    if (!transactionDraft.paymentMethodId) {
      throw new ErrorRequiredField('paymentMethodId', {
        privateMessage: 'paymentMethodId is not set on the transaction draft',
        privateFields: {
          cart: {
            id: ctCart.id,
          },
          checkoutTransactionItemId: transactionDraft.checkoutTransactionItemId,
        },
      });
    }

    const paymentMethod = await this.ctPaymentMethodService.get({
      id: transactionDraft.paymentMethodId,
      customerId: ctCart.customerId,
      paymentInterface: getStoredPaymentMethodsConfig().config.paymentInterface,
      interfaceAccount: getStoredPaymentMethodsConfig().config.interfaceAccount,
    });

    if (!paymentMethod.token) {
      throw new ErrorInternalConstraintViolated('The referenced payment method does not have a token set.', {
        privateFields: {
          cart: {
            id: ctCart.id,
          },
          checkoutTransactionItemId: transactionDraft.checkoutTransactionItemId,
          paymentMethod: {
            id: paymentMethod.id,
          },
        },
      });
    }

    const amountPlanned = transactionDraft.amount ?? cartAmount;

    const newlyCreatedPayment = await this.ctPaymentService.createPayment({
      amountPlanned,
      checkoutTransactionItemId: transactionDraft.checkoutTransactionItemId,
      paymentMethodInfo: {
        paymentInterface: getConfig().paymentInterface,
        token: {
          value: paymentMethod.token.value,
        },
        ...(paymentMethod.method && { method: paymentMethod.method }),
      },
      customer: {
        typeId: 'customer',
        id: ctCart.customerId,
      },
    });

    await this.ctCartService.addPayment({
      resource: {
        id: ctCart.id,
        version: ctCart.version,
      },
      paymentId: newlyCreatedPayment.id,
    });

    // Execute Authorization payment request to Adyen
    let res: PaymentResponse;

    const data = await this.createPaymentConverter.convertPaymentRequestForRecurringTokenPayments({
      cart: ctCart,
      payment: newlyCreatedPayment,
      paymentMethod: paymentMethod,
      futureOrderNumber: transactionDraft.futureOrderNumber,
    });

    try {
      res = await AdyenApi().PaymentsApi.payments(data, { idempotencyKey: transactionDraft.idempotencyKey });
    } catch (e) {
      throw wrapAdyenError(e);
    }

    const txState = this.convertAdyenResultCode(res.resultCode as PaymentResponse.ResultCodeEnum, false);

    const interfaceInteraction = buildInterfaceInteraction('CreatePayment', data, res);

    const updatedPayment = await this.ctPaymentService.updatePayment({
      id: newlyCreatedPayment.id,
      pspReference: res.pspReference,
      transaction: {
        amount: amountPlanned,
        type: 'Authorization',
        state: txState,
        interactionId: res.pspReference, // Deprecated but kept for backward compatibility
        interfaceId: res.pspReference,
      },
      pspInteractions: interfaceInteraction,
    });

    log.info('Payment authorization processed for recurring payment', {
      paymentId: updatedPayment.id,
      interactionId: res.pspReference,
      interfaceId: res.pspReference,
      result: res.resultCode,
    });

    if (txState === 'Failure') {
      const reason = res.refusalReason ? `with reason "${res.refusalReason}"` : '';
      return {
        transactionStatus: {
          errors: [
            {
              code: 'PaymentRejected',
              message: `Payment '${newlyCreatedPayment.id}' has been rejected ${reason}"`,
            },
          ],
          state: 'Failed',
        },
        paymentId: updatedPayment.id,
      };
    }

    if (txState === 'Success') {
      return {
        transactionStatus: {
          errors: [],
          state: 'Completed',
        },
        paymentId: updatedPayment.id,
      };
    }

    return {
      transactionStatus: {
        errors: [],
        state: 'Pending',
      },
      paymentId: updatedPayment.id,
    };
  }

  async handleTransaction(transactionDraft: TransactionDraftDTO): Promise<TransactionResponseDTO> {
    if (transactionDraft.type === 'Recurring') {
      return await this.handleTransactionRecurringType(transactionDraft);
    }

    throw new ErrorInvalidField('type', transactionDraft.type || 'not-provided', 'Recurring');
  }

  /**
   * Returns "cart.customerId" from the cart that is present in the context. If the "cart.customerId" is not set then an "ErrorInternalConstraintViolated" will be thrown.
   */
  async getCustomerIdFromCart(): Promise<string> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });

    const customerId = ctCart.customerId;

    if (!customerId) {
      throw new ErrorInternalConstraintViolated('The cart does not have a customerId set.', {
        privateFields: {
          cart: {
            id: ctCart.id,
          },
        },
      });
    }

    return customerId;
  }

  /**
   * Adyen is the source of truth for *which* tokens exist for the customer (commercetools can be
   * missing tokens that were imported into Adyen from another PSP, e.g. Braintree). commercetools
   * is only the store for the metadata Adyen doesn't have (our own `id` used for delete,
   * `createdAt`, `default`). Any Adyen token without a matching record is an "orphan" and gets
   * persisted on the fly, within this same call, by reconcileOrphanAdyenToken().
   */
  async getStoredPaymentMethods(): Promise<StoredPaymentMethodsResponse> {
    const customerId = await this.getCustomerIdFromCart();
    const { paymentInterface, interfaceAccount, supportedPaymentMethodTypes } = getStoredPaymentMethodsConfig().config;

    const shouldShowStoredPaymentMethod = (method: string) => {
      return supportedPaymentMethodTypes[method]?.oneOffPayments;
    };

    // Fetched in parallel: neither call depends on the other's result.
    const [adyenTokenDetails, ctStoredPaymentMethods] = await Promise.all([
      AdyenApi().RecurringApi.getTokensForStoredPaymentDetails(customerId, getConfig().adyenMerchantAccount),
      this.ctPaymentMethodService.find({
        customerId,
        paymentInterface,
        interfaceAccount,
      }),
    ]);

    const adyenStoredPaymentMethods = adyenTokenDetails.storedPaymentMethods ?? [];

    // Nothing in Adyen means nothing to show, regardless of what commercetools has (a record without a
    // matching Adyen token is a stale/deleted token and must not be surfaced to the customer).
    if (adyenStoredPaymentMethods.length <= 0) {
      return { storedPaymentMethods: [] };
    }

    // Index commercetools records by token value so each Adyen token can find a match
    // directly, instead of scanning the array per token.
    const ctPaymentMethodByToken = new Map(
      ctStoredPaymentMethods.results.map((paymentMethod) => [paymentMethod.token?.value, paymentMethod]),
    );

    const storedPaymentMethods = await Promise.all(
      adyenStoredPaymentMethods.map((adyenToken) =>
        this.resolveStoredPaymentMethod(adyenToken, ctPaymentMethodByToken.get(adyenToken.id), {
          customerId,
          paymentInterface,
          interfaceAccount,
        }),
      ),
    );

    return {
      storedPaymentMethods: storedPaymentMethods.filter(
        (paymentMethod): paymentMethod is NonNullable<typeof paymentMethod> => {
          if (!paymentMethod) {
            return false;
          }
          return shouldShowStoredPaymentMethod(convertPaymentMethodToAdyenFormat(paymentMethod.type));
        },
      ),
    };
  }

  /**
   * Turns one Adyen token into a response entry. Reconciles it into commercetools first if
   * `ctPaymentMethod` is undefined (no matching record yet). Returns undefined if reconciliation
   * fails, so this token is simply left out of the response (see reconcileOrphanAdyenToken()).
   */
  private async resolveStoredPaymentMethod(
    adyenToken: StoredPaymentMethodResource,
    ctPaymentMethod: PaymentMethod | undefined,
    context: { customerId: string; paymentInterface: string; interfaceAccount?: string },
  ): Promise<StoredPaymentMethod | undefined> {
    const paymentMethod = ctPaymentMethod ?? (await this.reconcileOrphanAdyenToken(adyenToken, context));

    return paymentMethod ? this.mapToStoredPaymentMethod(paymentMethod, adyenToken) : undefined;
  }

  /**
   * Combines the commercetools record (id, createdAt, default) with Adyen's display data
   * (brand, last four & expiry date) into the response DTO. Used for both already reconciled and
   * newly created records.
   */
  private mapToStoredPaymentMethod(
    ctPaymentMethod: PaymentMethod,
    adyenToken: StoredPaymentMethodResource,
  ): StoredPaymentMethod {
    const mappedResponse = {
      id: ctPaymentMethod.id,
      createdAt: ctPaymentMethod.createdAt,
      isDefault: ctPaymentMethod.default,
      token: ctPaymentMethod.token?.value || adyenToken.id || '',
      type: ctPaymentMethod.method || convertPaymentMethodFromAdyenFormat(adyenToken.type as string) || '',
      displayOptions: {
        brand: {
          key: convertAdyenCardBrandToCTFormat(extractCardBrand(adyenToken.brand)),
        },
        endDigits: adyenToken.lastFour,
        expiryMonth: adyenToken.expiryMonth ? Number(adyenToken.expiryMonth) : undefined,
        expiryYear: adyenToken.expiryYear ? Number(adyenToken.expiryYear) : undefined,
      },
    };
    // Adyen collapses some payment methods (e.g. Google Pay, Bancontact card) into a generic
    // 'scheme' token, encoding the real payment method type in the brand instead (e.g.
    // 'amex_googlepay', 'bcmc'). If so, the type of the payment method should be that real type
    // instead of 'scheme/card'.
    if (adyenToken.brand && isCollapsedTypePayment(adyenToken.brand)) {
      const collapsedType = extractCollapsedTypeFromBrand(adyenToken.brand);
      if (collapsedType) {
        mappedResponse.type = convertPaymentMethodFromAdyenFormat(collapsedType);
      }
    }
    return mappedResponse;
  }

  /**
   * Persists a PaymentMethod in commercetools for a token that exists in Adyen but was never
   * recorded there (e.g. imported from another PSP). Self-heals on the next call if persistence
   * fails here.
   */
  private async reconcileOrphanAdyenToken(
    adyenToken: StoredPaymentMethodResource,
    context: { customerId: string; paymentInterface: string; interfaceAccount?: string },
  ): Promise<PaymentMethod | undefined> {
    const { customerId, paymentInterface, interfaceAccount } = context;

    try {
      // Always created with default: false
      const customFields = this.getPaymentMethodCustomFieldsDraft(adyenToken);
      const collapsedType = extractCollapsedTypeFromBrand(adyenToken.brand);
      const createdPaymentMethod = await this.ctPaymentMethodService.save({
        customerId,
        token: adyenToken.id || '',
        paymentInterface,
        interfaceAccount,
        method: convertPaymentMethodFromAdyenFormat(collapsedType ?? (adyenToken.type as string)),
        customFields,
      });

      log.info('Created payment-method in commercetools for orphaned Adyen token', {
        customer: { id: customerId, type: 'customer' },
        paymentMethod: { id: createdPaymentMethod.id, type: 'payment-method' },
      });

      return createdPaymentMethod;
    } catch (error) {
      if (error instanceof ErrorInternalConstraintViolated) {
        // save() already checked for a record with this token.value and found one, a concurrent
        // request (or another in-flight tab) beat us to reconciling it. Not a real failure: fetch
        // the record that now exists instead of dropping a token the customer does have.
        return this.fetchConcurrentlyCreatedPaymentMethod(adyenToken, context);
      }

      // Any other failure (e.g. a transient commercetools outage): log and give up on this one
      // token. We deliberately don't fail the whole request for one bad token.
      // The token simply won't appear until a later call successfully reconciles it.
      log.warn('Could not create payment-method in commercetools for orphaned Adyen token; omitting from response', {
        error,
        customer: { id: customerId, type: 'customer' },
      });

      return undefined;
    }
  }

  private getPaymentMethodCustomFieldsDraft(adyenToken?: StoredPaymentMethodResource): CustomFieldsDraft | undefined {
    if (!getConfig().adyenStorePaymentMethodDetailsEnabled || !adyenToken) {
      return undefined;
    }

    switch (adyenToken.type) {
      case 'scheme':
      case 'googlepay': {
        return GenerateCardDetailsCustomFieldsDraft({
          brand: convertAdyenCardBrandToCTFormat(extractCardBrand(adyenToken.brand)),
          lastFour: adyenToken.lastFour,
          ...(adyenToken.expiryMonth ? { expiryMonth: Number(adyenToken.expiryMonth) } : undefined),
          ...(adyenToken.expiryYear ? { expiryYear: Number(adyenToken.expiryYear) } : undefined),
        });
      }
      default: {
        return undefined;
      }
    }
  }

  /**
   * Fetches the commercetools record for a token that reconcileOrphanAdyenToken() failed to
   * create because it already exists: i.e. another concurrent request won the
   * race and created it first. Returns undefined if even this lookup fails, in which case the
   * token is left out of the response until a later call reconciles it successfully.
   */
  private async fetchConcurrentlyCreatedPaymentMethod(
    adyenToken: StoredPaymentMethodResource,
    context: { customerId: string; paymentInterface: string; interfaceAccount?: string },
  ): Promise<PaymentMethod | undefined> {
    const { customerId, paymentInterface, interfaceAccount } = context;

    try {
      return await this.ctPaymentMethodService.getByTokenValue({
        customerId,
        tokenValue: adyenToken.id || '',
        paymentInterface,
        interfaceAccount,
      });
    } catch (error) {
      log.warn('Could not fetch concurrently-created payment-method in commercetools for orphaned Adyen token', {
        error,
        customer: { id: customerId, type: 'customer' },
      });
      return undefined;
    }
  }

  async deleteStoredPaymentMethodViaCart(id: string): Promise<void> {
    const customerId = await this.getCustomerIdFromCart();

    await this.deleteStoredPaymentMethod(id, customerId);
  }

  async deleteStoredPaymentMethod(id: string, customerId: string): Promise<void> {
    const paymentMethod = await this.ctPaymentMethodService.get({
      customerId: customerId,
      paymentInterface: getStoredPaymentMethodsConfig().config.paymentInterface,
      interfaceAccount: getStoredPaymentMethodsConfig().config.interfaceAccount,
      id,
    });

    try {
      await this.ctPaymentMethodService.delete({
        customerId: customerId,
        id: paymentMethod.id,
        version: paymentMethod.version,
      });

      log.info('Successfully deleted payment-method in CT', {
        customer: { id: customerId, type: 'customer' },
        paymentMethod: { id: paymentMethod.id, type: 'payment-method', version: paymentMethod.version },
      });
    } catch (error) {
      log.error('Could not delete payment-method in CT', {
        error,
        customer: { id: customerId, type: 'customer' },
        paymentMethod: { id: paymentMethod.id, type: 'payment-method' },
      });

      throw error;
    }

    await this.deleteTokenInAdyen(customerId, paymentMethod);
  }

  async updatePayPalExpressOrder(opts: {
    data: UpdatePayPalExpressPaymentRequestDTO;
  }): Promise<UpdatePayPalExpressPaymentResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });
    const amountPlanned = await this.ctCartService.getPaymentAmount({ cart: ctCart });

    const enrichedDelivery = opts.data.deliveryMethods.map((deliveryMethod) => {
      if (deliveryMethod.selected) {
        // HINT: this computation is a walk-around to a problem we have with paypal express. An initial order is created for example with total amount 854 cents
        // If a delivery method causes a discount to be applied to the cart, the new total won't be same as the original amount + deliveryMethod.amount, which is a
        // validation paypal does on their end thus leading to a 422 error.
        //==>
        // This computation below makes sure that if there is an extra discount applied due to the selected delivery method, that the discount is subtracted from the delivery amount.
        // And thus passing this paypal total price validation. We can look into making this better in the future.
        const discount =
          opts.data.originalAmount.centAmount + (deliveryMethod.amount?.value || 0) - amountPlanned.centAmount;
        const shippingAmountWithDiscount = (deliveryMethod.amount?.value || 0) - discount;

        return {
          ...deliveryMethod,
          amount: {
            value: CurrencyConverters.convertWithMapping({
              mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
              amount: shippingAmountWithDiscount,
              currencyCode: amountPlanned.currencyCode,
            }),
            currency: amountPlanned.currencyCode,
          },
        };
      }

      return {
        ...deliveryMethod,
        amount: {
          value: CurrencyConverters.convertWithMapping({
            mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
            amount: deliveryMethod.amount?.value as number,
            currencyCode: deliveryMethod.amount?.currency as string,
          }),
          currency: deliveryMethod.amount?.currency as string,
        },
      };
    });

    const requestData: PaypalUpdateOrderRequest = {
      ...opts.data,
      deliveryMethods: enrichedDelivery,
      pspReference: opts.data.pspReference,
      amount: {
        currency: amountPlanned.currencyCode,
        value: CurrencyConverters.convertWithMapping({
          mapping: CURRENCIES_FROM_ISO_TO_ADYEN_MAPPING,
          amount: amountPlanned.centAmount,
          currencyCode: amountPlanned.currencyCode,
        }),
      },
    };

    const res = await AdyenApi().UtilityApi.updatesOrderForPaypalExpressCheckout(requestData);

    return res;
  }

  async getExpressPaymentData(): Promise<GetExpressPaymentDataResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });

    return {
      totalPrice: {
        currencyCode: ctCart.taxedPrice?.totalGross.currencyCode || ctCart.totalPrice.currencyCode,
        centAmount: ctCart.taxedPrice?.totalGross.centAmount || ctCart.totalPrice.centAmount,
        fractionDigits: ctCart.taxedPrice?.totalGross.fractionDigits || ctCart.totalPrice.fractionDigits,
      },
      lineItems: [
        {
          name: 'Subtotal',
          amount: {
            centAmount: ctCart.taxedPrice?.totalNet.centAmount || ctCart.totalPrice.centAmount,
            currencyCode: ctCart.taxedPrice?.totalNet.currencyCode || ctCart.totalPrice.currencyCode,
            fractionDigits: ctCart.taxedPrice?.totalNet.fractionDigits || ctCart.totalPrice.fractionDigits,
          },
          type: 'SUBTOTAL',
        },
        ...(ctCart.taxedPrice
          ? [
              {
                name: 'Tax',
                amount: {
                  centAmount: ctCart.taxedPrice?.totalTax?.centAmount || 0,
                  currencyCode: ctCart.taxedPrice?.totalTax?.currencyCode || ctCart.totalPrice.currencyCode,
                  fractionDigits: ctCart.taxedPrice?.totalTax?.fractionDigits || ctCart.totalPrice.fractionDigits,
                },
                type: 'TAX',
              },
            ]
          : []),
      ],
      currencyCode: ctCart.taxedPrice?.totalGross.currencyCode || ctCart.totalPrice.currencyCode,
    };
  }

  private async deleteTokenInAdyen(
    customerId: string,
    ctPaymentMethod: Pick<PaymentMethod, 'id' | 'version' | 'token'>,
  ) {
    const maxRetries = 3;
    let attempt = 1;

    do {
      try {
        await AdyenApi().RecurringApi.deleteTokenForStoredPaymentDetails(
          ctPaymentMethod.token!.value,
          customerId,
          getConfig().adyenMerchantAccount,
        );

        log.info('Successfully deleted token in Adyen', {
          customer: { id: customerId, type: 'customer' },
          paymentMethod: { id: ctPaymentMethod.id, type: 'payment-method', version: ctPaymentMethod.version },
        });

        break;
      } catch (error) {
        const wrappedAdyenError = wrapAdyenError(error);

        const errorLogObject = {
          error,
          retry: {
            attempt,
            maxRetries,
          },
          customer: { id: customerId, type: 'customer' },
          paymentMethod: { id: ctPaymentMethod.id, type: 'payment-method' },
        };

        if (isAdyenApiError(wrappedAdyenError)) {
          if (wrappedAdyenError.httpErrorStatus === 404) {
            break;
          }

          if (wrappedAdyenError.httpErrorStatus === 401 || wrappedAdyenError.httpErrorStatus === 403) {
            log.error('Could not delete payment-method in Adyen due to credential problems', {
              ...errorLogObject,
              httpStatusCode: wrappedAdyenError.httpErrorStatus,
            });
            break;
          }
        }

        if (attempt === maxRetries) {
          log.error('Could not delete payment-method in Adyen and maximum attempt reached', errorLogObject);
          throw wrappedAdyenError;
        }

        log.warn('Could not delete payment-method in Adyen, retrying...', errorLogObject);

        attempt += 1;
      }
    } while (attempt <= maxRetries);
  }

  private async processPaymentModificationInternal(opts: {
    request: CapturePaymentRequest | CancelPaymentRequest | RefundPaymentRequest | ReversePaymentRequest;
    transactionType: 'Charge' | 'Refund' | 'CancelAuthorization';
    adyenOperation: 'capture' | 'refund' | 'cancel' | 'reverse';
    amount: AmountSchemaDTO;
  }): Promise<PaymentProviderModificationResponse> {
    const { request, transactionType, adyenOperation, amount } = opts;
    await this.ctPaymentService.updatePayment({
      id: request.payment.id,
      transaction: {
        type: transactionType,
        amount,
        state: 'Initial',
      },
    });

    const interfaceId = this.resolveModificationReference(request.payment);

    const { adyenRequest, adyenResponse } = await this.makeCallToAdyenInternal(interfaceId, adyenOperation, request);

    const interfaceInteraction = buildInterfaceInteraction(
      MODIFICATION_TYPE_MAP[adyenOperation],
      adyenRequest,
      adyenResponse,
    );

    await this.ctPaymentService.updatePayment({
      id: request.payment.id,
      transaction: {
        type: transactionType,
        amount,
        interactionId: adyenResponse.pspReference, // Deprecated but kept for backward compatibility
        interfaceId: adyenResponse.pspReference,
        state: this.convertPaymentModificationOutcomeToState(PaymentModificationStatus.RECEIVED),
      },
      pspInteractions: interfaceInteraction,
    });

    return { outcome: PaymentModificationStatus.RECEIVED, pspReference: adyenResponse.pspReference };
  }

  /**
   * Payment.interfaceId is write-once, so after a refused first attempt followed by a successful retry
   * on the same Payment it still points at the refused PSP reference. The successful authorization
   * transaction holds the reference modifications must be addressed to.
   */
  private resolveModificationReference(payment: Payment): string {
    const authorised = payment.transactions.find((t) => t.type === 'Authorization' && t.state === 'Success');

    if (authorised?.interfaceId && authorised.interfaceId !== payment.interfaceId) {
      log.warn('Payment.interfaceId does not match the successful authorization, using the latter.', {
        paymentId: payment.id,
        paymentInterfaceId: payment.interfaceId,
        authorizationInterfaceId: authorised.interfaceId,
      });
    }

    return authorised?.interfaceId ?? (payment.interfaceId as string);
  }

  private async makeCallToAdyenInternal(
    interfaceId: string,
    adyenOperation: 'capture' | 'refund' | 'cancel' | 'reverse',
    request: CapturePaymentRequest | CancelPaymentRequest | RefundPaymentRequest | ReversePaymentRequest,
  ): Promise<{
    adyenRequest: AdyenRequestPayload;
    adyenResponse: PaymentCaptureResponse | PaymentCancelResponse | PaymentRefundResponse;
  }> {
    try {
      switch (adyenOperation) {
        case 'capture': {
          const adyenRequest = await this.capturePaymentConverter.convertRequest(request as CapturePaymentRequest);
          const adyenResponse = await AdyenApi().ModificationsApi.captureAuthorisedPayment(interfaceId, adyenRequest);
          return { adyenRequest, adyenResponse };
        }
        case 'refund': {
          const adyenRequest = this.refundPaymentConverter.convertRequest(request as RefundPaymentRequest);
          const adyenResponse = await AdyenApi().ModificationsApi.refundCapturedPayment(interfaceId, adyenRequest);
          return { adyenRequest, adyenResponse };
        }
        case 'cancel': {
          const adyenRequest = this.cancelPaymentConverter.convertRequest(request as CancelPaymentRequest);
          const adyenResponse = await AdyenApi().ModificationsApi.cancelAuthorisedPaymentByPspReference(
            interfaceId,
            adyenRequest,
          );
          return { adyenRequest, adyenResponse };
        }
        case 'reverse': {
          const adyenRequest = this.reversePaymentConverter.convertRequest(request as ReversePaymentRequest);
          const adyenResponse = await AdyenApi().ModificationsApi.refundOrCancelPayment(interfaceId, adyenRequest);
          return { adyenRequest, adyenResponse };
        }
        default: {
          log.error(`makeCallToAdyenInternal: Operation  ${adyenOperation} not supported when modifying payment.`);
          throw new ErrorInvalidOperation(`Operation not supported.`);
        }
      }
    } catch (e) {
      if (e instanceof Errorx) {
        throw e;
      } else {
        throw wrapAdyenError(e);
      }
    }
  }

  async createApplePaySession(opts: {
    data: CreateApplePaySessionRequestDTO;
    agent?: Dispatcher;
  }): Promise<CreateApplePaySessionResponseDTO> {
    const certificate = getConfig().adyenApplePayOwnCerticate;
    try {
      const data = {
        merchantIdentifier: getConfig().adyenApplePayOwnMerchantId,
        displayName: getConfig().adyenApplePayOwnDisplayName,
        initiative: 'web',
        initiativeContext: getConfig().adyenApplePayOwnMerchantDomain,
      };

      const response = await undiciFetch(opts.data.validationUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
        dispatcher:
          opts.agent ||
          new Agent({
            connect: {
              cert: certificate,
              key: certificate,
            },
          }),
      });

      const responseData = (await response.json()) as CreateApplePaySessionResponseDTO;
      if (response.status !== 200) {
        const defaultErrorMessage = 'Not able to create the Apple Pay session';
        throw new ApplePayPaymentSessionError(
          {
            status: response.status,
            message: responseData?.statusMessage || defaultErrorMessage,
          },
          {
            privateFields: {
              cart: getCartIdFromContext(),
            },
          },
        );
      }

      return responseData;
    } catch (e) {
      if (e instanceof ApplePayPaymentSessionError) {
        throw e;
      }
      throw new ApplePayPaymentSessionError(
        {
          status: 500,
          message: 'Unexpected error creating the Apple Pay session',
        },
        {
          cause: e,
          privateFields: {
            cart: getCartIdFromContext(),
          },
        },
      );
    }
  }

  async checkGiftCardBalance(opts: { data: GiftCardBalanceRequestDTO }): Promise<GiftCardBalanceResponseDTO> {
    const ctCart = await this.ctCartService.getCart({ id: getCartIdFromContext() });
    const amountPlanned = await this.ctCartService.getPlannedPaymentAmount({ cart: ctCart });

    log.info('Checking gift card balance.', { paymentMethodType: opts.data.paymentMethod.type });
    const response = await this.fetchGiftCardBalance({ paymentMethod: opts.data.paymentMethod, amountPlanned });
    log.info('Gift card balance check completed.', { resultCode: response.resultCode });
    return response;
  }

  private convertAdyenResultCode(
    resultCode: PaymentResponse.ResultCodeEnum,
    isActionRequired: boolean,
  ): TransactionState {
    if (resultCode === PaymentResponse.ResultCodeEnum.Authorised) {
      return 'Success';
    } else if (
      (resultCode === PaymentResponse.ResultCodeEnum.Pending ||
        resultCode === PaymentResponse.ResultCodeEnum.Received) &&
      !isActionRequired
    ) {
      return 'Pending';
    } else if (
      resultCode === PaymentResponse.ResultCodeEnum.Refused ||
      resultCode === PaymentResponse.ResultCodeEnum.Error ||
      resultCode === PaymentResponse.ResultCodeEnum.Cancelled
    ) {
      return 'Failure';
    } else {
      return 'Initial';
    }
  }

  private isActionRequired(data: PaymentResponse): boolean {
    return data.action?.type !== undefined;
  }

  /** Returns an empty object when the response carries nothing worth persisting. */
  private async buildAdyenCustomFieldsUpdate(
    ctPayment: Payment,
    adyenResponse: { order?: CheckoutOrderResponse | null; donationToken?: string },
  ): Promise<AdyenPaymentCustomFieldsUpdate> {
    const { adyenPartialPaymentsEnabled, adyenGivingEnabled } = getConfig();
    const fields: AdyenPaymentDetailsFields = {};

    if (adyenPartialPaymentsEnabled && adyenResponse.order) {
      fields.adyenOrderData = adyenResponse.order.orderData;
      fields.adyenOrderPspReference = adyenResponse.order.pspReference;
    }

    if (adyenGivingEnabled && adyenResponse.donationToken) {
      fields.adyenDonationToken = adyenResponse.donationToken;
    }

    if (Object.keys(fields).length === 0) {
      return {};
    }

    return buildAdyenPaymentCustomFields(ctPayment, fields);
  }

  private buildRedirectMerchantUrl(
    paymentReference: string,
    resultCode?: PaymentDetailsResponse.ResultCodeEnum,
  ): string {
    const merchantReturnUrl = getMerchantReturnUrlFromContext() || config.merchantReturnUrl;
    const redirectUrl = new URL(merchantReturnUrl);

    redirectUrl.searchParams.append('paymentReference', paymentReference);
    if (resultCode === PaymentDetailsResponse.ResultCodeEnum.Cancelled) {
      redirectUrl.searchParams.append('userAction', 'cancelled');
    }
    return redirectUrl.toString();
  }

  /**
   * Retrieves a payment instance from the notification data
   * First, it tries to find the payment by the interfaceId (PSP reference)
   * As a fallback, it tries to find the payment by the merchantReference which unless the merchant overrides it, it's the payment ID
   * @param data
   * @returns A payment instance
   */
  private async applyNotificationUpdate(
    updateData: NotificationUpdatePayment,
    rawNotification?: NotificationRequestDTO,
  ): Promise<void> {
    const payment = await this.getPaymentFromNotification(updateData);
    const interfaceInteraction = rawNotification
      ? buildInterfaceInteraction('Notification', rawNotification, undefined)
      : undefined;
    for (let i = 0; i < updateData.transactions.length; i++) {
      const tx = updateData.transactions[i];
      const updatedPayment = await this.ctPaymentService.updatePayment({
        id: payment.id,
        pspReference: updateData.pspReference,
        transaction: tx,
        ...(updateData.paymentMethodInfoCustomField && {
          paymentMethodInfo: { custom: updateData.paymentMethodInfoCustomField },
        }),
        ...(i === 0 && { pspInteractions: interfaceInteraction }),
      });
      log.info('Payment updated after processing the notification', {
        paymentId: updatedPayment.id,
        version: updatedPayment.version,
        pspReference: updateData.pspReference,
        paymentMethod: updateData.paymentMethod,
        transaction: JSON.stringify(tx),
      });

      if (this.isAuthorizedWithExistingStoredPaymentMethod(tx, updatedPayment)) {
        await this.createRecurringPaymentJobForExistingTokenIfApplicable(updatedPayment);
      }
    }
  }

  /**
   * Whether the transaction just applied is a successful Authorization for a payment made with an
   * already-stored payment method rather than a new card.
   */
  private isAuthorizedWithExistingStoredPaymentMethod(tx: TransactionData, payment: Payment): boolean {
    return tx.type === 'Authorization' && tx.state === 'Success' && !!payment.paymentMethodInfo?.token?.value;
  }

  /**
   * When paying with a stored payment method, creates a recurring payment job if it is a recurring order.
   */
  private async createRecurringPaymentJobForExistingTokenIfApplicable(payment: Payment): Promise<void> {
    if (!getConfig().adyenRecurringPaymentsEnabled) {
      return;
    }

    const tokenValue = payment.paymentMethodInfo?.token?.value;
    const customerId = payment.customer?.id;
    if (!tokenValue || !customerId) {
      return;
    }

    try {
      const paymentMethod = await this.ctPaymentMethodService.getByTokenValue({
        customerId,
        paymentInterface: getStoredPaymentMethodsConfig().config.paymentInterface,
        interfaceAccount: getStoredPaymentMethodsConfig().config.interfaceAccount,
        tokenValue,
      });

      await this.createRecurringPaymentJobIfEnabled(payment, paymentMethod);
    } catch (e) {
      // Best-effort: a failure here must not fail the payment notification itself, or cause Adyen
      // to retry the whole webhook.
      log.error('Error creating recurring payment job for a payment made with an existing token', {
        error: e,
        paymentId: payment.id,
      });
    }
  }

  private async getPaymentFromNotification(data: NotificationUpdatePayment): Promise<Payment> {
    const interfaceId = data.pspReference;
    let payment!: Payment;

    if (interfaceId) {
      const results = await this.ctPaymentService.findPaymentsByInterfaceId({
        interfaceId,
      });

      if (results.length > 0) {
        payment = results[0];
      }
    }

    if (!payment) {
      return await this.ctPaymentService.getPayment({
        id: data.merchantReference,
      });
    }

    return payment;
  }

  private getPaymentComponentsConfig(): unknown | undefined {
    try {
      const paymentComponentsConfigStr = getConfig().adyenPaymentComponentsConfig;
      return paymentComponentsConfigStr ? JSON.parse(paymentComponentsConfigStr) : undefined;
    } catch (e) {
      log.error('Error parsing payment components config', { error: e });
      return undefined;
    }
  }

  private async processPaypalExpress(payload: CreatePaymentRequestDTO): Promise<CreateExpressPaymentResponseDTO> {
    const ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });

    const amountPlanned = await this.ctCartService.getPaymentAmount({ cart: ctCart });
    const data = await this.createPaymentConverter.convertExpressRequest({
      data: payload,
      cart: ctCart,
      payment: {
        amountPlanned: amountPlanned,
        id: `ct:checkout:${randomUUID()}`,
      },
    });

    let res!: PaymentResponse;
    try {
      res = await AdyenApi().PaymentsApi.payments(data);
    } catch (e) {
      throw wrapAdyenError(e);
    }

    log.info(`Payment initiated with adyen.`, {
      interactionId: res.pspReference,
      interfaceId: res.pspReference,
      result: res.resultCode,
    });

    return {
      ...res,
      originalAmount: amountPlanned,
    } as CreateExpressPaymentResponseDTO;
  }

  private async processOtherExpressMethods(payload: CreatePaymentRequestDTO): Promise<CreateExpressPaymentResponseDTO> {
    let ctCart;
    ctCart = await this.ctCartService.getCart({
      id: getCartIdFromContext(),
    });

    const amountPlanned = await this.ctCartService.getPaymentAmount({ cart: ctCart });
    const ctPayment = await this.ctPaymentService.createPayment({
      amountPlanned,
      paymentMethodInfo: {
        paymentInterface: getConfig().paymentInterface,
        method: payload.paymentMethod?.type,
      },
      checkoutTransactionItemId: getCheckoutTransactionItemIdFromContext(),
      ...(ctCart.customerId && {
        customer: {
          typeId: 'customer',
          id: ctCart.customerId,
        },
      }),
      ...(!ctCart.customerId &&
        ctCart.anonymousId && {
          anonymousId: ctCart.anonymousId,
        }),
    });

    ctCart = await this.ctCartService.addPayment({
      resource: {
        id: ctCart.id,
        version: ctCart.version,
      },
      paymentId: ctPayment.id,
    });

    const data = await this.createPaymentConverter.convertExpressRequest({
      data: payload,
      cart: ctCart,
      payment: ctPayment,
    });

    let res!: PaymentResponse;
    try {
      res = await AdyenApi().PaymentsApi.payments(data);
    } catch (e) {
      throw wrapAdyenError(e);
    }

    const txState = this.convertAdyenResultCode(
      res.resultCode as PaymentResponse.ResultCodeEnum,
      this.isActionRequired(res),
    );

    const interfaceInteraction = buildInterfaceInteraction('CreatePayment', data, res);
    const adyenCustomFields = await this.buildAdyenCustomFieldsUpdate(ctPayment, res);

    const updatedPayment = await this.ctPaymentService.updatePayment({
      id: ctPayment.id,
      pspReference: res.pspReference,
      transaction: {
        type: 'Authorization',
        amount: ctPayment.amountPlanned,
        interactionId: res.pspReference, // Deprecated but kept for backward compatibility
        interfaceId: res.pspReference,
        state: txState,
      },
      ...adyenCustomFields,
      pspInteractions: interfaceInteraction,
    });

    log.info(`Payment authorization processed.`, {
      paymentId: updatedPayment.id,
      interactionId: res.pspReference,
      interfaceId: res.pspReference,
      result: res.resultCode,
    });

    return {
      ...res,
      paymentReference: updatedPayment.id,
      ...(txState === 'Success' || txState === 'Pending'
        ? { merchantReturnUrl: this.buildRedirectMerchantUrl(updatedPayment.id, res.resultCode) }
        : {}),
    } as CreatePaymentResponseDTO;
  }

  /**
   * Returns the amount of a payment: what is left to pay on the cart, capped by the gift card balance for a
   * gift card split payment.
   *
   * With partial payments enabled, gift card payments only count as paid when they belong to the Adyen order
   * being paid. Orders that the shopper cancelled stay approved in commercetools until the ORDER_CLOSED
   * notification arrives, and must not reduce the amount of a payment in a new order.
   *
   * @param opts.isSplitPayment Whether the payment is a gift card split payment
   * @param opts.paymentMethod The payment method of the request
   * @param opts.cart The cart, with `paymentInfo.payments[*]` expanded
   * @param opts.adyenOrderPspReference The PSP reference of the Adyen order being paid, when there is one
   * @returns The amount of the payment
   */
  private async getAmountToPay(opts: {
    isSplitPayment: boolean;
    paymentMethod: Record<string, string>;
    cart: Cart;
    adyenOrderPspReference?: string;
  }): Promise<PaymentAmount> {
    const cartAmount = getConfig().adyenPartialPaymentsEnabled
      ? this.calculateAmountLeftInOrder(opts.cart, opts.adyenOrderPspReference)
      : await this.ctCartService.getPaymentAmount({ cart: opts.cart });

    if (opts.isSplitPayment) {
      const balanceResponse = await this.fetchGiftCardBalance({
        paymentMethod: opts.paymentMethod,
        amountPlanned: cartAmount,
      });
      if (balanceResponse.balance && balanceResponse.balance.value > 0) {
        return {
          centAmount: Math.min(balanceResponse.balance.value, cartAmount.centAmount),
          currencyCode: balanceResponse.balance.currency,
          fractionDigits: cartAmount.fractionDigits,
        };
      }
    }

    return cartAmount;
  }

  /**
   * Calculates what is left to pay on the cart, counting only the gift card payments of the given Adyen order.
   *
   * @param cart The cart, with `paymentInfo.payments[*]` expanded
   * @param adyenOrderPspReference The PSP reference of the Adyen order being paid, when there is one
   * @returns The amount that is left to pay
   * @throws ErrorInvalidOperation when the cart has already been paid in full
   */
  private calculateAmountLeftInOrder(cart: Cart, adyenOrderPspReference?: string): PaymentAmount {
    const basePrice = cart.taxedPrice?.totalGross ?? cart.totalPrice;
    const centAmount = basePrice.centAmount - calculatePaidCentAmount(cart, { adyenOrderPspReference });

    if (centAmount <= 0) {
      throw new ErrorInvalidOperation('The cart has already been paid in full', {
        fields: { resource: cart.id },
      });
    }

    return {
      centAmount,
      currencyCode: basePrice.currencyCode,
      fractionDigits: basePrice.fractionDigits,
    };
  }

  private async fetchGiftCardBalance(opts: {
    paymentMethod: Record<string, string>;
    amountPlanned: { centAmount: number; currencyCode: string };
  }): Promise<GiftCardBalanceResponseDTO> {
    const request = this.balanceCheckConverter.convertRequest({
      data: { paymentMethod: opts.paymentMethod },
      amountPlanned: opts.amountPlanned,
    });
    try {
      return await AdyenApi().OrdersApi.getBalanceOfGiftCard(request);
    } catch (e) {
      throw wrapAdyenError(e);
    }
  }
}
