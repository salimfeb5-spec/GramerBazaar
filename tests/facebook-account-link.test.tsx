import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FacebookAccountLink } from "../src/components/FacebookAccountLink";

test("shows the option to connect Facebook when available", () => {
  const html = renderToStaticMarkup(<FacebookAccountLink linked={false} enabled returnTo="/account/profile" />);
  assert.match(html, /Connect Facebook/);
});

test("shows connected and unavailable states without a connect button", () => {
  const linked = renderToStaticMarkup(<FacebookAccountLink linked enabled returnTo="/account/profile" />);
  const unavailable = renderToStaticMarkup(<FacebookAccountLink linked={false} enabled={false} returnTo="/account/profile" />);
  assert.match(linked, /Facebook is connected/);
  assert.match(unavailable, /Facebook sign-in is currently unavailable/);
  assert.doesNotMatch(linked + unavailable, /<button/);
});
