/**
 * The range that holds an amount in hundredths, with limits at 1, 2 and 5 times
 * each power of ten. It tells a financier the size without the exact figure.
 */
export function bucket(hundredths: bigint): string {
  if (hundredths <= 0n) return '0';
  let low = 0n;
  for (let power = 100n; ; power *= 10n) {
    for (const step of [1n, 2n, 5n]) {
      const high = power * step;
      if (hundredths < high) return `${low / 100n}-${high / 100n}`;
      low = high;
    }
  }
}
