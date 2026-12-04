/**
 * In-process mock of the CJ Open API v2 endpoints used by the module, built from the documented
 * request/response shapes (developers.cjdropshipping.com, 2026-11). Test-only.
 */
type Json = Record<string, unknown>;

export type MockCatalogProduct = {
  /** Raw /product/query data. */
  detail: Record<string, unknown>;
  /** Raw /product/stock/getInventoryByPid data. */
  inventory: Record<string, unknown>;
  listRow?: Record<string, unknown>;
  removed?: boolean;
  /** Raw /product/queryVideosByProductId data. */
  videos?: Array<Record<string, unknown>>;
};

export type MockCjOptions = {
  catalog?: Record<string, MockCatalogProduct>;
  validApiKey?: string;
  /** ISO dates CJ returns for token expiry. */
  accessExpiry?: string;
  refreshExpiry?: string;
  openId?: number;
};

export type MockCjOrder = {
  orderId: string; orderNumber: string; shipmentOrderId: string; status: string; isSandbox: number;
  productAmount: number; postageAmount: number; logisticName: string; trackNumber?: string; trackingProvider?: string;
  products: Array<{ vid: string; quantity: number; storeLineItemId?: string }>; paidTimes: number; body: Json;
};

export function createMockCj(options: MockCjOptions = {}) {
  const validApiKey = options.validApiKey ?? "CJ1234567@api@0123456789abcdef0123456789abcdef";
  let tokenSeq = 0;
  const live = new Set<string>();
  const refreshes = new Map<string, boolean>();
  const calls: Array<{ path: string; method: string; headers: Record<string, string>; body: Json | null }> = [];
  const state = {
    accessExpiry: options.accessExpiry ?? "2027-05-28T00:00:00+08:00",
    refreshExpiry: options.refreshExpiry ?? "2027-05-28T00:00:00+08:00",
    failNext: [] as Array<{ status: number; body?: Json }>,
    /** Make the next call to this path fail: "network" throws like a dropped connection. */
    failPath: new Map<string, "network" | { code: number; message: string }>(),
    /** Process the call normally, then drop the response (CJ did it, we never heard back). */
    dropResponse: new Set<string>(),
    revokeAll() { live.clear(); },
    /** CJ wallet. Real payments never happen in the mock. */
    balance: 1000,
    orders: new Map<string, MockCjOrder>(),
    webhookSet: null as Json | null,
    tracking: new Map<string, Json>()
  };

  const envelope = (data: unknown, code = 200, message = "Success") => ({ code, result: code === 200, message, data, requestId: `req-${calls.length}` });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const issue = (withOpenId: boolean) => {
    tokenSeq += 1;
    const accessToken = `access-${tokenSeq}`;
    const refreshToken = `refresh-${tokenSeq}`;
    live.add(accessToken);
    refreshes.set(refreshToken, true);
    return { ...(withOpenId ? { openId: options.openId ?? 987654 } : {}), accessToken, accessTokenExpiryDate: state.accessExpiry, refreshToken, refreshTokenExpiryDate: state.refreshExpiry, createDate: "2026-11-29T00:00:00+08:00" };
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await handle(input, init);
    const path = new URL(String(input)).pathname.replace(/^\/api2\.0\/v1/, "");
    if (state.dropResponse.has(path)) {
      state.dropResponse.delete(path);
      throw new TypeError("fetch failed (response lost)");
    }
    return response;
  };

  const handle = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/api2\.0\/v1/, "");
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const body = init?.body ? JSON.parse(String(init.body)) as Json : null;
    calls.push({ path: `${path}${url.search}`, method: init?.method ?? "GET", headers, body });
    const forced = state.failNext.shift();
    if (forced) return reply(forced.status, forced.body ?? {});
    const pathFail = state.failPath.get(path);
    if (pathFail) {
      state.failPath.delete(path);
      if (pathFail === "network") throw new TypeError("fetch failed");
      return reply(200, envelope(null, pathFail.code, pathFail.message));
    }
    if (path === "/authentication/getAccessToken") {
      if (body?.apiKey !== validApiKey) return reply(200, envelope(null, 1601000, "User not find"));
      return reply(200, envelope(issue(true)));
    }
    if (path === "/authentication/refreshAccessToken") {
      const token = String(body?.refreshToken ?? "");
      if (!refreshes.get(token)) return reply(200, envelope(null, 1600003, "Refresh token is failure"));
      refreshes.set(token, false);
      return reply(200, envelope(issue(false)));
    }
    const token = headers["CJ-Access-Token"];
    if (!token || !live.has(token)) return reply(200, envelope(null, 1600001, "Authentication failed"));
    if (path === "/authentication/logout") {
      live.clear();
      refreshes.clear();
      return reply(200, envelope(true));
    }
    if (path === "/product/getCategory") return reply(200, envelope([
      { categoryFirstName: "Home & Garden", categoryFirstList: [{ categorySecondName: "Kitchen", categorySecondList: [{ categoryId: "CAT-KITCHEN", categoryName: "Kitchen Tools" }] }] },
      { categoryFirstName: "Electronics", categoryFirstList: [{ categorySecondName: "Phone Accessories", categorySecondList: [{ categoryId: "CAT-PHONE", categoryName: "Phone Cases" }] }] }
    ]));
    const catalog = options.catalog ?? {};
    if (path === "/product/listV2") {
      const keyword = (url.searchParams.get("keyWord") ?? "").toLowerCase();
      const country = url.searchParams.get("countryCode");
      const size = Number(url.searchParams.get("size") ?? 10);
      const rows = Object.entries(catalog).filter(([, product]) => !product.removed)
        .filter(([, product]) => !keyword || String(product.detail.productNameEn).toLowerCase().includes(keyword))
        .filter(([, product]) => !country || ((product.inventory.inventories as Array<{ countryCode: string; totalInventoryNum: number }>) ?? []).some((row) => row.countryCode === country && row.totalInventoryNum > 0))
        .map(([pid, product]) => ({ id: pid, nameEn: product.detail.productNameEn, sku: product.detail.productSku, bigImage: product.detail.bigImage, sellPrice: String(product.detail.sellPrice), nowPrice: String(product.detail.sellPrice), warehouseInventoryNum: 100, verifiedWarehouse: 1, threeCategoryName: "Phone Cases", ...product.listRow }));
      return reply(200, envelope({ pageSize: size, pageNumber: 1, totalRecords: rows.length, totalPages: 1, content: [{ productList: rows.slice(0, size), relatedCategoryList: [], keyWord: keyword }] }));
    }
    if (path === "/product/query") {
      const product = catalog[url.searchParams.get("pid") ?? ""];
      if (!product || product.removed) return reply(200, envelope(null, 1602001, "Product not found"));
      return reply(200, envelope(product.detail));
    }
    if (path === "/product/stock/getInventoryByPid") {
      const product = catalog[url.searchParams.get("pid") ?? ""];
      if (!product || product.removed) return reply(200, envelope(null, 1602001, "Product not found"));
      return reply(200, { ...envelope(product.inventory), success: true });
    }
    if (path === "/shopping/order/createOrderV2") {
      const orderNumber = String(body?.orderNumber ?? "");
      if ([...state.orders.values()].some((order) => order.orderNumber === orderNumber)) return reply(200, envelope(null, 1603100, "ORDER_CODE_EXIST"));
      const products = (body?.products as MockCjOrder["products"]) ?? [];
      let productAmount = 0;
      for (const line of products) {
        const variant = Object.values(catalog).flatMap((product) => (product.detail.variants as Array<Json>) ?? []).find((entry) => entry.vid === line.vid);
        if (!variant) return reply(200, envelope(null, 1600100, `Variant ${line.vid} not found`));
        productAmount += Number(variant.variantSellPrice) * line.quantity;
      }
      const id = `CJ-ORD-${state.orders.size + 1}`;
      const order: MockCjOrder = { orderId: id, orderNumber, shipmentOrderId: `SHIP-${state.orders.size + 1}`, status: "CREATED", isSandbox: Number(body?.isSandbox ?? 0), productAmount: Math.round(productAmount * 100) / 100, postageAmount: 5, logisticName: String(body?.logisticName ?? ""), products, paidTimes: 0, body: body ?? {} };
      state.orders.set(id, order);
      return reply(200, envelope({ orderId: id, orderNumber, shipmentOrderId: order.shipmentOrderId, orderStatus: "CREATED", productAmount: order.productAmount, postageAmount: order.postageAmount, orderAmount: order.productAmount + order.postageAmount, logisticsMiss: false,
        productInfoList: products.map((line, index) => ({ storeLineItemId: line.storeLineItemId, lineItemId: `L${index}`, variantId: line.vid, quantity: line.quantity, price: Number(((Object.values(catalog).flatMap((product) => (product.detail.variants as Array<Json>) ?? []).find((entry) => entry.vid === line.vid)?.variantSellPrice) ?? 0)) })) }));
    }
    const findOrder = (key: string | null | undefined) => [...state.orders.values()].find((order) => order.orderId === key || order.orderNumber === key);
    if (path === "/shopping/order/getOrderDetail") {
      const order = findOrder(url.searchParams.get("orderId"));
      if (!order) return reply(200, envelope(null, 1600100, "Order not found"));
      return reply(200, envelope({ orderId: order.orderId, orderNum: order.orderNumber, cjOrderId: order.orderId, orderStatus: order.status, trackNumber: order.trackNumber ?? null, trackingProvider: order.trackingProvider ?? null, trackingUrl: order.trackNumber ? `https://cjpacket.com/?trackingNumber=${order.trackNumber}` : null, logisticName: order.logisticName, productAmount: order.productAmount, postageAmount: order.postageAmount, orderAmount: Math.round((order.productAmount + order.postageAmount) * 100) / 100, productList: order.products }));
    }
    if (path === "/shopping/order/confirmOrder") {
      const order = findOrder(String(body?.orderId ?? ""));
      if (!order) return reply(200, envelope(null, 1600100, "Order not found"));
      if (order.status === "CREATED" || order.status === "IN_CART") order.status = "UNPAID";
      return reply(200, envelope(order.orderId));
    }
    if (path === "/shopping/order/deleteOrder") {
      const order = findOrder(url.searchParams.get("orderId"));
      if (!order) return reply(200, envelope(null, 1600100, "Order not found"));
      if (!["CREATED", "IN_CART"].includes(order.status)) return reply(200, envelope(null, 1600100, "Only CREATED or IN_CART orders can be deleted"));
      order.status = "CANCELLED";
      return reply(200, envelope(order.orderId));
    }
    if (path === "/shopping/pay/getBalance") return reply(200, envelope({ amount: state.balance, noWithdrawalAmount: null, freezeAmount: null }));
    if (path === "/shopping/pay/payBalance" || path === "/shopping/pay/payBalanceV2") {
      const order = path.endsWith("V2") ? [...state.orders.values()].find((entry) => entry.shipmentOrderId === body?.shipmentOrderId) : findOrder(String(body?.orderId ?? ""));
      if (!order) return reply(200, envelope(null, 1600100, "Order not found"));
      if (order.status !== "UNPAID") return reply(200, envelope(null, 1600100, `Order status ${order.status} cannot be paid`));
      const amount = order.productAmount + order.postageAmount;
      if (!order.isSandbox) {
        if (state.balance < amount) return reply(200, envelope(null, 1600100, "Insufficient balance"));
        state.balance = Math.round((state.balance - amount) * 100) / 100;
      }
      order.paidTimes += 1;
      order.status = "UNSHIPPED";
      return reply(200, envelope(null));
    }
    if (path === "/logistic/trackInfo") {
      const number = url.searchParams.get("trackNumber") ?? "";
      const info = state.tracking.get(number);
      return reply(200, envelope(info ? [info] : [{ trackingNumber: number, logisticName: "CJPacket US", trackingStatus: "In transit" }]));
    }
    if (path === "/webhook/set") {
      state.webhookSet = body;
      return reply(200, envelope(true));
    }
    if (path === "/product/queryVideosByProductId") {
      const pid = String(body?.productId ?? "");
      const videos = (options.catalog?.[pid] as { videos?: unknown[] } | undefined)?.videos ?? [];
      return reply(200, { ...envelope(videos), success: true });
    }
    if (path === "/logistic/freightCalculate") {
      const start = String(body?.startCountryCode ?? "");
      // Bangladesh: no route from the USA warehouse; China has express, postal and economy lines.
      if (String(body?.endCountryCode ?? "") === "BD") {
        if (start !== "CN") return reply(200, { ...envelope([]), success: true });
        return reply(200, { ...envelope([
          { logisticAging: "5-7", logisticPrice: 18.5, logisticName: "DHL Official" },
          { logisticAging: "12-25", logisticPrice: 6.2, logisticName: "CJPacket Postal" },
          { logisticAging: "15-30", logisticPrice: 7.1, logisticName: "PostNL" },
          { logisticAging: "20-45", logisticPrice: 4.1, logisticName: "CJPacket Liquid Line" }
        ]), success: true });
      }
      if (start === "US") return reply(200, { ...envelope([
        { logisticAging: "2-5", logisticPrice: 5, logisticPriceCn: 35.5, logisticName: "USPS+" },
        { logisticAging: "5-8", logisticPrice: 3.2, logisticPriceCn: 22.7, logisticName: "CJPacket US Ordinary" }
      ]), success: true });
      return reply(200, { ...envelope([{ logisticAging: "8-15", logisticPrice: 4.71, logisticPriceCn: 30.54, logisticName: "CJPacket Ordinary" }]), success: true });
    }
    return reply(404, { code: 404, result: false, message: "Not found" });
  };

  return { fetchImpl, calls, state, validApiKey, catalog: options.catalog ?? {} };
}
