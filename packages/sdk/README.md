# @pledge/sdk

Asks the PLEDGE register whether an invoice was financed already, reads Indian and Brazilian e-invoices, and calls the register's
contract on Stellar testnet. It is not on npm. The project's site serves it:

```sh
npm install https://pledge.prashantthakur.dev/pledge-sdk.tgz
```

## From the terminal

Nothing to install, no key and no account:

```sh
npx https://pledge.prashantthakur.dev/pledge-sdk.tgz key:214ed47eaa300cb01f0232ae37516563c3be976d8393bbb7de305c2bbd88f24e
```

Give it the text of a signed QR code, an IRN, an NF-e access key, or a list of them on standard input. It checks the signature on your
machine and sends the register a hash. It ends with 0 if nobody holds any of them, with 1 if one is taken, closed, not genuine or signed with
a TEST key, and with 2 if one got no answer, so a script can stop before it pays. `--allow-test` lets TEST invoices pass while you try it
out, and `--json` prints one object for each invoice. An IRN or an access key alone is not proof, because anyone can type one: give the
signed QR text where you have it.

## From code

```ts
import { TESTNET, connect, parseIndiaQr } from '@pledge/sdk';

const register = connect(TESTNET);
const { result: record } = await register.record({ key: parseIndiaQr(qrText).key });
```

`checkIndiaQr` checks a government's signature without sending the document, `ERRORS` says in one sentence what each refusal means, and
the client has every function of the contract with its types. [The integration guide](https://github.com/Prashant-thakur77/pledge/blob/main/docs/integrate.md)
shows how a contract takes an invoice before it pays.
