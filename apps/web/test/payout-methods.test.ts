import * as Option from "effect/Option";
import { expect, it } from "vitest";

import { payoutMethods, typedAccount } from "../src/links/payout-methods";

const destinationTyped = (kind: string, typed: string) =>
  Option.flatMap(
    Option.fromNullishOr(payoutMethods.find((method) => method.kind === kind)),
    (method) => method.destination(typedAccount(method.entry, typed)),
  );

it.each([
  [
    "Pix CPF typed with punctuation",
    "PixAccount",
    "123.456.789-09",
    { key: "12345678909" },
  ],
  [
    "Pix phone typed with spaces",
    "PixAccount",
    "+55 11 98765-4321",
    { key: "+5511987654321" },
  ],
  [
    "Pix random key made only of digits",
    "PixAccount",
    "12345678-1234-1234-1234-123456789012",
    { key: "12345678-1234-1234-1234-123456789012" },
  ],
  [
    "Pix email in capitals",
    "PixAccount",
    " Camila@Example.com ",
    { key: "camila@example.com" },
  ],
  ["Nequi mobile", "NequiAccount", "3001234567", { mobile: "3001234567" }],
  [
    "Yape mobile pasted with its country code",
    "YapeAccount",
    "+51 987 654 321",
    { mobile: "987654321" },
  ],
  [
    "Mercado Pago email in capitals",
    "MercadoPagoAccount",
    "Leo@Ejemplo.MX",
    { email: "leo@ejemplo.mx" },
  ],
])("payout destination accepts a %s", (_name, kind, typed, fields) => {
  expect(destinationTyped(kind, typed)).toEqual(
    Option.some({ _tag: kind, ...fields }),
  );
});

it.each([
  ["Pix key of ten digits", "PixAccount", "1234567890"],
  ["Nequi mobile not starting with 3", "NequiAccount", "2123456789"],
  [
    "Yape mobile pasted with its country code and a digit too many",
    "YapeAccount",
    "+51 9876543210",
  ],
  ["Yape mobile with a digit too many", "YapeAccount", "9876543210"],
  ["Mercado Pago email without a domain", "MercadoPagoAccount", "leo@ejemplo"],
])("payout destination rejects a %s", (_name, kind, typed) => {
  expect(destinationTyped(kind, typed)).toEqual(Option.none());
});
