// Errors of the browser and the network, as a sentence for the reader.
// Each browser words a failed request in its own way.
const NO_ANSWER = /Failed to fetch|NetworkError|Network Error|Load failed|fetch failed|ERR_NETWORK|timeout of \d+ ?ms|ECONN/i;

export function plain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (NO_ANSWER.test(text)) return 'No answer came back. Check your connection and try again.';
  // An error page where an answer was expected.
  if (e instanceof SyntaxError) return 'The service is not answering. Try again in a minute.';
  if (/NotAllowedError|not allowed by the user|timed out or was not allowed/i.test(`${(e as Error)?.name} ${text}`)) {
    return 'The passkey request was cancelled. Try again when you are ready.';
  }
  return text.split('\n')[0]!.slice(0, 220);
}
