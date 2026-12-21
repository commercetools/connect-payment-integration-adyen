import { CreateCheckoutSessionRequest } from '@adyen/api-library/lib/src/typings/checkout/createCheckoutSessionRequest';
import { CreateCheckoutSessionResponse } from '@adyen/api-library/lib/src/typings/checkout/createCheckoutSessionResponse';
import { PaymentDetailsRequest } from '@adyen/api-library/lib/src/typings/checkout/paymentDetailsRequest';
import { PaymentDetailsResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentDetailsResponse';
import { PaymentMethodsRequest } from '@adyen/api-library/lib/src/typings/checkout/paymentMethodsRequest';
import { PaymentMethodsResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentMethodsResponse';
import { PaymentRequest } from '@adyen/api-library/lib/src/typings/checkout/paymentRequest';
import { PaymentResponse } from '@adyen/api-library/lib/src/typings/checkout/paymentResponse';
import { Notification } from '@adyen/api-library/lib/src/typings/notification/notification';
import { GenericWebhook } from '@adyen/api-library/lib/src/typings/tokenizationWebhooks/tokenizationWebhooksHandler';
import { ConfigResponseSchemaDTO } from './operations/config.dto';
import { PaymentMethod } from '@adyen/api-library/lib/src/typings/checkout/paymentMethod';
import { PaypalUpdateOrderRequest } from '@adyen/api-library/lib/src/typings/checkout/paypalUpdateOrderRequest';
import { PaypalUpdateOrderResponse } from '@adyen/api-library/lib/src/typings/checkout/paypalUpdateOrderResponse';
import { DeliveryMethod } from '@adyen/api-library/lib/src/typings/checkout/deliveryMethod';
import { PaymentAmount } from '@commercetools/connect-payments-sdk/dist/commercetools/types/payment.type';
import { BalanceCheckResponse } from '@adyen/api-library/lib/src/typings/checkout/balanceCheckResponse';
import { CreateOrderResponse } from '@adyen/api-library/lib/src/typings/checkout/createOrderResponse';
import { CancelOrderResponse } from '@adyen/api-library/lib/src/typings/checkout/cancelOrderResponse';

export type PaymentMethodsRequestDTO = Omit<PaymentMethodsRequest, 'amount' | 'merchantAccount'>;
export type PaymentMethodsResponseDTO = PaymentMethodsResponse;

export type CreateAdvancedSessionRequestDTO = Pick<PaymentMethodsRequest, 'shopperLocale' | 'channel'>;

export type CreateAdvancedSessionResponseDTO = {
  amount: { value: number; currency: string };
  countryCode?: string;
  shopperEmail?: string;
  paymentMethods: PaymentMethodsResponse;
};

export type GetExpressConfigResponseDTO = {
  config: Omit<ConfigResponseSchemaDTO, 'storedPaymentMethodsConfig'>;
  methods: PaymentMethod[] | undefined;
};

export type GetExpressConfigRequestDTO = {
  countryCode: string;
};

export type CreateSessionRequestDTO = Omit<
  CreateCheckoutSessionRequest,
  | 'amount'
  | 'merchantAccount'
  | 'countryCode'
  | 'returnUrl'
  | 'reference'
  | 'storePaymentMethod'
  | 'shopperReference'
  | 'recurringProcessingModel'
  | 'storePaymentMethodMode'
>;

export type CreateSessionResponseDTO = {
  sessionData: CreateCheckoutSessionResponse;
};

export type CreatePaymentRequestDTO = Omit<
  PaymentRequest,
  | 'amount'
  | 'additionalAmount'
  | 'merchantAccount'
  | 'countryCode'
  | 'returnUrl'
  | 'lineItems'
  | 'reference'
  | 'shopperReference'
  | 'recurringProcessingModel'
>;

export type CreatePaymentResponseDTO = Pick<
  PaymentResponse,
  'action' | 'resultCode' | 'threeDS2ResponseData' | 'threeDS2Result' | 'threeDSPaymentData' | 'order'
> & {
  paymentReference: string;
  merchantReturnUrl?: string;
};

export type CreateExpressPaymentResponseDTO = Pick<
  PaymentResponse,
  'action' | 'resultCode' | 'threeDS2ResponseData' | 'threeDS2Result' | 'threeDSPaymentData'
> & {
  paymentReference: string;
  merchantReturnUrl?: string;
  originalAmount?: PaymentAmount;
};

export type ConfirmPaymentRequestDTO = PaymentDetailsRequest & {
  paymentReference: string;
  paymentMethod?: string;
};

export type ConfirmPaymentResponseDTO = Pick<
  PaymentDetailsResponse,
  'resultCode' | 'threeDS2ResponseData' | 'threeDS2Result' | 'threeDSPaymentData'
> & {
  paymentReference: string;
  merchantReturnUrl: string;
};

export type NotificationRequestDTO = Notification;

export type NotificationTokenizationDTO = GenericWebhook;

export type CreateApplePaySessionRequestDTO = {
  validationUrl: string;
};

export type CreateApplePaySessionResponseDTO = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
};

export type ExpressLineItemData = {
  name: string;
  amount: PaymentAmount;
  type: string;
};

export type GetExpressPaymentDataResponseDTO = {
  totalPrice: PaymentAmount;
  lineItems: ExpressLineItemData[];
  currencyCode: string;
};

export type UpdatePayPalExpressPaymentRequestDTO = Pick<PaypalUpdateOrderRequest, 'amount' | 'pspReference'> & {
  originalAmount: PaymentAmount;
  deliveryMethods: DeliveryMethod[];
};

export type UpdatePayPalExpressPaymentResponseDTO = PaypalUpdateOrderResponse;

export type GiftCardBalanceRequestDTO = {
  paymentMethod: Record<string, string>;
};

export type GiftCardBalanceResponseDTO = BalanceCheckResponse;

export type CreateOrderResponseDTO = CreateOrderResponse;

export type CancelOrderRequestDTO = {
  orderData: string;
  pspReference: string;
};

export type CancelOrderResponseDTO = CancelOrderResponse;
