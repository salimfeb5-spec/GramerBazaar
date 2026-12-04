"use client";

import { useEffect, useId, useRef, useState } from "react";
import { addressCountries, getDistricts, getRegionLabel, getRegions, normalizeDistrict, normalizeRegion, US_TERRITORIES } from "@/lib/address-regions";
import { ADDRESS_AUTOFILL_EVENT, type AddressAutofillDetail } from "@/lib/address-autofill-events";
import { MARKET_COUNTRY } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";
import { placeLabel } from "@/lib/i18n/places";

type Props = {
  countryName?: string;
  stateName?: string;
  districtName?: string;
  initialCountry?: string;
  initialState?: string;
  initialDistrict?: string;
  /** Vendors: state is required for shipping rates. Off by default (checkout, billing, customers unchanged). */
  stateRequired?: boolean;
  /** Optional error messages shown under the country / state fields. */
  countryError?: string;
  stateError?: string;
  /** Account sign-up: the country is fixed to the marketplace country (Bangladesh) and cannot be changed. */
  lockCountry?: boolean;
};

/**
 * Country + state/province/division (+ Bangladesh district) as native <select> dropdowns.
 * Native selects open the platform picker on iPhone/Android and a scrollable list on desktop.
 * Countries without a region list fall back to a text field.
 */
export function AddressRegionFields({ countryName = "country", stateName = "state", districtName = "district", initialCountry = MARKET_COUNTRY, initialState = "", initialDistrict = "", stateRequired = false, countryError, stateError, lockCountry = false }: Props) {
  const { t, locale } = useI18n();
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const startCountry = lockCountry ? MARKET_COUNTRY : initialCountry || MARKET_COUNTRY;
  const startState = normalizeRegion(startCountry, initialState) ?? initialState;
  const [country, setCountry] = useState(startCountry);
  const [state, setState] = useState(startState);
  const [district, setDistrict] = useState(normalizeDistrict(startCountry, startState, initialDistrict) ?? initialDistrict);
  const countries: Record<string, string> = addressCountries;
  const regions = getRegions(country);
  const districts = getDistricts(country, state);
  // A saved value that is not in our list (old free-text entry) stays selectable so it is not lost.
  const legacyState = state && regions.length && !regions.includes(state) ? state : null;
  const legacyDistrict = district && districts.length && !districts.includes(district) ? district : null;
  const regionLabel = getRegionLabel(country);

  // Address autocomplete in the same form fills country / state / district through this event.
  useEffect(() => {
    const form = anchor.current?.closest("form");
    if (!form) return;
    const apply = (event: Event) => {
      const detail = (event as CustomEvent<AddressAutofillDetail>).detail;
      if (!detail || detail.countryName !== countryName) return;
      const nextCountry = lockCountry ? MARKET_COUNTRY : detail.country || country;
      setCountry(nextCountry);
      const nextState = normalizeRegion(nextCountry, detail.state) ?? "";
      setState(nextState);
      setDistrict(normalizeDistrict(nextCountry, nextState, detail.district) ?? "");
    };
    form.addEventListener(ADDRESS_AUTOFILL_EVENT, apply);
    return () => form.removeEventListener(ADDRESS_AUTOFILL_EVENT, apply);
  }, [countryName, country, lockCountry]);

  const states = country === "US" ? regions.filter((region) => !US_TERRITORIES.includes(region)) : regions;
  const territories = country === "US" ? regions.filter((region) => US_TERRITORIES.includes(region)) : [];

  return <>
    <span ref={anchor} hidden />
    <div className="form-field">
      <label htmlFor={`${id}-country`}>{t("Country")}</label>
      {lockCountry
        ? <>
          {/* Read-only: a disabled select is not submitted, so the hidden input carries the value. */}
          <select id={`${id}-country`} value={MARKET_COUNTRY} disabled aria-readonly="true" autoComplete="country">
            <option value={MARKET_COUNTRY}>{placeLabel(countries[MARKET_COUNTRY] ?? MARKET_COUNTRY, locale)}</option>
          </select>
          <input type="hidden" name={countryName} value={MARKET_COUNTRY} />
        </>
        : <select id={`${id}-country`} name={countryName} value={country} required autoComplete="country"
          onChange={(event) => { setCountry(event.target.value); setState(""); setDistrict(""); }}>
          {!countries[country] && <option value={country}>{country}</option>}
          {Object.entries(countries).sort(([a], [b]) => Number(b === MARKET_COUNTRY) - Number(a === MARKET_COUNTRY)).map(([code, name]) => <option key={code} value={code}>{placeLabel(name, locale)}</option>)}
        </select>}
      {countryError && <span className="field-error-message" role="alert">{countryError}</span>}
    </div>
    <div className="form-field">
      <label htmlFor={`${id}-state`}>{t(regionLabel)}{stateRequired ? "" : ` ${t("(optional)")}`}</label>
      {regions.length
        ? <select key={country} id={`${id}-state`} name={stateName} value={state} required={stateRequired} autoComplete="address-level1"
          aria-invalid={Boolean(stateError)} onChange={(event) => { setState(event.target.value); setDistrict(""); }}>
          <option value="">{t("Select {region}", { region: t(regionLabel).toLowerCase() })}</option>
          {legacyState && <option value={legacyState}>{legacyState}{" "}{t("(saved)")}</option>}
          {territories.length
            ? <>
              <optgroup label={t("States")}>{states.map((value) => <option key={value} value={value}>{value}</option>)}</optgroup>
              <optgroup label={t("Territories")}>{territories.map((value) => <option key={value} value={value}>{value}</option>)}</optgroup>
            </>
            : states.map((value) => <option key={value} value={value}>{placeLabel(value, locale)}</option>)}
        </select>
        : <input key={country} id={`${id}-state`} name={stateName} value={state} maxLength={100} required={stateRequired} autoComplete="address-level1"
          aria-invalid={Boolean(stateError)} onChange={(event) => { setState(event.target.value); setDistrict(""); }} />}
      {stateError && <span className="field-error-message" role="alert">{stateError}</span>}
    </div>
    {country === "BD" && <div className="form-field">
      <label htmlFor={`${id}-district`}>{t("District (optional)")}</label>
      <select key={state} id={`${id}-district`} name={districtName} value={district} disabled={!state} autoComplete="address-level2"
        onChange={(event) => setDistrict(event.target.value)}>
        <option value="">{state ? t("Select district") : t("Select a division first")}</option>
        {legacyDistrict && <option value={legacyDistrict}>{legacyDistrict}{" "}{t("(saved)")}</option>}
        {districts.map((value) => <option key={value} value={value}>{placeLabel(value, locale)}</option>)}
      </select>
    </div>}
  </>;
}
