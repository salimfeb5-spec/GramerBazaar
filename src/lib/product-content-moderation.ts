export type ProductContentFlags = {
  contactInfoMatches: string[];
  adultContentMatches: string[];
};

const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const websitePattern = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\b(?:\/[^\s<>"']*)?/giu;
const phonePattern = /(?<!\d)(?:\+?1?[\s.-]?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}|(?:\+?880[\s.-]?|0)1[3-9]\d{2}[\s.-]?\d{6})(?!\d)/g;
const adultPattern = /\b(?:sex(?:ual)?|porn(?:ography|ographic)?|xxx|adult\s+(?:video|content|film|toys?)|explicit|nude|nudity|erotic|hentai)\b/giu;

function uniqueMatches(values: string[]) {
  return [...new Map(values.map((value) => [value.toLowerCase(), value])).values()];
}

function trimWebsite(value: string) {
  return value.replace(/[.,!?;:)\]}]+$/, "");
}

export function detectProductContent(name: string, description: string): ProductContentFlags {
  const content = `${name}\n${description}`;
  const emails = [...content.matchAll(emailPattern)].map((match) => match[0]);
  const emailDomains = new Set(emails.map((email) => email.slice(email.lastIndexOf("@") + 1).toLowerCase()));
  const websites = [...content.matchAll(websitePattern)]
    .map((match) => match[0])
    .filter((website) => !emailDomains.has(website.toLowerCase()));
  const contactInfoMatches = [
    ...emails.map((email) => `Email detected: ${email}`),
    ...websites.map((website) => `Website detected: ${trimWebsite(website)}`),
    ...[...content.matchAll(phonePattern)].map((match) => `Phone detected: ${match[0].trim()}`)
  ];
  const adultContentMatches = [...content.matchAll(adultPattern)].map((match) => match[0]);
  return {
    contactInfoMatches: uniqueMatches(contactInfoMatches),
    adultContentMatches: uniqueMatches(adultContentMatches)
  };
}
