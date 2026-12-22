import { describe, expect, test, vi } from "vitest";
import type { AdyenCheckoutError, UIElement } from "@adyen/adyen-web";
import {
  KlarnaWidgetCancelError,
  KlarnaWidgetElement,
  toKlarnaWidgetError,
} from "../../src/components/payment-methods/klarna-widget";

type FormatProps = (props: { onError?: (error: AdyenCheckoutError, element?: UIElement) => void }) => {
  onError?: (error: unknown, element?: UIElement) => void;
};

/**
 * Builds a Klarna widget element without an Adyen Checkout instance, which is enough to call `formatProps`.
 */
const buildElement = (): { element: KlarnaWidgetElement; formatProps: FormatProps } => {
  const element: KlarnaWidgetElement = Object.create(KlarnaWidgetElement.prototype);
  element.elementRef = element;
  const formatProps: FormatProps = Reflect.get(KlarnaWidgetElement.prototype, "formatProps").bind(element);
  return { element, formatProps };
};

describe("klarna-widget", () => {
  describe("toKlarnaWidgetError", () => {
    test("it should turn the response of a closed Klarna popup into a CANCEL error", () => {
      const response = { approved: false, show_form: true };

      const actual = toKlarnaWidgetError(response);

      expect(actual).toBeInstanceOf(KlarnaWidgetCancelError);
      expect(actual).toEqual(expect.objectContaining({ name: "CANCEL", cause: response }));
    });

    test("it should return a declined Klarna response unchanged", () => {
      const response = { approved: false, show_form: false };

      expect(toKlarnaWidgetError(response)).toBe(response);
    });

    test("it should return any other error unchanged", () => {
      const error = new Error("boom");

      expect(toKlarnaWidgetError(error)).toBe(error);
    });
  });

  describe("KlarnaWidgetElement", () => {
    test("it should report a closed Klarna popup to onError as a CANCEL error raised by the element", () => {
      const onError = vi.fn();
      const { element, formatProps } = buildElement();

      formatProps({ onError }).onError?.({ approved: false, show_form: true });

      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ name: "CANCEL" }), element);
    });

    test("it should forward any other error to onError unchanged", () => {
      const onError = vi.fn();
      const { formatProps } = buildElement();
      const error = new Error("boom");
      const otherElement = {} as UIElement;

      formatProps({ onError }).onError?.(error, otherElement);

      expect(onError).toHaveBeenCalledWith(error, otherElement);
    });

    test("it should leave onError undefined when none is configured", () => {
      const { formatProps } = buildElement();

      expect(formatProps({}).onError).toBeUndefined();
    });
  });
});
