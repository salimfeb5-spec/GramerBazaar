"use client";

import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { ADDRESS_AUTOFILL_EVENT, type AddressAutofillDetail } from "@/lib/address-autofill-events";
import { MARKET_COUNTRY } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";

type Suggestion = { placeId: string; primary: string; secondary: string; text: string };
type Issue = "addressLine" | "city" | "state" | "postalCode" | "country";
type NormalizedAddress = { addressLine: string; addressLine2: string; city: string; state: string; district: string; postalCode: string; country: string };

/** Names of the sibling inputs (in the same form) that a selected address fills. */
export type AddressFieldNames = {
  addressLine2?: string;
  city: string;
  state: string;
  district?: string;
  postalCode: string;
  country: string;
};

type Props = {
  id: string;
  name?: string;
  defaultValue?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  placeholder?: string;
  fields?: Partial<AddressFieldNames>;
  /** Called on every change (typing or autofill), e.g. to clear a field error. */
  onValueChange?: (value: string) => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

const DEFAULT_FIELDS: AddressFieldNames = { addressLine2: "addressLine2", city: "city", state: "state", district: "district", postalCode: "postalCode", country: "country" };
const issueLabels: Record<Issue, string> = { addressLine: "street address", city: "city", state: "state / province", postalCode: "ZIP / postal code", country: "country" };

function newSessionToken() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Set an uncontrolled or React-controlled input's value the way a user would, so onChange handlers run. */
function setFieldValue(element: Element | RadioNodeList | null, value: string) {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) return;
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Street-address input with address suggestions (Google Places through /api/address/*).
 * Selecting a suggestion fills street, city, state, ZIP and country in the same form; every field
 * stays editable. Without a configured provider it behaves as a plain text input.
 */
export function AddressAutocomplete({ id, name = "addressLine", defaultValue = "", required, minLength, maxLength = 250, placeholder = "Start typing your address", fields, onValueChange, ...aria }: Props) {
  const { t } = useI18n();
  const names = { ...DEFAULT_FIELDS, ...fields };
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const session = useRef(newSessionToken());
  const timer = useRef<number | undefined>(undefined);
  const request = useRef(0);
  const [value, setValue] = useState(defaultValue);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState("");

  // form.reset() does not reset controlled inputs; mirror it.
  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const reset = () => { setValue(defaultValue); setSuggestions([]); setOpen(false); setNotice(""); };
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [defaultValue]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // ZIP → city / state (works without Google Places). Fills only empty fields, or values this lookup
  // filled earlier, so anything the user typed is never overwritten. Failures are silent.
  useEffect(() => {
    const form = inputRef.current?.form;
    const zipField = form?.elements.namedItem(names.postalCode);
    if (!form || !(zipField instanceof HTMLInputElement)) return;
    let zipTimer: number | undefined;
    let lastCity = "";
    let lastState = "";
    let lookupId = 0;
    const field = (name: string) => {
      const element = form.elements.namedItem(name);
      return element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element : null;
    };
    const lookup = async () => {
      const country = (field(names.country)?.value || MARKET_COUNTRY).toUpperCase();
      const code = zipField.value.trim();
      if (!(country === "US" && /^\d{5}(-?\d{4})?$/.test(code)) && !(country === "CA" && /^[A-Za-z]\d[A-Za-z]/.test(code))) return;
      const id = ++lookupId;
      try {
        const response = await fetch(`/api/address/postal-code?country=${country}&code=${encodeURIComponent(code)}`);
        const body = await response.json().catch(() => null) as { found?: boolean; city?: string; state?: string } | null;
        if (id !== lookupId || !body?.found) return;
        const cityField = field(names.city);
        if (body.city && cityField && (!cityField.value.trim() || cityField.value === lastCity)) {
          setFieldValue(cityField, body.city);
          lastCity = body.city;
        }
        const stateField = field(names.state);
        if (body.state && (!stateField?.value || stateField.value === lastState)) {
          form.dispatchEvent(new CustomEvent<AddressAutofillDetail>(ADDRESS_AUTOFILL_EVENT, {
            detail: { countryName: names.country, country, state: body.state, district: "" }
          }));
          lastState = body.state;
        }
      } catch {
        // Manual entry keeps working.
      }
    };
    const onZip = () => {
      window.clearTimeout(zipTimer);
      zipTimer = window.setTimeout(() => void lookup(), 400);
    };
    zipField.addEventListener("input", onZip);
    return () => { zipField.removeEventListener("input", onZip); window.clearTimeout(zipTimer); };
  }, [names.postalCode, names.city, names.state, names.country]);

  const fetchSuggestions = useCallback(async (input: string) => {
    const requestId = ++request.current;
    const form = inputRef.current?.form;
    const countryField = form?.elements.namedItem(names.country);
    const country = countryField instanceof HTMLSelectElement || countryField instanceof HTMLInputElement ? countryField.value : "";
    setLoading(true);
    try {
      const response = await fetch("/api/address/autocomplete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input, sessionToken: session.current, ...(country ? { country } : {}) })
      });
      const body = await response.json().catch(() => null) as { suggestions?: Suggestion[]; unavailable?: boolean } | null;
      if (response.status === 503 || body?.unavailable) {
        // GOOGLE_PLACES_API_KEY not set (optional): plain input, browser autofill and ZIP → city/state
        // still work. Nothing is shown to the customer.
        setUnavailable(true);
        return;
      }
      if (requestId !== request.current) return;
      const list = response.ok && Array.isArray(body?.suggestions) ? body.suggestions : [];
      setSuggestions(list);
      setActive(-1);
      setOpen(list.length > 0);
    } catch {
      if (requestId === request.current) { setSuggestions([]); setOpen(false); }
    } finally {
      if (requestId === request.current) setLoading(false);
    }
  }, [names.country]);

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.value;
    setValue(next);
    setNotice("");
    onValueChange?.(next);
    window.clearTimeout(timer.current);
    if (unavailable || next.trim().length < 3) {
      request.current++;
      setSuggestions([]);
      setOpen(false);
      setLoading(false);
      return;
    }
    timer.current = window.setTimeout(() => void fetchSuggestions(next.trim()), 250);
  }

  async function choose(suggestion: Suggestion) {
    setOpen(false);
    setSuggestions([]);
    request.current++;
    setValue(suggestion.primary || suggestion.text);
    setLoading(true);
    try {
      const response = await fetch("/api/address/details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeId: suggestion.placeId, sessionToken: session.current })
      });
      const body = await response.json().catch(() => null) as { address?: NormalizedAddress; issues?: Issue[]; error?: string } | null;
      if (!response.ok || !body?.address) {
        setNotice(body?.error ?? "We couldn't load that address. Please complete the fields below.");
        return;
      }
      applyAddress(body.address);
      const issues = body.issues ?? [];
      if (!body.address.addressLine) {
        // A ZIP code or town was chosen: area fields are filled, the street is still needed.
        setNotice("City, state, ZIP and country filled in. Now type the street address.");
        inputRef.current?.focus();
        return;
      }
      setNotice(issues.length
        ? `Please check the ${issues.map((issue) => issueLabels[issue]).join(", ")} — the address we found is incomplete.`
        : "Address filled in. Add an apartment or suite number if needed.");
    } catch {
      setNotice("We couldn't load that address. Please complete the fields below.");
    } finally {
      setLoading(false);
      session.current = newSessionToken(); // one billing session per selected address
    }
  }

  function applyAddress(address: NormalizedAddress) {
    const form = inputRef.current?.form;
    setValue(address.addressLine);
    onValueChange?.(address.addressLine);
    if (!form) return;
    // Country / state / district live in AddressRegionFields' React state: update them first.
    form.dispatchEvent(new CustomEvent<AddressAutofillDetail>(ADDRESS_AUTOFILL_EVENT, {
      detail: { countryName: names.country, country: address.country, state: address.state, district: address.district }
    }));
    if (address.addressLine2 && names.addressLine2) {
      const line2 = form.elements.namedItem(names.addressLine2);
      if (line2 instanceof HTMLInputElement && !line2.value.trim()) setFieldValue(line2, address.addressLine2);
    }
    setFieldValue(form.elements.namedItem(names.city), address.city);
    setFieldValue(form.elements.namedItem(names.postalCode), address.postalCode);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!open || !suggestions.length) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => (index + 1) % suggestions.length); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => (index <= 0 ? suggestions.length - 1 : index - 1)); }
    else if (event.key === "Enter" && active >= 0) { event.preventDefault(); void choose(suggestions[active]); }
    else if (event.key === "Escape") { setOpen(false); }
  }

  return <div className="address-autocomplete">
    <input
      ref={inputRef}
      id={id}
      name={name}
      type="text"
      value={value}
      required={required}
      minLength={minLength}
      maxLength={maxLength}
      placeholder={unavailable ? undefined : placeholder}
      autoComplete={unavailable ? "address-line1" : "off"}
      inputMode="text"
      enterKeyHint="next"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
      aria-invalid={aria["aria-invalid"]}
      aria-describedby={aria["aria-describedby"]}
      onChange={onChange}
      onKeyDown={onKeyDown}
      onFocus={() => { if (suggestions.length) setOpen(true); }}
      onBlur={() => window.setTimeout(() => setOpen(false), 150)}
    />
    {loading && <span className="address-autocomplete-spinner" aria-hidden="true" />}
    {open && <div className="address-autocomplete-panel"><ul id={listId} role="listbox" className="address-autocomplete-list" aria-label={t("Address suggestions")}>
      {suggestions.map((suggestion, index) => <li
        key={suggestion.placeId}
        id={`${listId}-${index}`}
        role="option"
        aria-selected={index === active}
        className={index === active ? "is-active" : undefined}
        // mousedown keeps focus in the input so blur does not close the list before the click lands
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void choose(suggestion)}
      >
        <strong>{suggestion.primary}</strong>
        {suggestion.secondary && <span>{suggestion.secondary}</span>}
      </li>)}
    </ul><div className="address-autocomplete-attribution" aria-hidden="true">{t("Powered by Google")}</div></div>}
    {notice && <small className="address-autocomplete-notice" role="status">{t(notice)}</small>}
  </div>;
}
