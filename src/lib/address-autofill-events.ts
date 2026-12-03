/**
 * Contract between AddressAutocomplete (street field) and AddressRegionFields (country / state /
 * district selects) rendered in the same <form>. The autocomplete dispatches this event on the form;
 * the region fields whose country input name matches apply it to their own React state.
 */
export const ADDRESS_AUTOFILL_EVENT = "gramerbazaar:address-autofill";

export type AddressAutofillDetail = {
  /** name attribute of the country select to update (e.g. "country", "billingCountry", "countryCode"). */
  countryName: string;
  country: string;
  state: string;
  district: string;
};
