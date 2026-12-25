// Errors of the browser and the network, as a sentence for the reader.
// Each browser words a failed request in its own way.
const NO_ANSWER =
  /Failed to fetch|NetworkError|Network Error|Load failed|fetch failed|ERR_NETWORK|timeout of \d+ ?ms|ECONN/i;

export function plain(e: unknown): string {
  // The wallet picker throws plain objects.
  const text = e instanceof Error ? e.message : ((e as { message?: string } | undefined)?.message ?? String(e));
  if (NO_ANSWER.test(text) || (e as Error | undefined)?.name === 'TimeoutError')
    return 'No answer came back. Check your connection and try again.';
  // An error page where an answer was expected.
  if (e instanceof SyntaxError) return 'The service is not answering. Try again in a minute.';
  if (/NotAllowedError|not allowed by the user|timed out or was not allowed/i.test(`${(e as Error)?.name} ${text}`)) {
    return 'The passkey request was cancelled. Try again, or use another account if this device no longer has the passkey.';
  }
  if (/user (closed|rejected|declined|denied|cancell?ed)|(rejected|declined|denied) by (the )?user/i.test(text))
    return 'You closed the wallet or said no. Nothing was sent.';
  // A passkey whose account this browser has never kept. Only an index of all accounts could find it.
  if (/provenance|indexer|contract not found on-chain/i.test(text))
    return 'This browser does not know the account of that passkey. Create a new one, or use a test key.';
  if (/relayer? answered 5\d\d/i.test(text)) return 'The service is not answering. Try again in a minute.';
  return text.split('\n')[0]!.slice(0, 220);
}
