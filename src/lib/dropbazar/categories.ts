/**
 * DropBazar category → GramerBazaar category (pure; unit-tested).
 * DropBazar names its categories in Bengali (লেডিস শাল, জেন্টস জ্যাকেট …) and English, so the match
 * uses keyword rules for both, on the supplier categories first and then the product title.
 * Nothing matches → the "General" category (created on first use).
 */
export const GENERAL_CATEGORY = { id: "cat-general", name: "General", slug: "general" } as const;

/** Keyword rules keyed by GramerBazaar category slug. Order matters: first match wins. */
const RULES: Array<{ slug: string; words: RegExp }> = [
  { slug: "electronics", words: /গ্যাজেট|গেজেট|ইলেকট্রনি|মোবাইল|চার্জার|হেডফোন|ইয়ারফোন|ইয়ারবাড|স্পিকার|স্মার্ট\s*ওয়াচ|পাওয়ার\s*ব্যাংক|ক্যাবল|ল্যাপটপ|ক্যামেরা|ট্রিমার|\b(gadget|electronic|mobile|phone|charger|headphone|earphone|earbud|speaker|smart\s*watch|power\s*bank|cable|laptop|camera|trimmer|led|usb|bluetooth)/i },
  { slug: "beauty-care", words: /কসমেটিক|বিউটি|স্কিন|মেকআপ|পারফিউম|আতর|লোশন|শ্যাম্পু|ক্রিম|হেয়ার\s*অয়েল|\b(cosmetic|beauty|skin|makeup|perfume|attar|lotion|shampoo|cream|serum|hair\s*oil|lipstick)/i },
  { slug: "food-grocery", words: /খাবার|খাদ্য|মধু|ঘি|তেল|চাল|ডাল|মশলা|চা|কফি|বাদাম|খেজুর|আচার|\b(food|grocery|honey|ghee|oil|rice|spice|tea|coffee|nuts|dates|pickle|snack)/i },
  { slug: "books", words: /বই|কিতাব|\b(book|novel|kitab)/i },
  { slug: "home-living", words: /বেডশিট|বিছানা|চাদর|কম্বল|বালিশ|পর্দা|কার্পেট|ডাইনিং|কিচেন|রান্না|ঘর|হোম|ফার্নিচার|ডেকোর|তোয়ালে|প্লেট|বাটি|ম্যাট|\b(bed\s*sheet|bedsheet|blanket|comforter|pillow|curtain|carpet|dining|kitchen|cook|home|furniture|decor|towel|plate|bowl|mat|storage|organizer)/i },
  { slug: "artisan-finds", words: /হস্তশিল্প|হাতে\s*তৈরি|নকশি|মৃৎশিল্প|বাঁশ|বেত|পাট|\b(handmade|handicraft|artisan|nakshi|pottery|bamboo|cane|jute)/i },
  { slug: "fashion", words: /লেডিস|জেন্টস|মেনস|উইমেন|কিডস|বেবি|শাল|শাড়ি|শাড়ী|থ্রি[-\s]?পিস|টু[-\s]?পিস|কুর্তি|কামিজ|জ্যাকেট|সোয়েটার|সোয়েটশার্ট|হুডি|টি[-\s]?শার্ট|শার্ট|প্যান্ট|জিন্স|পাঞ্জাবি|বোরকা|হিজাব|গাউন|লেহেঙ্গা|ওড়না|স্কার্ফ|পঞ্চো|ব্লেজার|ট্রাউজার|লুঙ্গি|জুতা|স্যান্ডেল|ব্যাগ|ঘড়ি|ওয়ালেট|বেল্ট|সানগ্লাস|জুয়েলারি|গহনা|কানের|নেকলেস|চুড়ি|ফ্যাশন|পোশাক|জামা|\b(ladies|women|men|gents|kids|baby|girls?|boys?|shawl|saree|sari|three[-\s]?piece|kurti|kameez|jacket|sweater|sweatshirt|hoodie|t[-\s]?shirt|shirt|pant|jeans|panjabi|borka|burqa|hijab|gown|lehenga|scarf|poncho|blazer|trouser|lungi|shoe|sandal|sneaker|bag|watch|wallet|belt|sunglass|jewel|necklace|earring|bangle|fashion|dress|cloth|wear|winter)/i }
];

export function matchGramerCategory(texts: Array<string | null | undefined>, categories: Array<{ id: string; name: string; slug?: string | null }>) {
  const bySlug = new Map(categories.filter((category) => category.slug).map((category) => [category.slug!, category.id]));
  const byName = (name: string) => categories.find((category) => category.name.trim().toLowerCase() === name.trim().toLowerCase())?.id;
  for (const text of texts) {
    if (!text?.trim()) continue;
    const exact = byName(text);
    if (exact) return exact;
    for (const rule of RULES) if (rule.words.test(text) && bySlug.has(rule.slug)) return bySlug.get(rule.slug)!;
  }
  return null;
}
