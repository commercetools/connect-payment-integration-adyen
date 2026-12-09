import { ICore, Klarna } from "@adyen/adyen-web";
import { DefaultAdyenComponent } from "../base";

type KlarnaConfiguration = ConstructorParameters<typeof Klarna>[1];

type KlarnaPayButtonProps = Parameters<Klarna["payButton"]>[0] & {
  onKeyDown?: (event: KeyboardEvent) => void;
};

export type KlarnaWidgetConfiguration = KlarnaConfiguration & {
  /**
   * Runs when the shopper clicks the pay button of the Klarna widget, before Klarna authorizes the payment.
   * Rejecting the promise keeps the widget open and skips the authorization.
   */
  beforeAuthorize?: () => Promise<unknown>;
};

/**
 * Tells whether a Klarna method pays through the Klarna widget.
 *
 * The redirect flow is the default. A merchant opts into the widget by setting `useKlarnaWidget: true` in the
 * payment component configuration override of that method.
 */
export const isKlarnaWidgetEnabled = (configOverride?: Record<string, any>): boolean =>
  configOverride?.useKlarnaWidget === true;

/**
 * Klarna element that can run a check right before the Klarna widget authorizes the payment.
 *
 * With `useKlarnaWidget`, Klarna renders two buttons through the same `payButton` function. The first one
 * ("Continue to Klarna") gets no `onClick` and falls back to `submit`, which calls `/payments` and loads the
 * widget. The second one is rendered by the widget with its internal authorize call as `onClick`. Only that
 * second button is wrapped, so `beforeAuthorize` runs once, when the shopper commits to the payment.
 */
export class KlarnaWidgetElement extends Klarna {
  constructor(checkout: ICore, props?: KlarnaWidgetConfiguration) {
    super(checkout, props);

    if (props?.beforeAuthorize) {
      this.runBeforeAuthorize(props.beforeAuthorize);
    }
  }

  /**
   * Replaces `payButton` so the widget button awaits `beforeAuthorize` before it authorizes.
   *
   * The widget also authorizes when the shopper presses Enter on the button, so `onKeyDown` is wrapped too.
   */
  private runBeforeAuthorize(beforeAuthorize: () => Promise<unknown>): void {
    const renderPayButton = this.payButton;

    this.payButton = (props: KlarnaPayButtonProps) => {
      const authorize = props.onClick;

      if (!authorize) {
        return renderPayButton(props);
      }

      const checkThenAuthorize: KlarnaPayButtonProps["onClick"] = (event, callbacks) => {
        beforeAuthorize()
          .then(() => authorize(event, callbacks))
          .catch(() => {});
      };

      return renderPayButton({
        ...props,
        onClick: checkThenAuthorize,
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key !== "Enter" && event.code !== "Enter") {
            return;
          }

          event.preventDefault();
          checkThenAuthorize(undefined, undefined);
        },
      });
    };
  }
}

/**
 * Base for the Klarna components that pay through a redirect, or through the Klarna widget when the merchant
 * turns it on.
 *
 * With the widget, the component renders its own buttons, so its builder sets `componentHasSubmit = false`.
 * Checkout then hides its pay button and passes `onPayButtonClick`, which runs on the widget button. With the
 * redirect, checkout keeps its pay button and runs `onPayButtonClick` itself, so `beforeAuthorize` is not set.
 */
export abstract class KlarnaWidgetComponent extends DefaultAdyenComponent {
  init(): void {
    const useKlarnaWidget = isKlarnaWidgetEnabled(this.paymentComponentConfigOverride);

    this.component = new KlarnaWidgetElement(this.adyenCheckout, {
      // Override the default config with the one provided by the user
      ...this.paymentComponentConfigOverride,
      // Configuration that can not be overridden
      type: this.paymentMethod,
      showPayButton: this.componentOptions.showPayButton,
      useKlarnaWidget,
      ...(useKlarnaWidget && { beforeAuthorize: this.componentOptions.onPayButtonClick }),
    });
  }
}
