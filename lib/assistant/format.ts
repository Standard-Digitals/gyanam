/**
 * Course start dates are free text typed by admins ("28th July", but also "Batch Starts 28th July"), so a
 * label put in front of one can double up. This strips a leading "Batch starts" so the card can add its own.
 */
export function cleanBatchDate(raw: string): string {
  return raw.replace(/^\s*batch\s*(?:start\s*date|starts?|begins?)?\s*[:\-]?\s*/i, '').trim() || raw.trim();
}
