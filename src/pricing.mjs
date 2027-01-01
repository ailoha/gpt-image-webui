// Standard rate estimate from reported image usage. Never add preview tokens
// again on top of reported totals, guess the author model's price, or bill
// Responses main-model usage at the image token rate.
export function renderingCost(usage) {
  const text = usage?.input_tokens_details?.text_tokens
  const images = usage?.input_tokens_details?.image_tokens
  const output = usage?.output_tokens
  const details = usage?.output_tokens_details
  if (
    ![text, images, output].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !output ||
    usage?.input_tokens !== text + images ||
    usage.total_tokens !== text + images + output ||
    (details && ((details.text_tokens ?? 0) !== 0 || details.image_tokens !== output))
  )
    return
  const ct = usage.cached_tokens_details?.cached_text_tokens,
    ci = usage.cached_tokens_details?.cached_image_tokens
  if (
    [ct, ci].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    ct <= text &&
    ci <= images &&
    (usage.cached_tokens === undefined || ct + ci === usage.cached_tokens)
  ) {
    return ((text - ct) * 5 + ct * 1.25 + (images - ci) * 8 + ci * 2 + output * 30) / 1_000_000
  }
  return (text * 5 + images * 8 + output * 30) / 1_000_000
}
