/** Customer-facing text from the supplier: no supplier names, links, phone numbers or scripts. */
const SUPPLIER = /mohasagor(?:\.com(?:\.bd)?)?|মহাসাগর|drop\s*shipping\s*\.?\s*com\s*\.?\s*bd|dropshipping\.com\.bd/gi;

export function cleanDsbdTitle(title: string) {
  return title
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(SUPPLIER, "")
    .replace(/(?:\+?88)?01[3-9]\d{8}/g, "")
    .replace(/\s{2,}/g, " ").trim().slice(0, 180);
}

export function cleanDsbdDescription(html: string, title: string) {
  const text = html
    .replace(/<(script|style|iframe)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(SUPPLIER, "")
    .replace(/(?:\+?88)?01[3-9]\d{8}/g, "")
    .split("\n").map((line) => line.replace(/\s{2,}/g, " ").trim()).filter(Boolean);
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return (text.length ? text : [title]).slice(0, 80).map((line) => `<p>${escape(line)}</p>`).join("");
}
