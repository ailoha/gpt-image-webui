# Place names for the private report

Only the analytics endpoint loads these labels. It sends names for locations in the owner's report. There is no IP address database or network lookup.

- `regions.json` maps ISO 3166-2 codes to first-level subdivisions. Each row contains English, Simplified Chinese, Traditional Chinese, Japanese and Spanish names in that order. Empty translations fall back to English, except Traditional Chinese, which uses the Simplified Chinese value when the scripts match.
- Source data comes from [Unicode CLDR 49 subdivision names](https://github.com/unicode-org/cldr/tree/release-49/common/subdivisions) for `en`, `zh`, `zh_Hant`, `ja` and `es`. Keep the direct children of two-letter territories in [subdivision containment](https://github.com/unicode-org/cldr/blob/release-49/common/supplemental/subdivisions.xml). The Chinese labels include script conversions with ICU and spelling corrections. The [Unicode license](LICENSE-UNICODE.txt) covers these data.
- `cities.json` contains Chinese display names for common romanized city names. Each key is scoped to a province so that cities with similar spellings remain distinct. The first label is Simplified Chinese and the second is Traditional Chinese when it differs. Other cities retain Vercel's spelling.
