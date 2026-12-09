import { ComponentOptions, PaymentComponent, PaymentMethod } from "../../payment-enabler/payment-enabler";
import { AdyenBaseComponentBuilder } from "../base";
import { isKlarnaWidgetEnabled, KlarnaWidgetComponent } from "./klarna-widget";
import { BaseOptions } from "../../payment-enabler/adyen-payment-enabler";
import { ICore } from "@adyen/adyen-web";

/**
 * Klarna Pay Over Time component. Key is `klarna_account`.
 *
 * Configuration options:
 * https://docs.adyen.com/payment-methods/klarna/web-component/
 */
export class KlarnaPayOverTimeBuilder extends AdyenBaseComponentBuilder {
  constructor(baseOptions: BaseOptions) {
    super(PaymentMethod.klarna_pay_overtime, baseOptions);
    this.componentHasSubmit = !isKlarnaWidgetEnabled(
      this.resolvePaymentComponentConfigOverride(PaymentMethod.klarna_pay_overtime),
    );
  }

  build(config: ComponentOptions): PaymentComponent {
    const klarnaComponent = new KlarnaPayOverTimeComponent({
      paymentMethod: this.paymentMethod,
      adyenCheckout: this.adyenCheckout,
      componentOptions: config,
      sessionId: this.sessionId,
      processorUrl: this.processorUrl,
      paymentComponentConfigOverride: this.resolvePaymentComponentConfigOverride(PaymentMethod.klarna_pay_overtime),
    });
    klarnaComponent.init();
    return klarnaComponent;
  }
}

export class KlarnaPayOverTimeComponent extends KlarnaWidgetComponent {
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
