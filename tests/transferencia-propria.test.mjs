// Transferência entre contas próprias não gera aviso do Open Finance (supabase/functions/_shared/transferencia-propria.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { ehTransferenciaPropria } from "../supabase/functions/_shared/transferencia-propria.ts";

test("categoria 'Same person transfer' (e variações) é própria", () => {
  assert.equal(ehTransferenciaPropria({ category: "Same person transfer" }), true);
  assert.equal(ehTransferenciaPropria({ category: "Same person transfer - PIX" }), true);
  assert.equal(ehTransferenciaPropria({ category: "Transfer - PIX" }), false);
});

test("mesmo CPF dos dois lados é própria; CPFs diferentes não", () => {
  const pix = (a, b) => ({ category: "Transfer - PIX", paymentData: { payer: { name: "Fulano", documentNumber: { type: "CPF", value: a } }, receiver: { name: "Beltrano", documentNumber: { type: "CPF", value: b } } } });
  assert.equal(ehTransferenciaPropria(pix("123.456.789-00", "12345678900")), true);
  assert.equal(ehTransferenciaPropria(pix("123.456.789-00", "98765432100")), false);
});

test("sem documento: o mesmo nome completo dos dois lados", () => {
  const pix = (a, b) => ({ paymentData: { payer: { name: a }, receiver: { name: b } } });
  assert.equal(ehTransferenciaPropria(pix("Rafael Braz", "RAFAEL  BRÁZ")), true);
  assert.equal(ehTransferenciaPropria(pix("Rafael", "Rafael")), false); // um nome só é pouco
  assert.equal(ehTransferenciaPropria(pix("Rafael Braz", "Maria Silva")), false);
  assert.equal(ehTransferenciaPropria({ category: null }), false);
  assert.equal(ehTransferenciaPropria(null), false);
});
