import assert from "node:assert/strict";
import { test } from "node:test";
import { bdMobileLocal, formatBdMobile, normalizeBdMobile, optionalPhoneSchema, phoneSchema } from "./phone";

test("accepts local and international Bangladeshi mobile numbers", () => {
  for (const value of ["01712345678", "01712-345678", "+880 1712 345678", "8801712345678", "008801712345678", "1712345678"]) {
    assert.equal(bdMobileLocal(value), "01712345678", value);
    assert.equal(normalizeBdMobile(value), "+8801712345678", value);
  }
  assert.equal(formatBdMobile("+8801712345678"), "01712-345678");
});

test("rejects numbers that are not Bangladeshi mobiles", () => {
  for (const value of ["01212345678", "0171234567", "+1 215 555 0100", "abc"]) assert.equal(bdMobileLocal(value), null, value);
});

test("phone schema validates and normalizes", () => {
  assert.equal(phoneSchema().parse("01812-345678"), "+8801812345678");
  assert.equal(optionalPhoneSchema().parse(""), "");
  assert.equal(optionalPhoneSchema().parse(undefined), undefined);
  assert.equal(phoneSchema().safeParse("12345").success, false);
});
