// Transferência entre as SUAS contas (ou PIX que você mandou/recebeu de você mesmo): não é receita nem despesa de
// verdade, então o Open Finance não avisa no Telegram (nem no aparelho). Ela continua entrando na fila de revisão do app.
//
// Reconhece pelo que a Pluggy manda na transação:
//  - a categoria "Same person transfer" (e variações: "- PIX", "- TED", "- Cash");
//  - ou o pagador e o recebedor com o mesmo CPF/CNPJ (paymentData.payer/receiver.documentNumber);
//  - ou, sem documento dos dois lados, o mesmo nome completo nos dois lados.

interface Pessoa {
  name?: string | null;
  documentNumber?: { type?: string | null; value?: string | null } | string | null;
}
export interface TransacaoPluggy {
  category?: string | null;
  paymentData?: { payer?: Pessoa | null; receiver?: Pessoa | null } | null;
}

const soDigitos = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const documento = (p?: Pessoa | null) => soDigitos(typeof p?.documentNumber === "object" ? p?.documentNumber?.value : p?.documentNumber);
const nome = (p?: Pessoa | null) =>
  String(p?.name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function ehTransferenciaPropria(t: TransacaoPluggy | null | undefined): boolean {
  if (!t) return false;
  if (/^same person transfer/i.test(String(t.category ?? "").trim())) return true;
  const payer = t.paymentData?.payer, receiver = t.paymentData?.receiver;
  if (!payer || !receiver) return false;
  const dp = documento(payer), dr = documento(receiver);
  if (dp.length >= 11 && dr.length >= 11) return dp === dr;
  const np = nome(payer), nr = nome(receiver);
  return np.split(" ").length >= 2 && np === nr; // nome completo (ao menos 2 palavras) igual dos dois lados
}
