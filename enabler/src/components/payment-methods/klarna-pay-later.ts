import { ComponentOptions, PaymentComponent, PaymentMethod } from "../../payment-enabler/payment-enabler";
import { AdyenBaseComponentBuilder } from "../base";
import { isKlarnaWidgetEnabled, KlarnaWidgetComponent } from "./klarna-widget";
import { BaseOptions } from "../../payment-enabler/adyen-payment-enabler";
import { ICore } from "@adyen/adyen-web";

/**
 * Klarna Pay Later component. Key is `klarna`.
 *
 * Configuration options:
 * https://docs.adyen.com/payment-methods/klarna/web-component/
 */
export class KlarnaPayLaterBuilder extends AdyenBaseComponentBuilder {
  constructor(baseOptions: BaseOptions) {
    super(PaymentMethod.klarna_pay_later, baseOptions);
    this.componentHasSubmit = !isKlarnaWidgetEnabled(
      this.resolvePaymentComponentConfigOverride(PaymentMethod.klarna_pay_later),
    );
  }

  build(config: ComponentOptions): PaymentComponent {
    const klarnaComponent = new KlarnaPayLaterComponent({
      paymentMethod: this.paymentMethod,
      adyenCheckout: this.adyenCheckout,
      componentOptions: config,
      sessionId: this.sessionId,
      processorUrl: this.processorUrl,
      paymentComponentConfigOverride: this.resolvePaymentComponentConfigOverride(PaymentMethod.klarna_pay_later),
    });
    klarnaComponent.init();
    return klarnaComponent;
  }
}

export class KlarnaPayLaterComponent extends KlarnaWidgetComponent {
  constructor(opts: {
    paymentMethod: PaymentMethod;
    adyenCheckout: ICore;
    componentOptions: ComponentOptions;
    sessionId: string;
    processorUrl: string;
    paymentComponentConfigOverride: Record<string, any>;
  }) {
    super(opts);
  }
}
