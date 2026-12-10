import {
  DropinComponent,
  DropinOptions,
  DropinType,
  PaymentDropinBuilder,
  PaymentMethod,
} from "../payment-enabler/payment-enabler";
import { getPaymentMethodType } from "../payment-enabler/payment-method.helper";
import { BaseOptions, StoredPaymentMethodsConfig } from "../payment-enabler/adyen-payment-enabler";
import { ProcessorApiClient } from "../api/processor-api.client";
import { isKlarnaWidgetEnabled, KlarnaWidgetElement } from "../components/payment-methods/klarna-widget";
import {
  ICore,
  SubmitActions,
  SubmitData,
  Dropin,
  Card,
  PayPal,
  GooglePay,
  ApplePay,
  Redirect,
  SepaDirectDebit,
  Twint,
  Bancontact,
  BcmcMobile,
  EPS,
  Blik,
  OnlineBankingPL,
  Swish,
  Vipps,
  AfterPay,
  MolPayEBankingMY,
  Trustly,
  MBWay,
  Giftcard,
  WeChat,
  Econtext,
} from "@adyen/adyen-web";

export class DropinEmbeddedBuilder implements PaymentDropinBuilder {
  public dropinHasSubmit = false;
  private paymentComponentsConfigOverride: Record<string, any>;
  private adyenCheckout: ICore;
  private processorUrl: string;
  private sessionId: string;
  private shopperEmail: string;
  private storedPaymentMethodsConfig: StoredPaymentMethodsConfig;
  private getRemainingAmount: (() => number) | undefined;

  constructor(baseOptions: BaseOptions) {
    this.adyenCheckout = baseOptions.adyenCheckout;
    this.paymentComponentsConfigOverride = baseOptions.paymentComponentsConfigOverride;
    this.storedPaymentMethodsConfig = baseOptions.storedPaymentMethodsConfig;
    this.processorUrl = baseOptions.processorUrl;
    this.sessionId = baseOptions.sessionId;
    this.getRemainingAmount = baseOptions.getRemainingAmount;
    this.shopperEmail = baseOptions.shopperEmail;
  }

  build(config: DropinOptions): DropinComponent {
    const dropin = new DropinComponents({
      adyenCheckout: this.adyenCheckout,
      dropinOptions: config,
      dropinConfigOverride: this.resolveDropinComponentConfigOverride(),
      storedPaymentMethodsConfig: this.storedPaymentMethodsConfig,
      processorUrl: this.processorUrl,
      sessionId: this.sessionId,
      getRemainingAmount: this.getRemainingAmount,
      shopperEmail: this.shopperEmail,
    });

    dropin.init();
    return dropin;
  }

  private resolveDropinComponentConfigOverride(): Record<string, any> {
    return this.paymentComponentsConfigOverride?.[DropinType.embedded] ?? {};
  }
}

export class DropinComponents implements DropinComponent {
  protected component: Dropin;
  private adyenCheckout: ICore;
  private dropinOptions: DropinOptions;
  private dropinConfigOverride: Record<string, any>;
  private storedPaymentMethodsConfig: StoredPaymentMethodsConfig;
  private apiClient: ProcessorApiClient;
  private lastKnownGiftCardBalance: number | null = null;
  private getRemainingAmount: (() => number) | undefined;
  private shopperEmail: string | undefined;

  constructor(opts: {
    adyenCheckout: ICore;
    dropinOptions: DropinOptions;
    dropinConfigOverride: Record<string, any>;
    storedPaymentMethodsConfig: StoredPaymentMethodsConfig;
    processorUrl: string;
    sessionId: string;
    getRemainingAmount?: () => number;
    shopperEmail?: string;
  }) {
    this.dropinOptions = opts.dropinOptions;
    this.adyenCheckout = opts.adyenCheckout;
    this.dropinConfigOverride = opts.dropinConfigOverride;
    this.storedPaymentMethodsConfig = opts.storedPaymentMethodsConfig;
    this.apiClient = new ProcessorApiClient({ processorUrl: opts.processorUrl, sessionId: opts.sessionId });
    this.getRemainingAmount = opts.getRemainingAmount;
    this.shopperEmail = opts.shopperEmail;

    this.overrideBalanceCheckCallback();
    this.overrideOnSubmit();
  }

  init(): void {
    this.component = new Dropin(this.adyenCheckout, {
      showPayButton: true,
      showRadioButton: false,
      isDropin: true,
      showStoredPaymentMethods: this.storedPaymentMethodsConfig.isEnabled,
      showRemovePaymentMethodButton: this.storedPaymentMethodsConfig.isEnabled,
      filterStoredPaymentMethods: (storedPaymentMethods) => {
        return storedPaymentMethods.filter((spm) => {
          const ctStoredPaymentMethod = this.storedPaymentMethodsConfig.storedPaymentMethods.find(
            (ctSpm) => ctSpm.token === spm.id,
          );

          return ctStoredPaymentMethod !== undefined;
        });
      },
      onDisableStoredPaymentMethod: async (storedPaymentMethod, resolve, reject) => {
        const ctStoredPaymentMethod = this.storedPaymentMethodsConfig.storedPaymentMethods.find((spm) => {
          return spm.token === storedPaymentMethod;
        });

        if (!ctStoredPaymentMethod) {
          console.log("Drop-in component return an token id which is not known");
          return reject();
        }

        try {
          await this.apiClient.deleteStoredPaymentMethod(ctStoredPaymentMethod.id);
          return resolve();
        } catch {
          return reject();
        }
      },
      onReady: () => {
        if (this.dropinOptions?.onDropinReady) {
          this.dropinOptions
            .onDropinReady()
            .then(() => {})
            .catch((error) => console.error(error));
        }
      },
      paymentMethodComponents: [
        ApplePay,
        Bancontact,
        BcmcMobile,
        Blik,
        Card,
        GooglePay,
        EPS,
        MolPayEBankingMY,
        KlarnaWidgetElement,
        OnlineBankingPL,
        PayPal,
        Redirect,
        SepaDirectDebit,
        Swish,
        Twint,
        Vipps,
        AfterPay,
        Trustly,
        MBWay,
        Giftcard,
        WeChat,
        Econtext,
      ],
      paymentMethodsConfiguration: {
        applepay: {
          buttonType: "pay" as any, // "pay" type is not included in Adyen's types, try to force it
          buttonColor: "black",
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.applepay),
          // Configuration that can not be overridden
          onClick: (resolve, reject) => {
            if (this.dropinOptions.onPayButtonClick) {
              return this.dropinOptions
                .onPayButtonClick()
                .then(() => resolve())
                .catch(() => reject());
            }
            return resolve();
          },
        },
        bcmc: {
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.bancontactcard),
          // Configuration that can not be overridden
        },
        bcmc_mobile: {
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.bancontactmobile),
          // Configuration that can not be overridden
        },
        card: {
          hasHolderName: true,
          holderNameRequired: true,
          // Override the default config with the one provided by the user
          ...this.dropinConfigOverride.card,
          // Configuration that can not be overridden
          enableStoreDetails: this.storedPaymentMethodsConfig.isEnabled,
          // Click to Pay recognizes the shopper by email, only known at runtime
          ...(this.shopperEmail && {
            clickToPayConfiguration: {
              ...this.dropinConfigOverride.card?.clickToPayConfiguration,
              shopperEmail: this.shopperEmail,
            },
          }),
        },
        // A stored card resolves its configuration from the "storedCard" key of the drop-in
        // and does not fall back to the "card" key above.
        storedCard: {
          // Override the default config with the one provided by the user
          ...this.dropinConfigOverride.storedCard,
          // Configuration that can not be overridden
        },
        googlepay: {
          buttonType: "pay",
          buttonSizeMode: "fill",
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.googlepay),
          // Configuration that can not be overridden
          onClick: (resolve, reject) => {
            if (this.dropinOptions.onPayButtonClick) {
              return this.dropinOptions
                .onPayButtonClick()
                .then(() => resolve())
                .catch(() => reject());
            }
            return resolve();
          },
        },
        klarna_b2b: {
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.klarna_billie),
          // Configuration that can not be overridden
        },
        klarna: this.resolveKlarnaConfiguration(PaymentMethod.klarna_pay_later),
        klarna_paynow: this.resolveKlarnaConfiguration(PaymentMethod.klarna_pay_now),
        klarna_account: this.resolveKlarnaConfiguration(PaymentMethod.klarna_pay_overtime),
        molpay_ebanking_fpx_MY: {
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.fpx),
          // Configuration that can not be overridden
        },
        onlineBanking_PL: {
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.przelewy24),
          // Configuration that can not be overridden
        },
        paypal: {
          blockPayPalCreditButton: true,
          blockPayPalPayLaterButton: true,
          blockPayPalVenmoButton: true,
          // Override the default config with the one provided by the user
          ...this.resolveConfigOverride(PaymentMethod.paypal),
          // Configuration that can not be overridden
          style: {
            disableMaxWidth: true,
          },
          onClick: () => {
            if (this.dropinOptions.onPayButtonClick) {
              return this.dropinOptions
                .onPayButtonClick()
                .then(() => {})
                .catch((_error) => {
                  return false;
                });
            }
          },
        },
        trustly: {
          ...this.resolveConfigOverride(PaymentMethod.trustly),
        },
        mbway: {
          ...this.resolveConfigOverride(PaymentMethod.mbway),
        },
        wechatpayQR: {
          ...this.resolveConfigOverride(PaymentMethod.wechatpay),
        },
        zip: {
          ...this.resolveConfigOverride(PaymentMethod.zip),
        },
        econtext_stores: {
          ...this.resolveConfigOverride(PaymentMethod.jcs),
        },
      },
    });
  }

  async destroy() {
    this.component.remove();
  }

  async mount(selector: string) {
    this.component.mount(selector);
  }

  async submit(): Promise<void> {
    throw new Error("Method not available. Submit is managed by the Dropin component.");
  }

  private overrideOnSubmit() {
    const parentOnSubmit = this.adyenCheckout.options.onSubmit;

    this.adyenCheckout.options.onSubmit = async (state: SubmitData, component: Dropin, actions: SubmitActions) => {
      const paymentMethod = state.data.paymentMethod.type;
      const paymentMethodConfiguration = component.props.paymentMethodsConfiguration?.[paymentMethod];
      const runsOwnPayButtonClick = Boolean(
        paymentMethodConfiguration?.onClick || paymentMethodConfiguration?.beforeAuthorize,
      );
      const isIntermediateSplitPayment = this.isIntermediateSplitPayment(state);

      if (!runsOwnPayButtonClick && !isIntermediateSplitPayment && this.dropinOptions?.onPayButtonClick) {
        const cancelled = await this.runOnPayButtonClick(component);
        if (cancelled) return;
      }

      return await parentOnSubmit(state, component, actions);
    };
  }

  private overrideBalanceCheckCallback() {
    const parentOnBalanceCheck = this.adyenCheckout.options.onBalanceCheck;
    if (!parentOnBalanceCheck) return;

    this.adyenCheckout.options.onBalanceCheck = (resolve, reject, data) => {
      return parentOnBalanceCheck(
        (result) => {
          this.lastKnownGiftCardBalance = result.balance?.value ?? null;
          resolve(result);
        },
        reject,
        data,
      );
    };
  }

  /**
   * Builds the Drop-in configuration of a Klarna method that supports the Klarna widget.
   *
   * The redirect flow is the default, so `beforeAuthorize` is left out and `onSubmit` runs `onPayButtonClick`
   * before the redirect, like for any other method. When the merchant sets `useKlarnaWidget: true`,
   * `onPayButtonClick` runs on the widget's pay button through `beforeAuthorize`, and `onSubmit` skips it.
   */
  private resolveKlarnaConfiguration(paymentMethod: PaymentMethod): Record<string, any> {
    const configOverride = this.resolveConfigOverride(paymentMethod);
    const useKlarnaWidget = isKlarnaWidgetEnabled(configOverride);

    return {
      ...configOverride,
      useKlarnaWidget,
      ...(useKlarnaWidget && { beforeAuthorize: this.dropinOptions.onPayButtonClick }),
    };
  }

  /**
   * Returns the merchant's configuration override for a payment method of the Drop-in.
   *
   * Overrides are keyed by the Adyen name of the method, the same key web components use. The commercetools
   * name that earlier versions of the Drop-in read is still honoured so existing configurations keep working,
   * and the Adyen name wins when both are set.
   */
  private resolveConfigOverride(paymentMethod: PaymentMethod): Record<string, any> {
    return {
      ...this.dropinConfigOverride[getPaymentMethodType(paymentMethod)],
      ...this.dropinConfigOverride[paymentMethod],
    };
  }

  private isIntermediateSplitPayment(state: SubmitData): boolean {
    const order = state.data.order as { orderData: string; pspReference: string } | undefined;
    if (!order) return false;

    const paymentType = state.data.paymentMethod?.type ?? "";
    if (paymentType !== "giftcard") return false;

    const remainingAmount = this.getRemainingAmount?.() ?? 0;
    return this.lastKnownGiftCardBalance !== null && this.lastKnownGiftCardBalance < remainingAmount;
  }

  private async runOnPayButtonClick(component: Dropin): Promise<boolean> {
    try {
      await this.dropinOptions!.onPayButtonClick!();
      return false;
    } catch {
      component.setStatus("ready");
      return true;
    }
  }
}
