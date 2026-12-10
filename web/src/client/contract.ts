import { getAddress, signTransaction } from "@stellar/freighter-api";
import {
  Address,
  BASE_FEE,
  Contract,
  Operation,
  rpc,
  TransactionBuilder,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { agreementHash, constructorArgs, fromHex, NETWORK, saltFor, type ChainAgreement } from "../shared/chain";
import type { Agreement } from "../worker/index";
import { sync } from "./sync";
import { shortAddress } from "./wallet";

const server = new rpc.Server(NETWORK.rpcUrl);

export const toChain = (a: Agreement): ChainAgreement => ({
  id: a.id,
  title: a.title,
  buyer: a.buyer_wallet,
  seller: a.seller_wallet,
  terms: a.terms,
});

/** Builds, has Freighter approve, sends, and waits for one transaction. */
async function send(me: string, op: xdr.Operation): Promise<void> {
  const active = await getAddress();
  if (active.address && active.address !== me)
    throw new Error(`Freighter is on a different account. Switch it to ${shortAddress(me)} and try again.`);

  const account = await server.getAccount(me).catch(() => {
    throw new Error("Your wallet has no XLM on the test network yet. In Freighter, use “Fund with Friendbot”, then try again.");
  });
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK.passphrase })
    .addOperation(op)
    .setTimeout(300)
    .build();

  let prepared: Transaction;
  try {
    prepared = await server.prepareTransaction(tx);
  } catch (e) {
    throw new Error(`The network refused this step: ${(e as Error).message ?? e}`);
  }

  const signed = await signTransaction(prepared.toXDR(), { networkPassphrase: NETWORK.passphrase, address: me });
  if (signed.error || !signed.signedTxXdr) throw new Error("Cancelled in Freighter.");

  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK.passphrase));
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")
    throw new Error("The network did not accept the transaction. Try again in a moment.");

  for (let i = 0; i < 30; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return;
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error("The transaction failed on the network.");
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("The network is slow to confirm. Refresh this page in a minute to see if it went through.");
}

/**
 * Signs the agreement as `me`. The first party to sign also creates the
 * agreement's contract, so Freighter asks for one or two approvals.
 */
export async function signAgreement(a: Agreement, me: string, onStep: (text: string) => void): Promise<Agreement> {
  let current = a;

  if (!current.contract_id) {
    // A contract either party created earlier may exist without being recorded yet.
    for (const deployer of [a.buyer_wallet, a.seller_wallet]) {
      const found = await sync(a.id, deployer);
      if (found.agreement) {
        current = found.agreement;
        break;
      }
      if (found.status === 422) throw new Error(found.error);
    }
  }

  if (!current.contract_id) {
    onStep("Approve creating the agreement's contract in Freighter…");
    await send(
      me,
      Operation.createCustomContract({
        address: new Address(me),
        wasmHash: fromHex(NETWORK.templateWasmHash),
        salt: saltFor(a.id),
        constructorArgs: constructorArgs(toChain(a)),
      }),
    );
    onStep("Checking the contract on the network…");
    const made = await sync(a.id, me);
    if (!made.agreement) throw new Error(made.error ?? "The contract could not be checked. Refresh to try again.");
    current = made.agreement;
  }

  const iAmBuyer = me === current.buyer_wallet;
  if (!(iAmBuyer ? current.signed_buyer : current.signed_seller)) {
    onStep("Approve your signature in Freighter…");
    await send(
      me,
      new Contract(current.contract_id!).call(
        "sign",
        new Address(me).toScVal(),
        xdr.ScVal.scvBytes(agreementHash(toChain(current))),
      ),
    );
    onStep("Checking your signature on the network…");
    const done = await sync(a.id);
    if (!done.agreement) throw new Error(done.error ?? "Your signature could not be checked. Refresh to try again.");
    current = done.agreement;
  }
  return current;
}
