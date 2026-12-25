// Where the notes of an invoice are. The notes factory deploys them from the invoice's key alone, so the address can be worked out without asking the ledger.
import { Address, StrKey, hash, xdr } from '@stellar/stellar-sdk';
import { fromHex } from '@pledge/sdk';

export function noteAddress(factory: string, invoice: string, passphrase: string): string {
  const from = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: Address.fromString(factory).toScAddress(),
      salt: fromHex(invoice) as Buffer,
    }),
  );
  return StrKey.encodeContract(
    hash(
      xdr.HashIdPreimage.envelopeTypeContractId(
        new xdr.HashIdPreimageContractId({
          networkId: hash(passphrase as never) as Buffer,
          contractIdPreimage: from,
        }),
      ).toXDR(),
    ) as Buffer,
  );
}
