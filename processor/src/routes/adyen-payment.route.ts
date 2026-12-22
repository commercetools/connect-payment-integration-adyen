import {
  ErrorInvalidJsonInput,
  ErrorInvalidOperation,
  SessionHeaderAuthenticationHook,
  SessionQueryParamAuthenticationHook,
} from '@commercetools/connect-payments-sdk';
import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { getPaymentIdFromContext } from '../libs/fastify/context/context';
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
  CreateOrderResponseDTO,
  CancelOrderRequestDTO,
  CancelOrderResponseDTO,
} from '../dtos/adyen-payment.dto';
import {
  MakeDonationRequestDTO,
  MakeDonationResponseDTO,
  GetDonationConfigRequestDTO,
  GetDonationConfigResponseDTO,
  NotificationDonationDTO,
} from '../dtos/adyen-donation.dto';
import { AdyenDonationService } from '../services/adyen-donation.service';
import { AdyenOrderService } from '../services/adyen-order.service';
import { AdyenPaymentService } from '../services/adyen-payment.service';
import { HmacAuthHook } from '../libs/fastify/hooks/hmac-auth.hook';
import { StoredPaymentMethodsResponseSchema } from '../dtos/stored-payment-methods.dto';
import { HmacHeaderAuthHook } from '../libs/fastify/hooks/hmac-header-auth.hook';
import { Type } from '@sinclair/typebox';
import { corsAuthHook } from '../libs/fastify/cors/cors';

type PaymentRoutesOptions = {
  paymentService: AdyenPaymentService;
  orderService: AdyenOrderService;
  donationService: AdyenDonationService;
  sessionHeaderAuthHook: SessionHeaderAuthenticationHook;
  sessionQueryParamAuthHook: SessionQueryParamAuthenticationHook;
  hmacAuthHook: HmacAuthHook;
  donationHmacAuthHook: HmacAuthHook;
  hmacHeaderAuthHook: HmacHeaderAuthHook;
};

export const adyenPaymentRoutes = async (
  fastify: FastifyInstance,
  opts: FastifyPluginOptions & PaymentRoutesOptions,
) => {
  fastify.post<{ Body: PaymentMethodsRequestDTO; Reply: PaymentMethodsResponseDTO }>(
    '/payment-methods',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.paymentService.getPaymentMethods({
        data: request.body,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: CreateSessionRequestDTO; Reply: CreateSessionResponseDTO }>(
    '/sessions',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const data: CreateSessionRequestDTO = {
        ...request.body,
        ...(request.clientIp && { shopperIP: request.clientIp }),
      };
      const resp = await opts.paymentService.createSession({
        data,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: CreateAdvancedSessionRequestDTO; Reply: CreateAdvancedSessionResponseDTO }>(
    '/advanced-sessions',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.paymentService.createAdvancedSession({
        data: request.body,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: CreateApplePaySessionRequestDTO; Reply: CreateApplePaySessionResponseDTO }>(
    '/applepay-sessions',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.paymentService.createApplePaySession({
        data: request.body,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{
    Body: CreatePaymentRequestDTO;
    Reply: CreatePaymentResponseDTO;
  }>(
    '/payments',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const data: CreatePaymentRequestDTO = {
        ...request.body,
        ...(request.clientIp && { shopperIP: request.clientIp }),
      };
      validateCardData(data);

      const resp = await opts.paymentService.createPayment({
        data,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{
    Body: CreatePaymentRequestDTO;
    Reply: CreateExpressPaymentResponseDTO;
  }>(
    '/express-payments',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const data: CreatePaymentRequestDTO = {
        ...request.body,
        ...(request.clientIp && { shopperIP: request.clientIp }),
      };
      validateCardData(data);

      const resp = await opts.paymentService.createExpressPayment({
        data,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.get<{
    Reply: ConfirmPaymentResponseDTO;
    Querystring: {
      paymentReference: string;
      redirectResult?: string;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      [key: string]: any;
    };
  }>(
    '/payments/details',
    {
      preHandler: [opts.sessionQueryParamAuthHook.authenticate()],
    },
    async (request, reply) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const queryParams = request.query as any;
      const res = await opts.paymentService.confirmPayment({
        data: {
          details: {
            redirectResult: queryParams.redirectResult as string,
          },
          paymentReference: queryParams.paymentReference as string,
        },
      });

      return reply.redirect(res.merchantReturnUrl);
    },
  );

  fastify.post<{
    Body: ConfirmPaymentRequestDTO;
    Reply: ConfirmPaymentResponseDTO;
  }>(
    '/payments/details',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const res = await opts.paymentService.confirmPayment({
        data: request.body,
      });
      return reply.status(200).send(res);
    },
  );

  fastify.post<{
    Body: ConfirmPaymentRequestDTO;
    Reply: ConfirmPaymentResponseDTO;
  }>(
    '/express-payments/details',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const res = await opts.paymentService.confirmExpressPayment({
        data: request.body,
      });
      return reply.status(200).send(res);
    },
  );

  fastify.post<{ Body: NotificationRequestDTO }>(
    '/notifications',
    {
      preHandler: [opts.hmacAuthHook.authenticate()],
    },
    async (request, reply) => {
      await opts.paymentService.processNotification({
        data: request.body,
      });

      return reply.status(200).send('[accepted]');
    },
  );

  fastify.post<{ Body: NotificationTokenizationDTO }>(
    '/notifications/tokenization',
    {
      preHandler: [opts.hmacHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      await opts.paymentService.processNotificationTokenization({
        data: request.body,
      });

      return reply.status(200).send('[accepted]');
    },
  );

  fastify.post<{ Body: NotificationDonationDTO }>(
    '/notifications/donations',
    {
      preHandler: [opts.donationHmacAuthHook.authenticate()],
    },
    async (request, reply) => {
      await opts.donationService.processNotification({
        data: request.body,
      });

      return reply.status(200).send('[accepted]');
    },
  );

  fastify.get(
    '/stored-payment-methods',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        response: {
          200: StoredPaymentMethodsResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const res = await opts.paymentService.getStoredPaymentMethods();
      reply.code(200).send(res);
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    '/stored-payment-methods/:id',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        params: {
          $id: 'paramsSchema',
          type: 'object',
          properties: {
            id: Type.String(),
          },
          required: ['id'],
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;

      await opts.paymentService.deleteStoredPaymentMethodViaCart(id);

      return reply.status(200).send();
    },
  );

  fastify.post<{ Body: GiftCardBalanceRequestDTO; Reply: GiftCardBalanceResponseDTO }>(
    '/paymentMethods/balance',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.paymentService.checkGiftCardBalance({
        data: request.body,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Reply: CreateOrderResponseDTO }>(
    '/orders',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (_request, reply) => {
      const resp = await opts.orderService.createOrder();
      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: CancelOrderRequestDTO; Reply: CancelOrderResponseDTO }>(
    '/orders/cancel',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.orderService.cancelOrderAndReversePayments({ data: request.body });
      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: UpdatePayPalExpressPaymentRequestDTO; Reply: UpdatePayPalExpressPaymentResponseDTO }>(
    '/paypal-express/order',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.paymentService.updatePayPalExpressOrder({
        data: request.body,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.get<{ Reply: GetExpressPaymentDataResponseDTO }>(
    '/express-payment-data',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (_request, reply) => {
      const resp = await opts.paymentService.getExpressPaymentData();
      return reply.status(200).send(resp);
    },
  );

  fastify.get<{ Querystring: GetDonationConfigRequestDTO; Reply: GetDonationConfigResponseDTO }>(
    '/donation-config',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
      schema: {
        querystring: {
          type: 'object',
          properties: {
            locale: Type.Optional(Type.String()),
            withCountryCode: Type.Optional(Type.Boolean()),
          },
        },
      },
    },
    async (request, reply) => {
      const resp = await opts.donationService.getDonationConfig({
        paymentId: getSessionPaymentId(),
        data: request.query ?? {},
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: MakeDonationRequestDTO; Reply: MakeDonationResponseDTO }>(
    '/donations',
    {
      preHandler: [opts.sessionHeaderAuthHook.authenticate()],
    },
    async (request, reply) => {
      const resp = await opts.donationService.makeDonation({
        paymentId: getSessionPaymentId(),
        data: request.body,
      });

      return reply.status(200).send(resp);
    },
  );

  fastify.post<{ Body: GetExpressConfigRequestDTO; Reply: GetExpressConfigResponseDTO }>(
    '/express-config',
    {
      preHandler: [corsAuthHook()],
    },
    async (request, reply) => {
      const response = await opts.paymentService.expressConfig({
        data: request.body,
      });
      return reply.status(200).send(response);
    },
  );
};

const getSessionPaymentId = (): string => {
  const paymentId = getPaymentIdFromContext();
  if (!paymentId) {
    throw new ErrorInvalidOperation('The checkout session is not bound to a payment');
  }
  return paymentId;
};

/**
 * Check if the payment method is a card and if so, ensure the card data is not sent in the fields that accept plain text
 * @param data
 */
const validateCardData = (data: CreatePaymentRequestDTO) => {
  if (
    data.paymentMethod?.type === 'scheme' &&
    (data.paymentMethod?.number ||
      data.paymentMethod?.expiryMonth ||
      data.paymentMethod?.expiryYear ||
      data.paymentMethod?.cvc)
  ) {
    throw new ErrorInvalidJsonInput('Not encrypted card data is not allowed');
  }
};
