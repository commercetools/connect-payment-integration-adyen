import { describe, test, expect, vi, beforeEach } from "vitest";

const dropinRemove = vi.fn();
const dropinInstances: Array<{ props: Record<string, any>; setStatus: ReturnType<typeof vi.fn> }> = [];

vi.mock("@adyen/adyen-web", () => {
  class Dropin {
    remove = dropinRemove;
    setStatus = vi.fn();
    props: Record<string, any>;

    constructor(_core: unknown, props: Record<string, any>) {
      this.props = props;
      dropinInstances.push(this);
    }
  }
  // The builder only needs the payment method classes to exist; they are never instantiated here.
  const stub = class {};
  return {
    Dropin,
    Card: stub,
    PayPal: stub,
    GooglePay: stub,
    ApplePay: stub,
    Redirect: stub,
    SepaDirectDebit: stub,
    Twint: stub,
    Klarna: stub,
    Bancontact: stub,
    BcmcMobile: stub,
    EPS: stub,
    Blik: stub,
    OnlineBankingPL: stub,
    Swish: stub,
    Vipps: stub,
    AfterPay: stub,
    MolPayEBankingMY: stub,
    Trustly: stub,
    MBWay: stub,
    Giftcard: stub,
    WeChat: stub,
    Econtext: stub,
  };
});

import { DropinComponents } from "../../src/dropin/dropin-embedded";

describe("DropinComponents.destroy", () => {
  beforeEach(() => {
    dropinRemove.mockClear();
  });

  const buildDropin = () =>
    new DropinComponents({
      adyenCheckout: { options: {} } as any,
      dropinOptions: {},
      dropinConfigOverride: {},
      storedPaymentMethodsConfig: { isEnabled: false, storedPaymentMethods: [] } as any,
      processorUrl: "http://processor",
      sessionId: "session-id",
    });

  test("removes the underlying Adyen Drop-in", async () => {
    const dropin = buildDropin();
    dropin.init();

    await dropin.destroy();

    expect(dropinRemove).toHaveBeenCalledTimes(1);
  });
});

describe("DropinComponents onSubmit", () => {
  const buildSubmittingDropin = (dropinConfigOverride: Record<string, any> = {}) => {
    const parentOnSubmit = vi.fn().mockResolvedValue(undefined);
    const onPayButtonClick = vi.fn().mockResolvedValue({});
    const adyenCheckout = { options: { onSubmit: parentOnSubmit } };

    const dropin = new DropinComponents({
      adyenCheckout: adyenCheckout as any,
      dropinOptions: { onPayButtonClick },
      dropinConfigOverride,
      storedPaymentMethodsConfig: { isEnabled: false, storedPaymentMethods: [] } as any,
      processorUrl: "http://processor",
      sessionId: "session-id",
    });
    dropin.init();

    const submit = (paymentMethodType: string) =>
      adyenCheckout.options.onSubmit(
        { data: { paymentMethod: { type: paymentMethodType } } },
        dropinInstances[dropinInstances.length - 1],
        {},
      );

    return { submit, parentOnSubmit, onPayButtonClick };
  };

  const klarnaMethods = [
    { paymentMethodType: "klarna", commercetoolsKey: "klarna_pay_later" },
    { paymentMethodType: "klarna_paynow", commercetoolsKey: "klarna_pay_now" },
    { paymentMethodType: "klarna_account", commercetoolsKey: "klarna_pay_overtime" },
  ];

  test.each(klarnaMethods)(
    "runs onPayButtonClick before the $paymentMethodType redirect by default",
    async ({ paymentMethodType }) => {
      const { submit, parentOnSubmit, onPayButtonClick } = buildSubmittingDropin();

      await submit(paymentMethodType);

      expect(onPayButtonClick).toHaveBeenCalledTimes(1);
      expect(parentOnSubmit).toHaveBeenCalledTimes(1);
    },
  );

  test.each(klarnaMethods)(
    "does not run onPayButtonClick on the first $paymentMethodType click when the widget is on, the widget runs it before authorizing",
    async ({ paymentMethodType }) => {
      const { submit, parentOnSubmit, onPayButtonClick } = buildSubmittingDropin({
        [paymentMethodType]: { useKlarnaWidget: true },
      });

      await submit(paymentMethodType);

      expect(onPayButtonClick).not.toHaveBeenCalled();
      expect(parentOnSubmit).toHaveBeenCalledTimes(1);
    },
  );

  test.each(klarnaMethods)(
    "still turns on the $paymentMethodType widget with the commercetools key $commercetoolsKey",
    async ({ paymentMethodType, commercetoolsKey }) => {
      const { submit, onPayButtonClick } = buildSubmittingDropin({
        [commercetoolsKey]: { useKlarnaWidget: true },
      });

      await submit(paymentMethodType);

      expect(onPayButtonClick).not.toHaveBeenCalled();
    },
  );

  test("runs onPayButtonClick before submitting a method without its own pay button hook", async () => {
    const { submit, parentOnSubmit, onPayButtonClick } = buildSubmittingDropin();

    await submit("scheme");

    expect(onPayButtonClick).toHaveBeenCalledTimes(1);
    expect(parentOnSubmit).toHaveBeenCalledTimes(1);
    expect(onPayButtonClick.mock.invocationCallOrder[0]).toBeLessThan(parentOnSubmit.mock.invocationCallOrder[0]);
  });
});

describe("DropinComponents configuration overrides", () => {
  const buildDropinConfiguration = (dropinConfigOverride: Record<string, any>) => {
    const dropin = new DropinComponents({
      adyenCheckout: { options: {} } as any,
      dropinOptions: {},
      dropinConfigOverride,
      storedPaymentMethodsConfig: { isEnabled: false, storedPaymentMethods: [] } as any,
      processorUrl: "http://processor",
      sessionId: "session-id",
    });
    dropin.init();

    return dropinInstances[dropinInstances.length - 1].props.paymentMethodsConfiguration;
  };

  test("reads an override by the Adyen name of the method", () => {
    const configuration = buildDropinConfiguration({ bcmc: { brands: ["bcmc"] } });

    expect(configuration.bcmc.brands).toEqual(["bcmc"]);
  });

  test("prefers the Adyen name over the commercetools name when both are set", () => {
    const configuration = buildDropinConfiguration({
      bancontactcard: { brands: ["visa"], hasHolderName: true },
      bcmc: { brands: ["bcmc"] },
    });

    expect(configuration.bcmc).toEqual({ brands: ["bcmc"], hasHolderName: true });
  });
});
