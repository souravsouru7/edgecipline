// Pure plan logic for the iPhone (App Store) paywall, so it runs under
// `node --test`. Mirrors the backend's PRODUCTS (constants/appStore.js).
//
// All tiers live in one subscription group, so StoreKit itself handles
// switching: an upgrade starts now (Apple refunds the unused part), a
// downgrade starts at the next renewal. No replacement logic is needed here.

// Every product we recognise, with its tier. 3- and 6-month Pro are legacy:
// recognised (an existing subscriber's current plan), never sold.
export const PRODUCT_TIER = Object.freeze({
  "com.edgecipline.starter.monthly": "starter",
  "com.edgecipline.pro.monthly": "pro",
  "com.edgecipline.elite.monthly": "elite",
  "com.edgecipline.pro.3month": "pro",
  "com.edgecipline.pro.6month": "pro",
});

// What we sell, cheapest first (monthly tiers only).
export const SELLABLE_PRODUCT_ORDER = Object.freeze([
  "com.edgecipline.starter.monthly",
  "com.edgecipline.pro.monthly",
  "com.edgecipline.elite.monthly",
]);

export const PRODUCT_LABELS = Object.freeze({
  "com.edgecipline.starter.monthly": "Starter",
  "com.edgecipline.pro.monthly": "Pro",
  "com.edgecipline.elite.monthly": "Elite",
  "com.edgecipline.pro.3month": "Pro · 3 months",
  "com.edgecipline.pro.6month": "Pro · 6 months",
});

const TIER_RANK = Object.freeze({ starter: 1, pro: 2, elite: 3 });

export function tierForProduct(productId) {
  return PRODUCT_TIER[productId] || null;
}

// Products we sell, in catalogue order, and — when the server's /config
// `productIds` is given — only the ones the server says are on sale. A product
// not yet created in App Store Connect never comes back from StoreKit, so it
// simply doesn't show.
export function selectSellableProducts(storeProducts, serverIds = null) {
  const allowed = Array.isArray(serverIds)
    ? SELLABLE_PRODUCT_ORDER.filter((id) => serverIds.includes(id))
    : SELLABLE_PRODUCT_ORDER;
  return (storeProducts || [])
    .filter((p) => p && allowed.includes(p.productId))
    .sort((a, b) => allowed.indexOf(a.productId) - allowed.indexOf(b.productId));
}

// Apple starts a lower tier at the next renewal; say so before they tap.
export function isLowerTier(currentProductId, productId) {
  const from = TIER_RANK[tierForProduct(currentProductId)];
  const to = TIER_RANK[tierForProduct(productId)];
  return Boolean(from && to && to < from);
}

// Pre-select the next tier up (Pro with no plan), never the current one.
export function preselectProduct(products, currentProductId = null) {
  const current = TIER_RANK[tierForProduct(currentProductId)];
  if (current) {
    return products.find((p) => TIER_RANK[tierForProduct(p.productId)] > current)
      || products.find((p) => p.productId !== currentProductId)
      || products[0]
      || null;
  }
  return products.find((p) => tierForProduct(p.productId) === "pro") || products[0] || null;
}
