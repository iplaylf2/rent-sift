export const rentalTypes = ["整租", "合租"] as const;

export function rentalType(text: string) {
  const [first, second] = rentalTypes.filter((kind) => text.includes(kind));
  return second ? null : (first ?? null);
}

export function bedroomCount(text: string) {
  let bedrooms: number | null = null;
  for (const match of text.matchAll(
    /(?<![\d零一二两三四五六七八九十])(?:[1-9]\d*|[一二两三四五六七八九十])(?=\s*(?:室|居室?))/gu,
  )) {
    const value = match[0];
    const count = Number(value) || "零一二三四五六七八九十".indexOf(value.replace("两", "二"));
    if (!Number.isSafeInteger(count)) continue;
    if (bedrooms !== null && count !== bedrooms) return null;
    bedrooms = count;
  }
  return bedrooms;
}
