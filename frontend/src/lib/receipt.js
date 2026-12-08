// Save a signed receipt ({ receipt, signature }) as a JSON file the donor keeps.
// The file is self-contained: anyone can verify it on the Verify page or offline with GET /api/keys.
export function downloadReceipt(signed) {
  const blob = new Blob([JSON.stringify(signed, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: `fundtrace-receipt-${signed.receipt.receipt_no}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
